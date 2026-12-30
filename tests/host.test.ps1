# Run after build.ps1 in 64-bit Windows PowerShell. Loads the assembly only.
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSEdition -ne 'Desktop') {
    & powershell.exe -NoProfile -File $PSCommandPath
    if ($LASTEXITCODE) { throw 'Desktop host tests failed.' }
    return
}
Add-Type -AssemblyName System.IO.Compression
$exe = Join-Path (Split-Path $PSScriptRoot -Parent) 'Resonance.exe'
$assembly = [Reflection.Assembly]::LoadFrom($exe)
$bridge = $assembly.GetType('DesktopBridge')
if (-not $bridge) { throw 'The desktop binary does not support attachment and Word requests.' }

function Assert-RejectedInput([scriptblock]$Action, [string]$Case) {
    try { $null = & $Action }
    catch {
        $reason = $_.Exception.InnerException
        if ($reason -is [IO.InvalidDataException] -or $reason -is [ArgumentException] -or
            $reason -is [FormatException] -or $reason -is [Xml.XmlException]) { return }
        throw
    }
    throw "Unexpectedly accepted $Case"
}

function New-WordFixture([string]$Document, [switch]$Macro, [switch]$BrokenTarget, [switch]$External) {
    $parts = @{
        '[Content_Types].xml' = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'
        '_rels/.rels' = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'
    }
    if ($Document) { $parts['word/document.xml'] = $Document }
    if ($Macro) { $parts['word/vbaProject.bin'] = 'dummy' }
    if ($BrokenTarget) { $parts['_rels/.rels'] = $parts['_rels/.rels'].Replace('word/document.xml', 'missing.xml') }
    if ($External) {
        $parts['word/_rels/document.xml.rels'] = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" TargetMode="External" Target="https://example.invalid/"/></Relationships>'
    }
    $bytes = [IO.MemoryStream]::new()
    $archive = [IO.Compression.ZipArchive]::new($bytes, [IO.Compression.ZipArchiveMode]::Create, $true)
    foreach ($name in $parts.Keys) {
        $writer = [IO.StreamWriter]::new($archive.CreateEntry($name).Open())
        $writer.Write($parts[$name])
        $writer.Dispose()
    }
    $archive.Dispose()
    $data = [Convert]::ToBase64String($bytes.ToArray())
    $bytes.Dispose()
    return $data
}

$chosen = [string[]]@($PSCommandPath, (Join-Path $PSScriptRoot '..\Host.cs'))
$result = $bridge::SelectedFiles($chosen)
if ($result.Length -ne 2 -or $result[0] -ne $PSCommandPath -or
    $result[1] -ne [IO.Path]::GetFullPath($chosen[1])) { throw 'Selected paths changed or dropped.' }
Assert-RejectedInput { $bridge::SelectedFiles(@($PSScriptRoot)) } 'directory'
Assert-RejectedInput { $bridge::SelectedFiles(@('Host.cs')) } 'relative path'
Assert-RejectedInput { $bridge::SelectedFiles(@('\\server\share\sample.txt')) } 'UNC path'
Assert-RejectedInput { $bridge::SelectedFiles(@($PSCommandPath) * 9) } 'excess attachments'
Write-Output 'PASS local multi-selection, normalization, path and count checks'

foreach ($id in @('codex','claude','agy')) {
    if ($bridge::ClientName($id) -ne ($id+'.exe')) { throw 'Unexpected client name.' }
}
Assert-RejectedInput { $bridge::ClientName('other') } 'unrecognized client'
Assert-RejectedInput { $bridge::ClientPath('claude', $exe) } 'unrelated program'
Assert-RejectedInput { $bridge::ClientPath('claude', 'claude.exe') } 'relative client'
Assert-RejectedInput { $bridge::ClientPath('codex', '\\example\folder\codex.exe') } 'UNC client'
Assert-RejectedInput { $bridge::ClientPath('agy', $PSCommandPath) } 'script as client'
Write-Output 'PASS restricted client picker, no executable started'

$doc = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p/></w:body></w:document>'
$payload = New-WordFixture $doc
if ([Convert]::ToBase64String($bridge::DecodeWord($payload)) -cne $payload) { throw 'Word bytes changed.' }
Assert-RejectedInput { $bridge::DecodeWord('????') } 'malformed base64'
Assert-RejectedInput { $bridge::DecodeWord('UEsDBA==') } 'truncated ZIP'
Assert-RejectedInput { $bridge::DecodeWord((New-WordFixture '')) } 'missing document'
Assert-RejectedInput { $bridge::DecodeWord((New-WordFixture '<not-word/>')) } 'invalid document'
Assert-RejectedInput { $bridge::DecodeWord((New-WordFixture $doc -Macro)) } 'macro payload'
Assert-RejectedInput { $bridge::DecodeWord((New-WordFixture $doc -BrokenTarget)) } 'invalid Word relationship'
Assert-RejectedInput { $bridge::DecodeWord((New-WordFixture $doc -External)) } 'external Word relationship'
Assert-RejectedInput { $bridge::DecodeWord([string]::new('A', 24MB)) } 'oversized Word data'
$bridge::CheckExtension('record.DOCX', '.docx')
$bridge::CheckExtension('record.md', '.md')
Assert-RejectedInput { $bridge::CheckExtension('record.docx.exe', '.docx') } 'incorrect suffix'
Assert-RejectedInput { $bridge::CheckExtension('record.txt:stream.docx', '.docx') } 'alternate data stream'
Write-Output 'PASS Word package round-trip, size and content checks, Word and Markdown suffixes'

$text = [string]::new('a', 5MB)
$request = $bridge::Request('{"type":"export","text":"' + $text + '"}')
if ($request['text'] -cne $text) { throw 'Large history export truncated.' }
Assert-RejectedInput { $bridge::Request('{"type":"ready"}'.PadRight(32MB + 1)) } 'oversized message'
Write-Output 'PASS large history export and request size cap'

# Exercise the actual offline generator using the bundled Node executable.
$node = Join-Path (Split-Path $PSScriptRoot -Parent) 'runtime\node.exe'
$sample = @'
import { minutesDocx } from './materials.mjs'
const now = Date.now()
const doc = minutesDocx({title:'Test',project:'Sample',template:'Session',round:1,created:now,
  entries:[{who:'me',kind:'user',text:'\u6d4b\u8bd5 < & >',round:1,at:now,star:true}]})
console.log(JSON.stringify({type:'exportWord',base64:doc.toString('base64')}))
'@
Push-Location (Split-Path $PSScriptRoot -Parent)
try {
    $raw = & $node --input-type=module --eval $sample
    if ($LASTEXITCODE) { throw 'Node could not produce a Word document.' }
    $message = $bridge::Request($raw)
    $decoded = $bridge::DecodeWord($message['base64'])
    if ([Convert]::ToBase64String($decoded) -cne $message['base64']) { throw 'Node Word bytes changed.' }
    Write-Output "PASS Node minutesDocx to desktop, $($decoded.Length) bytes"
} finally { Pop-Location }
