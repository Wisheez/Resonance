# Offline transitions. Only temporary fixtures under .qa, no child app or network.
$ErrorActionPreference='Stop'
if($PSVersionTable.PSEdition -ne 'Desktop'){
    & powershell.exe -NoProfile -NonInteractive -File $PSCommandPath
    if($LASTEXITCODE){throw 'Version state tests failed'}
    return
}
$root=Split-Path -Parent $PSScriptRoot
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$exe=Join-Path $root 'Resonance.exe'
$assembly=[Reflection.Assembly]::LoadFrom($exe)
$ver=$assembly.GetName().Version.ToString(3)
$old='2.0.0'
$qa=(New-Item -ItemType Directory -Path (Join-Path $root '.qa') -Force).FullName
$folder=Join-Path $qa ('updates-'+[guid]::NewGuid().ToString('N'))
$base=Join-Path $folder "versions\$old"
[void](New-Item -ItemType Directory -Path $base)
$enc=[Text.UTF8Encoding]::new($false)
function Put([string]$p,[string]$v){
    [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($p))
    [IO.File]::WriteAllText($p,$v,$enc)
}
function Reject([scriptblock]$case){
    try{& $case | Out-Null}catch{return}
    throw "Invalid transition was accepted: $case"
}
function Make-Tree([string]$dir,[string]$path){
    [void][IO.Directory]::CreateDirectory($dir)
    Copy-Item -LiteralPath $path -Destination (Join-Path $dir 'Resonance.exe')
    $names=@('Resonance.exe','engine.mjs','public/index.html','public/app.js','public/updates.js','runtime/node.exe','WebView2Loader.dll','workflow.mjs')
    $lines=foreach($name in $names){
        $target=Join-Path $dir $name
        if($name -ne 'Resonance.exe'){Put $target $name}
        (Get-FileHash -LiteralPath $target).Hash.ToLowerInvariant()+'  '+$name
    }
    [IO.File]::WriteAllLines((Join-Path $dir 'files.sha256'),[string[]]$lines,$enc)
}
try {
    $stub=Join-Path $folder 'Fixture.cs'
    Put $stub '[assembly:System.Reflection.AssemblyVersion("2.0.0.0")]public class Fixture{public static void Main(){}}'
    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo "/out:$folder\Old.exe" $stub
    if($LASTEXITCODE){throw 'Could not create version fixture'}
    Make-Tree $base "$folder\Old.exe"
    Put "$folder\Resonance.install" $old
    Copy-Item -LiteralPath "$folder\Old.exe" -Destination "$folder\Resonance.exe"
    $store=[UpdateStore]::new($folder)
    if($store.Read().Active -ne $old -or $store.Read().Policy -ne 'auto'){throw 'Initial policy or version'}
    foreach($bad in 'v3.0.1','3.1','03.1.0','65535.0.0','1.2.3-alpha','../3.1.2','3.0.1.1','V1.2.3'){
        if([UpdateStore]::IsVersion($bad)){throw "Unexpected version $bad"}
    }
    $src=Join-Path $folder 'source'
    Make-Tree "$src\Resonance\versions\$ver" $exe
    Put "$src\Resonance\Resonance.install" $ver
    Put "$src\Resonance\Resonance.exe" 'launcher'
    $zip="$folder\test.zip"
    $arc=[IO.Compression.ZipFile]::Open($zip,[IO.Compression.ZipArchiveMode]::Create)
    try {
        foreach($file in Get-ChildItem -LiteralPath $src -Recurse -File){
            $relative=$file.FullName.Substring($src.Length+1).Replace('\','/')
            [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($arc,$file.FullName,$relative)
        }
    }finally{$arc.Dispose()}
    $hash=[UpdateStore]::HashFile($zip)
    Reject {$store.Stage($zip,$ver,('0'*64))}
    Reject {$store.Stage($zip,$old,$hash)}
    foreach($member in @('../escape','sub/../extra','CON.txt','runtime/missing','engine.mjs','file:stream')){
        $badZip=Join-Path $folder ([guid]::NewGuid().ToString('N')+'.zip')
        Copy-Item -LiteralPath $zip -Destination $badZip
        $arc=[IO.Compression.ZipFile]::Open($badZip,[IO.Compression.ZipArchiveMode]::Update)
        try{[void]$arc.CreateEntry("Resonance/versions/$ver/$member")}finally{$arc.Dispose()}
        Reject {$store.Stage($badZip,$ver,[UpdateStore]::HashFile($badZip))}
    }
    if(Test-Path -LiteralPath ($store.Folder($ver))){throw 'Rejected bundle installed files'}
    try{$fingerprint=$store.Stage($zip,$ver,$hash)}catch{Write-Host $_.Exception.InnerException.StackTrace; throw}
    $previousHash=[UpdateStore]::Verify($base,$old)
    Reject {$store.Queue($ver,$previousHash,$false)}
    $store.Queue($ver,$fingerprint,$false)
    if($store.Read().Active -ne $old -or $store.Begin() -ne $ver){throw 'Failed to stage a trial'}
    if($store.Begin() -ne $old -or $store.Read().Policy -ne 'manual'){throw 'Unacknowledged startup not rolled back'}
    $store.Queue($ver,$fingerprint,$false)
    $file=Join-Path ($store.Folder($ver)) 'engine.mjs'
    Put $file 'modified'
    if($store.Begin() -ne $old){throw 'Tampered payload was selected'}
    Put $file 'engine.mjs'
    $store.Queue($ver,$fingerprint,$false)
    if($store.Begin() -ne $ver){throw 'Good trial failed'}
    $store.Confirm($ver)
    if($store.Read().Active -ne $ver -or $store.Read().Previous -ne $old){throw 'Activation lost backup'}
    $store.Queue($old,$previousHash,$true)
    if($store.Begin() -ne $old){throw 'Rollback target missed'}
    $store.Confirm($old)
    if($store.Read().Active -ne $old -or $store.Read().Policy -ne 'manual'){throw 'Rollback preferences'}
    if($previousHash -ne [UpdateStore]::Verify($base,$old)){throw 'Base changed'}
    Write-Host 'PASS Archive, version, tamper, recovery, queue, confirmation and manual rollback checks.'
} finally {
    $abs=(Resolve-Path -LiteralPath $folder).Path
    if((Split-Path $abs -Parent) -eq $qa -and (Split-Path $abs -Leaf) -cmatch '^updates-[0-9a-f]{32}$'){
        Remove-Item -LiteralPath $abs -Recurse -Force
    }
}
