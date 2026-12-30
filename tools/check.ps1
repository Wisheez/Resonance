#requires -Version 7.2
[CmdletBinding()]
param([switch]$Offline)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot -Parent
$original=$env:PATH
Push-Location -LiteralPath $root
try{
  & ./build.ps1 -Offline:$Offline
  if($LASTEXITCODE){throw 'Compilation failed'}
  $env:PATH=(Join-Path $root 'runtime')+';'+$original
  if(!(Test-Path -LiteralPath 'node_modules/playwright/package.json')){
    if($Offline){throw 'Restore Playwright with npm ci --ignore-scripts before using -Offline.'}
    npm ci --ignore-scripts --no-fund --no-audit
    if($LASTEXITCODE){throw 'Test dependency restore failed'}
  }
  npm test
  if($LASTEXITCODE){throw 'Unit tests failed'}
  foreach($test in 'host','update','release-client','desktop'){
    & "./tests/$test.test.ps1"
    if($LASTEXITCODE){throw "$test checks failed"}
  }
  npm run test:ui
  if($LASTEXITCODE){throw 'UI tests failed'}
  & ./build.ps1 -Package -Offline
  if($LASTEXITCODE){throw 'Packaging failed'}
  & ./tools/publish-github.ps1
  if($LASTEXITCODE){throw 'Artifact validation failed'}
} finally {
  $env:PATH=$original
  Pop-Location
}
