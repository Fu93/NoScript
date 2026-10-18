import type { JSX } from 'react'
import { useEffect, useState } from 'react'
import { cssDpiFromPhysical } from '@shared/edidSize'
import { ASSUMED_SCREEN_DPI, dpiFromSpec, loadScreenDpi, saveScreenDpi, type ScreenDpi } from '../../lib/screenDpi'

export interface ScreenSummary { text: string; tag: '量測' | '手動' | '預設'; ok: boolean }

/** 第 5 步:螢幕實體尺寸。預設自動(EDID),只有讀不到才展開手動欄位。 */
export function ScreenSizeCard({ onNext, onResolved }: { onNext: () => void; onResolved: (s: ScreenSummary) => void }): JSX.Element {
  const store = typeof localStorage === 'undefined' ? undefined : localStorage
  const [saved, setSaved] = useState<ScreenDpi>(() => loadScreenDpi(store))
  const [edid, setEdid] = useState<{ dpi: number; label: string } | null | undefined>(undefined)
  const [manual, setManual] = useState(false)
  const [diag, setDiag] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const nativeW = Math.round(window.screen.width * window.devicePixelRatio)
  const nativeH = Math.round(window.screen.height * window.devicePixelRatio)

  useEffect(() => {
    let alive = true
    void window.api
      .displaySize()
      .then((r) => {
        if (!alive) return
        const dpi = r.ok && r.widthMm && r.nativePxW && r.scaleFactor ? cssDpiFromPhysical(r.widthMm, r.nativePxW, r.scaleFactor) : null
        setEdid(dpi ? { dpi, label: `${Math.round(r.widthMm ?? 0)}×${Math.round(r.heightMm ?? 0)} mm` } : null)
      })
      .catch(() => alive && setEdid(null))
    return () => { alive = false }
  }, [nativeW])

  const eff: { dpi: number; src: ScreenSummary['tag'] } =
    saved.source !== 'assumed' ? { dpi: saved.cssDpi, src: '手動' } : edid ? { dpi: edid.dpi, src: '量測' } : { dpi: ASSUMED_SCREEN_DPI.cssDpi, src: '預設' }
  useEffect(() => {
    onResolved({
      text: eff.src === '量測' && edid ? `${edid.label}(螢幕 EDID)→ ${eff.dpi} dpi` : `${eff.dpi} dpi`,
      tag: eff.src,
      ok: eff.src !== '預設'
    })
  }, [eff.dpi, eff.src, edid, onResolved])

  const showManual = manual || edid === null
  return (
    <div className="card space-y-4 p-6" data-testid="cal-screen-card">
      <div className="text-sm font-medium">螢幕實體尺寸</div>
      {edid === undefined && <div className="text-xs text-ink-400">正在讀取螢幕資訊…</div>}
      {edid && saved.source === 'assumed' && (
        <div className="rounded-lg border border-rule bg-ink-850 p-3 text-xs text-ink-300" data-dpi-source="edid">
          <span className="font-medium text-ok-600">已自動取得</span> {edid.label}(螢幕 EDID)→ {edid.dpi} dpi。EDID 回報面板可視區,誤差通常 ±1–2%。
        </div>
      )}
      {saved.source !== 'assumed' && (
        <div className="rounded-lg border border-rule bg-ink-850 p-3 text-xs text-ink-300">
          目前採用你<span className="font-medium">手動設定</span>的 {saved.cssDpi} dpi。
          <button className="btn-ghost ml-2 text-xs" onClick={() => { saveScreenDpi(store, null); setSaved(ASSUMED_SCREEN_DPI) }}>改回自動</button>
        </div>
      )}
      {edid === null && (
        <div className="text-xs text-ink-400">這台螢幕讀不到可信的實體尺寸(外接/虛擬螢幕或系統不提供)。請填螢幕規格上的對角線英寸;不填則以 96 dpi 假設。</div>
      )}
      {showManual && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-ink-300">
          <input aria-label="螢幕對角線,單位英寸" type="number" min={5} max={100} step={0.1} placeholder="例如 15.6" className="input w-28" value={diag} onChange={(e) => setDiag(e.target.value)} />
          <span>英寸(原生 {nativeW}×{nativeH})</span>
          <button
            className="btn-outline text-xs"
            onClick={() => {
              const d = dpiFromSpec(nativeW, nativeH, Number(diag), window.devicePixelRatio)
              if (!d) { setMsg('算不出合理的 dpi,請確認對角線英寸(5–100)。'); return }
              saveScreenDpi(store, d); setSaved(d); setMsg(null)
            }}
          >
            套用
          </button>
          {msg && <span className="text-warn" role="alert">{msg}</span>}
        </div>
      )}
      <div className="flex items-center gap-2">
        <button className="btn-primary" onClick={onNext} disabled={edid === undefined}>下一步</button>
        {edid && !showManual && <button className="btn-ghost text-xs" onClick={() => setManual(true)}>數值不對?手動修改</button>}
      </div>
    </div>
  )
}
