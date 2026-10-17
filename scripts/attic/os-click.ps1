param([int]$X,[int]$Y,[int]$Moves=0)
Add-Type @"
using System; using System.Runtime.InteropServices;
public class M { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
[DllImport("user32.dll")] public static extern void mouse_event(uint f,uint dx,uint dy,uint d,UIntPtr e); }
"@
[M]::SetProcessDPIAware() | Out-Null
[M]::SetCursorPos($X-30,$Y-10) | Out-Null
Start-Sleep -Milliseconds 30
[M]::SetCursorPos($X,$Y) | Out-Null
Start-Sleep -Milliseconds 40
[M]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
Start-Sleep -Milliseconds 40
[M]::mouse_event(4,0,0,0,[UIntPtr]::Zero)