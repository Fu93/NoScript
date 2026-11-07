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
