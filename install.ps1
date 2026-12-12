# One-command install for Windows. It runs tools/install.mjs.
#   .\install.ps1 [--dry-run] [--editor cursor|code|auto] [--no-patch] [--uninstall]
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host 'Node.js 18 or newer is needed. Get it from https://nodejs.org, then run this again.'
  exit 1
}
& node (Join-Path $PSScriptRoot 'tools\install.mjs') @args
exit $LASTEXITCODE
