param([string]$Backup)

$ErrorActionPreference = 'Stop'
$target = Join-Path $env:USERPROFILE '.config\opencode'

if (-not $Backup) {
  $parent = Split-Path -Path $target -Parent
  $candidates = Get-ChildItem -LiteralPath $parent -Directory -Filter 'opencode.bak-*' -ErrorAction SilentlyContinue |
    Sort-Object Name -Descending
  if (-not $candidates) {
    throw 'No backup found. Pass -Backup <path>.'
  }
  $Backup = $candidates[0].FullName
}

if (-not (Test-Path -LiteralPath $Backup -PathType Container)) {
  throw "Backup folder not found: $Backup"
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
if (Test-Path -LiteralPath $target) {
  $preserved = "$target.pre-rollback-$stamp"
  Move-Item -LiteralPath $target -Destination $preserved
  Write-Host "Current config preserved at: $preserved"
}

Copy-Item -LiteralPath $Backup -Destination $target -Recurse -Force
Write-Host "Restored from: $Backup"
