using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

// The root launcher never replaces a running executable. Only a fully validated,
// side-by-side version can become the next launch target.
public sealed class InstallState
{
    public string Active, Previous, Pending, Trial, Notice;
    public string Policy = "auto";
    public string PendingDigest;
    public bool Rollback;
    public long LastCheck;
}

public sealed class UpdateStore
{
    public readonly string Root, BaseVersion, Versions;
    public const string Product = "Resonance.exe";
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    static readonly Regex Hex = new Regex(@"\A[0-9a-f]{64}\z");
    const long MB = 1024 * 1024;

    public static bool IsVersion(string s)
    {
        Version v;
        return s != null && s.Length <= 17 &&
            Regex.IsMatch(s, @"\A(0|[1-9][0-9]{0,4})(\.(0|[1-9][0-9]{0,4})){2}\z") &&
            Version.TryParse(s,out v) && Math.Max(v.Major,Math.Max(v.Minor,v.Build)) <= 65534;
    }
    static void Require(bool ok) { if (!ok) throw new InvalidDataException("版本文件缺失、格式错误或校验失败。"); }
    static void Plain(string path)
    {
        Require((File.GetAttributes(path) & FileAttributes.ReparsePoint)==0);
    }
    static string ReadSmall(string path, long max)
    {
        Plain(path);
        Require(new FileInfo(path).Length <= max);
        return File.ReadAllText(path, Utf8);
    }
    public UpdateStore(string folder)
    {
        Root=Path.GetFullPath(folder).TrimEnd(Path.DirectorySeparatorChar);
        Versions=Path.Combine(Root,"versions");
        Plain(Root); Plain(Versions);
        BaseVersion=ReadSmall(Path.Combine(Root,"Resonance.install"),64).Trim();
        Require(IsVersion(BaseVersion));
    }
    public static UpdateStore ForHost(string root,string version)
    {
        DirectoryInfo dir=new DirectoryInfo(root);
        if(dir.Name!=version || dir.Parent==null || dir.Parent.Name!="versions" || dir.Parent.Parent==null) return null;
        var home=dir.Parent.Parent.FullName;
        if(!File.Exists(Path.Combine(home,"Resonance.install")) || !File.Exists(Path.Combine(home,Product))) return null;
        return new UpdateStore(home);
    }
    public string Folder(string v) { Require(IsVersion(v)); return Path.Combine(Versions,v); }
    public string Launcher { get { return Path.Combine(Root,Product); } }
    string Data { get {return Path.Combine(Root,"Resonance.state.json");} }
    public static bool PolicyValid(string p) {return p=="auto"||p=="notify"||p=="manual";}
    static void ValidateState(InstallState s)
    {
        Require(s!=null && IsVersion(s.Active) && PolicyValid(s.Policy));
        foreach(var v in new[]{s.Previous,s.Pending,s.Trial})Require(String.IsNullOrEmpty(v)||IsVersion(v));
        if(!String.IsNullOrEmpty(s.Trial))Require(s.Trial==s.Pending);
        if(!String.IsNullOrEmpty(s.Pending)){
            Require(s.Rollback ? s.Pending==s.Previous : new Version(s.Pending)>new Version(s.Active));
            Require(Hex.IsMatch(s.PendingDigest??""));
        }
    }
    public InstallState Read()
    {
        if(!File.Exists(Data))return new InstallState{Active=BaseVersion};
        var s=new JavaScriptSerializer().Deserialize<InstallState>(ReadSmall(Data,16384));
        ValidateState(s); return s;
    }
    public void Save(InstallState s)
    {
        ValidateState(s);
        var tmp=Path.Combine(Root,".state-"+Guid.NewGuid().ToString("N")+".tmp");
        try {
            File.WriteAllText(tmp,new JavaScriptSerializer().Serialize(s),Utf8);
            if(File.Exists(Data)){Plain(Data);File.Replace(tmp,Data,null);}
            else File.Move(tmp,Data);
        } finally {if(File.Exists(tmp))File.Delete(tmp);}
    }
    public static string Hash(Stream stream)
    {
        using(var alg=SHA256.Create())
            return BitConverter.ToString(alg.ComputeHash(stream)).Replace("-","").ToLowerInvariant();
    }
    public static string HashFile(string path)
    {
        Plain(path); using(var f=File.OpenRead(path))return Hash(f);
    }
    static void Relative(string name)
    {
        Require(!String.IsNullOrEmpty(name)&&name.Length<=200&&!Path.IsPathRooted(name));
        foreach(var p in name.Split('/')){
            Require(p.Length>0 && !p.EndsWith(".") && !p.EndsWith(" ") &&
                p.IndexOfAny(Path.GetInvalidFileNameChars())<0 && p.IndexOf('\\')<0 && p.IndexOf(':')<0 &&
                !Regex.IsMatch(p,@"\A(CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³])(\.|\z)",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant));
        }
    }
    static string Local(string dir,string relative)
    {
        Relative(relative);
        string dest=Path.GetFullPath(Path.Combine(dir,relative.Replace('/',Path.DirectorySeparatorChar)));
        Require(dest.StartsWith(dir+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase));
        return dest;
    }
    // Walk without following any reparse point. Extra files could affect module resolution.
    static void CheckTree(string root,string dir,HashSet<string> listed)
    {
        Plain(dir);
        foreach(string item in Directory.EnumerateFileSystemEntries(dir)){
            Plain(item);
            if(Directory.Exists(item)){CheckTree(root,item,listed);continue;}
            string key=item.Substring(root.Length+1).Replace('\\','/');
            Require(key=="files.sha256"||listed.Remove(key));
        }
    }
    public static string Verify(string dir,string version)
    {
        Require(IsVersion(version));Plain(dir);
        string manifest=Path.Combine(dir,"files.sha256");
        string lines=ReadSmall(manifest,MB);
        var expected=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase);
        foreach(string line in lines.TrimEnd('\r','\n').Split('\n')){
            string s=line.TrimEnd('\r');
            Require(s.Length>66 && s.Substring(64,2)=="  " && Hex.IsMatch(s.Substring(0,64)));
            string f=s.Substring(66);
            Relative(f);
            Require(f!="files.sha256"&&!expected.ContainsKey(f)&&expected.Count<4096);
            expected.Add(f,s.Substring(0,64));
        }
        foreach(var name in new[]{Product,"public/index.html","public/app.js","public/updates.js","runtime/node.exe","engine.mjs","workflow.mjs","WebView2Loader.dll"})
            Require(expected.ContainsKey(name));
        var listed=new HashSet<string>(expected.Keys,StringComparer.Ordinal);
        CheckTree(dir,dir,listed);
        Require(listed.Count==0);
        foreach(var pair in expected) Require(HashFile(Local(dir,pair.Key))==pair.Value);
        Require(AssemblyName.GetAssemblyName(Path.Combine(dir,Product)).Version.ToString(3)==version);
        return HashFile(manifest);
    }
    static void CopyLimited(ZipArchiveEntry e,string dest)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(dest));
        using(var src=e.Open())
        using(var output=new FileStream(dest,FileMode.CreateNew,FileAccess.Write,FileShare.None)){
            byte[] data=new byte[65536];long left=e.Length;
            while(left>0){
                int n=src.Read(data,0,(int)Math.Min(left,data.Length));Require(n>0);
                output.Write(data,0,n);left-=n;
            }
            Require(src.ReadByte()==-1);
        }
    }
    static void Extract(Stream input,string dir,string version)
    {
        var seen=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        string prefix="Resonance/versions/"+version+"/";
        long size=0; bool marker=false,launcher=false;
        using(var z=new ZipArchive(input,ZipArchiveMode.Read,true)){
            Require(z.Entries.Count>0&&z.Entries.Count<=4104);
            foreach(var e in z.Entries){
                string name=e.FullName;
                Relative(name);
                Require(seen.Add(name)&&e.Length<=180*MB&&e.Length>=0&&(size+=e.Length)<=512*MB);
                Require((e.ExternalAttributes&0x400)==0&&((e.ExternalAttributes>>16)&0xf000)!=0xa000);
                if(name=="Resonance/Resonance.install"){
                    Require(e.Length<=64);
                    using(var r=new StreamReader(e.Open(),Utf8)){
                        char[] value=new char[65];
                        int n=r.ReadBlock(value,0,65);
                        Require(n<=64&&new string(value,0,n).Trim()==version);
                    }
                    marker=true;continue;
                }
                if(name=="Resonance/Resonance.exe"){launcher=e.Length>0;continue;}
                if(name=="Resonance/LICENSE"||name=="Resonance/README.md"||name=="Resonance/README.en.md"||name=="Resonance/THIRD_PARTY.md")continue;
                Require(name.StartsWith(prefix,StringComparison.Ordinal));
                CopyLimited(e,Local(dir,name.Substring(prefix.Length)));
            }
        }
        Require(marker&&launcher);
    }
    public string Stage(string archive,string version,string digest)
    {
        Require(IsVersion(version)&&Hex.IsMatch(digest??""));
        var state=Read();
        Require(new Version(version)>new Version(state.Active) && String.IsNullOrEmpty(state.Trial));
        Plain(Versions);
        string staging=Path.Combine(Versions,".prepare-"+Guid.NewGuid().ToString("N"));
        string target=Folder(version);
        try{
            using(var f=File.OpenRead(archive)){
                Require(f.Length<=200*MB && Hash(f)==digest);
                f.Position=0;
                Directory.CreateDirectory(staging);
                Extract(f,staging,version);
            }
            string fingerprint=Verify(staging,version);
            if(Directory.Exists(target))Require(Verify(target,version)==fingerprint);
            else Directory.Move(staging,target);
            return fingerprint;
        }finally{
            if(Directory.Exists(staging)&&Path.GetDirectoryName(staging)==Versions&&Path.GetFileName(staging).StartsWith(".prepare-",StringComparison.Ordinal)){
                try{Plain(staging);Directory.Delete(staging,true);}catch(IOException){}catch(UnauthorizedAccessException){}
            }
        }
    }
    public void Queue(string version,string fingerprint,bool rollback)
    {
        var s=Read();
        Require(String.IsNullOrEmpty(s.Trial));
        Require(IsVersion(version) && (rollback?version==s.Previous:new Version(version)>new Version(s.Active)));
        Require(Verify(Folder(version),version)==fingerprint);
        s.Pending=version;s.PendingDigest=fingerprint;s.Rollback=rollback;s.Notice=null;
        if(rollback)s.Policy="manual";
        Save(s);
    }
    public void Reject()
    {
        var s=Read();
        s.Pending=s.Trial=s.PendingDigest=null;s.Rollback=false;s.Policy="manual";
        s.Notice="上一次版本切换没有通过启动检查，已保留原版本并暂停自动更新。";
        Save(s);
    }
    public string Begin()
    {
        var s=Read();
        if(!String.IsNullOrEmpty(s.Trial)){Reject();return s.Active;}
        if(!String.IsNullOrEmpty(s.Pending)){
            try{
                Require(Verify(Folder(s.Pending),s.Pending)==s.PendingDigest);
                s.Trial=s.Pending;Save(s);return s.Trial;
            }catch{Reject();return s.Active;}
        }
        return s.Active;
    }
    public void Confirm(string running)
    {
        var s=Read();
        if(s.Trial!=running)return;
        s.Previous=s.Active;s.Active=running;
        s.Trial=s.Pending=s.PendingDigest=null;s.Rollback=false;s.Notice=null;
        Save(s);
    }
}
