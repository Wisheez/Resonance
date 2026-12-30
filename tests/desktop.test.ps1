# Local Windows smoke test. Does not send any prompts. A temporary profile and
# private history directory keep this run independent from the installed app.
[CmdletBinding()]
param([string]$AppDir)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
if ($AppDir) { $root=(Resolve-Path -LiteralPath $AppDir).Path }
$exe=Join-Path $root 'Resonance.exe'
$node=Join-Path $root 'runtime\node.exe'
if(Test-Path -LiteralPath (Join-Path $root 'Resonance.install')){
  $version=([IO.File]::ReadAllText((Join-Path $root 'Resonance.install'))).Trim()
  if($version -notmatch '^\d+\.\d+\.\d+$'){throw 'Invalid package version'}
  $versionDir=Join-Path $root "versions\$version"
  $exe=Join-Path $versionDir 'Resonance.exe'
  $node=Join-Path $versionDir 'runtime\node.exe'
}
$profileRoot=Join-Path $root ('.qa\desktop-'+[guid]::NewGuid().ToString('N'))
$store=Join-Path $profileRoot 'DuoDesk'
[void](New-Item -ItemType Directory -Path $store)
$originalLocal=$env:LOCALAPPDATA
$originalProfile=$env:WEBVIEW2_USER_DATA_FOLDER
try {
$env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $profileRoot 'browser'
$env:LOCALAPPDATA=$profileRoot
$file=Join-Path $store 'history.sqlite'
$rooms=$file+'.rooms.sqlite'
$backup=Join-Path $store 'history.before-resonance-2.sqlite'
& $node --no-warnings --input-type=module -e "import {DatabaseSync} from 'node:sqlite';let d=new DatabaseSync(process.argv[1]);d.exec('CREATE TABLE tasks(id TEXT PRIMARY KEY, updated INTEGER NOT NULL, data TEXT NOT NULL)');d.close()" $file
if($LASTEXITCODE){throw 'Cannot initialize isolated library'}
$hash=(Get-FileHash -LiteralPath $file).Hash
$p=Start-Process -FilePath $exe -ArgumentList '--smoke-test' -WorkingDirectory $root -WindowStyle Hidden -PassThru
try{
  for($i=0;$i -lt 90;$i++){
    if($p.HasExited){throw 'Unexpected exit'}
    if((Test-Path -LiteralPath $rooms) -and (Test-Path -LiteralPath $backup)){break}
    Start-Sleep -Milliseconds 250
  }
  Start-Sleep -Milliseconds 700
  $p.Refresh()
  if(!(Test-Path -LiteralPath $rooms) -or !(Test-Path -LiteralPath $backup)){throw 'WebView2 ready event did not start an isolated engine'}
  if($p.HasExited){throw 'Native shell exited before verification'}
  & $node --no-warnings --input-type=module -e "import {DatabaseSync} from 'node:sqlite';for(const f of process.argv.slice(1)){const d=new DatabaseSync(f,{readOnly:true});if(d.prepare('pragma integrity_check').get().integrity_check!=='ok')throw Error('integrity');d.close()}" $file $rooms $backup
  if($LASTEXITCODE){throw 'SQLite verification failed'}
  Write-Output 'PASS Native EXE started WebView2, bridge ready, Node engine opened isolated stores.'
}finally{
  if(!$p.HasExited){
    [void]$p.CloseMainWindow()
    if(!$p.WaitForExit(4000)){$p.Kill();$p.WaitForExit()}
  }
  $p.Dispose()
}
Start-Sleep -Milliseconds 550
if((Get-FileHash -LiteralPath $file).Hash -ne $hash){throw 'Original library changed'}
Write-Output 'PASS Original library hash identical after closing the window.'
} finally {
  $env:LOCALAPPDATA=$originalLocal
  $env:WEBVIEW2_USER_DATA_FOLDER=$originalProfile
}
