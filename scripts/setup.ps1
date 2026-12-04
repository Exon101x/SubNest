$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
Set-Location $RootDir

Write-Host "=== SubNest Setup (Windows PowerShell) ===" -ForegroundColor Cyan

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "[ERROR] Node.js 20.19+ (22 LTS recommended) was not found." -ForegroundColor Red
  Write-Host "Install via winget:  winget install OpenJS.NodeJS.LTS" -ForegroundColor Yellow
  exit 1
}

if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
  Write-Host "[WARN] FFmpeg was not found on PATH." -ForegroundColor Yellow
  Write-Host "Install via winget:  winget install Gyan.FFmpeg" -ForegroundColor Yellow
  Write-Host "Or set FFMPEG_PATH / FFPROBE_PATH in .env after installing." -ForegroundColor Yellow
}

if (-not (Test-Path ".env") -and (Test-Path ".env.example")) {
  Copy-Item ".env.example" ".env"
  Write-Host "[OK] Created .env from .env.example." -ForegroundColor Green
}

Write-Host "[1/3] Installing Node.js dependencies..." -ForegroundColor Cyan
if (Test-Path "package-lock.json") {
  npm ci --legacy-peer-deps
} else {
  npm install --legacy-peer-deps
}

Write-Host "[2/3] Building SubNest Admin Console..." -ForegroundColor Cyan
npm run build

Write-Host "[3/3] Running SubNest Environment Doctor..." -ForegroundColor Cyan
npm run doctor

Write-Host ""
Write-Host "Setup complete! Launch SubNest anytime with: .\scripts\start.ps1" -ForegroundColor Green
