using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.IO.Pipes;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using System.Xml;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: AssemblyTitle("Resonance")]
[assembly: AssemblyProduct("Resonance")]
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8")]

internal static class Program
{
    internal static readonly string Version = Assembly.GetExecutingAssembly().GetName().Version.ToString(3);
    internal static readonly string Title = "Resonance " + Version;
    internal static bool Smoke;
    internal static string Restart;
    internal static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    internal static readonly Encoding Utf8 = new UTF8Encoding(false);
    private static readonly SecurityIdentifier User = WindowsIdentity.GetCurrent().User;
    private static readonly string Id = "DuoDesk." + User.Value + "." + Process.GetCurrentProcess().SessionId;

    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(uint processId);
    [DllImport("kernel32.dll")] static extern bool GetNamedPipeServerProcessId(IntPtr pipe, out uint processId);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] static extern int SetCurrentProcessExplicitAppUserModelID(string id);

    [STAThread]
    static void Main(string[] args)
    {
        SetProcessDpiAwarenessContext(new IntPtr(-4)); // Per-monitor v2
        System.Net.ServicePointManager.SecurityProtocol = System.Net.SecurityProtocolType.SystemDefault;
        SetCurrentProcessExplicitAppUserModelID("Resonance.Desktop");
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            // The desktop smoke test must neither activate an existing window nor
            // touch its database. Its profile is generated under this build's .qa.
            if (args.Length == 1 && args[0] == "--smoke-test")
            {
                Smoke = true;
                var dir = new DirectoryInfo(Environment.GetEnvironmentVariable("LOCALAPPDATA") ?? "");
                var store = UpdateStore.ForHost(Root, Version);
                Guid testId;
                if (dir.Parent == null || !dir.Exists ||
                    !String.Equals(dir.Parent.FullName, Path.Combine(store == null ? Root : store.Root, ".qa"), StringComparison.OrdinalIgnoreCase) ||
                    !dir.Name.StartsWith("desktop-", StringComparison.Ordinal) ||
                    !Guid.TryParseExact(dir.Name.Substring(8), "N", out testId) ||
                    !String.Equals(Environment.GetEnvironmentVariable("WEBVIEW2_USER_DATA_FOLDER"),
                        Path.Combine(dir.FullName, "browser"), StringComparison.OrdinalIgnoreCase))
                {
                    Environment.ExitCode = 2;
                    return;
                }
                using (var test = new DeskForm("", "")) Application.Run(test);
                return;
            }
            string folder = args.Length >= 1 && Directory.Exists(args[0]) ? Path.GetFullPath(args[0]) : "";
            string draft = args.Length >= 2 ? args[1] : "";
            bool first;
            using (var mutex = new Mutex(true, @"Local\" + Id, out first))
            {
                if (!first)
                {
                    using (var client = new NamedPipeClientStream(".", Id, PipeDirection.Out,
                        PipeOptions.None, TokenImpersonationLevel.Identification))
                    {
                        client.Connect(5000);
                        uint pid;
                        if (GetNamedPipeServerProcessId(client.SafePipeHandle.DangerousGetHandle(), out pid))
                            AllowSetForegroundWindow(pid);
                        using (var output = new StreamWriter(client, Utf8))
                            output.WriteLine(new JavaScriptSerializer().Serialize(new string[] { folder, draft }));
                    }
                    return;
                }
                using (var window = new DeskForm(folder, draft))
                {
                    window.Shown += delegate {
                        new Thread(() => Listen(window)) { IsBackground = true }.Start();
                    };
                    Application.Run(window);
                }
                mutex.ReleaseMutex();
            }
            if (Restart != null)
                Process.Start(new ProcessStartInfo(Restart) { WorkingDirectory = Path.GetDirectoryName(Restart), UseShellExecute = false });
        }
        catch (Exception ex) { MessageBox.Show(ex.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error); }
    }

    // A second launch can raise the window and optionally offer a folder. This
    // pipe accepts neither commands nor arbitrary engine messages.
    static void Listen(DeskForm window)
    {
        var acl = new PipeSecurity();
        acl.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null),
            PipeAccessRights.FullControl, AccessControlType.Deny));
        acl.AddAccessRule(new PipeAccessRule(User, PipeAccessRights.FullControl, AccessControlType.Allow));
        while (!window.IsDisposed)
        {
            try
            {
                using (var server = new NamedPipeServerStream(Id, PipeDirection.In, 1,
                    PipeTransmissionMode.Byte, PipeOptions.None, 4096, 4096, acl))
                {
                    server.WaitForConnection();
                    using (var reader = new StreamReader(server, Utf8))
                    {
                        string request = reader.ReadLine();
                        if (String.IsNullOrEmpty(request) || request.Length > 262144) continue;
                        string[] values = new JavaScriptSerializer().Deserialize<string[]>(request);
                        if (values != null && values.Length == 2)
                            window.BeginInvoke(new Action(() => window.ActivateDesk(values[0], values[1])));
                    }
                }
            }
            catch (IOException) { Thread.Sleep(100); }
            catch (ArgumentException) { }
            catch (InvalidOperationException) { if (window.IsDisposed) return; }
            catch (UnauthorizedAccessException) { return; }
        }
    }
}

// Keep request and file validation independent of the modal UI.
internal static class DesktopBridge
{
    const int MaxWordBytes = 16 * 1024 * 1024;
    internal const int MaxMessageChars = 32 * 1024 * 1024;

    public static Dictionary<string, object> Request(string raw)
    {
        if (String.IsNullOrEmpty(raw) || raw.Length > MaxMessageChars)
            throw new InvalidDataException("请求内容为空或过大。");
        var parser = new JavaScriptSerializer { MaxJsonLength = MaxMessageChars };
        var request = parser.Deserialize<Dictionary<string, object>>(raw);
        object kind;
        if (request == null || !request.TryGetValue("type", out kind) || !(kind is string))
            throw new InvalidDataException("缺少请求类型。");
        return request;
    }

    internal static string LocalPath(string path)
    {
        if (String.IsNullOrEmpty(path) || path.Length < 3 || path[1] != ':' ||
            (path[2] != '\\' && path[2] != '/') || path.IndexOf(':', 2) >= 0)
            throw new ArgumentException("请选择本机磁盘上的文件。");
        string full = Path.GetFullPath(path);
        if (new DriveInfo(Path.GetPathRoot(full)).DriveType == DriveType.Network)
            throw new ArgumentException("请选择本机磁盘上的文件。");
        return full;
    }

    public static string ClientName(string client)
    {
        if(client=="codex" || client=="agy" || client=="claude") return client+".exe";
        throw new ArgumentException("不支持这个成员。");
    }

    public static string ClientPath(string client, string path)
    {
        string name = ClientName(client);
        string full = LocalPath(path);
        if (!String.Equals(Path.GetFileName(full), name, StringComparison.OrdinalIgnoreCase) ||
            !File.Exists(full) || (File.GetAttributes(full) & FileAttributes.ReparsePoint) != 0)
            throw new ArgumentException("请选择本机受信任的 " + name + " 文件。");
        return full;
    }

    public static string[] SelectedFiles(string[] paths)
    {
        if (paths.Length > 8) throw new ArgumentException("每次最多选择 8 个文件。");
        var selected = new string[paths.Length];
        for (int i = 0; i < paths.Length; i++)
        {
            selected[i] = LocalPath(paths[i]);
            if (!File.Exists(selected[i])) throw new ArgumentException("请选择已有的文件。");
        }
        // The engine enforces project containment and supported formats.
        return selected;
    }

    public static void CheckExtension(string path, string extension)
    {
        if (path.IndexOf(':', Path.GetPathRoot(path).Length) >= 0 ||
            !String.Equals(Path.GetExtension(path), extension, StringComparison.OrdinalIgnoreCase))
            throw new ArgumentException("请使用 " + extension + " 扩展名。");
    }

    public static byte[] DecodeWord(string base64)
    {
        if (String.IsNullOrEmpty(base64) || base64.Length > ((MaxWordBytes + 2) / 3) * 4)
            throw new InvalidDataException("Word 文件为空或超过 16 MB。");
        byte[] bytes = Convert.FromBase64String(base64);
        if (bytes.Length > MaxWordBytes || bytes.Length < 4 ||
            bytes[0] != 'P' || bytes[1] != 'K' || bytes[2] != 3 || bytes[3] != 4)
            throw new InvalidDataException("无效的 Word 文件。");

        using (var zip = new ZipArchive(new MemoryStream(bytes, false), ZipArchiveMode.Read))
        {
            var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var entry in zip.Entries)
                if (!names.Add(entry.FullName) || entry.FullName.EndsWith(".bin", StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException("Word 文件中包含重复或不支持的内容。");
            var types = zip.GetEntry("[Content_Types].xml");
            var rels = zip.GetEntry("_rels/.rels");
            var doc = zip.GetEntry("word/document.xml");
            if (types == null || rels == null || rels.Length == 0 || doc == null)
                throw new InvalidDataException("Word 文件缺少必要内容。");
            var settings = new XmlReaderSettings {
                DtdProcessing = DtdProcessing.Prohibit, XmlResolver = null,
                CloseInput = true, MaxCharactersInDocument = 32 * 1024 * 1024
            };
            bool word = false, linked = false;
            using (var reader = XmlReader.Create(types.Open(), settings))
                while (reader.Read())
                    if (reader.IsStartElement("Override", "http://schemas.openxmlformats.org/package/2006/content-types") &&
                        reader.GetAttribute("PartName") == "/word/document.xml" &&
                        reader.GetAttribute("ContentType") == "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml")
                        word = true;
            foreach (var entry in zip.Entries)
            {
                if (!entry.FullName.EndsWith(".rels", StringComparison.OrdinalIgnoreCase)) continue;
                using (var reader = XmlReader.Create(entry.Open(), settings))
                {
                    while (reader.Read())
                    {
                        if (!reader.IsStartElement("Relationship", "http://schemas.openxmlformats.org/package/2006/relationships")) continue;
                        if (reader.GetAttribute("TargetMode") == "External")
                            throw new InvalidDataException("导出的记录不应包含外部资源。");
                        if (entry == rels && reader.GetAttribute("Target") == "word/document.xml" &&
                            reader.GetAttribute("Type") == "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument")
                            linked = true;
                    }
                }
            }
            using (var reader = XmlReader.Create(doc.Open(), settings))
            {
                reader.MoveToContent();
                if (!word || !linked || !reader.IsStartElement("document", "http://schemas.openxmlformats.org/wordprocessingml/2006/main"))
                    throw new InvalidDataException("无法识别 Word 正文。");
                while (reader.Read()) { } // Reject malformed XML before showing the save dialog.
            }
        }
        return bytes;
    }
}

internal sealed class DeskForm : Form
{
    const string Origin = "https://duo.local/";
    static readonly string Home = Origin + "index.html?v=" + Program.Version;
    readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill };
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = DesktopBridge.MaxMessageChars };
    readonly SemaphoreSlim writes = new SemaphoreSlim(1, 1);
    readonly ChildJob job = new ChildJob();
    readonly UpdateController updates;
    Process engine;
    StreamWriter input;
    string pending, pendingDraft;
    bool ready, busy, failed, quitting, picking;

    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr handle);
    [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr window, int attribute,
        ref int value, int bytes);

    // Keep the native buttons, resizing, high contrast and system frame.
    // A theme update is cosmetic; a failed DWM call must never stop the engine.
    void ColorFrame(bool dark)
    {
        if (!IsHandleCreated || SystemInformation.HighContrast) return;
        try
        {
            const int immersiveDark = 20, captionColor = 35, textColor = 36, systemDefault = -1;
            int flag = dark ? 1 : 0;
            int color = dark ? ColorTranslator.ToWin32(Color.FromArgb(29, 30, 32)) : systemDefault;
            int ink = dark ? ColorTranslator.ToWin32(Color.FromArgb(240, 241, 242)) : systemDefault;
            if (DwmSetWindowAttribute(Handle, immersiveDark, ref flag, sizeof(int)) == 0 &&
                DwmSetWindowAttribute(Handle, captionColor, ref color, sizeof(int)) == 0)
                DwmSetWindowAttribute(Handle, textColor, ref ink, sizeof(int));
        }
        catch (DllNotFoundException) { }
        catch (EntryPointNotFoundException) { }
    }

    internal DeskForm(string folder, string draft)
    {
        updates = new UpdateController(Post, () => busy || picking || quitting || failed, path => {
            if (busy || quitting || picking) return;
            Program.Restart = path;
            Close();
        });
        Text = Program.Title;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        pending = folder;
        pendingDraft = draft;
        AutoScaleMode = AutoScaleMode.None;
        StartPosition = FormStartPosition.Manual;
        BackColor = Color.White;
        Rectangle screen = Screen.FromPoint(Cursor.Position).WorkingArea;
        double scale = DeviceDpi / 96.0;
        MinimumSize = SizeFromClientSize(new Size((int)(850 * scale), (int)(620 * scale)));
        Size ideal = SizeFromClientSize(new Size((int)(1280 * scale), (int)(840 * scale)));
        Size = new Size(Math.Min(ideal.Width, screen.Width - 24), Math.Min(ideal.Height, screen.Height - 24));
        Location = new Point(screen.X + (screen.Width - Width) / 2, screen.Y + (screen.Height - Height) / 2);
        if (Width > screen.Width || Height > screen.Height) WindowState = FormWindowState.Maximized;
        Controls.Add(view);
        Shown += Init;
    }

    internal void ActivateDesk(string path, string draft = "")
    {
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
        SetForegroundWindow(Handle);
        if (!String.IsNullOrWhiteSpace(path) && Directory.Exists(path) && Path.IsPathRooted(path))
        {
            if (ready) Post(new { type = "folder", path = path, draft = draft });
            else { pending = path; pendingDraft = draft; }
        }
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        if (busy && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            WindowState = FormWindowState.Minimized;
        }
        else quitting = true;
        base.OnFormClosing(e);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            quitting = true;
            updates.Dispose();
            job.Dispose();
            if (engine != null) engine.Dispose();
        }
        base.Dispose(disposing);
    }

    async void Init(object sender, EventArgs e)
    {
        try
        {
            string pages = Path.Combine(Program.Root, "public");
            if (!File.Exists(Path.Combine(pages, "index.html"))) throw new FileNotFoundException("找不到 public\\index.html");
            string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "DuoDesk", "WebView");
            var env = await CoreWebView2Environment.CreateAsync(null, profile);
            if (quitting) return;
            await view.EnsureCoreWebView2Async(env);
            if (quitting) return;
            var core = view.CoreWebView2;
            var settings = core.Settings;
            settings.AreDevToolsEnabled = false;
            settings.AreDefaultContextMenusEnabled = false;
            settings.AreBrowserAcceleratorKeysEnabled = false;
            settings.AreHostObjectsAllowed = false;
            settings.IsStatusBarEnabled = false;
            settings.IsPasswordAutosaveEnabled = false;
            settings.IsGeneralAutofillEnabled = false;
            view.AllowExternalDrop = false;
            core.SetVirtualHostNameToFolderMapping("duo.local", pages, CoreWebView2HostResourceAccessKind.Deny);
            core.NavigationStarting += (s, a) => { a.Cancel = a.Uri != Home; };
            core.FrameNavigationStarting += (s, a) => { a.Cancel = true; };
            core.NewWindowRequested += (s, a) => { a.Handled = true; };
            core.DownloadStarting += (s, a) => { a.Cancel = true; };
            core.PermissionRequested += (s, a) => { a.State = CoreWebView2PermissionState.Deny; };
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += (s, a) => {
                if (!a.Request.Uri.StartsWith(Origin, StringComparison.Ordinal))
                    a.Response = env.CreateWebResourceResponse(null, 403, "Forbidden", "");
            };
            core.WebMessageReceived += FromPage;
            core.NavigationCompleted += (s, a) => {
                if (!a.IsSuccess && !ready && !quitting)
                    MessageBox.Show(this, "无法加载 Resonance 页面。" + a.WebErrorStatus, Program.Title);
            };
            core.Navigate(Home);
        }
        catch (Exception ex)
        {
            if (quitting) return;
            MessageBox.Show(this, "无法启动界面，请检查 Microsoft Edge WebView2 运行时。\n" + ex.Message, Program.Title);
            Close();
        }
    }

    void Post(object data)
    {
        if (ready && !quitting) view.CoreWebView2.PostWebMessageAsJson(json.Serialize(data));
    }

    void Fail(string message)
    {
        if (failed || quitting) return;
        failed = true;
        busy = false;
        job.Dispose();
        Post(new { type = "fatal", message = message });
        ActivateDesk(null);
    }

    async void FromPage(object sender, CoreWebView2WebMessageReceivedEventArgs args)
    {
        if (args.Source != Home || failed || quitting) return;
        try
        {
            string raw = args.WebMessageAsJson;
            Dictionary<string, object> msg;
            try { msg = DesktopBridge.Request(raw); }
            catch (Exception ex)
            {
                Post(new { type = "error", message = "无法处理本次操作。\n" + ex.Message });
                return;
            }
            string kind = msg["type"] as string;
            if (kind == "appearance")
            {
                object dark;
                if (ready && msg.TryGetValue("dark", out dark) && dark is bool)
                    ColorFrame((bool)dark);
                return;
            }
            if (kind != null && kind.StartsWith("update.",StringComparison.Ordinal)) {
                if (ready && !quitting) updates.Handle(kind,msg);
                return;
            }
            if (kind == "pickClient" || kind == "resetClient")
            {
                object key;
                if (!ready || busy || picking || !msg.TryGetValue("client", out key))
                {
                    Post(new {type="clientPicker", message="请先结束当前操作。"});
                    return;
                }
                picking=true;
                BeginInvoke(new Action(()=>ChooseClient(key as string,kind=="resetClient")));
                return;
            }
            if (kind == "pickFolder" || kind == "pickFiles" || kind == "export" || kind == "exportWord")
            {
                if (!picking)
                {
                    picking = true;
                    object value;
                    msg.TryGetValue(kind == "pickFiles" ? "path" : kind == "exportWord" ? "base64" : "text", out value);
                    // Let WebView2 finish its callback before starting a modal message loop.
                    if (kind == "pickFolder") BeginInvoke(new Action(PickFolder));
                    else if (kind == "pickFiles") BeginInvoke(new Action(() => PickFiles(value as string)));
                    else BeginInvoke(new Action(() => Export(value as string, kind == "exportWord")));
                }
                return;
            }
            if (kind == "ready")
            {
                ready = true;
                Post(new { type = "appearance.request" });
                if (engine == null) StartEngine();
            }
            if (!ready || input == null) return;
            await writes.WaitAsync();
            try { await input.WriteLineAsync(raw.Replace("\r", "").Replace("\n", "")); }
            finally { writes.Release(); }
            if (kind == "ready" && !String.IsNullOrEmpty(pending))
            {
                Post(new { type = "folder", path = pending, draft = pendingDraft });
                pending = null;
                pendingDraft = null;
            }
        }
        catch (Exception ex) { Fail("无法连接本机协作进程。请重新打开程序。\n" + ex.Message); }
    }

    // The page can request the native picker for a known client, never a command or a path.
    void ChooseClient(string client, bool reset)
    {
        string message = "";
        try
        {
            string name = DesktopBridge.ClientName(client);
            if (busy || quitting) return;
            string full = "";
            if(!reset)
            {
                using (var dlg = new OpenFileDialog {
                    RestoreDirectory=true, Multiselect=false, CheckFileExists=true,
                    Title="选择已安装的 " + name, Filter=name+"|"+name
                })
                {
                    if(dlg.ShowDialog(this)!=DialogResult.OK)return;
                    full=DesktopBridge.ClientPath(client,dlg.FileName);
                }
            }
            string question = reset ? "恢复 " + name + " 自动检测？" :
                "只应选择官方客户端。今后调用该成员时，将运行以下程序并向其提供选定的讨论内容。\n\n"+full+"\n\n设为本机默认路径？";
            if (MessageBox.Show(this,question,"成员程序设置",MessageBoxButtons.YesNo,
                 MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes || busy || quitting) return;
            var dir=Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA"),"DuoDesk");
            Directory.CreateDirectory(dir);
            var config=Path.Combine(dir,"clients.json");
            var values=new Dictionary<string,string>();
            if(File.Exists(config)){
                if(new FileInfo(config).Length>65536 || (File.GetAttributes(config)&FileAttributes.ReparsePoint)!=0)
                    throw new InvalidDataException("客户端路径配置无效。");
                values=json.Deserialize<Dictionary<string,string>>(File.ReadAllText(config,Program.Utf8));
                if(values==null)throw new InvalidDataException("无法解析客户端路径配置。");
            }
            if(reset)values.Remove(client);else values[client]=full;
            var temp=Path.Combine(dir,"clients-"+Guid.NewGuid().ToString("N")+".tmp");
            try{
                File.WriteAllText(temp,json.Serialize(values),Program.Utf8);
                if(File.Exists(config))File.Replace(temp,config,null);else File.Move(temp,config);
            }finally{if(File.Exists(temp))File.Delete(temp);}
            message=reset?"已恢复自动检测。":"已保存客户端路径。";
        }
        catch(Exception ex){message="未变更客户端路径。"+ex.Message;}
        finally {picking=false;Post(new {type="clientPicker",message=message});}
    }

    void PickFolder()
    {
        string selected = "";
        try { selected = FolderDialog.Choose(Handle); }
        catch (Exception ex) { MessageBox.Show(this, "打开文件夹选择器失败。\n" + ex.Message, Program.Title); }
        finally { picking = false; }
        Post(new { type = "folder", path = selected, draft = "" });
    }

    void PickFiles(string folder)
    {
        string[] paths = new string[0];
        try
        {
            string project = DesktopBridge.LocalPath(folder);
            if (!Directory.Exists(project)) throw new DirectoryNotFoundException("请先选择有效的项目文件夹。");
            using (var dialog = new OpenFileDialog {
                Title = "选择项目内的文件（最多 8 个）", InitialDirectory = project,
                Multiselect = true, RestoreDirectory = true, CheckFileExists = true, CheckPathExists = true,
                Filter = "项目资料|*.txt;*.md;*.markdown;*.csv;*.tsv;*.json;*.jsonl;*.yaml;*.yml;*.xml;*.log;*.tex;*.bib;*.rst;*.toml;*.sql;*.las;*.rtf;" +
                    "*.pdf;*.doc;*.docx;*.xls;*.xlsx;*.ppt;*.pptx;*.png;*.jpg;*.jpeg;*.gif;*.webp;*.bmp;*.tif;*.tiff;*.svg|所有文件 (*.*)|*.*"
            })
            {
                if (dialog.ShowDialog(this) == DialogResult.OK)
                    paths = DesktopBridge.SelectedFiles(dialog.FileNames);
            }
        }
        catch (Exception ex) { MessageBox.Show(this, "无法选择文件。\n" + ex.Message, Program.Title); }
        finally { picking = false; }
        Post(new { type = "pickedFiles", paths = paths });
    }

    void Export(string content, bool word)
    {
        string saved = "";
        try
        {
            if (content == null) throw new ArgumentException("缺少导出内容。");
            byte[] bytes = word ? DesktopBridge.DecodeWord(content) : null;
            string ext = word ? "docx" : "md";
            using (var dialog = new SaveFileDialog {
                Title = "导出协作记录", Filter = word ? "Word 文档 (*.docx)|*.docx" : "Markdown 文档 (*.md)|*.md",
                DefaultExt = ext, AddExtension = true, RestoreDirectory = true, OverwritePrompt = true,
                FileName = "协作记录-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + "." + ext
            })
            {
                if (dialog.ShowDialog(this) == DialogResult.OK)
                {
                    DesktopBridge.CheckExtension(dialog.FileName, "." + ext);
                    if (word) File.WriteAllBytes(dialog.FileName, bytes);
                    else File.WriteAllText(dialog.FileName, content, new UTF8Encoding(true));
                    saved = dialog.FileName;
                }
            }
        }
        catch (Exception ex) { MessageBox.Show(this, "无法保存记录。\n" + ex.Message, Program.Title); }
        finally { picking = false; }
        Post(new { type = "saved", path = saved });
    }

    void StartEngine()
    {
        string node = Path.Combine(Program.Root, "runtime", "node.exe");
        if (!File.Exists(node)) throw new FileNotFoundException("未找到随附的 Node.js，请完整解压发布包或重新构建。");
        if (!File.Exists(Path.Combine(Program.Root, "engine.mjs"))) throw new FileNotFoundException("找不到 engine.mjs");
        var info = new ProcessStartInfo(node, "--no-warnings engine.mjs") {
            WorkingDirectory = Program.Root, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
            StandardOutputEncoding = Program.Utf8, StandardErrorEncoding = Program.Utf8
        };
        info.EnvironmentVariables.Remove("NODE_OPTIONS");
        info.EnvironmentVariables.Remove("NODE_PATH");
        engine = Process.Start(info);
        try { job.Attach(engine); }
        catch { if (!engine.HasExited) engine.Kill(); throw; }
        // Redirect without emitting a UTF-8 BOM to the JSON-lines protocol.
        input = new StreamWriter(engine.StandardInput.BaseStream, Program.Utf8) { AutoFlush = true };
        engine.ErrorDataReceived += delegate { }; // Drain diagnostics; never mirror CLI output to the page.
        engine.BeginErrorReadLine();
        ReadEngine();
    }

    async void ReadEngine()
    {
        try
        {
            while (!quitting)
            {
                string raw = await engine.StandardOutput.ReadLineAsync();
                if (raw == null || quitting) break;
                if (raw.Length == 0) continue;
                if (raw.Length < 1024)
                {
                    var msg = json.Deserialize<Dictionary<string, object>>(raw);
                    object value;
                    if (msg.TryGetValue("type", out value))
                    {
                        if ((string)value == "focus") ActivateDesk(null);
                        if ((string)value == "busy") busy = true.Equals(msg["value"]);
                    }
                }
                view.CoreWebView2.PostWebMessageAsJson(raw);
            }
            Fail("本机协作进程已退出，请关闭后重新打开。");
        }
        catch (Exception ex) { Fail("协作进程通信中断，请重新打开程序。\n" + ex.Message); }
    }
}

// Windows closes the job's only handle if the desktop process crashes.
// This also stops descendant CLI processes that would otherwise keep running.
internal sealed class ChildJob : IDisposable
{
    [StructLayout(LayoutKind.Sequential)]
    struct JobLimits
    {
        public long ProcessTime, JobTime;
        public uint LimitFlags;
        public UIntPtr MinWorkingSet, MaxWorkingSet;
        public uint MaxProcesses;
        public UIntPtr Affinity;
        public uint Priority, Scheduling;
        public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }
    [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr attr, string name);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr h, int info, ref JobLimits limits, int length);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr h, IntPtr process);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    IntPtr handle;
    internal void Attach(Process process)
    {
        handle = CreateJobObject(IntPtr.Zero, null);
        var limits = new JobLimits { LimitFlags = 0x2000 }; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if (handle == IntPtr.Zero || !SetInformationJobObject(handle, 9, ref limits, Marshal.SizeOf(limits))
            || !AssignProcessToJobObject(handle, process.Handle))
            throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    }
    public void Dispose()
    {
        if (handle != IntPtr.Zero) CloseHandle(handle);
        handle = IntPtr.Zero;
    }
}

internal static class FolderDialog
{
    [ComImport, Guid("DC1C5A9C-E88A-4DDE-A5A1-60F82A20AEF7")]
    class FileOpenDialog { }
    [ComImport, Guid("D57C7288-D4AD-4768-BE02-9D969532D960"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IFileOpenDialog
    {
        [PreserveSig] int Show(IntPtr owner);
        void SetFileTypes(); void SetFileTypeIndex(); void GetFileTypeIndex(); void Advise(); void Unadvise();
        void SetOptions(uint flags); void GetOptions(out uint flags);
        void SetDefaultFolder(); void SetFolder(); void GetFolder(); void GetCurrentSelection();
        void SetFileName(); void GetFileName();
        void SetTitle([MarshalAs(UnmanagedType.LPWStr)] string title);
        void SetOkButtonLabel([MarshalAs(UnmanagedType.LPWStr)] string text);
        void SetFileNameLabel();
        void GetResult(out IShellItem result);
    }
    [ComImport, Guid("43826D1E-E718-42EE-BC55-A1E261C37BFE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IShellItem
    {
        void BindToHandler(); void GetParent();
        void GetDisplayName(uint type, [MarshalAs(UnmanagedType.LPWStr)] out string name);
    }
    internal static string Choose(IntPtr owner)
    {
        IFileOpenDialog dialog = (IFileOpenDialog)new FileOpenDialog();
        IShellItem result = null;
        try
        {
            uint flags;
            dialog.GetOptions(out flags);
            // NOCHANGEDIR | PICKFOLDERS | FORCEFILESYSTEM | PATHMUSTEXIST | DONTADDTORECENT
            dialog.SetOptions(flags | 8 | 0x20 | 0x40 | 0x800 | 0x02000000);
            dialog.SetTitle("选择讨论或任务使用的项目文件夹");
            dialog.SetOkButtonLabel("选择文件夹");
            int hr = dialog.Show(owner);
            if (hr == unchecked((int)0x800704C7)) return ""; // User cancelled
            Marshal.ThrowExceptionForHR(hr);
            dialog.GetResult(out result);
            string path;
            result.GetDisplayName(0x80058000, out path);
            return path;
        }
        finally
        {
            if (result != null) Marshal.ReleaseComObject(result);
            Marshal.ReleaseComObject(dialog);
        }
    }
}
