<#
 TripSphere local runner (Windows / PowerShell, NO Docker required).
 Starts: project-local PostgreSQL (port 5440), pricing (8101), search (8102), booking API (4000), worker, web (3000).
 Usage:  powershell -ExecutionPolicy Bypass -File scripts/dev.ps1 [-Fresh] [-Seed]
#>
param([switch]$Fresh, [switch]$Seed)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
New-Item -ItemType Directory -Force logs | Out-Null
if (-not (Test-Path .env)) { Copy-Item .env.example .env; Write-Host 'Created .env from .env.example (placeholder dev values)' }

function Test-Port($p) { (Test-NetConnection 127.0.0.1 -Port $p -WarningAction SilentlyContinue).TcpTestSucceeded }
function Stop-Port($p) { Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue } }

# --- PostgreSQL (project-local cluster so no system credentials are needed)
$pgbin = (Get-ChildItem 'C:\Program Files\PostgreSQL' -Directory | Sort-Object Name -Descending | Select-Object -First 1).FullName + '\bin'
if (-not (Test-Path .pgdata)) {
  & "$pgbin\initdb.exe" -D .pgdata -U tripsphere -A trust -E UTF8 | Out-Null
  $first = $true
}
if (-not (Test-Port 5440)) {
  Remove-Item .pgdata\postmaster.pid -ErrorAction SilentlyContinue
  Start-Process -WindowStyle Hidden -FilePath "$pgbin\postgres.exe" -ArgumentList '-D', '.pgdata', '-p', '5440' -RedirectStandardError logs\postgres.err
  1..30 | ForEach-Object { if (-not (Test-Port 5440)) { Start-Sleep 1 } }
}
foreach ($db in 'tripsphere', 'tripsphere_test') {
  $exists = & "$pgbin\psql.exe" -h 127.0.0.1 -p 5440 -U tripsphere -d postgres -tAc "select 1 from pg_database where datname='$db'"
  if (-not $exists) { & "$pgbin\psql.exe" -h 127.0.0.1 -p 5440 -U tripsphere -d postgres -c "create database $db" | Out-Null }
}

# --- dependencies (first run only)
if (-not (Test-Path node_modules)) { npm install --no-audit --no-fund }
python -m pip install -q -r apps/pricing-service/requirements.txt

npm run migrate
if ($Fresh -or $Seed -or $first) { npm run seed }

# --- (re)start services
foreach ($p in 8101, 8102, 4000, 3000) { Stop-Port $p }
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'apps[\/]worker' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Process -WindowStyle Hidden python -ArgumentList '-m', 'uvicorn', 'app.main:app', '--port', '8101' -WorkingDirectory apps\pricing-service -RedirectStandardOutput logs\pricing.log -RedirectStandardError logs\pricing.err
Start-Process -WindowStyle Hidden python -ArgumentList '-m', 'uvicorn', 'app.main:app', '--port', '8102' -WorkingDirectory apps\search-service -RedirectStandardOutput logs\search.log -RedirectStandardError logs\search.err
Start-Process -WindowStyle Hidden cmd -ArgumentList '/c', 'npm -w apps/booking-api run start' -RedirectStandardOutput logs\api.log -RedirectStandardError logs\api.err
Start-Process -WindowStyle Hidden cmd -ArgumentList '/c', 'npm -w apps/worker run start' -RedirectStandardOutput logs\worker.log -RedirectStandardError logs\worker.err
Start-Process -WindowStyle Hidden cmd -ArgumentList '/c', 'npm -w apps/web run dev' -RedirectStandardOutput logs\web.log -RedirectStandardError logs\web.err

Write-Host 'Waiting for services...'
$targets = @{ 'pricing' = 'http://127.0.0.1:8101/health'; 'search' = 'http://127.0.0.1:8102/health'; 'api' = 'http://127.0.0.1:4000/ready'; 'web' = 'http://127.0.0.1:3000/' }
foreach ($k in $targets.Keys) {
  $ok = $false
  1..60 | ForEach-Object { if (-not $ok) { try { $ok = (Invoke-WebRequest $targets[$k] -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200 } catch { Start-Sleep 1 } } }
  Write-Host ("{0,-8} {1}" -f $k, $(if ($ok) { 'UP' } else { 'FAILED (see logs\)' }))
}
Write-Host "`nWeb: http://localhost:3000   API docs: http://localhost:4000/api/docs   Demo password: Passw0rd!demo"
