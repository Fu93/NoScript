import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const html = readFileSync(resolve(__dirname, '../../renderer/index.html'), 'utf8')
const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? ''
const dir = (name: string): string[] => (csp.split(';').map((s) => s.trim()).find((s) => s.startsWith(name + ' ')) ?? '').split(/\s+/).slice(1)

describe('renderer CSP 嚴格度', () => {
  it('存在 CSP,且 default-src 只有 self', () => {
    expect(csp).not.toBe('')
    expect(dir('default-src')).toEqual(["'self'"])
  })
  it('connect-src 不得是萬用字元 * 或 https:/http:(雲端 STT 走 main 的 IPC,renderer 不需要任意連線)', () => {
    const c = dir('connect-src')
    expect(c.length).toBeGreaterThan(0)
    for (const bad of ['*', 'https:', 'http:', 'ws:', 'wss:']) expect(c).not.toContain(bad)
    // 只允許:自己、app:、blob/data,與模型下載必要的 HuggingFace / onnxruntime CDN
    for (const s of c) expect(s).toMatch(/^('self'|app:|blob:|data:|https:\/\/(\*\.)?(huggingface\.co|hf\.co)|https:\/\/cdn\.jsdelivr\.net)$/)
  })
  it('script-src 不含 unsafe-inline / unsafe-eval / 任意 https', () => {
    const s = dir('script-src')
    expect(s).not.toContain("'unsafe-inline'")
    expect(s).not.toContain("'unsafe-eval'")
    expect(s.some((x) => x.startsWith('http'))).toBe(false)
  })
  it('封死 object / base / form / frame', () => {
    expect(dir('object-src')).toEqual(["'none'"])
    expect(dir('base-uri')).toEqual(["'none'"])
    expect(dir('form-action')).toEqual(["'none'"])
    expect(dir('frame-src')).toEqual(["'none'"])
  })
})