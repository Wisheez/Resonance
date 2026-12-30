#requires -Version 7.2
# Maintainer entry point. A checkout is never also the running desktop installation.
[CmdletBinding(DefaultParameterSetName='Ship')]
param(
    [Parameter(Mandatory,ParameterSetName='Sync')][switch]$SyncOnly,
    [Parameter(Mandatory,ParameterSetName='Ship')][ValidateNotNullOrEmpty()][string]$Message,
    [Parameter(ParameterSetName='Ship')][ValidateSet('patch','minor','major')][string]$Bump='patch',
    [Parameter(ParameterSetName='Ship')][switch]$OfflineBuild,
    [Parameter(ParameterSetName='Ship')][switch]$RetryUnreleased,
    [Parameter(Mandatory,ParameterSetName='Resume')][switch]$Resume,
    [Parameter(ParameterSetName='Ship')][Parameter(ParameterSetName='Resume')][Security.SecureString]$StatusToken,
    [ValidateRange(1,60)][int]$TimeoutMinutes=35
)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$repo='Wisheez/Resonance'
$api='https://api.github.com/repos/'+$repo
$origin='https://github.com/'+$repo+'.git'
function Run-Git {
    $result=& git @args
    if($LASTEXITCODE){throw ('Git operation failed: '+$args[0])}
    return $result
}
function Get-Id { return (Run-Git rev-parse HEAD) }
function Assert-Remote {
    if((Run-Git branch --show-current) -cne 'main' -or (Run-Git remote get-url origin) -cne $origin -or
        (Run-Git remote get-url --push origin) -cne $origin -or @(Run-Git remote get-url --push --all origin).Count -ne 1){
        throw 'Only main on the canonical HTTPS origin is publishable.'
    }
}
function Test-Tree {
    if(Run-Git diff --name-only){throw 'Unstaged edits found. Review and explicitly stage the intended files only.'}
    if(Run-Git ls-files --others --exclude-standard){throw 'Review untracked files before shipping. Never add private data.'}
    Run-Git diff --cached --check
    foreach($file in (Run-Git -c core.quotePath=false diff --cached --diff-filter=ACMRT --name-only)){
        if($file -notmatch '^(\.github/workflows/[\w.-]+\.yml|\.gitignore|\.gitattributes|(?:(?:docs|public|tests|tools)/(?:[a-zA-Z0-9_-]+/)*)?[a-zA-Z0-9][a-zA-Z0-9_.-]*\.(?:md|mjs|js|cjs|css|cs|html|png|svg|ico|ps1)|package(?:-lock)?\.json|LICENSE)$' -or
            $file -match '(^|/)(?:\.env|\.qa|\.build|node_modules|runtime|dist|history|secrets?|credentials?|settings\.json|config\.json|\.git/)(?:/|$)'){
            throw "File outside release scope: $file"
        }
        if($file -match '\.(?:png|ico)$'){continue}
        $data=[IO.File]::ReadAllText((Join-Path $root $file))
        if($data -match '(?i)\bgh[pousr]_[a-zA-Z0-9]{32,}|\bgithub_pat_[a-zA-Z0-9_]{38,}|\bsk-[a-zA-Z0-9_-]{34,}|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----\r?\n' -or
            $data.IndexOf($HOME,[StringComparison]::OrdinalIgnoreCase) -ge 0){
            throw "Review potential sensitive data in $file"
        }
    }
}
function Read-Public([string]$Resource){
    # Optional authenticated status queries are scoped to this repository on
    # the GitHub API. Never export a token to builds, test processes or downloads.
    $auth=@{}
    if($StatusToken){$auth=@{Authentication='Bearer';Token=$StatusToken}}
    return Invoke-RestMethod -Uri "$api/$Resource" -Headers @{'User-Agent'='Resonance-Maintainer';Accept='application/vnd.github+json';'Cache-Control'='no-cache'} -TimeoutSec 25 -MaximumRedirection 0 @auth
}
function Assert-Unreleased([string]$Version,[string]$Commit){
    if(Run-Git ls-remote --tags origin "refs/tags/v$Version"){throw 'Release tag already exists. Choose a new version.'}
    $result=Read-Public "actions/workflows/windows.yml/runs?head_sha=$Commit&branch=main&per_page=8"
    $failed=$result.workflow_runs | Where-Object {$_.head_sha -ceq $Commit -and $_.event -eq 'push'} | Select-Object -First 1
    if(!$failed -or $failed.status -ne 'completed' -or $failed.conclusion -ne 'failure'){
        throw 'Retry requires a failed Windows check on the current, unpublished main commit.'
    }
}
Push-Location -LiteralPath $root
try{
    Assert-Remote
    Run-Git fetch --no-tags origin main
    $local=Get-Id
    $remote=Run-Git rev-parse origin/main
    if($SyncOnly){
        if($local -ne $remote){
            if(Run-Git status --porcelain){throw 'Remote changed while local edits are present. Reconcile manually.'}
            Run-Git merge --ff-only origin/main
            if((Get-Id) -ne $remote){throw 'Unpublished local commits exist. No force push was performed.'}
        }
        Write-Output "Synchronized main at $remote"
        return
    }
    $meta=Get-Content -LiteralPath package.json -Raw | ConvertFrom-Json
    $version=$meta.version
    if(!$Resume){
        if($local -ne $remote){throw 'Local and remote main differ. Sync before publishing.'}
        if(!(Run-Git diff --cached --name-only)){throw 'Stage reviewed changes first.'}
        Test-Tree
        $old=[version](((Run-Git show HEAD:package.json) -join [Environment]::NewLine)|ConvertFrom-Json).version
        if($RetryUnreleased){
            if([version]$version -ne $old){throw 'Retry must preserve the failed build version.'}
            Assert-Unreleased $version $local
        }elseif([version]$version -eq $old){
            $version=switch($Bump){
                'major'{"$($old.Major+1).0.0"}
                'minor'{"$($old.Major).$($old.Minor+1).0"}
                default{"$($old.Major).$($old.Minor).$($old.Build+1)"}
            }
            foreach($name in 'package.json','package-lock.json'){
                $path=Join-Path $root $name
                $s=[IO.File]::ReadAllText($path)
                $count=if($name -eq 'package.json'){1}else{2}
                $newText=([regex]'("version"\s*:\s*")[^"]+(")').Replace($s,('${1}'+$version+'${2}'),$count)
                [IO.File]::WriteAllText($path,$newText,[Text.UTF8Encoding]::new($false))
            }
            Run-Git add -- package.json package-lock.json
        }
        if(!$RetryUnreleased -and [version]$version -le $old){throw 'A release must increment the previous version.'}
        Test-Tree
        $tested=Run-Git write-tree
        & "$PSScriptRoot/check.ps1" -Offline:$OfflineBuild
        Assert-Remote
        Test-Tree
        if((Run-Git write-tree) -ne $tested -or (Get-Id) -ne $local){throw 'Changes after validation; run checks again.'}
        Run-Git fetch --no-tags origin main
        if((Run-Git rev-parse origin/main) -ne $remote){throw 'Remote advanced during validation. Reconcile before retrying.'}
        if($RetryUnreleased){Assert-Unreleased $version $local}
        Run-Git commit -m $Message
        $local=Get-Id
        if((Run-Git rev-parse 'HEAD^{tree}') -ne $tested){throw 'Commit differs from tested tree.'}
        Run-Git push origin HEAD:refs/heads/main
    }elseif($local -ne $remote -or (Run-Git status --porcelain)){
        throw 'Resume only monitors a clean local checkout matching origin/main.'
    }
    $end=[DateTime]::UtcNow.AddMinutes($TimeoutMinutes)
    $done=$false
    $tag="v$version"
    while([DateTime]::UtcNow -lt $end){
        $result=Read-Public "actions/workflows/windows.yml/runs?head_sha=$local&branch=main&per_page=5"
        $run=$result.workflow_runs | Where-Object {$_.head_sha -ceq $local -and $_.event -in 'push','workflow_dispatch'} | Select-Object -First 1
        if($run){Write-Output "$($run.html_url) $($run.status) $($run.conclusion)"}
        if($run.status -eq 'completed'){
            if($run.conclusion -ne 'success'){throw "No release installed. Check $($run.html_url)"}
            $release=Read-Public "releases/tags/$tag"
            $ref=Read-Public "git/ref/tags/$tag"
            if($release.draft -or $release.prerelease -or $release.tag_name -cne $tag -or $ref.object.sha -cne $local){throw 'Published tag does not match this commit.'}
            $done=$true
            break
        }
        Start-Sleep -Seconds 25
    }
    if(!$done){throw 'Run still pending. Use -Resume to check again, without creating a new commit.'}
    # Use an explicit refspec: PowerShell otherwise treats the colon as a variable scope.
    Run-Git fetch --no-tags origin ('refs/tags/{0}:refs/tags/{0}' -f $tag)
    if((Run-Git rev-parse "refs/tags/$tag") -cne $local){throw 'Local tag is not the tested commit.'}
    Write-Output "Published $($release.html_url)"
    $install=Run-Git config --local --default= --get resonance.installRoot
    if($install){ & "$PSScriptRoot/stage-update.ps1" -AppDir $install -Version $version }
    else {Write-Output 'No maintainer installation configured. Existing packaged apps will check their update policy.'}
} finally { Pop-Location }
