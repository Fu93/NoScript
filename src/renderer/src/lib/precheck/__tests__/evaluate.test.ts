import { describe, expect, it } from 'vitest'
import { evaluatePrecheck, fontAdvice, formatPrecheckReport, overallOf, type CheckId, type PrecheckInputs } from '../evaluate'
import { visualAngleDeg } from '../../calibration'

const SCREEN = { workArea: { x: 0, y: 0, width: 1920, height: 1040 }, primary: true }
const GOOD: PrecheckInputs = {
  platform: 'win32',
  captureProtected: true,
  scriptChars: 500,
  mic: 'ok',
  camera: 'ok',
  fontSize: 30,
  viewingDistanceCm: 50,
  overlay: { exists: true, visible: true, bounds: { x: 600, y: 0, width: 720, height: 260 } },
  displays: [SCREEN],
  clickThrough: false,
  sttEngine: 'local',
  cloudConfigured: true,
  modelCached: true,
  modelLabel: 'base',
  disk: { ok: true, freeBytes: 50 * 1024 ** 3 }
}
const run = (patch: Partial<PrecheckInputs>): Record<CheckId, ReturnType<typeof evaluatePrecheck>[number]> =>
  Object.fromEntries(evaluatePrecheck({ ...GOOD, ...patch }).map((r) => [r.id, r])) as never

describe('錄影前自檢:每一項的每個狀態', () => {
  it('全部健康 → 全通過(唯一的按鈕是浮層開著時的「關閉浮層」)', () => {
    const r = evaluatePrecheck(GOOD)
    expect(r).toHaveLength(9)
    expect(overallOf(r)).toBe('pass')
    expect(r.filter((x) => x.fix).map((x) => x.fix!.id)).toEqual(['hide-overlay'])
  })
  it('講稿:空=失敗並可前往;太短=警告', () => {
    expect(run({ scriptChars: 0 }).script).toMatchObject({ status: 'fail', fix: { id: 'goto-scripts' } })
    expect(run({ scriptChars: 5 }).script.status).toBe('warn')
  })
  it('擷取隱形:關=失敗+一鍵開;Win 通過;Mac=警告且講限制;其他=警告', () => {
    expect(run({ captureProtected: false }).capture).toMatchObject({ status: 'fail', fix: { id: 'enable-capture-protection' } })
    expect(run({}).capture.status).toBe('pass')
    const mac = run({ platform: 'darwin' }).capture
    expect(mac.status).toBe('warn')
    expect(mac.guidance).toMatch(/ScreenCaptureKit|預錄/)
    expect(mac.detail).toMatch(/未實機驗證/)
    expect(run({ platform: 'linux' }).capture.status).toBe('warn')
  })
  it('擷取隱形 × Mac Beta:啟用時顯示狀態,但仍是警告且不宣稱保證;失敗/不可用帶原因;非 Mac 不顯示', () => {
    const on = run({ platform: 'darwin', macBeta: { state: 'enabled', reason: 'applied' } }).capture
    expect(on.status).toBe('warn')
    const text = `${on.detail} ${on.guidance}`
    expect(text).toMatch(/Beta/)
    expect(text).toMatch(/未實機驗證/)
    expect(text).not.toMatch(/保證隱形|一定看不到/)
    const bad = run({ platform: 'darwin', macBeta: { state: 'failed', reason: 'cg-error', detail: 'CGError 1001' } }).capture
    expect(bad.status).toBe('warn')
    expect(bad.guidance).toContain('1001')
    const na = run({ platform: 'darwin', macBeta: { state: 'unavailable', reason: 'symbol-missing', detail: 'CGSSetWindowCaptureExcludeShape' } }).capture
    expect(na.guidance).toContain('不可用')
    const off = run({ platform: 'darwin', macBeta: { state: 'off', reason: 'user-off' } }).capture
    expect(`${off.detail} ${off.guidance}`).not.toMatch(/Beta/)
    expect(`${run({ platform: 'win32', macBeta: { state: 'enabled', reason: 'applied' } }).capture.guidance}`).not.toMatch(/Beta/)
  })
  it('麥克風:denied/not-found=失敗,busy/unknown=警告,都有重新檢查', () => {
    expect(run({ mic: 'denied' }).mic).toMatchObject({ status: 'fail', fix: { id: 'recheck' } })
    expect(run({ mic: 'not-found' }).mic.status).toBe('fail')
    expect(run({ mic: 'busy' }).mic.status).toBe('warn')
    expect(run({ mic: 'unknown' }).mic.status).toBe('warn')
    expect(run({ mic: 'denied' }).mic.guidance).toMatch(/隱私權/)
  })
  it('攝影機:任何問題最多警告(不影響提詞)', () => {
    for (const c of ['denied', 'not-found', 'busy', 'unknown'] as const) expect(run({ camera: c }).camera.status).toBe('warn')
  })
  it('字級與距離:舒適=通過;未校準=警告;過小/過大=失敗並給建議字級', () => {
    expect(run({}).font.status).toBe('pass')
    expect(run({ viewingDistanceCm: null }).font).toMatchObject({ status: 'warn', fix: { id: 'goto-calibration' } })
    const small = run({ fontSize: 14 }).font
    expect(small.status).toBe('fail')
    expect(small.fix?.id).toBe('apply-font')
    const adv = small.fix?.arg as number
    const ang = visualAngleDeg(50, adv)
    expect(ang).toBeGreaterThan(0.9)
    expect(ang).toBeLessThan(1.1)
    expect(run({ fontSize: 100 }).font.status).toBe('fail')
    // 中間地帶:警告
    expect(run({ fontSize: 18 }).font.status).toBe('warn')
    expect(run({ fontSize: 22 }).font.status).toBe('pass')
  })
  it('fontAdvice 與 visualAngleDeg 互為反推(1.0° ±0.05)', () => {
    for (const d of [40, 60, 80, 120]) expect(Math.abs(visualAngleDeg(d, fontAdvice(d)) - 1)).toBeLessThan(0.05)
  })
  it('浮層位置:完整=通過;隱藏/未建立=警告+顯示;超出一部分=警告;完全在外=失敗;副螢幕=警告', () => {
    const hidden = run({ overlay: { exists: true, visible: false, bounds: null } })['overlay-pos']
    expect(hidden).toMatchObject({ status: 'warn', fix: { id: 'show-overlay' } })
    expect(run({ overlay: { exists: false, visible: false, bounds: null } })['overlay-pos'].detail).toMatch(/尚未建立/)
    const part = run({ overlay: { exists: true, visible: true, bounds: { x: 1500, y: 0, width: 720, height: 260 } } })['overlay-pos']
    expect(part.status).toBe('warn')
    expect(part.detail).toMatch(/超出/)
    const out = run({ overlay: { exists: true, visible: true, bounds: { x: 3000, y: 0, width: 720, height: 260 } } })['overlay-pos']
    expect(out).toMatchObject({ status: 'fail', fix: { id: 'recenter-overlay' } })
    const second = { workArea: { x: 1920, y: 0, width: 1920, height: 1040 }, primary: false }
    const onSecond = run({ displays: [SCREEN, second], overlay: { exists: true, visible: true, bounds: { x: 2400, y: 0, width: 720, height: 260 } } })['overlay-pos']
    expect(onSecond.status).toBe('warn')
    expect(onSecond.detail).toMatch(/副螢幕/)
    const onPrimaryMulti = run({ displays: [SCREEN, second] })['overlay-pos']
    expect(onPrimaryMulti.status).toBe('pass')
    expect(onPrimaryMulti.detail).toMatch(/2 個螢幕/)
  })
  it('跟讀模型:雲端=通過;已下載=通過;未下載/未知=警告', () => {
    // 雲端引擎:跟讀仍用本機模型,但端點沒填齊時要 warn(Calibration 對同一組
    // 設定 fail-fast;自檢提前說)
    expect(
      run({ sttEngine: 'cloud', cloudConfigured: false, modelCached: true }).model.status
    ).toBe('warn')
    expect(
      run({ sttEngine: 'cloud', cloudConfigured: true, modelCached: false }).model.status
    ).toBe('warn')
    expect(run({ modelCached: true }).model.status).toBe('pass')
    expect(run({ modelCached: false }).model.status).toBe('warn')
    expect(run({ modelCached: null }).model.status).toBe('warn')
  })
  it('滑鼠穿透開啟=警告+一鍵關閉', () => {
    expect(run({ clickThrough: true })['click-through']).toMatchObject({ status: 'warn', fix: { id: 'disable-click-through' } })
  })
  it('磁碟:充足/不足/極少/讀不到', () => {
    expect(run({}).disk.status).toBe('pass')
    expect(run({ disk: { ok: true, freeBytes: 1 * 1024 ** 3 } }).disk.status).toBe('warn')
    expect(run({ disk: { ok: true, freeBytes: 100 * 1024 ** 2 } }).disk.status).toBe('fail')
    expect(run({ disk: { ok: false } }).disk.status).toBe('skipped')
    expect(run({ disk: null }).disk.status).toBe('skipped')
  })
  it('總結取最糟;報告含每一項與指引', () => {
    const r = evaluatePrecheck({ ...GOOD, mic: 'denied', clickThrough: true })
    expect(overallOf(r)).toBe('fail')
    const t = formatPrecheckReport(r, new Date('2026-10-18T10:00:00Z'), '0.2.0')
    expect(t).toMatch(/結論：有失敗項目/)
    expect(t).toMatch(/\[失敗\] 麥克風/)
    expect(t).toMatch(/\[警告\] 滑鼠穿透/)
    expect(t).toMatch(/→ 到系統/)
    expect(t.split('\n').filter((l) => l.startsWith('[')).length).toBe(9)
  })
})