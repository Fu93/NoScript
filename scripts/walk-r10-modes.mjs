export default async ({ main, shot, sleep, app }) => {
  const content = `# 開場 Intro
大家好，我是小明。今天要聊 teleprompter 與 AI 的 3 個重點：first, 眼睛靠近鏡頭；second, 語速跟著呼吸；third——別怕停頓。

(以下是英文段落) The quick brown fox jumps over the lazy dog, then keeps running through the forest until night falls, and the story ends.

# 第二章 Details
價格是 US$1,299.50，約 NT$ 40,000（含稅）。連結：https://example.com/a/very/long/path?query=1&x=2 不要斷在奇怪的地方。
"Quoted text," she said — then left. 「中文引號也要好看。」

最後一段，結語。`
  for (const mode of ['scroll', 'phrase', 'karaoke', 'bullet']) {
    await main.evaluate((m) => window.api.setSettings({ overlay: { displayMode: m, compact: false, lensMode: false, width: 720, height: 300, fontSize: 30, paceCpm: 200, playCountdown: 0 } }), mode)
    await main.evaluate((c) => window.api.overlayShow({ scriptId: 7, title: 'modes', content: c }), content)
    let ov
    for (let i = 0; i < 40 && !ov; i++) { ov = app.windows().find((w) => w.url().includes('overlay')); await sleep(150) }
    await sleep(1800)
    await shot(`${mode}-a`, ov)
    await ov.keyboard.press('Alt+K').catch(() => {})
    await sleep(2500)
    await shot(`${mode}-b`, ov)
    console.log(mode, JSON.stringify((await ov.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 160)))
  }
}
