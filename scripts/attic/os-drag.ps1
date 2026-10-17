param([int]$X,[int]$Y,[int]$DX=80,[int]$DY=40)
Add-Type @"
using System; using System.Runtime.InteropServices;
public class M2 { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool SetCursorPos(int x,int y);
[DllImport("user32.dll")] public static extern void mouse_event(uint f,uint dx,uint dy,uint d,UIntPtr e); }
"@
[M2]::SetProcessDPIAware() | Out-Null
[M2]::SetCursorPos($X,$Y) | Out-Null
Start-Sleep -Milliseconds 60
[M2]::mouse_event(2,0,0,0,[UIntPtr]::Zero)
for($i=1;$i -le 10;$i++){ [M2]::SetCursorPos($X+[int]($DX*$i/10),$Y+[int]($DY*$i/10)) | Out-Null; Start-Sleep -Milliseconds 25 }
Start-Sleep -Milliseconds 60
[M2]::mouse_event(4,0,0,0,[UIntPtr]::Zero)