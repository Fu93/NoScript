// 凝視錨點的實際動作(校準頁與設定頁共用;不要求使用者去找浮層工具列)。
// 鎖定寫入的是 main 端「浮層視窗目前的位置」(IPC OverlaySetGazeAnchor),與貼鏡工具列的「◎ 鎖定」同一條路徑。

/** 開浮層(必要時)並切到貼鏡模式,讓使用者看到那條要拖到鏡頭下方的細條。 */
export async function openLensOverlay(): Promise<void> {
  if (!(await window.api.overlayIsVisible())) {
    const p = await window.api.overlayGetLastPayload()
    await window.api.overlayShow(p)
    await new Promise((r) => setTimeout(r, 500))
  }
  await window.api.setSettings({ overlay: { lensMode: true } })
}

/** 鎖定目前浮層位置;浮層沒開就先開(並切貼鏡)。回傳是否成功。 */
export async function lockCurrentOverlayPosition(): Promise<boolean> {
  if (!(await window.api.overlayIsVisible())) await openLensOverlay()
  let label = '攝影機'
  try {
    const cams = await navigator.mediaDevices.enumerateDevices()
    label = cams.find((d) => d.kind === 'videoinput')?.label?.trim() || '攝影機'
  } catch {
    /* 拿不到名字不擋鎖定,座標才是本體 */
  }
  return window.api.setGazeAnchor(label)
}
