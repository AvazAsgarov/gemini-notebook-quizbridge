# QuizBridge - Chrome Web Store packaging script
# Builds a clean dist/QuizBridge-v<version>.zip containing ONLY the files the
# extension ships with (no dev tests, docs, captures, or secrets).
# Usage:  powershell -ExecutionPolicy Bypass -File .\package-extension.ps1

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

# Read the version from manifest.json
$manifest = Get-Content -Raw -Path 'manifest.json' | ConvertFrom-Json
$version = $manifest.version
$zipName = "QuizBridge-v$version.zip"

# Allowlist of shipped files/folders (manifest.json must sit at the ZIP root)
$include = @(
  'manifest.json',
  'background.js',
  'content.js',
  'utils.js',
  'popup.html',
  'popup.js',
  'styles.css',
  'template_quiz.html',
  'icons',
  'lib'
)

# Refuse to package if a credential file is present
$secrets = Get-ChildItem -Path . -Filter 'client_secret_*.json' -File -ErrorAction SilentlyContinue
if ($secrets) {
  Write-Error "Refusing to package: $($secrets[0].Name) found in the folder. Delete it first."
}

# Verify every shipped file exists
foreach ($item in $include) {
  if (-not (Test-Path $item)) {
    Write-Error "Missing required file/folder: $item"
  }
}

# Build the zip
New-Item -ItemType Directory -Force -Path 'dist' | Out-Null
$zipPath = Join-Path 'dist' $zipName
if (Test-Path $zipPath) { Remove-Item $zipPath -Force -Confirm:$false }

Compress-Archive -Path $include -DestinationPath $zipPath

$size = [math]::Round((Get-Item $zipPath).Length / 1KB)
Write-Host ""
Write-Host "Packaged: $zipPath ($size KB)" -ForegroundColor Green
Write-Host "Upload this file at https://chrome.google.com/webstore/devconsole/"
