$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
Set-Location $RootDir

if (-not (Test-Path "node_modules")) {
  Write-Host "Dependencies not installed yet — running .\scripts\setup.ps1 first..." -ForegroundColor Yellow
  & "$PSScriptRoot\setup.ps1"
}

if (-not (Test-Path "dist\index.html")) {
  Write-Host "Building production Admin Console..." -ForegroundColor Cyan
  npm run build
}

if (-not $env:NODE_ENV) {
  $env:NODE_ENV = "production"
}

$PortDisplay = if ($env:PORT) { $env:PORT } else { "3000" }
Write-Host "Starting SubNest ($($env:NODE_ENV)) on http://localhost:$PortDisplay ..." -ForegroundColor Green
npx tsx server.ts
