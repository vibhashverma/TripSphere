# Stops TripSphere services (leaves PostgreSQL data intact). Add -Db to stop PostgreSQL too.
param([switch]$Db)
foreach ($p in 8101, 8102, 4000, 3000) { Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue } }
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -match 'apps[\/]worker' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
if ($Db) { Get-NetTCPConnection -LocalPort 5440 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force } }
Write-Host 'stopped'
