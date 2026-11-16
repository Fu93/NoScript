export default async ({ main, shot, text, nav, sleep }) => {
  console.log('size', JSON.stringify(await main.evaluate(() => [innerWidth, innerHeight])))
  await shot('00-launch')
  console.log('text0', await text())
  for (let i = 1; i <= 5; i++) {
    const btn = main.locator('button', { hasText: /^(下一步|完成|知道了|開始)/ }).first()
    if (!(await btn.count())) break
    await sleep(500); await shot(`0${i}-tour`)
    console.log('tour', i, await main.evaluate(() => (document.querySelector('[role=dialog], [aria-live]')?.textContent ?? '').slice(0, 200)))
    await btn.click(); await sleep(700)
  }
  await shot('09-after-tour')
  await nav('講稿'); await shot('10-scripts-empty')
  await nav('設定'); await shot('11-settings')
  await nav('個人化校準'); await shot('12-calibration')
}
