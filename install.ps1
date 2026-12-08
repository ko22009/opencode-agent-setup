param([switch]$NoLaunch)

$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'config'
$target = Join-Path $env:USERPROFILE '.config\opencode'

if (-not (Test-Path -LiteralPath $source -PathType Container)) {
  throw "Source folder not found: $source"
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
if (Test-Path -LiteralPath $target) {
  $backup = "$target.bak-$stamp"
  Move-Item -LiteralPath $target -Destination $backup
  Write-Host "Previous config moved to: $backup"
}

New-Item -ItemType Directory -Path $target -Force | Out-Null
Get-ChildItem -LiteralPath $source | Copy-Item -Destination $target -Recurse -Force
Write-Host "Config installed to: $target"

if ($NoLaunch) {
  Write-Host 'Launch skipped.'
  exit 0
}

if (Get-Command opencode -ErrorAction SilentlyContinue) {
  & opencode
} else {
  Write-Host 'opencode was not found in PATH. Install it, then run: opencode'
}
