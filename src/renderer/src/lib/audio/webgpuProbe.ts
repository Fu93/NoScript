/**
 * webgpuProbe.ts — 在碰 WebGPU 後端之前,先問「這台機器到底有沒有可用的 GPU 轉接器」。
 *
 * 為什麼需要(2026-11-16 第十二輪,在無 GPU 的環境實測):
 *   onnxruntime-web 一旦嘗試過 webgpu 後端而失敗,它會**記住那次失敗** ——
 *   同一個 worker 裡接著改用 wasm 重試,拿到的仍是同一句
 *   `no available backend found … [webgpu] Failed to get GPU adapter`。
 *   也就是原本的「WebGPU 失敗 → 改用 CPU」只在「第一次就成功」時才成立;
 *   舊顯卡、虛擬機、遠端桌面、驅動被封鎖的電腦(約是一成到兩成的使用者)按下語音跟讀,
 *   看到的是「模型下載失敗」—— 但模型其實早就下載完了。
 *
 * 所以:先探測;沒有轉接器就根本不要碰 webgpu。探測本身也可能卡住(壞驅動),要有時限。
 */
export interface GpuLike {
  gpu?: { requestAdapter: () => Promise<unknown | null> }
}

export const WEBGPU_PROBE_TIMEOUT_MS = 3000

export async function probeWebGpu(nav: GpuLike | undefined, timeoutMs = WEBGPU_PROBE_TIMEOUT_MS): Promise<boolean> {
  const gpu = nav?.gpu
  if (!gpu || typeof gpu.requestAdapter !== 'function') return false
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    const adapter = await Promise.race([
      gpu.requestAdapter(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs)
      })
    ])
    return adapter != null
  } catch {
    return false
  } finally {
    if (timer) clearTimeout(timer)
  }
}
