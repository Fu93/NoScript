/**
 * scripts-import-formats.spec.ts — 多格式匯入 + 匯入前預覽(階段 2)。
 * docx(標題→章節)、pdf(文字層)、srt(去時間碼)、Big5 txt(編碼偵測)、損毀 docx(明確錯誤)。
 */
import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { zipSync, strToU8 } from 'fflate'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { launchApp } from './helpers/launch'
import { e2eEnv } from './helpers/env'
import { evidenceDir } from './helpers/evidence'
import './helpers/auditBridge'

const EVID = evidenceDir('feat')

function docx(): Buffer {
  const body =
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>開場</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>大家好,歡迎來到今天的分享。</w:t></w:r></w:p>' +
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>結尾</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>謝謝大家。</w:t></w:r></w:p>'
  return Buffer.from(zipSync({ 'word/document.xml': strToU8(`<w:document><w:body>${body}</w:body></w:document>`) }))
}

function pdf(): Buffer {
  const stream = 'BT /F1 18 Tf 72 700 Td (Hello PDF Teleprompter) Tj ET'
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
  ]
  let out = '%PDF-1.4\n'
  const offs: number[] = []
  objs.forEach((o, i) => {
    offs.push(out.length)
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`
  for (const o of offs) out += `${String(o).padStart(10, '0')} 00000 n \n`
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
  return Buffer.from(out, 'latin1')
}

async function openScripts(main: Page): Promise<void> {
  await main.evaluate((x) => window.__auditForce?.('app.navigate', x), 'scripts')
  await expect(main.locator('text=選擇或建立一份講稿')).toBeVisible({ timeout: 10_000 })
}

test('匯入 docx / pdf / srt / Big5：預覽顯示格式、編碼、章節，確認後進編輯器', async () => {
  test.setTimeout(120_000)
  const { app, main } = await launchApp(e2eEnv({ audit: true }))
  try {
    await openScripts(main)
    const input = main.locator('input[type=file]')
    const dlg = main.locator('[data-import-preview]')

    // docx → 2 章
    await input.setInputFiles({ name: '分享稿.docx', mimeType: 'application/octet-stream', buffer: docx() })
    await expect(dlg).toBeVisible({ timeout: 10_000 })
    await expect(dlg.locator('[data-import-format]')).toHaveText('Word 文件')
    await expect(dlg.locator('[data-import-chapters]')).toHaveText('2 章')
    await main.screenshot({ path: `${EVID}/stage2-import-preview.png` })
    await dlg.locator('[data-import-confirm]').click()
    await expect(dlg).toHaveCount(0)
    await expect(main.locator('textarea').first()).toHaveValue(/# 開場\n大家好,歡迎來到今天的分享。\n# 結尾/)

    // pdf 文字層
    await input.setInputFiles({ name: 'slides.pdf', mimeType: 'application/pdf', buffer: pdf() })
    await expect(dlg).toBeVisible({ timeout: 20_000 })
    await expect(dlg.locator('[data-import-format]')).toContainText('PDF')
    await expect(dlg.locator('[data-import-text]')).toContainText('Hello PDF Teleprompter')
    await dlg.getByRole('button', { name: '取消', exact: true }).click()
    await expect(dlg).toHaveCount(0)

    // srt 去時間碼
    await input.setInputFiles({
      name: '字幕.srt',
      mimeType: 'text/plain',
      buffer: Buffer.from('1\n00:00:01,000 --> 00:00:03,000\n第一句台詞\n\n2\n00:00:03,500 --> 00:00:05,000\n第二句台詞\n', 'utf8')
    })
    await expect(dlg).toBeVisible()
    await expect(dlg.locator('[data-import-text]')).not.toContainText('-->')
    await expect(dlg.locator('[data-import-text]')).toContainText('第一句台詞')
    await dlg.getByRole('button', { name: '取消', exact: true }).click()

    // Big5 txt:0xA7 0x41 0xA6 0x6E = 你好;前後補一些常用字讓偵測有料
    const big5 = Buffer.from([0xa7, 0x41, 0xa6, 0x6e, 0x0a, 0xa7, 0x41, 0xa6, 0x6e, 0xa7, 0x41, 0xa6, 0x6e])
    await input.setInputFiles({ name: 'big5.txt', mimeType: 'text/plain', buffer: big5 })
    await expect(dlg).toBeVisible()
    await expect(dlg.locator('[data-import-encoding]')).toContainText(/Big5|GBK|UTF/)
    await expect(dlg.locator('[data-import-text]')).toContainText('你好')
    await dlg.getByRole('button', { name: '取消', exact: true }).click()
  } finally {
    await app.close().catch(() => undefined)
  }
})

test('匯入：損毀的 docx 與 zip 炸彈，給明確錯誤而且不開編輯內容', async () => {
  test.setTimeout(60_000)
  const { app, main } = await launchApp(e2eEnv({ audit: true }))
  try {
    await openScripts(main)
    const input = main.locator('input[type=file]')
    await input.setInputFiles({ name: '壞檔.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('PK\u0003\u0004 garbage') })
    await expect(main.locator('.toast-item', { hasText: '無法匯入「壞檔.docx」：檔案已損毀' }).first()).toBeVisible({ timeout: 5_000 })
    // 內部英文訊息(fflate 的 invalid zip data)不該出現在畫面上
    await expect(main.locator('.toast-item', { hasText: /invalid zip/i })).toHaveCount(0)
    await expect(main.locator('[data-import-preview]')).toHaveCount(0)
    const bomb = Buffer.from(zipSync({ 'word/document.xml': new Uint8Array(30 * 1024 * 1024) }, { level: 9 }))
    await input.setInputFiles({ name: '炸彈.docx', mimeType: 'application/octet-stream', buffer: bomb })
    await expect(main.locator('text=/壓縮結構異常/').first()).toBeVisible({ timeout: 10_000 })
    await expect(main.locator('[data-import-preview]')).toHaveCount(0)
  } finally {
    await app.close().catch(() => undefined)
  }
})
test('匯入（第十二輪 P2-4／P2-5）：真實 PDF 的頁首頁尾被濾掉、cp1252／Shift-JIS 不亂碼、二進位改名 .txt 被拒絕', async () => {
  test.setTimeout(120_000)
  const { app, main } = await launchApp(e2eEnv({ audit: true }))
  try {
    await openScripts(main)
    const input = main.locator('input[type=file]')
    const dlg = main.locator('[data-import-preview]')
    const fx = (n: string): Buffer => readFileSync(join(__dirname, 'fixtures', n))

    // LibreOffice 輸出的 3 頁 PDF：每頁有頁首「ACME 內部資料｜講稿草稿 v3」與頁尾「機密 — 請勿外流」
    await input.setInputFiles({ name: '含頁首頁尾.pdf', mimeType: 'application/pdf', buffer: fx('header-footer.pdf') })
    await expect(dlg).toBeVisible({ timeout: 20_000 })
    const text = await dlg.locator('[data-import-text]').innerText()
    expect(text).toContain('這是講稿的正文')
    expect(text).not.toContain('ACME')
    expect(text).not.toContain('機密')
    expect(text).not.toContain('請勿外流')
    await dlg.getByRole('button', { name: '取消', exact: true }).click()

    // Windows「ANSI」英文稿：彎引號、破折號、重音字
    await input.setInputFiles({ name: 'english.txt', mimeType: 'text/plain', buffer: fx('cp1252-english.txt') })
    await expect(dlg).toBeVisible()
    await expect(dlg.locator('[data-import-encoding]')).toContainText('Windows-1252')
    await expect(dlg.locator('[data-import-text]')).toContainText('“Hello”, she said — it’s the café’s')
    await dlg.getByRole('button', { name: '取消', exact: true }).click()

    // Shift-JIS 日文稿
    await input.setInputFiles({ name: 'japanese.txt', mimeType: 'text/plain', buffer: fx('shift-jis.txt') })
    await expect(dlg).toBeVisible()
    await expect(dlg.locator('[data-import-encoding]')).toContainText('Shift-JIS')
    await expect(dlg.locator('[data-import-text]')).toContainText('皆さんこんにちは')
    await dlg.getByRole('button', { name: '取消', exact: true }).click()

    // 二進位檔（這裡用 docx 的 zip 位元組）改名成 .txt：明確拒絕，不開預覽
    await input.setInputFiles({ name: '假文字.txt', mimeType: 'text/plain', buffer: docx() })
    await expect(main.locator('.toast-item', { hasText: '無法匯入「假文字.txt」：這個檔案看起來不是文字檔' }).first()).toBeVisible({ timeout: 5_000 })
    await expect(dlg).toHaveCount(0)
  } finally {
    await app.close().catch(() => undefined)
  }
})
