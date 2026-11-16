import { execFile } from 'node:child_process'
import { screen } from 'electron'
import { matchDisplaySizeMm, sizeMmFromEdid, type GdiDisplay, type MonitorEdid } from '@shared/edidSize'

/**
 * displayInfo.ts — Windows:讀 EDID 取得螢幕實體尺寸(不需管理員)。
 * PowerShell:WMI WmiMonitorBasicDisplayParams(只含目前作用中的螢幕)→ 登錄 EDID;
 * EnumDisplayDevices/EnumDisplaySettings 取得每個 GDI 螢幕的原生解析度與對應的 monitor code。
 * macOS 的 CGDisplayScreenSize 沒有實作(無法在這台機器實測),回 null → 退回手動/假設。
 */
const PS = `
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition '
using System; using System.Runtime.InteropServices;
public class DD {
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct DISPLAY_DEVICE { public int cb; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string DeviceName; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string DeviceString; public int StateFlags; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string DeviceID; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=128)] public string DeviceKey; }
 [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)] public struct DEVMODE { [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string dmDeviceName; public short dmSpecVersion, dmDriverVersion, dmSize, dmDriverExtra; public int dmFields; public int dmPositionX, dmPositionY; public int dmDisplayOrientation, dmDisplayFixedOutput; public short dmColor, dmDuplex, dmYResolution, dmTTOption, dmCollate; [MarshalAs(UnmanagedType.ByValTStr, SizeConst=32)] public string dmFormName; public short dmLogPixels; public int dmBitsPerPel, dmPelsWidth, dmPelsHeight, dmDisplayFlags, dmDisplayFrequency, dmICMMethod, dmICMIntent, dmMediaType, dmDitherType, dmReserved1, dmReserved2, dmPanningWidth, dmPanningHeight; }
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool EnumDisplayDevices(string d, int i, ref DISPLAY_DEVICE dd, int f);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern bool EnumDisplaySettings(string d, int m, ref DEVMODE dm);
}
'
$gdi=@(); $i=0
while($true){ $dd=New-Object DD+DISPLAY_DEVICE; $dd.cb=[Runtime.InteropServices.Marshal]::SizeOf($dd); if(-not [DD]::EnumDisplayDevices([NullString]::Value,$i,[ref]$dd,0)){break}; $i++
 if(($dd.StateFlags -band 1) -eq 0){continue}
 $dm=New-Object DD+DEVMODE; $dm.dmSize=[Runtime.InteropServices.Marshal]::SizeOf($dm)
 if(-not [DD]::EnumDisplaySettings($dd.DeviceName,-1,[ref]$dm)){continue}
 $m=New-Object DD+DISPLAY_DEVICE; $m.cb=[Runtime.InteropServices.Marshal]::SizeOf($m)
 $code=''; if([DD]::EnumDisplayDevices($dd.DeviceName,0,[ref]$m,0)){ $p=$m.DeviceID.Split([char]92); if($p.Length -ge 2){$code=$p[1]} }
 $gdi+=[pscustomobject]@{x=$dm.dmPositionX;y=$dm.dmPositionY;pxW=$dm.dmPelsWidth;pxH=$dm.dmPelsHeight;primary=(($dd.StateFlags -band 4) -ne 0);code=$code}
}
$edids=@()
Get-CimInstance -Namespace root\\wmi -ClassName WmiMonitorBasicDisplayParams | % {
 $inst=$_.InstanceName -replace '_\\d+$',''; $parts=$inst.Split([char]92); $code=$parts[1]
 $e=(Get-ItemProperty ('HKLM:\\SYSTEM\\CurrentControlSet\\Enum\\'+$inst+'\\Device Parameters') -ErrorAction SilentlyContinue).EDID
 $edids+=[pscustomobject]@{code=$code;edid=@($e);cmW=$_.MaxHorizontalImageSize;cmH=$_.MaxVerticalImageSize}
}
@{gdi=$gdi;edids=$edids} | ConvertTo-Json -Depth 4 -Compress
`

type EdidRaw = { code: string; edid: number[] | number | null; cmW: number; cmH: number }
interface Raw {
  gdi: GdiDisplay[] | GdiDisplay
  edids: EdidRaw[] | EdidRaw
}

function arr<T>(v: T[] | T | null | undefined): T[] {
  if (v === undefined || v === null) return []
  return Array.isArray(v) ? v : [v]
}

export interface DisplaySizeResult {
  ok: boolean
  widthMm?: number
  heightMm?: number
  nativePxW?: number
  nativePxH?: number
  scaleFactor?: number
  code?: string
  reason?: string
}

let cache: Raw | null = null
/** 快取壽命:模組級快取原本永不失效 —— 使用者換螢幕/改解析度後在同一 session 重跑
 *  「個人化校準」,拿到的是舊螢幕的實體尺寸,眼距與字級會靜默錯誤。校準是使用者
 *  主動動作、15 秒一次的 PowerShell 查詢也不貴,短 TTL 就夠。 */
const EDID_CACHE_MS = 30_000
let cacheAt = 0

function runPs(): Promise<Raw | null> {
  if (cache && Date.now() - cacheAt < EDID_CACHE_MS) return Promise.resolve(cache)
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(PS, 'utf16le').toString('base64')],
      { timeout: 15000, windowsHide: true, maxBuffer: 1 << 20 },
      (err, stdout) => {
        if (err) return resolve(null)
        try {
          cache = JSON.parse(stdout) as Raw
          cacheAt = Date.now()
          resolve(cache)
        } catch {
          resolve(null)
        }
      }
    )
  })
}

/** 指定 Electron display(預設主螢幕)的實體尺寸;取不到回 ok:false 與原因,呼叫端退回手動/假設 */
export async function getDisplaySize(displayId?: number): Promise<DisplaySizeResult> {
  if (process.platform !== 'win32') return { ok: false, reason: 'unsupported-platform' }
  const d = displayId != null ? screen.getAllDisplays().find((x) => x.id === displayId) : screen.getPrimaryDisplay()
  if (!d) return { ok: false, reason: 'no-display' }
  const raw = await runPs()
  if (!raw) return { ok: false, reason: 'edid-read-failed' }
  const nativePxW = Math.round(d.size.width * d.scaleFactor)
  const nativePxH = Math.round(d.size.height * d.scaleFactor)
  const edids: MonitorEdid[] = []
  for (const e of arr(raw.edids)) {
    const bytes = arr(e.edid as number[] | number).filter((n): n is number => typeof n === 'number')
    const s = sizeMmFromEdid(bytes) ?? (e.cmW > 0 && e.cmH > 0 ? { widthMm: e.cmW * 10, heightMm: e.cmH * 10 } : null)
    if (s) edids.push({ code: e.code, ...s })
  }
  const primary = d.id === screen.getPrimaryDisplay().id
  const m = matchDisplaySizeMm({ pxW: nativePxW, pxH: nativePxH, primary }, arr(raw.gdi), edids)
  if (!m) return { ok: false, reason: 'no-match-or-implausible', nativePxW, nativePxH, scaleFactor: d.scaleFactor }
  return { ok: true, widthMm: m.widthMm, heightMm: m.heightMm, code: m.code, nativePxW, nativePxH, scaleFactor: d.scaleFactor }
}
