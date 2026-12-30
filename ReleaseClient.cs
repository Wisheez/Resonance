// MIT. Public, anonymous GitHub releases only. No extraction or execution here.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

public sealed class ReleaseInfo
{
    public readonly string Version, Notes, Sha256;
    public readonly long Size;
    internal ReleaseInfo(string version, string notes, string sha256, long size)
    {
        Version = version;
        Notes = notes;
        Sha256 = sha256;
        Size = size;
    }
}

public static class ReleaseClient
{
    const string Api = "https://api.github.com/repos/Wisheez/Resonance/releases";
    const string Web = "https://github.com/Wisheez/Resonance/releases";
    const int MetadataLimit = 512 * 1024;
    const long PackageLimit = 256L * 1024 * 1024;
    const string AssetOrigin = "https://release-assets.githubusercontent.com/github-production-release-asset/1518013087/";
    const string Numeric = @"(0|[1-9][0-9]{0,4})";
    const string TagPattern = @"\Av" + Numeric + @"\." + Numeric + @"\." + Numeric + @"\z";
    const string HexPattern = @"\A[0-9a-f]{64}\z";
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);

    internal sealed class Manifest
    {
        internal ReleaseInfo Release;
        internal long ChecksumSize;
        internal string ChecksumDigest;
    }

    static void Require(bool ok)
    {
        if (!ok) throw new InvalidDataException("GitHub release information or asset verification failed.");
    }

    static string Package(string version) { return "Resonance-" + version + "-win-x64.zip"; }
    static string Source(string version, string name) { return Web + "/download/v" + version + "/" + name; }

    // Never treat release notes, URLs, filenames or API errors as markup or commands.
    static string PlainText(object raw)
    {
        string content = raw as string ?? "";
        // The CI marker is for draft recovery, not part of the user-facing notes.
        content = Regex.Replace(content, @"\s*<!-- resonance-release [0-9a-f]{40} [0-9a-f]{64} -->\s*\z", "");
        content = Regex.Replace(content, @"(?m)^#{1,6} +", "").Replace("**", "");
        content = Regex.Replace(content, @"[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\u202A-\u202E\u2066-\u2069]", "");
        content = content.Replace('<', '＜').Replace('>', '＞').Trim();
        if (content.Length <= 4096) return content;
        return content.Substring(0, Char.IsHighSurrogate(content[4095]) ? 4095 : 4096) + "…";
    }

    static object Field(IDictionary<string,object> map, string key)
    {
        object value;
        if (map == null || !map.TryGetValue(key, out value)) throw new InvalidDataException("Incomplete GitHub metadata.");
        return value;
    }

    static long Integer(object value)
    {
        Require(value is int || value is long);
        long number = Convert.ToInt64(value, CultureInfo.InvariantCulture);
        Require(number > 0);
        return number;
    }

    static string Digest(IDictionary<string,object> asset)
    {
        string d = Field(asset, "digest") as string;
        Require(d != null && d.StartsWith("sha256:", StringComparison.Ordinal) && Regex.IsMatch(d.Substring(7), HexPattern));
        return d.Substring(7);
    }

    internal static Manifest Parse(string json)
    {
        Require(!String.IsNullOrWhiteSpace(json) && json.Length <= MetadataLimit && json.TrimStart().StartsWith("{", StringComparison.Ordinal));
        var parser = new JavaScriptSerializer { MaxJsonLength = MetadataLimit, RecursionLimit = 24 };
        var root = parser.DeserializeObject(json) as IDictionary<string,object>;
        Require(Object.Equals(Field(root,"draft"),false) && Object.Equals(Field(root,"prerelease"),false));
        string tag = Field(root,"tag_name") as string;
        var match = Regex.Match(tag ?? "", TagPattern);
        Require(match.Success);
        for (int n = 1; n <= 3; n++)
            Require(Int32.Parse(match.Groups[n].Value, CultureInfo.InvariantCulture) <= 65534);
        string version = tag.Substring(1);
        string releaseUrl = Api + "/" + Integer(Field(root, "id")).ToString(CultureInfo.InvariantCulture);
        Require(Field(root,"url") as string == releaseUrl &&
                Field(root,"assets_url") as string == releaseUrl + "/assets" &&
                Field(root,"html_url") as string == Web + "/tag/" + tag);
        var assets = Field(root,"assets") as object[];
        Require(assets != null && assets.Length >= 2 && assets.Length <= 100);
        string zipName = Package(version), checksumName = zipName + ".sha256";
        var found = new Dictionary<string,IDictionary<string,object>>(StringComparer.Ordinal);
        var ids = new HashSet<long>();
        foreach (object item in assets)
        {
            var asset = item as IDictionary<string,object>;
            string name = Field(asset, "name") as string;
            Require(!String.IsNullOrEmpty(name));
            if (!String.Equals(name, zipName, StringComparison.OrdinalIgnoreCase) &&
                !String.Equals(name, checksumName, StringComparison.OrdinalIgnoreCase)) continue;
            Require((name == zipName || name == checksumName) && !found.ContainsKey(name));
            long id = Integer(Field(asset,"id"));
            Require(ids.Add(id) && Field(asset,"state") as string == "uploaded" &&
                Field(asset,"url") as string == Api + "/assets/" + id.ToString(CultureInfo.InvariantCulture) &&
                Field(asset,"browser_download_url") as string == Source(version, name));
            found.Add(name,asset);
        }
        Require(found.Count == 2);
        long size = Integer(Field(found[zipName],"size")), checksumSize = Integer(Field(found[checksumName],"size"));
        Require(size >= 22 && size <= PackageLimit && checksumSize >= 66 && checksumSize <= 512);
        object notes;
        root.TryGetValue("body",out notes);
        return new Manifest {
            Release = new ReleaseInfo(version, PlainText(notes), Digest(found[zipName]), size),
            ChecksumDigest = Digest(found[checksumName]), ChecksumSize = checksumSize
        };
    }

    static string Hex(byte[] hash) { return BitConverter.ToString(hash).Replace("-", "").ToLowerInvariant(); }

    internal static void VerifyChecksum(Manifest manifest, byte[] bytes)
    {
        Require(bytes != null && bytes.LongLength == manifest.ChecksumSize);
        using (var sha = SHA256.Create()) Require(Hex(sha.ComputeHash(bytes)) == manifest.ChecksumDigest);
        string line = Utf8.GetString(bytes);
        string expected = manifest.Release.Sha256 + "  " + Package(manifest.Release.Version);
        Require(line == expected || line == expected + "\n" || line == expected + "\r\n");
    }

    internal static bool AllowedRedirect(Uri uri)
    {
        // GitHub signs a temporary URL. Never persist, log or forward its query string.
        if (uri == null || !uri.IsAbsoluteUri || uri.Scheme != Uri.UriSchemeHttps ||
            uri.Host != "release-assets.githubusercontent.com" || !uri.IsDefaultPort ||
            uri.UserInfo != "" || uri.Fragment != "" || uri.Query.Length <= 1 ||
            uri.OriginalString.Length > 8192 || uri.OriginalString.IndexOfAny(new[]{'\\','\r','\n','\t','#'}) >= 0) return false;
        string raw = uri.OriginalString;
        int split = raw.IndexOf('?');
        if (split < 0 || !raw.StartsWith(AssetOrigin, StringComparison.Ordinal)) return false;
        string path = raw.Substring(0,split);
        Guid id;
        return path == uri.GetLeftPart(UriPartial.Path) && Guid.TryParseExact(path.Substring(AssetOrigin.Length), "D", out id) &&
            id != Guid.Empty && path == AssetOrigin + id.ToString("D");
    }

    static HttpClient Connect()
    {
        var handler = new HttpClientHandler {
            AllowAutoRedirect = false, UseCookies = false, UseDefaultCredentials = false,
            PreAuthenticate = false, Credentials = null, AutomaticDecompression = DecompressionMethods.None
        };
        var client = new HttpClient(handler) { Timeout = Timeout.InfiniteTimeSpan, MaxResponseContentBufferSize = MetadataLimit };
        client.DefaultRequestHeaders.UserAgent.ParseAdd("Resonance-Updater");
        return client;
    }

    static async Task<HttpResponseMessage> Get(HttpClient http, Uri url, bool api, CancellationToken token)
    {
        using (var request = new HttpRequestMessage(HttpMethod.Get, url))
        {
            if (api) {
                request.Headers.Add("Accept","application/vnd.github+json");
                request.Headers.Add("X-GitHub-Api-Version","2022-11-28");
            }
            return await http.SendAsync(request,HttpCompletionOption.ResponseHeadersRead,token).ConfigureAwait(false);
        }
    }

    static async Task<HttpResponseMessage> Asset(HttpClient http, string version, bool sum, CancellationToken token)
    {
        string name = Package(version) + (sum ? ".sha256" : "");
        Uri target;
        using (var hop = await Get(http,new Uri(Source(version,name)),false,token).ConfigureAwait(false))
        {
            Require(hop.StatusCode == HttpStatusCode.Found && AllowedRedirect(hop.Headers.Location));
            target = hop.Headers.Location;
        }
        return await Get(http,target,false,token).ConfigureAwait(false);
    }

    static void CheckBody(HttpResponseMessage response, string kind, long expected)
    {
        if (response.StatusCode != HttpStatusCode.OK)
            throw new IOException("GitHub HTTP " + ((int)response.StatusCode).ToString(CultureInfo.InvariantCulture));
        var headers = response.Content.Headers;
        Require(headers.ContentEncoding.Count == 0 && headers.ContentRange == null);
        if (headers.ContentLength.HasValue)
            Require(expected < 0 ? headers.ContentLength.Value <= MetadataLimit : headers.ContentLength.Value == expected);
        string mime = headers.ContentType == null ? "" : headers.ContentType.MediaType.ToLowerInvariant();
        if (kind == "api") Require(mime == "application/json" || mime == "application/vnd.github+json");
        else Require(mime == "application/octet-stream" || mime == (kind == "sum" ? "text/plain" : "application/zip"));
    }

    static async Task<byte[]> ReadSmall(HttpResponseMessage response, bool api, long length, CancellationToken token)
    {
        CheckBody(response, api ? "api" : "sum", length);
        using (token.Register(response.Dispose))
        using (var input = await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
        using (var body = new MemoryStream())
        {
            var buffer = new byte[8192];
            int n;
            while ((n = await input.ReadAsync(buffer,0,buffer.Length,token).ConfigureAwait(false)) != 0) {
                Require(body.Length + n <= (api ? MetadataLimit : length));
                body.Write(buffer,0,n);
            }
            if (!api) Require(body.Length == length);
            return body.ToArray();
        }
    }

    public static async Task<ReleaseInfo> LatestAsync(CancellationToken token)
    {
        using (var limit = CancellationTokenSource.CreateLinkedTokenSource(token))
        using (var http = Connect())
        {
            limit.CancelAfter(TimeSpan.FromSeconds(35));
            var ct = limit.Token;
            try {
                ct.ThrowIfCancellationRequested();
                Manifest parsed;
                using (var response = await Get(http,new Uri(Api + "/latest"),true,ct).ConfigureAwait(false))
                    parsed = Parse(Utf8.GetString(await ReadSmall(response,true,-1,ct).ConfigureAwait(false)));
                using (var response = await Asset(http,parsed.Release.Version,true,ct).ConfigureAwait(false))
                    VerifyChecksum(parsed,await ReadSmall(response,false,parsed.ChecksumSize,ct).ConfigureAwait(false));
                ct.ThrowIfCancellationRequested();
                return parsed.Release;
            } catch (Exception) {
                token.ThrowIfCancellationRequested();
                if (ct.IsCancellationRequested) throw new TimeoutException("GitHub release check timed out.");
                throw new InvalidDataException("无法核验官方发布信息或校验文件，请检查网络后重试。");
            }
        }
    }

    internal static async Task VerifyAndCopy(Stream input, Stream output, ReleaseInfo info,
        IProgress<int> progress, CancellationToken token)
    {
        int percent = 0, read;
        long total = 0;
        byte[] buffer = new byte[65536];
        byte[] signature = { 80, 75, 3, 4 };
        if (progress != null) progress.Report(0);
        using (var hash = SHA256.Create())
        {
            while ((read = await input.ReadAsync(buffer,0,buffer.Length,token).ConfigureAwait(false)) != 0)
            {
                Require(total + read <= info.Size);
                for (int i=0; i<read && total+i<4; i++) Require(buffer[i] == signature[total+i]);
                hash.TransformBlock(buffer,0,read,buffer,0);
                await output.WriteAsync(buffer,0,read,token).ConfigureAwait(false);
                total += read;
                int now = (int)Math.Min(99L, total * 100 / info.Size);
                if (now > percent && progress != null) { percent = now; progress.Report(now); }
            }
            hash.TransformFinalBlock(new byte[0],0,0);
            Require(total == info.Size && Hex(hash.Hash) == info.Sha256);
        }
    }

    // Stage in the destination directory. CreateNew and Move both refuse to overwrite.
    internal static async Task SaveVerifiedAsync(Stream input, ReleaseInfo release, string path,
        IProgress<int> progress, CancellationToken token)
    {
        string temp = Path.Combine(Path.GetDirectoryName(path), Guid.NewGuid().ToString("N") + ".part");
        bool owned = false;
        try {
            using (var file = new FileStream(temp,FileMode.CreateNew,FileAccess.Write,FileShare.None,65536,true))
            {
                owned = true;
                await VerifyAndCopy(input,file,release,progress,token).ConfigureAwait(false);
                file.Flush(true);
            }
            token.ThrowIfCancellationRequested();
            File.Move(temp,path);
            owned = false;
        } finally {
            if (owned) File.Delete(temp);
        }
    }

    public static async Task DownloadAsync(ReleaseInfo release, string destination, IProgress<int> progress, CancellationToken token)
    {
        if (release == null) throw new ArgumentNullException("release");
        token.ThrowIfCancellationRequested();
        Require(Regex.IsMatch("v"+release.Version,TagPattern) && Regex.IsMatch(release.Sha256,HexPattern) &&
            release.Size >= 22 && release.Size <= PackageLimit);
        string path = Path.GetFullPath(destination);
        if (File.Exists(path) || Directory.Exists(path)) throw new IOException("更新目标已存在。");
        using (var limit = CancellationTokenSource.CreateLinkedTokenSource(token))
        using (var http = Connect())
        {
            limit.CancelAfter(TimeSpan.FromMinutes(5));
            var ct = limit.Token;
            try {
                using (var response = await Asset(http,release.Version,false,ct).ConfigureAwait(false))
                {
                    CheckBody(response,"zip",release.Size);
                    using (ct.Register(response.Dispose))
                    using (var stream = await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
                        await SaveVerifiedAsync(stream,release,path,progress,ct).ConfigureAwait(false);
                }
            } catch (Exception) {
                token.ThrowIfCancellationRequested();
                if (ct.IsCancellationRequested) throw new TimeoutException("GitHub package download timed out.");
                throw new InvalidDataException("下载失败或安装包校验未通过，未执行更新。");
            }
        }
        if (progress != null) progress.Report(100);
    }
}
