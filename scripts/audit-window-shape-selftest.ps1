# audit-window-shape-selftest.ps1 -- proves the fullscreen backdrop closes itself (hard timeout) and never lingers.
$bg = Join-Path $PSScriptRoot 'audit-window-shape-bg.ps1'
$p = Start-Process powershell -ArgumentList '-NoProfile','-STA','-File',$bg,'128','-MaxSeconds','3' -PassThru -WindowStyle Hidden
try {
  $ok = $p.WaitForExit(15000)
  if (-not $ok) { Write-Host 'SELFTEST FAIL: backdrop still running after 15s (MaxSeconds=3)'; exit 1 }
  Write-Host ('SELFTEST PASS: backdrop exited by itself, code ' + $p.ExitCode)
} finally {
  if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
}