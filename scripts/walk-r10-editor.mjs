export default async ({ main, shot, text, nav, sleep }) => {
  await main.evaluate(() => localStorage.setItem('overlay-hint-off', '1'))
  await nav('提詞講稿'); await sleep(300)
  await main.locator('button', { hasText: '建立第一份講稿' }).click(); await sleep(700)
  await shot('00-new-editor')
  console.log('t0', await text())
  const title = main.locator('input[placeholder="講稿標題"]'); const body = main.locator('textarea').first()
  await title.fill('第一課：長稿與混排'); 
  const para = '大家好，今天要聊 teleprompter 為什麼能讓錄影更穩。first, keep your eyes near the lens；然後，語速要跟著呼吸走（約每分鐘 240 字）。'
  const long = Array.from({ length: 60 }, (_, i) => (i % 15 === 0 ? `# 第 ${i / 15 + 1} 章 Chapter ${i / 15 + 1}\n` : '') + para + (i % 4 === 3 ? '\n' : '')).join('\n')
  await body.fill(long); await sleep(900)
  await shot('01-long-script')
  console.log('t1', await text())
  // paste HTML (Word-like) at end
  await body.click(); await body.press('Control+End')
  await main.evaluate(() => { const ta = document.querySelector('textarea'); ta.focus(); const dt = new DataTransfer(); dt.setData('text/plain', 'Pasted\u200bfrom web\u00a0page\u2028next line\r\nlast'); ta.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })) })
  await sleep(500)
  console.log('tail after paste', JSON.stringify(await main.evaluate(() => document.querySelector('textarea').value.slice(-60).split('').map((c) => c.charCodeAt(0) > 127 || c.charCodeAt(0) < 32 ? '<' + c.charCodeAt(0).toString(16) + '>' : c).join(''))))
  await shot('02-after-paste')
  // new second script, rename, search
  await main.locator('button', { hasText: '新講稿' }).first().click(); await sleep(500)
  await main.locator('input[placeholder="講稿標題"]').fill('Second script'); await main.locator('textarea').first().fill('hello world second'); await sleep(900)
  await shot('03-two-scripts')
  await main.locator('input[aria-label="搜尋講稿"]').fill('長稿'); await sleep(500); await shot('04-search-hit')
  await main.locator('input[aria-label="搜尋講稿"]').fill('zzzz'); await sleep(500); await shot('05-search-miss')
  console.log('miss', await main.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 300)))
  await main.locator('input[aria-label="搜尋講稿"]').fill('')
  await sleep(300)
  // delete + undo
  const del = main.locator('button[title*="刪除"], button[aria-label*="刪除"]').first()
  console.log('delete buttons', await main.locator('button[title*="刪除"], button[aria-label*="刪除"]').count())
  await del.click().catch((e) => console.log('del click fail', String(e).slice(0, 100))); await sleep(600); await shot('06-delete')
  console.log('after delete', await main.evaluate(() => [...document.querySelectorAll('.toast-item, [role=dialog], [role=alertdialog]')].map((e) => e.textContent.trim().slice(0, 150))))
}
