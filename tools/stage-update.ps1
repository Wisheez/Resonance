# Uses the tested version manager and anonymous release client. No Git credentials.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$AppDir,[Parameter(Mandatory)][string]$Version)
$ErrorActionPreference='Stop'
if($PSVersionTable.PSEdition -ne 'Desktop'){
    & powershell.exe -NoProfile -NonInteractive -File $PSCommandPath -AppDir $AppDir -Version $Version
    if($LASTEXITCODE){throw 'Failed to stage the official release.'}
    return
}
$root=Split-Path $PSScriptRoot -Parent
[void][Reflection.Assembly]::LoadFrom((Join-Path $root 'Resonance.exe'))
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::SystemDefault
if(![UpdateStore]::IsVersion($Version)){throw 'Invalid release version'}
$store=[UpdateStore]::new((Resolve-Path -LiteralPath $AppDir).Path)
if(!(Test-Path -LiteralPath $store.Launcher -PathType Leaf)){throw 'Not a packaged installation.'}
$state=$store.Read()
if([version]$state.Active -ge [version]$Version){Write-Output "Already running $($state.Active).";return}
if($state.Policy -ne 'auto'){Write-Output 'Automatic installation is off. Change the policy in About & Updates to opt in.';return}
if($state.Trial -or $state.Rollback){throw 'Another switch is awaiting confirmation.'}
if($state.Pending -eq $Version -and [UpdateStore]::Verify($store.Folder($Version),$Version) -eq $state.PendingDigest){Write-Output "Already staged $Version.";return}
$token=[Threading.CancellationToken]::None
$info=[ReleaseClient]::LatestAsync($token).GetAwaiter().GetResult()
if($info.Version -cne $Version){throw 'Latest public version has changed. Check the release before retrying.'}
$zip=Join-Path $store.Root ('.ship-'+[guid]::NewGuid().ToString('N')+'.zip')
try{
    [ReleaseClient]::DownloadAsync($info,$zip,$null,$token).GetAwaiter().GetResult()
    $fingerprint=$store.Stage($zip,$Version,$info.Sha256)
    $check=$store.Read()
    if($check.Policy -ne 'auto' -or $check.Active -ne $state.Active -or $check.Rollback -or $check.Trial){throw 'Update preferences changed.'}
    $store.Queue($Version,$fingerprint,$false)
    Write-Output "Staged the verified GitHub release $Version. Restart normally to activate."
}finally{
    if(Test-Path -LiteralPath $zip -PathType Leaf){Remove-Item -LiteralPath $zip -Force}
}
