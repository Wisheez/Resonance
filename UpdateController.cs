using System;
using System.Collections.Generic;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

// Runs on the UI synchronization context; networking and file verification
// never block WebView message delivery. No filesystem path comes from the page.
internal sealed class UpdateController : IDisposable
{
    readonly Action<object> post;
    readonly Func<bool> busy;
    readonly Action<string> restart;
    readonly CancellationTokenSource lifetime=new CancellationTokenSource();
    readonly System.Windows.Forms.Timer timer=new System.Windows.Forms.Timer();
    readonly string current=Program.Version;
    readonly UpdateStore store;
    InstallState state;
    string stage="idle",message="";
    int progress;
    bool started,working,closed;
    ReleaseInfo offered;

    internal UpdateController(Action<object> emit,Func<bool> blocked,Action<string> onRestart)
    {
        post=emit;busy=blocked;restart=onRestart;
        try{
            if(!Program.Smoke)store=UpdateStore.ForHost(Program.Root,current);
            if(store!=null)state=store.Read();
        }catch{store=null;message="无法读取本机版本信息，已关闭自动更新。";}
        if(state==null)state=new InstallState{Active=current,Policy="manual"};
        timer.Interval=60000;
        timer.Tick+=delegate { Poll(); };
    }
    void Emit()
    {
        if(closed)return;
        post(new {type="update.state",current=current,latest=state.Pending??(offered==null?"":offered.Version),
            previous=state.Previous??"",stage=stage,progress=progress,policy=state.Policy,
            notes=offered==null?"":offered.Notes,message=message,managed=store!=null&&state.Active==current});
    }
    void LoadQueued()
    {
        if(String.IsNullOrEmpty(state.Pending))return;
        if(offered!=null&&offered.Version!=state.Pending)offered=null;
        stage="ready";progress=100;message="安装包已通过校验，下次正常启动时切换。";
    }
    void Poll()
    {
        if(store==null||closed||working||state.Active!=current||stage=="applying")return;
        try{
            var before=state.Pending;
            state=store.Read();
            if(state.Active!=current)return;
            if(state.Pending!=before){LoadQueued();Emit();}
            if(state.Policy=="manual"||!String.IsNullOrEmpty(state.Pending))return;
            if(DateTime.UtcNow.Ticks-state.LastCheck>=TimeSpan.FromHours(6).Ticks)
                Handle("update.check",null);
        }catch{stage="error";message="暂时无法检查更新，请检查目录权限。";Emit();}
    }
    async Task Check()
    {
        stage="checking";message="";progress=0;Emit();
        if(store!=null&&state.Active==current){
            state.LastCheck=DateTime.UtcNow.Ticks;state.Notice=null;store.Save(state);
        }
        offered=await ReleaseClient.LatestAsync(lifetime.Token);
        if(closed)return;
        bool newer=new Version(offered.Version)>new Version(current);
        stage=newer?"available":"current";
        if(newer&&store!=null&&state.Policy=="auto"&&state.Active==current)await Download();
    }
    async Task Download()
    {
        if(offered==null||store==null||state.Active!=current||new Version(offered.Version)<=new Version(current))return;
        var release=offered;
        string archive=Path.Combine(store.Root,".update-"+Guid.NewGuid().ToString("N")+".zip");
        stage="downloading";progress=0;message="";Emit();
        try{
            await ReleaseClient.DownloadAsync(release,archive,new Progress<int>(p=>{
                if(!closed&&stage=="downloading"){progress=p;Emit();}
            }),lifetime.Token);
            await Task.Run(()=>{
                var signature=store.Stage(archive,release.Version,release.Sha256);
                lifetime.Token.ThrowIfCancellationRequested();
                store.Queue(release.Version,signature,false);
            },lifetime.Token);
            state=store.Read();
            LoadQueued();
        }finally{
            try{if(File.Exists(archive))File.Delete(archive);}catch(IOException){}catch(UnauthorizedAccessException){}
        }
    }
    async Task Switch(bool rollback)
    {
        if(store==null||current!=state.Active||busy()){
            message="请等待讨论、任务或文件选择结束后重试。";return;
        }
        string target=rollback?state.Previous:state.Pending;
        if(String.IsNullOrEmpty(target)||(!rollback&&stage!="ready"))return;
        stage="applying";message="正在核对版本文件…";Emit();
        string fingerprint=await Task.Run(()=>UpdateStore.Verify(store.Folder(target),target),lifetime.Token);
        if(closed)return;
        var latest=store.Read();
        if(busy()||latest.Active!=current||target!=(rollback?latest.Previous:latest.Pending)){
            state=latest;stage="idle";LoadQueued();message="任务或版本状态发生变化，未重启。请重新核对。";return;
        }
        if(rollback)store.Queue(target,fingerprint,true);
        else if(fingerprint!=latest.PendingDigest)throw new InvalidDataException();
        restart(store.Launcher);
    }
    public async void Handle(string kind,Dictionary<string,object> m)
    {
        if(closed)return;
        try{
            if(kind=="update.status"){
                if(!started){
                    started=true;
                    if(store!=null){
                        store.Confirm(current);
                        state=store.Read();
                        message=state.Notice??"";
                        LoadQueued();
                        timer.Start();
                        Emit();Poll();return;
                    }
                }
                Emit();return;
            }
            if(working||stage=="applying"){Emit();return;}
            // The local maintainer command can stage a release between two timer ticks.
            // Re-read the pointer before saving preferences or starting another check.
            if(store!=null){
                var fresh=store.Read();
                var changed=fresh.Pending!=state.Pending;
                state=fresh;
                if(changed){
                    LoadQueued();
                    if(kind=="update.apply"||kind=="update.rollback"){
                        message="本机版本状态已更新，请重新确认。";return;
                    }
                }
            }
            working=true;
            try{
                if(kind=="update.configure"&&store!=null&&state.Active==current){
                    object selected;
                    if(m==null||!m.TryGetValue("policy",out selected)||!UpdateStore.PolicyValid(selected as string))return;
                    state.Policy=(string)selected;state.Notice=null;store.Save(state);
                    message="已保存更新方式。";
                    if(state.Policy=="auto"&&stage=="available")await Download();
                }else if(kind=="update.check"){
                    if(!String.IsNullOrEmpty(state.Pending)){LoadQueued();return;}
                    await Check();
                }else if(kind=="update.download"&&stage=="available")await Download();
                else if(kind=="update.apply"||kind=="update.rollback")await Switch(kind=="update.rollback");
            }finally{working=false;}
        }catch(Exception ex){
            if(closed)return;
            stage="error";
            message=ex is UnauthorizedAccessException?"安装目录不可写。请把软件解压到有写权限的文件夹。":
                ex is InvalidDataException?"版本或文件校验不通过，未替换当前程序。请重新检查。":
                "更新未完成，当前版本仍可使用。请检查网络连接、磁盘空间和目录权限后重试。";
        }finally{Emit();}
    }
    public void Dispose()
    {
        closed=true;timer.Stop();timer.Dispose();lifetime.Cancel();
    }
}
