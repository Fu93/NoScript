# audit-window-shape-bg.ps1 -- fullscreen borderless solid-colour backdrop (helper of audit-window-shape.ps1)
param([int]$v)
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -TypeDefinition 'using System.Runtime.InteropServices; public static class D { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }'
[void][D]::SetProcessDPIAware()
[Windows.Forms.Application]::EnableVisualStyles()
$f = New-Object Windows.Forms.Form
$f.FormBorderStyle = 'None'; $f.StartPosition = 'Manual'
$f.Bounds = [Windows.Forms.Screen]::PrimaryScreen.Bounds
$f.BackColor = [Drawing.Color]::FromArgb($v,$v,$v); $f.ShowInTaskbar = $false
$f.Show(); [Windows.Forms.Application]::Run($f)