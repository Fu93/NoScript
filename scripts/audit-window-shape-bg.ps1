# audit-window-shape-bg.ps1 -- fullscreen borderless solid-colour backdrop (helper of audit-window-shape.ps1)
#
# SAFETY: this window covers the user's whole screen. It must NEVER outlive its audit:
#   1. hard timeout  -- closes itself after -MaxSeconds (default 20) no matter what
#   2. Esc / any click / any key closes it
#   3. try/finally   -- the form is always disposed, even on an exception
#   4. callers (audit-window-shape.ps1) additionally Stop-Process this child in finally
param([int]$v, [int]$MaxSeconds = 20)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public static class D { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
[void][D]::SetProcessDPIAware()
[Windows.Forms.Application]::EnableVisualStyles()
$f = $null; $timer = $null
try {
  $f = New-Object Windows.Forms.Form
  $f.FormBorderStyle = 'None'; $f.StartPosition = 'Manual'
  $f.Bounds = [Windows.Forms.Screen]::PrimaryScreen.Bounds
  $f.BackColor = [Drawing.Color]::FromArgb($v,$v,$v); $f.ShowInTaskbar = $false
  $f.KeyPreview = $true
  $f.Add_KeyDown({ param($s, $e) $s.Close() })
  $f.Add_MouseDown({ param($s, $e) $s.Close() })
  $timer = New-Object Windows.Forms.Timer
  $timer.Interval = [Math]::Max(1, $MaxSeconds) * 1000
  $timer.Add_Tick({ $timer.Stop(); $f.Close() })
  $timer.Start()
  $f.Show(); [Windows.Forms.Application]::Run($f)
} finally {
  if ($timer) { $timer.Stop(); $timer.Dispose() }
  if ($f) { $f.Dispose() }
}