param([switch]$NoLaunch)

$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'config'
$target = Join-Path $env:USERPROFILE '.config\opencode'

if (-not (Test-Path -LiteralPath $source -PathType Container)) {
  throw "Source folder not found: $source"
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = $null
if (Test-Path -LiteralPath $target) {
  $backup = "$target.bak-$stamp"
  Move-Item -LiteralPath $target -Destination $backup
  Write-Host "Previous config moved to: $backup"
}

New-Item -ItemType Directory -Path $target -Force | Out-Null
Get-ChildItem -LiteralPath $source | Copy-Item -Destination $target -Recurse -Force

# Preserve local-only secrets, lesson archives and backups excluded from the template.
if ($backup) {
  $oldService = Join-Path $backup 'service.json'
  if (Test-Path -LiteralPath $oldService -PathType Leaf) {
    Copy-Item -LiteralPath $oldService -Destination (Join-Path $target 'service.json') -Force
    Write-Host 'Preserved: service.json'
  }

  $oldRules = Join-Path $backup 'rules'
  if (Test-Path -LiteralPath $oldRules -PathType Container) {
    $targetRules = Join-Path $target 'rules'
    New-Item -ItemType Directory -Path $targetRules -Force | Out-Null
    Get-ChildItem -LiteralPath $oldRules -Filter 'lessons.archive-*.md' -File -ErrorAction SilentlyContinue | ForEach-Object {
      $dest = Join-Path $targetRules $_.Name
      if (-not (Test-Path -LiteralPath $dest -PathType Leaf)) {
        Copy-Item -LiteralPath $_.FullName -Destination $dest -Force
      } else {
        $oldHash = (Get-FileHash -LiteralPath $_.FullName).Hash
        if ($oldHash -ne (Get-FileHash -LiteralPath $dest).Hash) {
          $legacyName = $_.Name -replace '^lessons\.archive-', 'lessons.archive-legacy-'
          $legacy = Join-Path $targetRules $legacyName
          $n = 2
          while (Test-Path -LiteralPath $legacy -PathType Leaf) {
            if ((Get-FileHash -LiteralPath $legacy).Hash -eq $oldHash) { $legacy = $null; break }
            $legacy = Join-Path $targetRules ($legacyName -replace '\.md$', "-$n.md")
            $n++
          }
          if ($legacy) {
            Copy-Item -LiteralPath $_.FullName -Destination $legacy -Force
            Write-Host "Preserved legacy archive: $(Split-Path -Leaf $legacy)"
          }
        }
      }
    }
  }

  $oldBackups = Join-Path $backup 'backups'
  if (Test-Path -LiteralPath $oldBackups -PathType Container) {
    $targetBackups = Join-Path $target 'backups'
    New-Item -ItemType Directory -Path $targetBackups -Force | Out-Null
    Get-ChildItem -LiteralPath $oldBackups -Force |
      Copy-Item -Destination $targetBackups -Recurse -Force
    Write-Host 'Preserved: backups/'
  }
}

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
