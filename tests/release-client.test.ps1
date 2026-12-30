# MIT. Offline, deterministic checks. Uses the same .NET Framework as Resonance.
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSEdition -ne 'Desktop') {
    & powershell.exe -NoProfile -NonInteractive -File $PSCommandPath
    if ($LASTEXITCODE) { throw 'Release client checks failed.' }
    return
}
$source = [IO.File]::ReadAllText((Join-Path (Split-Path $PSScriptRoot -Parent) 'ReleaseClient.cs'))
$checks = @'
public static class ReleaseClientChecks
{
    static int passed;
    const string Root = "https://api.github.com/repos/Wisheez/Resonance/releases";
    const string Web = "https://github.com/Wisheez/Resonance/releases";
    const string Version = "3.10.2";
    const string Name = "Resonance-3.10.2-win-x64.zip";

    static void Assert(bool ok, string message)
    {
        if (!ok) throw new InvalidOperationException(message);
        passed++;
    }
    static void Reject(Action candidate, string name)
    {
        try { candidate(); }
        catch (InvalidDataException) { passed++; return; }
        catch (ArgumentException) { passed++; return; }
        catch (InvalidOperationException) { passed++; return; }
        throw new Exception("Unexpected acceptance of " + name);
    }
    static string Digest(byte[] bytes)
    {
        using (var h = SHA256.Create())
            return BitConverter.ToString(h.ComputeHash(bytes)).Replace("-","").ToLowerInvariant();
    }
    static object Asset(string file, byte[] bytes, int id)
    {
        return new {
            name = file, size = bytes.Length, id = id, state = "uploaded",
            digest = "sha256:" + Digest(bytes), url = Root + "/assets/" + id,
            browser_download_url = Web + "/download/v" + Version + "/" + file
        };
    }
    static string Metadata(params object[] assets)
    {
        return new JavaScriptSerializer().Serialize(new {
            url = Root + "/15", id = 15, assets_url = Root + "/15/assets",
            tag_name = "v" + Version, html_url = Web + "/tag/v" + Version,
            body = "## <b>Title</b>\u202E\n<!-- resonance-release "+new string('a',40)+" "+new string('0',64)+" -->", draft = false, prerelease = false, assets = assets
        });
    }
    static void Copy(byte[] bytes,ReleaseInfo info)
    {
        using(var src = new MemoryStream(bytes))
        using(var dst = new MemoryStream()) {
            ReleaseClient.VerifyAndCopy(src,dst,info,null,CancellationToken.None).GetAwaiter().GetResult();
            Assert(dst.Length == bytes.Length && Digest(dst.ToArray()) == info.Sha256,"copy bytes");
        }
    }
    static void Staging(byte[] bytes, ReleaseInfo info)
    {
        var dir=Path.Combine(Path.GetTempPath(), "resonance-release-test-"+Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(dir);
        string dest=Path.Combine(dir,"fixture.bin");
        try {
            using(var src=new MemoryStream(new byte[]{80,75,3,4}))
                Reject(()=>ReleaseClient.SaveVerifiedAsync(src,info,dest,null,CancellationToken.None).GetAwaiter().GetResult(),"failed output");
            Assert(Directory.GetFiles(dir).Length==0,"failed transfer left a partial file");
            using(var src=new MemoryStream(bytes)) {
                try {
                    ReleaseClient.SaveVerifiedAsync(src,info,dest,null,new CancellationToken(true)).GetAwaiter().GetResult();
                    throw new Exception("Ignored cancellation during save");
                } catch(OperationCanceledException) { passed++; }
            }
            Assert(Directory.GetFiles(dir).Length==0,"cancelled transfer left a partial file");
            using(var src=new MemoryStream(bytes))
                ReleaseClient.SaveVerifiedAsync(src,info,dest,null,CancellationToken.None).GetAwaiter().GetResult();
            Assert(Digest(File.ReadAllBytes(dest))==info.Sha256,"verified file differs from the stream");
            File.WriteAllText(dest,"preserve");
            using(var src=new MemoryStream(bytes)) {
                try {
                    ReleaseClient.SaveVerifiedAsync(src,info,dest,null,CancellationToken.None).GetAwaiter().GetResult();
                    throw new Exception("Overwrote destination");
                } catch(IOException) { passed++; }
            }
            Assert(File.ReadAllText(dest)=="preserve" && Directory.GetFiles(dir).Length==1,"existing destination changed");
        } finally {
            if(File.Exists(dest)) File.Delete(dest);
            Directory.Delete(dir);
        }
    }
    public static int Check()
    {
        var bytes = new byte[170000];
        bytes[0]=80; bytes[1]=75; bytes[2]=3; bytes[3]=4;
        var digest=Digest(bytes);
        var line=Encoding.ASCII.GetBytes(digest+"  "+Name+"\r\n");
        var zip=Asset(Name,bytes,101);
        var sum=Asset(Name+".sha256",line,102);
        string json=Metadata(zip,sum);
        var manifest=ReleaseClient.Parse(json);
        var info=manifest.Release;
        Assert(info.Version==Version && info.Size==bytes.Length && info.Sha256==digest,"release fields");
        Assert(!info.Notes.Contains("<") && !info.Notes.Contains("\u202e"),"notes must be inert text");
        Assert(!info.Notes.Contains("resonance-release") && !info.Notes.Contains("## ") && info.Notes.Contains("Title"),"hide CI markers and heading syntax");
        ReleaseClient.VerifyChecksum(manifest,line);
        Copy(bytes,info);
        Staging(bytes,info);

        foreach(string s in new[]{"3.1","3.1.1-beta","3.1.1+ci","03.1.1","3.1.1.1","3.65535.0","3.-1.2","3.2.1\\n","3.2.1%2f","3.2.1/.."})
            Reject(()=>ReleaseClient.Parse(json.Replace(Version,s)),s);
        foreach(string key in new[]{"draft","prerelease"}) {
            Reject(()=>ReleaseClient.Parse(json.Replace("\""+key+"\":false","\""+key+"\":true")),key);
            Reject(()=>ReleaseClient.Parse(json.Replace("\""+key+"\":false","\""+key+"\":\"false\"")),key+" type");
        }
        Reject(()=>ReleaseClient.Parse("<html></html>"),"markup");
        Reject(()=>ReleaseClient.Parse(json.Replace(Root,Root+"-fork")),"repository");
        Reject(()=>ReleaseClient.Parse(json.Replace(Web,Web+"2")),"repository URL");
        Reject(()=>ReleaseClient.Parse(json.Replace("/download/","/other/")),"asset URL");
        Reject(()=>ReleaseClient.Parse(json.Replace("/tag/v","/tag/V")),"tag URL");
        Reject(()=>ReleaseClient.Parse(json.Replace("https://","http://")),"plaintext");
        Reject(()=>ReleaseClient.Parse(json.Replace("uploaded","new")),"draft asset");
        Reject(()=>ReleaseClient.Parse(json.Replace("sha256:","sha1:")),"digest algorithm");
        Reject(()=>ReleaseClient.Parse(json.Replace("\"size\":170000","\"size\":999999999")),"size");
        Reject(()=>ReleaseClient.Parse(Metadata(sum)),"missing zip");
        Reject(()=>ReleaseClient.Parse(Metadata(zip)),"missing checksum");
        Reject(()=>ReleaseClient.Parse(Metadata(zip,sum,sum)),"duplicate checksum");
        Reject(()=>ReleaseClient.Parse(Metadata(zip,zip,sum)),"duplicate zip");
        Reject(()=>ReleaseClient.Parse(Metadata(zip,sum,Asset(Name.ToUpperInvariant(),bytes,103))),"case collision");

        const string url="https://release-assets.githubusercontent.com/github-production-release-asset/1518013087/356f319d-4e44-4d08-bcd7-531adf4e37cb?signed=example";
        Assert(ReleaseClient.AllowedRedirect(new Uri(url)),"official CDN");
        foreach(var s in new[]{url.Replace("https:","http:"),url.Replace(".com/",".com.other.invalid/"),
            url.Replace("https://","https://user@"),url.Replace("1518013087","999"),url.Replace(".com/",".com:9443/"),
            url.Replace("/356f","/folder/../356f"),url.Replace("/356f","/%2e%2e/356f"),url+"#extra",url.Split('?')[0]})
            Assert(!ReleaseClient.AllowedRedirect(new Uri(s)),"unexpected CDN redirect");
        Assert(!ReleaseClient.AllowedRedirect(new Uri("/path", UriKind.Relative)),"relative redirect");

        var altered=(byte[])line.Clone();
        altered[0]^=1;
        Reject(()=>ReleaseClient.VerifyChecksum(manifest,altered),"checksum transport");
        foreach(var wrong in new[]{new string('0',64)+"  "+Name,digest+"  "+Name+".other",digest+"  "+Name+"\nMORE"}) {
            var fake=Encoding.ASCII.GetBytes(wrong);
            var m=ReleaseClient.Parse(Metadata(zip,Asset(Name+".sha256",fake,102)));
            Reject(()=>ReleaseClient.VerifyChecksum(m,fake),"checksum content");
        }
        bytes[999]^=1;
        Reject(()=>Copy(bytes,info),"modified package");
        Reject(()=>Copy(new byte[]{80,75,3,4},info),"truncated package");
        Reject(()=>Copy(new byte[]{60,33,68,79,67},info),"HTML payload");
        var large=new byte[bytes.Length+1];
        Buffer.BlockCopy(bytes,0,large,0,bytes.Length);
        Reject(()=>Copy(large,info),"oversized package");
        using(var cancel=new CancellationTokenSource()) {
            cancel.Cancel();
            try {
                ReleaseClient.LatestAsync(cancel.Token).GetAwaiter().GetResult();
                throw new Exception("Ignored cancellation");
            } catch(OperationCanceledException) { passed++; }
        }
        return passed;
    }
}
'@
Add-Type -TypeDefinition ($source + [Environment]::NewLine + $checks) -Language CSharp -ReferencedAssemblies @(
    'System.dll','System.Core.dll','System.Web.Extensions.dll','System.Net.Http.dll')
$count=[ReleaseClientChecks]::Check()
Write-Output "PASS $count offline release client checks"
