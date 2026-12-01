# Logical backup + restore validation for the project-local PostgreSQL (Windows, no Docker).
#   backup:  powershell -ExecutionPolicy Bypass -File docker/backup.ps1 -Action backup
#   verify:  powershell -ExecutionPolicy Bypass -File docker/backup.ps1 -Action verify
#            (restores the newest dump into a scratch DB and compares row counts with the live DB)
param([ValidateSet('backup', 'verify')]$Action = 'backup', [int]$Port = 5440)
$bin = (Get-ChildItem 'C:\Program Files\PostgreSQL' -Directory | Sort-Object Name -Descending | Select-Object -First 1).FullName + '\bin'
$dir = Join-Path (Split-Path $PSScriptRoot -Parent) 'backups'
New-Item -ItemType Directory -Force $dir | Out-Null
if ($Action -eq 'backup') {
  $f = Join-Path $dir ("tripsphere-{0:yyyyMMdd-HHmmss}.dump" -f (Get-Date))
  & "$bin\pg_dump.exe" -h 127.0.0.1 -p $Port -U tripsphere -Fc -f $f tripsphere
  Write-Host ("backup written: {0} ({1} KB)" -f $f, [math]::Round((Get-Item $f).Length / 1KB))
} else {
  $f = Get-ChildItem $dir -Filter *.dump | Sort-Object LastWriteTime -Descending | Select-Object -First 1
  & "$bin\psql.exe" -h 127.0.0.1 -p $Port -U tripsphere -d postgres -c "drop database if exists tripsphere_restore_check" -c "create database tripsphere_restore_check" | Out-Null
  & "$bin\pg_restore.exe" -h 127.0.0.1 -p $Port -U tripsphere -d tripsphere_restore_check --no-owner $f.FullName
  $q = "select (select count(*) from users) u, (select count(*) from properties) p, (select count(*) from reservations) r, (select count(*) from inventory) i, (select count(*) from audit_logs) a"
  $live = & "$bin\psql.exe" -h 127.0.0.1 -p $Port -U tripsphere -d tripsphere -tA -F ',' -c $q
  $rest = & "$bin\psql.exe" -h 127.0.0.1 -p $Port -U tripsphere -d tripsphere_restore_check -tA -F ',' -c $q
  Write-Host "dump:     $($f.Name)"
  Write-Host "live:     $live (users,properties,reservations,inventory,audit)"
  Write-Host "restored: $rest"
  & "$bin\psql.exe" -h 127.0.0.1 -p $Port -U tripsphere -d postgres -c "drop database tripsphere_restore_check" | Out-Null
  if ($live -eq $rest) { Write-Host 'RESTORE VALIDATION: PASS' } else { Write-Host 'RESTORE VALIDATION: FAIL'; exit 1 }
}
