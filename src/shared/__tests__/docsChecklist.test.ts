import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DEFAULT_SETTINGS } from '../types'

/**
 * 第十五輪：實機測試清單是使用者照著點的文件。它寫的按鈕名稱、設定頁區塊、預設快捷鍵，
 * 只要有一個和程式不一致，他就會在現場卡住（或誤以為壞了）。這裡把每個可驗證的指路對到原始碼。
 */
const root = join(__dirname, '..', '..', '..')
const read = (p: string): string => readFileSync(join(root, p), 'utf8')
const doc = read('docs/實機測試清單.md')
const renderer = [
  'src/renderer/src/pages/SettingsPage.tsx',
  'src/renderer/src/pages/Scripts.tsx',
  'src/renderer/src/pages/Calibration.tsx',
  'src/renderer/src/components/BackupSection.tsx',
  'src/renderer/src/overlay/OverlayApp.tsx'
]
  .map(read)
  .join('\n')

describe('實機測試清單 docs/實機測試清單.md', () => {
  it('16 個項目、每項都有勾選框、步驟與預期', () => {
    const items = [...doc.matchAll(/^\*\*(\d+)．([^*]+)\*\*\u3000☐$/gm)]
    expect(items.map((m) => Number(m[1]))).toEqual(Array.from({ length: 16 }, (_, i) => i + 1))
    const blocks = doc.split(/^\*\*\d+．/m).slice(1)
    for (const b of blocks) {
      expect(b, '每項都要有「步驟」').toContain('- 步驟：')
      expect(b, '每項都要有「預期」').toContain('- 預期：')
    }
  })

  it('「設定 → X」的 X 都是設定頁真有的區塊標題（Windows 系統設定那條除外）', () => {
    const titles = new Set([...read('src/renderer/src/pages/SettingsPage.tsx').matchAll(/<Section[^>]*?\btitle="([^"]+)"/gs)].map((m) => m[1]))
    const refs = [...doc.matchAll(/(?<!系統)(?<!Windows 的「)「?設定 → ([^\s→、，。（）「」]+)/g)].map((m) => m[1])
    const own = refs.filter((r) => r !== '系統')
    expect(own.length).toBeGreaterThan(2)
    for (const r of own) expect(titles.has(r!), `清單指向不存在的設定區塊「${r}」（現有：${[...titles].join('、')}）`).toBe(true)
  })

  it('清單裡「」括起來的按鈕名稱，原始碼裡都找得到', () => {
    const labels = ['匯出診斷包', '匯出備份', '還原備份', '取代並還原', '語音跟讀', '開啟攝影機偵測', '錄影提詞', '開始提詞', '分享前模擬測試', '螢幕擷取隱形', '連續捲動', '逐句短語', '重點要點', '逐詞高亮', '雲端 API']
    for (const l of labels) {
      expect(doc, `清單沒提到「${l}」（測試清單要更新）`).toContain(l)
      expect(renderer, `原始碼找不到「${l}」，清單的指路會誤導使用者`).toContain(l)
    }
  })

  it('快捷鍵與預設值一致', () => {
    const h = DEFAULT_SETTINGS.hotkeys
    expect(h.playPause).toBe('Alt+K')
    expect(h.nextChapter).toBe('Alt+.')
    expect(h.prevChapter).toBe('Alt+,')
    expect(h.toggleOverlay).toBe('Control+Alt+T')
    for (const k of ['`Alt+K`', '`Alt+,`', '`Alt+.`', '`Ctrl+Alt+T`']) expect(doc).toContain(k)
  })

  it('檔案放在 docs/ 與文件索引裡，使用全形標點（中文後面不接半形逗號句號）', () => {
    expect(read('docs/README.md')).toContain('實機測試清單.md')
    expect(doc).not.toMatch(/[\u4e00-\u9fff][,.;:!?]/)
  })
})
