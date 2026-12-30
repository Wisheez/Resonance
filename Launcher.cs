using System;
using System.Diagnostics;
using System.IO;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Windows.Forms;

// Kept deliberately small. All version-specific code lives in versions/<x.y.z>.
internal static class Launcher
{
    private static string Quote(string value)
    {
        var b=new StringBuilder("\""); int slashes=0;
        foreach(char c in value){
            if(c=='\\'){slashes++;continue;}
            if(c=='"')b.Append('\\',slashes+1);
            b.Append('\\',slashes);slashes=0;
            b.Append(c);
        }
        return b.Append('\\',slashes*2).Append('"').ToString();
    }
    private static Process Run(UpdateStore store,string version,string[] args)
    {
        string folder=store.Folder(version);
        string file=Path.Combine(folder,UpdateStore.Product);
        string argument=args.Length>0?Quote(args[0]):"";
        if(args.Length>1)argument+=" "+Quote(args[1]);
        return Process.Start(new ProcessStartInfo(file,argument){WorkingDirectory=folder,UseShellExecute=false});
    }
    private static bool Running(string appId)
    {
        Mutex handle;
        if(!Mutex.TryOpenExisting(appId,out handle))return false;
        handle.Dispose();return true;
    }
    [STAThread]
    public static void Main(string[] args)
    {
        try {
            string root=AppDomain.CurrentDomain.BaseDirectory;
            var store=new UpdateStore(root);
            string id=@"Local\DuoDesk."+WindowsIdentity.GetCurrent().User.Value+"."+Process.GetCurrentProcess().SessionId;
            bool first;
            using(var gate=new Mutex(true,id+".Launcher",out first)){
                if(!first)return;
                var initial=store.Read();
                if(Running(id)){
                    using(var secondary=Run(store,initial.Active,args)){}
                    return;
                }
                string target=store.Begin();
                if(target==initial.Active){
                    try{UpdateStore.Verify(store.Folder(target),target);}
                    catch{
                        if(String.IsNullOrEmpty(initial.Previous))throw;
                        string previous=initial.Previous;
                        store.Queue(previous,UpdateStore.Verify(store.Folder(previous),previous),true);
                        target=store.Begin();
                        if(target!=previous)throw;
                    }
                }
                if(target==initial.Active){
                    using(var p=Run(store,target,args)){}
                    return;
                }
                // Never make a failed trial the default. The new host acknowledges the
                // WebView/engine handshake before we release the launch lock.
                try {
                    using(var child=Run(store,target,args)){
                        for(int i=0;i<450;i++){
                            if(store.Read().Active==target)return;
                            if(child.WaitForExit(100))break;
                        }
                        if(!child.HasExited){
                            // Do not kill a potentially busy window. A missing
                            // acknowledgement will recover on the next launch.
                            return;
                        }
                    }
                }catch(IOException){}catch(System.ComponentModel.Win32Exception){}
                if(store.Read().Active==target)return;
                store.Reject();
                UpdateStore.Verify(store.Folder(initial.Active),initial.Active);
                using(var old=Run(store,initial.Active,args)){}
            }
        }catch(Exception ex){
            MessageBox.Show("Resonance 无法启动。请完整解压正式发布包。\n"+ex.Message,"Resonance",MessageBoxButtons.OK,MessageBoxIcon.Error);
            Environment.ExitCode=1;
        }
    }
}
