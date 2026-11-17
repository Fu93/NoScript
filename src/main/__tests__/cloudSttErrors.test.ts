import { describe, expect, it } from 'vitest'
import { cloudSttHttpFailure, cloudSttThrownFailure, readableDetail } from '../cloudSttErrors'

const HTML = '<!DOCTYPE html><html><head><title>502 Bad Gateway</title></head><body>nginx</body></html>'

describe('雲端語音辨識的失敗說明（第十二輪 P3-4）', () => {
  it('500 + HTML：不貼 HTML 原文，說中文', () => {
    const r = cloudSttHttpFailure(500, HTML)
    expect(r.error).toContain('暫時出問題（500）')
    expect(r.error).not.toMatch(/<|DOCTYPE|nginx/)
    expect(r.fatal).toBeUndefined()
  })
  it('401/403/404 是設定錯誤 → fatal，並說去哪改', () => {
    for (const st of [401, 403]) {
      const r = cloudSttHttpFailure(st, '{"error":{"message":"Incorrect API key provided"}}')
      expect(r.fatal).toBe(true)
      expect(r.error).toContain('API Key')
      expect(r.error).toContain('Incorrect API key')
    }
    const nf = cloudSttHttpFailure(404, '')
    expect(nf.fatal).toBe(true)
    expect(nf.error).toContain('Base URL')
  })
  it('429／413 不 fatal', () => {
    expect(cloudSttHttpFailure(429, '').fatal).toBeUndefined()
    expect(cloudSttHttpFailure(413, '').fatal).toBeUndefined()
  })
  it('readableDetail：JSON 取 message、長文／多行／HTML 丟掉', () => {
    expect(readableDetail('{"message":"quota exceeded"}')).toBe('quota exceeded')
    expect(readableDetail(HTML)).toBe('')
    expect(readableDetail('a\nb')).toBe('')
    expect(readableDetail('x'.repeat(500))).toBe('')
    expect(readableDetail('Bad request')).toBe('Bad request')
  })
  it('逾時：不再顯示英文 The operation was aborted due to timeout', () => {
    const e = new DOMException('The operation was aborted due to timeout', 'TimeoutError')
    const r = cloudSttThrownFailure(e)
    expect(r.error).toContain('逾時')
    expect(r.error).not.toMatch(/aborted/i)
  })
  it('回的不是 JSON：不再顯示 Unexpected token，並視為 fatal', () => {
    let err: unknown
    try {
      JSON.parse('<html>')
    } catch (e) {
      err = e
    }
    const r = cloudSttThrownFailure(err)
    expect(r.error).not.toMatch(/Unexpected token/)
    expect(r.error).toContain('不是 JSON')
    expect(r.fatal).toBe(true)
  })
  it('連不上：中文；轉址被擋：fatal', () => {
    expect(cloudSttThrownFailure(new TypeError('fetch failed')).error).toContain('無法連線')
    const r = cloudSttThrownFailure(new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } }))
    expect(r.error).toContain('無法連線')
    expect(cloudSttThrownFailure(new Error('unexpected redirect')).fatal).toBe(true)
  })
  it('不認得的例外：原訊息交回', () => {
    expect(cloudSttThrownFailure(new Error('boom')).error).toBe('boom')
  })
})
