/** main 寫入與備份還原共用的設定形狀檢查。 */
import { DEFAULT_SETTINGS } from './types'

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const UNSAFE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

function unsafeKeyPath(value: unknown): string | null {
  const visiting = new WeakSet<object>()
  const visited = new WeakSet<object>()
  const pending: Array<{ value: unknown; path: string; leave?: boolean }> = [{ value, path: '設定' }]
  while (pending.length) {
    const next = pending.pop()!
    if (!next.value || typeof next.value !== 'object') continue
    if (next.leave) {
      visiting.delete(next.value)
      visited.add(next.value)
      continue
    }
    if (visiting.has(next.value)) return `${next.path}含有循環參照`
    if (visited.has(next.value)) continue
    visiting.add(next.value)
    pending.push({ ...next, leave: true })
    for (const [key, entry] of Object.entries(next.value)) {
      const path = `${next.path}.${key}`
      if (UNSAFE_KEYS.has(key)) return `設定「${path}」是不允許的欄位`
      pending.push({ value: entry, path })
    }
  }
  return null
}

function validateFields(value: Record<string, unknown>, model: Record<string, unknown>, path: string): string | null {
  for (const [key, entry] of Object.entries(value)) {
    const expected = model[key]
    if (expected === undefined || entry === undefined) continue // 舊版/新版的未知欄位照舊保留
    const field = `${path}.${key}`
    if (expected === null) {
      if (key === 'x' || key === 'y') {
        if (entry !== null && !Number.isFinite(entry)) return `設定「${field}」必須是有限數字或 null`
      } // gazeAnchor / profile 的內層在下面另外檢查
    } else if (typeof expected === 'number') {
      if (!Number.isFinite(entry)) return `設定「${field}」必須是有限數字`
    } else if (typeof expected === 'object') {
      if (!isPlainObject(entry)) return `設定「${field}」必須是一個物件`
      const nested = validateFields(entry, expected as Record<string, unknown>, field)
      if (nested) return nested
    } else if (typeof entry !== typeof expected) {
      return `設定「${field}」型別不正確`
    }
  }
  return null
}

function requireFields(value: Record<string, unknown>, fields: readonly string[], path: string): string | null {
  const missing = fields.find((field) => value[field] === undefined)
  return missing ? `設定「${path}.${missing}」缺少必要欄位` : null
}

const SECTIONS = ['overlay', 'stt', 'hotkeys', 'personal'] as const
const NESTED: Array<{ section: string; key: string; nullable: boolean }> = [
  { section: 'overlay', key: 'gazeAnchor', nullable: true },
  { section: 'stt', key: 'cloud', nullable: false },
  { section: 'personal', key: 'profile', nullable: true }
]

/** IPC 寫入路徑的單一字串欄位上限:settings 是唯一無界通道,4KB 足以容納任何合法值 */
const MAX_SETTING_STRING_LEN = 4096

/** IPC 寫入時的形狀+大小閘(比載入路徑嚴格:未知鍵丟棄、字串夾長度)。 */
export function sanitizeSettingsPatch(patch: unknown): Record<string, unknown> | null {
  if (!isPlainObject(patch)) return null
  // 頂層白名單:只准四個已知節;多餘鍵一律丟棄(不是拒絕整筆 — 寬容讓合法呼叫端不受傷)
  const out: Record<string, unknown> = {}
  for (const section of SECTIONS) {
    const value = patch[section]
    if (value === undefined) continue
    if (!isPlainObject(value)) return null
    const model = DEFAULT_SETTINGS[section as keyof typeof DEFAULT_SETTINGS] as unknown as Record<string, unknown> | undefined
    if (!isPlainObject(model)) { out[section] = value; continue }
    const cleaned: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) {
      if (!(k in model)) continue // 未知鍵丟棄
      if (typeof v === 'string' && v.length > MAX_SETTING_STRING_LEN) continue // 超長丟棄
      // 新欄位寫入路徑也夾限(與 mergeLoadedSettings 同一張桌子)
      if (k === 'letterSpacing' && typeof v === 'number') { cleaned[k] = Math.max(0, Math.min(0.2, v)); continue }
      if (k === 'timedScrollMin' && typeof v === 'number') { cleaned[k] = Math.max(0, Math.min(30, Math.round(v))); continue }
      cleaned[k] = v
    }
    out[section] = cleaned
  }
  // stt.cloud 是嵌套物件,也要過白名單
  if (isPlainObject(out.stt) && isPlainObject((out.stt as Record<string, unknown>).cloud)) {
    const cloudModel = DEFAULT_SETTINGS.stt.cloud as unknown as Record<string, unknown>
    const cloud = (out.stt as Record<string, unknown>).cloud as Record<string, unknown>
    const cleanedCloud: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(cloud)) {
      if (!(k in cloudModel)) continue
      if (typeof v === 'string' && v.length > MAX_SETTING_STRING_LEN) continue
      cleanedCloud[k] = v
    }
    ;(out.stt as Record<string, unknown>).cloud = cleanedCloud
  }
  return out
}

export function validateSettingsPatch(patch: unknown): string | null {
  if (!isPlainObject(patch)) return '設定必須是一個物件'
  const unsafe = unsafeKeyPath(patch)
  if (unsafe) return unsafe
  for (const section of SECTIONS) {
    const value = patch[section]
    if (value !== undefined && !isPlainObject(value)) return `設定「${section}」必須是一個物件`
  }
  for (const { section, key, nullable } of NESTED) {
    const parent = patch[section]
    if (!isPlainObject(parent)) continue
    const value = parent[key]
    if (value === undefined || (value === null && nullable)) continue
    if (!isPlainObject(value)) {
      return `設定「${section}.${key}」必須是${nullable ? '物件或 null' : '一個物件'}`
    }
  }
  for (const section of SECTIONS) {
    const value = patch[section]
    if (!isPlainObject(value)) continue
    const issue = validateFields(value, DEFAULT_SETTINGS[section] as unknown as Record<string, unknown>, section)
    if (issue) return issue
  }
  const overlay = patch.overlay
  if (isPlainObject(overlay) && isPlainObject(overlay.gazeAnchor)) {
    const missing = requireFields(overlay.gazeAnchor, ['x', 'y', 'displayId', 'cameraLabel'], 'overlay.gazeAnchor')
    if (missing) return missing
    const issue = validateFields(overlay.gazeAnchor, { x: 0, y: 0, displayId: 0, cameraLabel: '' }, 'overlay.gazeAnchor')
    if (issue) return issue
  }
  const personal = patch.personal
  if (isPlainObject(personal) && isPlainObject(personal.profile)) {
    const missing = requireFields(personal.profile, [
      'calibratedAt', 'ipdMm', 'viewingDistanceCm', 'hfovDeg', 'charsPerMin',
      'sampleSeconds', 'sampleChars', 'derivedFontSize', 'derivedSpeed'
    ], 'personal.profile')
    if (missing) return missing
    const issue = validateFields(personal.profile, {
      calibratedAt: 0, ipdMm: 0, ipdSource: '', ipdErrorMm: 0,
      viewingDistanceCm: 0, hfovDeg: 0, charsPerMin: 0, sampleSeconds: 0,
      sampleChars: 0, derivedFontSize: 0, derivedSpeed: 0,
      scaleRefDistanceCm: 0, scaleRefPixelIpd: 0
    }, 'personal.profile')
    if (issue) return issue
    if (personal.profile.rateSamples !== undefined) {
      if (!Array.isArray(personal.profile.rateSamples) || !personal.profile.rateSamples.every(
        (sample: unknown) => isPlainObject(sample) && Number.isFinite(sample.chars) && Number.isFinite(sample.secs)
      )) return '設定「personal.profile.rateSamples」格式不正確'
    }
  }
  return null
}
