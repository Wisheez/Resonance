#requires -Version 7.2
# Verification is local by default. Only the protected publishing job passes -Publish.
[CmdletBinding()]
param([switch]$Publish)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$root = Split-Path -Parent $PSScriptRoot
$metadata = Get-Content -LiteralPath (Join-Path $root 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $metadata.version
$semver = '(?:0|[1-9][0-9]{0,8})(?:\.(?:0|[1-9][0-9]{0,8})){2}'
if ($version -isnot [string] -or $version -cnotmatch "\A$semver\z") {
    throw 'package.json version must be a stable x.y.z version without leading zeroes.'
}
$tag = "v$version"
$filename = "Resonance-$version-win-x64.zip"
$directory = Join-Path $root 'dist'
$package = Join-Path $directory $filename
$sidecar = $package + '.sha256'

function Get-ReleaseDigest([string]$Path) {
    $item = Get-Item -LiteralPath $Path
    if ($item.PSIsContainer -or !$item.Length -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Expected a non-empty regular file.'
    }
    return (Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash.ToLowerInvariant()
}

$zipHash = Get-ReleaseDigest $package
$sidecarHash = Get-ReleaseDigest $sidecar
$checksum = [IO.File]::ReadAllText($sidecar)
if ($checksum -cnotmatch ('\A' + $zipHash + '  ' + [regex]::Escape($filename) + '(?:\r?\n)?\z')) {
    throw 'The checksum file must contain exactly the SHA-256 and the expected ZIP name.'
}
# Inspect the directory without extracting or executing anything in the ZIP.
function Read-ArchiveText($Entry) {
    if (!$Entry -or $Entry.Length -gt 1MB) { throw 'Missing or oversized package metadata.' }
    $reader = [IO.StreamReader]::new($Entry.Open(),[Text.UTF8Encoding]::new($false,$true))
    try {return $reader.ReadToEnd()} finally {$reader.Dispose()}
}
$prefix = "Resonance/versions/$version/"
$rootFiles = @('Resonance/Resonance.exe','Resonance/Resonance.install','Resonance/README.md',
    'Resonance/README.en.md','Resonance/LICENSE','Resonance/THIRD_PARTY.md')
$archive = [IO.Compression.ZipFile]::OpenRead($package)
try {
    $names = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    $payload = [Collections.Generic.HashSet[string]]::new([StringComparer]::Ordinal)
    foreach ($entry in $archive.Entries) {
        $name = $entry.FullName
        if (($name -cnotin $rootFiles -and !$name.StartsWith($prefix,[StringComparison]::Ordinal)) -or
            $name -match '[\\:\x00-\x1f]|//|(?:^|/)\.{1,2}(?:/|$)|[ .](?:/|$)' -or
            (($entry.ExternalAttributes -shr 16) -band 0xf000) -eq 0xa000 -or !$names.Add($name)) {
            throw 'Unexpected, duplicate, or unsafe ZIP member.'
        }
        if ($name.StartsWith($prefix,[StringComparison]::Ordinal) -and $name -cne ($prefix+'files.sha256')) {
            [void]$payload.Add($name.Substring($prefix.Length))
        }
    }
    $marker = Read-ArchiveText $archive.GetEntry('Resonance/Resonance.install')
    if ($marker -cnotmatch ('\A'+[regex]::Escape($version)+'(?:\r?\n)?\z')) {throw 'Incorrect package version marker.'}
    foreach ($file in @('Resonance/Resonance.exe',($prefix+'Resonance.exe'),($prefix+'engine.mjs'),($prefix+'public/index.html'),($prefix+'runtime/node.exe'))) {
        if (!$archive.GetEntry($file).Length) {throw "Missing required application file $file."}
    }
    $manifest = Read-ArchiveText $archive.GetEntry($prefix+'files.sha256')
    foreach ($line in ($manifest.TrimEnd([char[]]@(13,10)) -split '\r?\n')) {
        if ($line -cnotmatch '\A([0-9a-f]{64})  ([^/].*)\z') {throw 'Malformed application file manifest.'}
        $expected = $Matches[1]
        $relative = $Matches[2]
        if (!$payload.Remove($relative)) {throw 'Missing or duplicate entry in application manifest.'}
        $stream = $archive.GetEntry($prefix+$relative).Open()
        try {
            if ((Get-FileHash -Algorithm SHA256 -InputStream $stream).Hash -ne $expected) {
                throw "Manifest digest mismatch for $relative."
            }
        } finally {$stream.Dispose()}
    }
    if ($payload.Count -ne 0) {throw 'Application files missing from the manifest.'}
} finally { $archive.Dispose() }
Write-Host "Validated $filename ($zipHash)."
if (!$Publish) {
    if ($env:GITHUB_ACTIONS -eq 'true' -and $env:GITHUB_OUTPUT) {
        @(
            "filename=$filename"
            "bundle=resonance-$env:GITHUB_RUN_ID-$env:GITHUB_RUN_ATTEMPT"
            "zip_sha=$zipHash"
            "sidecar_sha=$sidecarHash"
        ) | Add-Content -LiteralPath $env:GITHUB_OUTPUT -Encoding utf8
    }
    return
}

$repo = 'Wisheez/Resonance'
$sha = $env:GITHUB_SHA
if ($env:GITHUB_ACTIONS -cne 'true' -or $env:GITHUB_REPOSITORY -cne $repo -or
    $env:GITHUB_REF -cne 'refs/heads/main' -or
    $env:GITHUB_EVENT_NAME -cnotin @('push','workflow_dispatch') -or
    $sha -cnotmatch '\A[0-9a-f]{40}\z' -or !$env:GH_TOKEN) {
    throw 'Publishing is restricted to trusted main runs in the upstream GitHub repository.'
}
if ($env:EXPECTED_ZIP_SHA256 -cne $zipHash -or $env:EXPECTED_SIDECAR_SHA256 -cne $sidecarHash) {
    throw 'Downloaded assets do not match the hashes reported by the read-only build job.'
}

$api = "https://api.github.com/repos/$repo"
$headers = @{
    Authorization = "Bearer $env:GH_TOKEN"
    Accept = 'application/vnd.github+json'
    'X-GitHub-Api-Version' = '2022-11-28'
    'User-Agent' = 'Resonance-release-workflow'
}
function Read-Api([string]$Path) {
    Invoke-RestMethod -Uri "$api/$Path" -Headers $headers -MaximumRedirection 0 -TimeoutSec 60
}
function Send-Release([string]$Method,[string]$Path,[hashtable]$Data) {
    $body = [Text.Encoding]::UTF8.GetBytes(($Data | ConvertTo-Json -Depth 5 -Compress))
    Invoke-RestMethod -Uri "$api/$Path" -Headers $headers -Method $Method -Body $body -ContentType 'application/json; charset=utf-8' -MaximumRedirection 0 -TimeoutSec 60
}
function Test-CurrentCommit {
    $head = Read-Api 'git/ref/heads/main'
    if ($head.object.type -cne 'commit' -or !$head.object.sha) { throw 'Cannot verify the current main commit.' }
    return $head.object.sha -ceq $sha
}
function Assert-TagAvailable {
    foreach ($ref in (Read-Api "git/matching-refs/tags/$tag")) {
        if ($ref.ref -ceq "refs/tags/$tag") {throw "Tag $tag already exists. Refusing to retarget or reuse it."}
    }
}
function Read-ReleaseState {
    $existing = $null
    $page = 1
    do {
        $rows = Read-Api "releases?per_page=100&page=$page"
        foreach ($release in $rows) {
            if ($release.draft) {
                if ($release.tag_name -ceq $tag) {
                    if ($existing) { throw "Multiple drafts found for $tag." }
                    $existing = $release
                }
                continue
            }
            if ($release.tag_name -cmatch "\Av?($semver)\z" -and [version]$Matches[1] -ge [version]$version) {
                return @{skip=$true;tag=$release.tag_name}
            }
        }
        $page++
    } while ($rows.Count -eq 100)
    return @{skip=$false;draft=$existing}
}

if (!(Test-CurrentCommit)) { Write-Host 'A newer commit is on main. Skipping this run.'; return }
$state = Read-ReleaseState
if ($state.skip) { Write-Host "Already published $($state.tag) or newer. Nothing changed."; return }
Assert-TagAvailable

$notesPath = Join-Path $root "docs/releases/$version.md"
$notes = if (Test-Path -LiteralPath $notesPath -PathType Leaf) {
    [IO.File]::ReadAllText($notesPath).Trim()
} else { '' }
if (!$notes) { $notes = "Resonance $version for Windows x64. Extract the complete ZIP before starting Resonance.exe." }
$notes += "`n`nSHA-256 ($filename): $zipHash`n`n<!-- resonance-release $sha $sidecarHash -->"
$title = "Resonance $version"
$files = @{}
$files[$filename] = $zipHash
$files[$filename + '.sha256'] = $sidecarHash

function Assert-ExpectedDraft($Draft,[switch]$Complete) {
    if (!$Draft.draft -or $Draft.prerelease -or $Draft.author.login -cne 'github-actions[bot]' -or
        $Draft.target_commitish -cne $sha -or $Draft.tag_name -cne $tag -or $Draft.name -cne $title -or
        ($Draft.body -replace '\r\n',"`n") -cne ($notes -replace '\r\n',"`n")) {
        throw "Existing draft does not belong to this verified build. Inspect $tag manually."
    }
    $seen = @{}
    foreach ($asset in $Draft.assets) {
        $name = $asset.name
        if ($name -cnotin $files.Keys -or $seen.ContainsKey($name) -or $asset.state -cne 'uploaded' -or
            $asset.digest -cne ('sha256:' + $files[$name]) -or
            $asset.size -ne (Get-Item -LiteralPath (Join-Path $directory $name)).Length) {
            throw "Unexpected or unverified asset on draft $tag. No assets will be replaced."
        }
        $seen[$name] = $true
    }
    if ($Complete -and $seen.Count -ne 2) { throw 'Required release assets are missing.' }
}

# Create an unpublished draft only. A replay may resume an identical draft, never clobber an asset.
$draft = $state.draft
if (!$draft) {
    $draft = Send-Release POST 'releases' @{
        tag_name=$tag; target_commitish=$sha; name=$title; body=$notes; draft=$true; prerelease=$false
    }
}
Assert-ExpectedDraft $draft
$id = [long]$draft.id
if ($id -le 0) {throw 'Missing draft ID.'}
foreach ($file in @($filename,($filename + '.sha256'))) {
    if ($file -cin $draft.assets.name) {continue}
    $uri = "https://uploads.github.com/repos/$repo/releases/$id/assets?name=" + [Uri]::EscapeDataString($file)
    $contentType = if ($file -ceq $filename) {'application/zip'} else {'text/plain'}
    $null = Invoke-RestMethod -Method Post -Uri $uri -Headers $headers -MaximumRedirection 0 -TimeoutSec 240 -InFile (Join-Path $directory $file) -ContentType $contentType
}
$verified = Read-Api "releases/$id"
Assert-ExpectedDraft $verified -Complete
$finalState = Read-ReleaseState
if ($finalState.skip -or $finalState.draft.id -ne $id) {throw 'Release state changed while staging assets.'}
Assert-ExpectedDraft $finalState.draft -Complete
Assert-TagAvailable
if (!(Test-CurrentCommit)) {throw 'Main changed during upload. The stale draft was not published.'}
$published = Send-Release PATCH "releases/$id" @{draft=$false;make_latest='true'}
if ($published.draft -or $published.tag_name -cne $tag -or $published.id -ne $id) { throw 'Publication could not be confirmed.' }
Write-Host "Published $tag from $sha."
