<#
 audit-window-shape.ps1 -- real-desktop window-layer audit for the overlay.
 Opens the BUILT app (npm run build first), puts a borderless solid-colour form
 behind it (white/gray/black), grabs the overlay's screen rect with GDI
 CopyFromScreen and asserts every pixel outside the rounded shape == backdrop.
 Cross-check: PrintWindow(PW_RENDERFULLCONTENT) alpha at the corner.
 Limits: GDI CopyFromScreen reads the DWM-composed desktop (what the user sees)
 but needs an interactive unlocked session; PrintWindow shows the window's own
 surface only. Exit code 1 = at least one corner leaks.
 Usage: powershell -File scripts\audit-window-shape.ps1 [-OutDir <dir>] [-Tag before|after]
#>
param(
  [string]$OutDir = (Join-Path $PSScriptRoot '..\docs\audit\window-shape'),
  [string]$Tag = 'run',
  [int]$CaptureProtected = 0,
  [string]$Exe = '',          # packaged/installed exe to audit instead of node_modules electron (uses --user-data-dir)
  [string]$Shapes = 'pill,expanded',
  [int]$Tol = 8
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class W {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte sc, uint fl, UIntPtr ex);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint f);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out RECT r, int s);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  public static List<IntPtr> ForPids(HashSet<uint> pids) {
    var l = new List<IntPtr>();
    EnumWindows((h, x) => { uint p; GetWindowThreadProcessId(h, out p);
      if (pids.Contains(p) && IsWindowVisible(h)) { var c = new StringBuilder(64); GetClassName(h, c, 64); if (c.ToString() == "Chrome_WidgetWin_1") l.Add(h); }
      return true; }, IntPtr.Zero);
    return l; }
  public static string Title(IntPtr h) { var s = new StringBuilder(256); GetWindowText(h, s, 256); return s.ToString(); }
  public static RECT Frame(IntPtr h) { RECT r; DwmGetWindowAttribute(h, 9, out r, 16); return r; }
  public static int Attr(IntPtr h, int a) { int v; int hr = DwmGetWindowAttribute(h, a, out v, 4); return hr == 0 ? v : int.MinValue; }
}
"@
[void][W]::SetProcessDPIAware()
Add-Type -AssemblyName System.Windows.Forms
# The overlay must be fully on screen: CopyFromScreen cannot read pixels past the screen edge, so any
# corner that hangs off-screen would read as 'not transparent' and fail for a reason unrelated to shape.
# CI runners have a 1024x768 desktop while the fixed x=560 puts a 720-wide panel's right edge at 1280.
# We only move the window left until it fits; the pixel thresholds below are untouched.
$screenW = [Windows.Forms.Screen]::PrimaryScreen.Bounds.Width
Write-Host "[env] primary screen width = $screenW"
$bgScript = Join-Path $PSScriptRoot 'audit-window-shape-bg.ps1'

function Launch-App([string]$shape) {
  $ud = Join-Path $env:TEMP ("ns-shape-ud-" + $shape + "-" + [guid]::NewGuid().ToString("N").Substring(0,8))
  if (Test-Path $ud) { Remove-Item -Recurse -Force $ud }
  New-Item -ItemType Directory -Force -Path $ud | Out-Null
  $ovW = if ($shape -eq 'expanded') { 720 } else { 320 }
  $ovX = [Math]::Max(0, [Math]::Min(560, $screenW - $ovW - 40))
  $ov = @{ compact = ($shape -eq 'pill'); lensMode = $false; clickThrough = $false; captureProtected = [bool]$CaptureProtected; x = $ovX; y = 40 }
  if ($shape -eq 'expanded') { $ov.width = 720; $ov.height = 260 }
  $json = @{ overlay = $ov } | ConvertTo-Json -Depth 5
  [IO.File]::WriteAllText((Join-Path $ud 'settings.json'), $json, (New-Object Text.UTF8Encoding $false))
  if ($Exe -ne '') { return (Start-Process -FilePath $Exe -ArgumentList "--user-data-dir=`"$ud`"" -PassThru) }
  $env:AI_TP_E2E = '1'; $env:AI_TP_E2E_USERDATA = $ud; $env:AI_TP_AUDIT = '1'
  $exe = Join-Path $root 'node_modules\electron\dist\electron.exe'
  Start-Process -FilePath $exe -ArgumentList '.' -WorkingDirectory $root -PassThru
}

function Get-Pids($p) {
  $set = New-Object 'System.Collections.Generic.HashSet[uint32]'
  [void]$set.Add([uint32]$p.Id)
  Get-CimInstance Win32_Process | Where-Object { $_.ParentProcessId -eq $p.Id } | ForEach-Object { [void]$set.Add([uint32]$_.ProcessId) }
  , $set
}

function Zoom($bmp, $x, $y, $n, $scale, $path) {
  $o = New-Object Drawing.Bitmap ($n*$scale), ($n*$scale)
  $g = [Drawing.Graphics]::FromImage($o)
  $g.InterpolationMode = 'NearestNeighbor'; $g.PixelOffsetMode = 'Half'
  $g.DrawImage($bmp, (New-Object Drawing.Rectangle 0,0,($n*$scale),($n*$scale)), (New-Object Drawing.Rectangle $x,$y,$n,$n), 'Pixel')
  $g.Dispose(); $o.Save($path, [Drawing.Imaging.ImageFormat]::Png); $o.Dispose()
}

$results = @(); $fail = 0
# Every child process we start (app + fullscreen backdrops). The finally below force-kills whatever is left,
# so an exception / Ctrl+C can never leave a fullscreen solid window locking the user's screen.
$script:bgProcs = New-Object System.Collections.ArrayList
$script:appProcs = New-Object System.Collections.ArrayList
function Stop-Leftovers {
  foreach ($b in $script:bgProcs) { try { if ($b -and -not $b.HasExited) { Stop-Process -Id $b.Id -Force -ErrorAction SilentlyContinue } } catch {} }
  foreach ($a in $script:appProcs) { try { if ($a -and -not $a.HasExited) { Stop-Process -Id $a.Id -Force -ErrorAction SilentlyContinue } } catch {} }
  # belt and braces: any helper still running by script name
  Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like '*audit-window-shape-bg.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
}
try {
foreach ($shape in ($Shapes -split ',')) {
  $app = Launch-App $shape
  [void]$script:appProcs.Add($app)
  # the overlay is created hidden; show it the way a user does: the real global hotkey Ctrl+Alt+T
  Start-Sleep -Seconds 9
  foreach ($k in 0x11,0x12,0x54) { [W]::keybd_event([byte]$k, 0, 0, [UIntPtr]::Zero) }
  foreach ($k in 0x54,0x12,0x11) { [W]::keybd_event([byte]$k, 0, 2, [UIntPtr]::Zero) }
  $deadline = (Get-Date).AddSeconds(30); $ovh = [IntPtr]::Zero
  while ((Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 700
    $wins = [W]::ForPids((Get-Pids $app))
    $cand = @($wins | Where-Object { $rr = New-Object W+RECT; [void][W]::GetWindowRect($_, [ref]$rr); $rr.L -gt -20000 -and (($rr.R-$rr.L) * ($rr.B-$rr.T)) -lt 3000000 })
    if ($cand.Count -ge 1) { $ovh = $cand[0]; break }
  }
  if ($ovh -eq [IntPtr]::Zero) { Write-Host "[$shape] overlay window not found"; foreach ($q in $wins) { $rq = New-Object W+RECT; [void][W]::GetWindowRect($q, [ref]$rq); Write-Host ("  win " + [W]::Title($q) + " " + ($rq.R-$rq.L) + "x" + ($rq.B-$rq.T)) }; $fail++; Stop-Process -Id $app.Id -Force; continue }
  foreach ($hh in [W]::ForPids((Get-Pids $app))) { if ($hh -ne $ovh) { [void][W]::ShowWindow($hh, 6) } }
  Start-Sleep -Milliseconds 1500
  $r = New-Object W+RECT; [void][W]::GetWindowRect($ovh, [ref]$r)
  $fr = [W]::Frame($ovh)
  $dpi = [W]::GetDpiForWindow($ovh) / 96.0
  $w = $r.R - $r.L; $h = $r.B - $r.T
  $style = [W]::GetWindowLong($ovh, -16); $ex = [W]::GetWindowLong($ovh, -20)
  $info = [ordered]@{ shape=$shape; rect="$($r.L),$($r.T) ${w}x${h}"; dwmFrame="$($fr.L),$($fr.T) $($fr.R-$fr.L)x$($fr.B-$fr.T)"; dpi=$dpi;
    thickframe=[bool]($style -band 0x40000); layered=[bool]($ex -band 0x80000); topmost=[bool]($ex -band 8);
    dwmCornerPref=[W]::Attr($ovh, 33); dwmBorderColor=('0x{0:X}' -f [W]::Attr($ovh, 34)) }
  Write-Host ("[$shape] " + ($info | ConvertTo-Json -Compress))
  if ($w -le 0 -or $h -le 0) { Write-Host "[$shape] overlay window has no area (app exited?)"; $fail++; Stop-Process -Id $app.Id -Force -ErrorAction SilentlyContinue; continue }
  $radiusCss = if ($shape -eq 'pill') { ($h / $dpi) / 2 } else { 22 }
  $rad = [int][math]::Round($radiusCss * $dpi)
  foreach ($v in 255,128,0) {
    $bgp = Start-Process powershell -ArgumentList '-NoProfile','-STA','-File',$bgScript,$v,'-MaxSeconds','20' -PassThru -WindowStyle Hidden
    [void]$script:bgProcs.Add($bgp)
    Start-Sleep -Milliseconds 1800
    [void][W]::ShowWindow($ovh, 4)
    Start-Sleep -Milliseconds 700
    $bmp = New-Object Drawing.Bitmap $w, $h
    $g = [Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($r.L, $r.T, 0, 0, (New-Object Drawing.Size $w,$h)); $g.Dispose()
    $bad = 0; $total = 0; $worst = 0
    $rect = New-Object Drawing.Rectangle 0,0,$w,$h
    $bd = $bmp.LockBits($rect, 'ReadOnly', 'Format32bppArgb')
    $stride = $bd.Stride
    $buf = New-Object byte[] ($stride * $h); [Runtime.InteropServices.Marshal]::Copy($bd.Scan0, $buf, 0, $buf.Length); $bmp.UnlockBits($bd)
    foreach ($cy in 0,1) { foreach ($cx in 0,1) {
      $ox = if ($cx -eq 0) { $rad } else { $w - 1 - $rad }; $oy = if ($cy -eq 0) { $rad } else { $h - 1 - $rad }
      for ($j = 0; $j -lt $rad; $j++) { for ($i = 0; $i -lt $rad; $i++) {
        $x = if ($cx -eq 0) { $i } else { $w - 1 - $i }; $y = if ($cy -eq 0) { $j } else { $h - 1 - $j }
        $d = [math]::Sqrt(($x-$ox)*($x-$ox) + ($y-$oy)*($y-$oy))
        if ($d -gt $rad + 1.5) {
          $total++; $o = $y*$stride + $x*4
          $dv = [math]::Max([math]::Abs($buf[$o]-$v), [math]::Max([math]::Abs($buf[$o+1]-$v), [math]::Abs($buf[$o+2]-$v)))
          if ($dv -gt $worst) { $worst = $dv }
          if ($dv -gt $Tol) { $bad++ }
        } } } } }
    $vis = 0
    for ($yy = [int]($h*0.3); $yy -lt [int]($h*0.7); $yy += 3) { for ($xx = [int]($w*0.3); $xx -lt [int]($w*0.7); $xx += 3) { $o2 = $yy*$stride + $xx*4; if ([math]::Abs($buf[$o2]-$v) -gt 12) { $vis++ } } }
    $name = "$Tag-$shape-bg$v"
    $bmp.Save((Join-Path $OutDir "$name-full.png"), [Drawing.Imaging.ImageFormat]::Png)
    $zn = [math]::Min([int]($rad + 6), 40)
    Zoom $bmp 0 0 $zn 10 (Join-Path $OutDir "$name-TL.png")
    Zoom $bmp ($w-$zn) 0 $zn 10 (Join-Path $OutDir "$name-TR.png")
    Zoom $bmp 0 ($h-$zn) $zn 10 (Join-Path $OutDir "$name-BL.png")
    Zoom $bmp ($w-$zn) ($h-$zn) $zn 10 (Join-Path $OutDir "$name-BR.png")
    $pb = New-Object Drawing.Bitmap $w, $h, ([Drawing.Imaging.PixelFormat]::Format32bppArgb)
    $pg = [Drawing.Graphics]::FromImage($pb); $dc = $pg.GetHdc(); [void][W]::PrintWindow($ovh, $dc, 2); $pg.ReleaseHdc($dc); $pg.Dispose()
    $pc = $pb.GetPixel(1,1); $pb.Dispose(); $bmp.Dispose()
    # vacuous-pass guard: with WDA_EXCLUDEFROMCAPTURE (captureProtected) the overlay is absent from GDI capture
    # and the corner test would pass trivially. Require visible panel pixels (centre differs from backdrop).
    $visible = $true
    if ($vis -lt 1) { $visible = $false }
    $pass = ($bad -eq 0) -and $visible
    if (-not $pass) { $fail++ }
    $results += [pscustomobject]@{ shape=$shape; bg=$v; outsidePx=$total; visiblePanelPx=$vis; mismatch=$bad; worstDelta=$worst; printWindowCorner="A$($pc.A) R$($pc.R) G$($pc.G) B$($pc.B)"; pass=$pass }
    Write-Host ("  bg=$v outside=$total mismatch=$bad visible=$vis worst=$worst PW(1,1)=A$($pc.A),$($pc.R),$($pc.G),$($pc.B) -> " + $(if ($pass) {'PASS'} else {'FAIL'}))
    Stop-Process -Id $bgp.Id -Force -ErrorAction SilentlyContinue
  }
  Stop-Process -Id $app.Id -Force -ErrorAction SilentlyContinue
  Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and (($_.Path -like "$root\node_modules*") -or ($Exe -ne '' -and $_.Path -eq $Exe)) } | Stop-Process -Force -ErrorAction SilentlyContinue
  Start-Sleep -Seconds 1
}
} finally {
  Stop-Leftovers
}
$results | ConvertTo-Json | Set-Content (Join-Path $OutDir "$Tag-result.json") -Encoding UTF8
$results | Format-Table | Out-String | Write-Host
if ($fail -gt 0) { Write-Host "WINDOW-SHAPE AUDIT: FAIL ($fail)"; exit 1 }
Write-Host 'WINDOW-SHAPE AUDIT: PASS'