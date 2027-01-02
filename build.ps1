# Windows x64. Compiles the host and restores a private runtime beside it.
[CmdletBinding()]
param([switch]$Offline, [switch]$Package)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
if (-not [Environment]::Is64BitOperatingSystem -or [Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) { throw 'Build on 64-bit Windows.' }
Add-Type -AssemblyName System.IO.Compression.FileSystem
$root=$PSScriptRoot
$version=(Get-Content -LiteralPath (Join-Path $root 'package.json') -Encoding UTF8 -Raw | ConvertFrom-Json).version
if ($version -cnotmatch '\A(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){2}\z' -or
    @($version.Split('.') | Where-Object {[int]$_ -gt 65534}).Count) {throw 'Expected a stable numeric package version.'}
$lock=Get-Content -LiteralPath (Join-Path $root 'package-lock.json') -Encoding UTF8 -Raw | ConvertFrom-Json -AsHashtable
if ($version -cne $lock.version -or $version -cne $lock.packages[''].version) {throw 'Keep package.json and package-lock.json versions in sync.'}
$cache=Join-Path $root '.build'
[void](New-Item -ItemType Directory -Path $cache -Force)
$payload=[System.Collections.Generic.List[string]]::new()

function Get-PinnedArchive([string]$Url,[string]$Sha) {
    $name=([uri]$Url).Segments[-1]
    $dest=Join-Path $cache $name
    if (-not (Test-Path -LiteralPath $dest -PathType Leaf)) {
        if ($Offline) { throw "Missing .build\$name" }
        Write-Host "Downloading $name"
        $temp=Join-Path $cache ([guid]::NewGuid().ToString('N')+'.download')
        Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $temp -TimeoutSec 180
        if ((Get-FileHash -LiteralPath $temp).Hash -ne $Sha) { throw "Digest mismatch for $name" }
        [IO.File]::Move($temp,$dest)
    }
    if ((Get-FileHash -LiteralPath $dest).Hash -ne $Sha) { throw "Invalid cache: $name. Remove this file and rebuild." }
    return [IO.Compression.ZipFile]::OpenRead($dest)
}

function Copy-PayloadEntry($Zip,[string]$Member,[string]$Relative) {
    $e=$Zip.GetEntry($Member)
    if (!$e) {throw "Missing archive entry: $Member"}
    $relative=$Relative.Replace('/','\')
    $dst=[IO.Path]::GetFullPath((Join-Path $root $relative))
    if (!$dst.StartsWith(($root+'\'),[StringComparison]::OrdinalIgnoreCase)) {throw 'Invalid package path'}
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($dst))
    [IO.Compression.ZipFileExtensions]::ExtractToFile($e,$dst,$true)
    $payload.Add($relative)
}

$sdk=Get-PinnedArchive 'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.2365.46/microsoft.web.webview2.1.0.2365.46.nupkg' '1B0146D842344B8462520FB38AD8EFF46E52031C19B955376C227BEC619FAEFD'
try {
    foreach ($dll in 'Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll') {
        Copy-PayloadEntry $sdk "lib/net45/$dll" $dll
    }
    Copy-PayloadEntry $sdk 'runtimes/win-x64/native/WebView2Loader.dll' 'WebView2Loader.dll'
    Copy-PayloadEntry $sdk 'LICENSE.txt' 'runtime\licenses\WebView2-LICENSE.txt'
    Copy-PayloadEntry $sdk 'NOTICE.txt' 'runtime\licenses\WebView2-NOTICE.txt'
} finally { $sdk.Dispose() }

$node=Get-PinnedArchive 'https://nodejs.org/dist/v24.16.0/node-v24.16.0-win-x64.zip' 'EDACA9BD58EC8E92037DAC4E877D52F6B8F430B81C18B57E264B4E2FB111CD56'
try {
    Copy-PayloadEntry $node 'node-v24.16.0-win-x64/node.exe' 'runtime\node.exe'
    Copy-PayloadEntry $node 'node-v24.16.0-win-x64/LICENSE' 'runtime\licenses\Node-LICENSE.txt'
} finally { $node.Dispose() }

$python=Get-PinnedArchive 'https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip' '4ACBED6DD1C744B0376E3B1CF57CE906F9DC9E95E68824584C8099A63025A3C3'
try {
    foreach ($e in $python.Entries) {
        if ($e.Name -and $e.Name -eq $e.FullName) {Copy-PayloadEntry $python $e.FullName ('runtime\python\'+$e.Name)}
    }
} finally { $python.Dispose() }

$wheel=Get-PinnedArchive 'https://files.pythonhosted.org/packages/22/9e/d1dfa9f3fe72390050fff365c34137aab93f9d46771046fdd33ba0281ada/pypdf-7.4.2-py3-none-any.whl' '50C057D2928B337757944AFF50D9DA4F72666381F9F94F3684F490F1380BD3F7'
try {
    foreach ($e in $wheel.Entries) {
        if ($e.Name -and $e.FullName -match '^pypdf(/|-[0-9.]+\.dist-info/)') {
            Copy-PayloadEntry $wheel $e.FullName ('runtime\python\'+$e.FullName)
        }
    }
} finally { $wheel.Dispose() }

& (Join-Path $root 'runtime\python\python.exe') -I -B -c 'import pypdf,ctypes,sys; print(sys.version.split()[0],pypdf.__version__)'
if ($LASTEXITCODE) {throw 'Embedded document runtime check failed.'}
& (Join-Path $root 'runtime\node.exe') --no-warnings -e "require('node:sqlite');console.log(process.version)"
if ($LASTEXITCODE) {throw 'Bundled Node check failed.'}

$csc=Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$encoding=[Text.UTF8Encoding]::new($false)
$stamp=Join-Path $cache 'Version.cs'
[IO.File]::WriteAllText($stamp,('[assembly: System.Reflection.AssemblyVersion("'+$version+'.0")]'),$encoding)
$launcher=Join-Path $cache 'Resonance.exe'
$vault=Join-Path $root 'runtime\ProviderVault.exe'
& $csc /nologo /target:exe /platform:x64 /optimize+ /codepage:65001 /reference:System.Security.dll "/out:$vault" "$root\ProviderVault.cs" $stamp
if ($LASTEXITCODE) {throw 'Failed to compile the Windows key storage bridge.'}
$payload.Add('runtime\ProviderVault.exe')
$options=@('/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001',
    '/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll','/reference:System.Web.Extensions.dll',
    '/reference:System.IO.Compression.dll','/reference:System.Net.Http.dll',
    "/win32icon:$root\public\Resonance.ico")
& $csc @options "/out:$launcher" "$root\Launcher.cs" "$root\UpdateStore.cs" $stamp
if ($LASTEXITCODE) {throw 'Failed to compile the portable launcher.'}
& $csc @options "/reference:$root\Microsoft.Web.WebView2.Core.dll" "/reference:$root\Microsoft.Web.WebView2.WinForms.dll" "/out:$root\Resonance.exe" "$root\Host.cs" "$root\UpdateStore.cs" "$root\UpdateController.cs" "$root\ReleaseClient.cs" $stamp
if ($LASTEXITCODE) {throw 'Failed to compile the Windows host.'}
Write-Host "Built $root\Resonance.exe"
if (!$Package) {return}

# Include only known application assets. Never zip the checkout, profiles, projects, or .qa.
foreach ($f in @('Resonance.exe','LICENSE','README.md','README.en.md','THIRD_PARTY.md',
    'access.mjs','adapters.mjs','catalog.mjs','discussion.mjs','engine.mjs','history-backup.mjs',
    'knowledge.mjs','library.mjs','materials.mjs','modes.mjs','office.mjs','pdf-preview.mjs',
    'parallel.mjs','parallel-files.mjs','parallel-runner.mjs','parallel-review.mjs',
    'providers.mjs','provider-http.mjs','file-store.mjs','file-stage.mjs','file-workspace.mjs',
    'references.mjs','repo.mjs','rooms.mjs','task-team.mjs','workflow.mjs')) { $payload.Add($f) }
foreach ($f in @('agy.svg','app.js','codex.svg','index.html','home.css','library.css','library.js','marked-LICENSE.md',
    'marked.umd.js','modes.css','modes.js','orbit.svg','projects.css','projects.js','research.css','research.js',
    'Resonance.ico','rich.css','rich.js','room.css','room.js','session.js','style.css','updates.css','updates.js',
    'claude.svg','members.js','members.css','teams.js','teams.css','memory.css',
    'providers.js','providers.css','task-team.js','task-team.css','workspace.js','workspace.css','parallel.js','parallel.css')) { $payload.Add("public\$f") }
foreach ($f in 'workbench.png','overview.png','context.png','modes.png','members.png','team.png','permissions.png','memory-preview.png','providers.png','task-team.png','review-invalid.png','workspace.png') { $payload.Add("docs\$f") }
$dist=Join-Path $root 'dist'
[void](New-Item -ItemType Directory -Path $dist -Force)
$file=Join-Path $dist "Resonance-$version-win-x64.zip"
$prefix="Resonance/versions/$version/"
$marker=Join-Path $cache 'Resonance.install'
[IO.File]::WriteAllText($marker,$version,$encoding)
$manifest=Join-Path $cache 'files.sha256'
$lines=[System.Collections.Generic.List[string]]::new()
$tmpZip=Join-Path $cache ([guid]::NewGuid().ToString('N')+'.zip')
$zip=[IO.Compression.ZipFile]::Open($tmpZip,[IO.Compression.ZipArchiveMode]::Create)
try {
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$launcher,'Resonance/Resonance.exe')
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$marker,'Resonance/Resonance.install')
    foreach ($f in ($payload|Sort-Object -Unique)) {
        $item=Get-Item -LiteralPath (Join-Path $root $f)
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw "Unexpected link $f"}
        $rel=$f.Replace('\','/')
        $lines.Add((Get-FileHash -LiteralPath $item.FullName).Hash.ToLowerInvariant()+'  '+$rel)
        [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$item.FullName,($prefix+$rel),[IO.Compression.CompressionLevel]::Optimal)
    }
    [IO.File]::WriteAllLines($manifest,$lines.ToArray(),$encoding)
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip,$manifest,($prefix+'files.sha256'))
} finally { $zip.Dispose() }
[IO.File]::Copy($tmpZip,$file,$true)
$sum=(Get-FileHash -LiteralPath $file).Hash.ToLowerInvariant()
[IO.File]::WriteAllText(($file+'.sha256'),($sum+'  '+[IO.Path]::GetFileName($file)+[Environment]::NewLine),[Text.Encoding]::ASCII)
Write-Output "Packaged $file ($sum)"
