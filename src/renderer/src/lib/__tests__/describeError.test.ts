import { describe, it, expect } from 'vitest'
import { classifyError, describeError, describeErrorAction, isActionable } from '../describeError'

// 這組測試的價值在於「不要給錯誤的診斷」。
// 反例:Record 停止時原本把「辨識失敗」說成「沒有偵測到語音」,
// 使用者會跑去查麥克風硬體 —— 診斷錯了,代價是他的時間。
describe('describeError', () => {
  it('麥克風權限被拒:給出 Windows 設定路徑', () => {
    const e = new Error('Permission denied')
    e.name = 'NotAllowedError'
    const m = describeError(e)
    expect(m).toContain('權限')
    // 必須告訴他要去哪裡改,否則等於沒回答
    expect(m).toContain('隱私權')
  })

  it('跨 IPC 的錯誤只剩字串時仍能辨識(名字已遺失)', () => {
    expect(describeError('Permission denied')).toContain('權限')
    expect(describeError('NotAllowedError: Permission denied')).toContain('權限')
  })

  it('API 金鑰錯誤指向設定頁', () => {
    expect(describeError('401 Unauthorized')).toContain('API 金鑰')
    expect(describeError('Invalid API key provided')).toContain('API 金鑰')
  })

  it('連線失敗:雲端端點與「不知道是誰」是兩種不同的診斷', () => {
    // 回帰:這條規則原本只看訊息,而同一句 `fetch failed` 可能來自使用者自己
    // 填的雲端端點,也可能來自我們自己的模型下載(ECONNREFUSED 藏在 cause,
    // 過了 IPC 就沒了)。少了 provider,唯一的出路就是猜 —— 而猜錯等於把
    // 使用者的網路問題說成「去改一個他沒設錯的設定」,正是這支檔案自己說不可以犯的錯。
    const stt = describeError('fetch failed', { provider: 'cloud-api' })
    expect(stt).toContain('雲端語音 API')
    expect(classifyError('fetch failed', { provider: 'cloud-api' })).toBe('E_NETWORK_CLOUD_STT')
    expect(classifyError('fetch failed')).toBe('E_NETWORK_GENERIC')
  })

  it('沒有情境時只給中性的網路訊息,不臆測供應商', () => {
    const m = describeError('fetch failed')
    expect(m).toContain('網路')
    expect(classifyError('fetch failed')).toBe('E_NETWORK_GENERIC')
  })

  it('回帰:任何診斷都不得提到已經不存在的服務或設定區', () => {
    // 這條是這一輪最重要的斷言。AI 助理整條移除之後,錯誤碼表裡卻還留著
    // 「無法連線到 Ollama → 下載 Ollama」「請檢查『設定 → AI 助理』」這種
    // **指向不存在的設定區**的指引:使用者照著做會到一個沒有那一區的頁面,
    // 而錯誤統計裡的代碼也對不上任何真實路徑。
    for (const ctx of [undefined, { provider: 'cloud-api' as const }]) {
      const m = describeError('fetch failed', ctx)
      expect(m).not.toContain('Ollama')
      expect(m).not.toContain('AI 助理')
    }
    expect(describeError('找不到本地模型:model not found')).not.toContain('Ollama')
  })

  it('找不到麥克風與麥克風被占用是不同問題', () => {
    expect(describeError('NotFoundError: Requested device not found')).toContain('找不到')
    expect(describeError('NotReadableError: Could not start audio source')).toContain('占用')
  })

  it('不認得的錯誤回退到原文,不臆測診斷', () => {
    // 寧可顯示真實的英文原文,也不要自信地給錯的原因
    expect(describeError('Something totally unexpected happened')).toBe(
      'Something totally unexpected happened'
    )
  })

  it('認得的錯誤不會洩漏原始英文給使用者', () => {
    const e = new Error('Permission denied')
    e.name = 'NotAllowedError'
    const m = describeError(e)
    expect(m).not.toContain('Permission denied')
    expect(m).not.toContain('NotAllowedError')
  })

  it('isActionable 只對認得的錯誤為 true', () => {
    const e = new Error('Permission denied')
    e.name = 'NotAllowedError'
    expect(isActionable(e)).toBe(true)
    expect(isActionable('random failure')).toBe(false)
  })

  it('空值不會拋錯,給出可讀訊息', () => {
    expect(describeError(new Error(''))).toBe('發生未預期的錯誤')
  })
})

/**
 * 裝置要分清楚:相機 ≠ 麥克風。
 *
 * 為什麼值得獨立一組:同一個 `NotAllowedError` 在 Windows 上要改的是**兩個不同
 * 的開關**(隱私權與安全性底下相機與麥克風各一頁),而同一個 `NotFoundError`
 * 一邊是「麥克風沒接」、一邊是「沒有相機」。少了這根軸,相機一律落到 E_MIC_* ——
 * 使用者照著做一次不會有任何改變,而錯誤統計裡的碼字面還是「麥克風」,
 * 連回報時都對不上。
 */
describe('describeError:裝置(相機/麥克風)', () => {
  const denied = (): Error => {
    const e = new Error('Permission denied')
    e.name = 'NotAllowedError'
    return e
  }
  const notFound = (): Error => {
    const e = new Error('Requested device not found')
    e.name = 'NotFoundError'
    return e
  }

  it('權限被拒:相機指向相機那一頁,而且不得把使用者叫去改麥克風', () => {
    const m = describeError(denied(), { device: 'camera' })
    expect(m).toContain('相機')
    expect(m).not.toContain('麥克風')
    expect(classifyError(denied(), { device: 'camera' })).toBe('E_CAMERA_PERMISSION_DENIED')
  })

  it('找不到裝置:相機的 NotFoundError 不再被說成「找不到麥克風」', () => {
    const m = describeError(notFound(), { device: 'camera' })
    expect(m).toContain('相機')
    expect(m).not.toContain('麥克風')
    expect(classifyError(notFound(), { device: 'camera' })).toBe('E_CAMERA_NOT_FOUND')
  })

  it('相機被占用 → 相機族,不是 E_MIC_BUSY', () => {
    const e = new Error('Could not start video source')
    e.name = 'NotReadableError'
    expect(classifyError(e, { device: 'camera' })).toBe('E_CAMERA_BUSY')
    expect(describeError(e, { device: 'camera' })).toContain('相機')
  })

  it('沒有 device 時一行都不變(既有呼叫點的預設是麥克風)', () => {
    expect(classifyError(denied())).toBe('E_MIC_PERMISSION_DENIED')
    expect(classifyError(notFound())).toBe('E_MIC_NOT_FOUND')
    expect(describeError(denied())).toBe(describeError(denied(), { device: 'mic' }))
  })

  it('相機的訊息必須說出退路(沒有相機的人還是有路可走)', () => {
    // 校準頁的相機是可選的:手動觀看距離一樣能完成校準。訊息不說這件事,
    // 沒有相機的使用者會以為自己卡住了 —— 而他其實只差一行字。
    expect(describeError(notFound(), { device: 'camera' })).toContain('手動')
    expect(describeError(denied(), { device: 'camera' })).toContain('手動')
  })
})

/**
 * 跨 realm 的錯誤 —— 這組是實測出來的缺陷的回歸測試。
 *
 * 現場:校準頁的相機開不起來時,使用者看到的是
 *
 *     攝影機不可用（{"isTrusted":true}）。
 *
 * 一句零資訊的錯,而它出現在**最常見的第一個牆**上。原因不是亂碼,是
 * `instanceof`:Electron 的 preload 與頁面是兩個 JS realm,兩邊的 `Error`
 * 是不同的建構子,所以從那邊過來的錯誤在這邊 `instanceof Error` 是 false,
 * 原先的寫法就掉進 JSON.stringify —— 而 name/message 都是 prototype 上的
 * getter,stringify 只看得到 own property,於是什麼都沒留下。
 *
 * 這些測試用「原型上放 getter」的物件模擬跨 realm:own property 裡
 * 沒有 name/message,只有走原型鏈才拿得到 —— 這正是 JSON.stringify 看不見的原因。
 */
describe('describeError 對跨 realm 錯誤的處理', () => {
  /** 造一個 name/message 只在原型上、own property 為空的物件(= 跨 realm 的樣子) */
  function crossRealmError(name: string, message: string): object {
    const proto = { name, message }
    return Object.create(proto)
  }

  it('prototype 上的 name + message 讀得到,而且能認出是權限問題', () => {
    const e = crossRealmError('NotAllowedError', 'Permission denied')
    // 認得出來才會給中文指引 —— 這是這一條存在的理由
    expect(classifyError(e)).toBe('E_MIC_PERMISSION_DENIED')
    expect(describeError(e)).toContain('權限')
  })

  it('認不出來時至少給得出英文原文,而不是 {"isTrusted":true}', () => {
    const e = crossRealmError('SomethingNobodyKnows', 'a message a human wrote')
    const m = describeError(e)
    expect(m).not.toContain('isTrusted')
    expect(m).not.toContain('{"')
    expect(m).toContain('SomethingNobodyKnows')
    expect(m).toContain('a message a human wrote')
  })

  it('只有 type 沒有 message 的 Event:認得出權限錯誤就給中文指引', () => {
    // 這一條比「讀得出 type」更有價值:純粹的 type 字串也足以走完整條分類。
    // 瀏覽器把權限拒絕也會用 Event 的形式送出,只有 type 沒有 message。
    const e = Object.create({ type: 'notallowederror' })
    expect(classifyError(e)).toBe('E_MIC_PERMISSION_DENIED')
    expect(describeError(e)).toContain('權限')
  })

  it('只有 type 而認不出來:至少不要變成空字串或 JSON', () => {
    const e = Object.create({ type: 'weird-media-event' })
    const m = describeError(e)
    expect(m).toContain('weird-media-event')
    expect(m).not.toContain('{"')
  })

  it('真的認不出來時回退到原本的行為(JSON 原文),不發明診斷', () => {
    // 這個模組的原則:寧可顯示真實的(即使是難懂的)原文,也不要自信的假診斷
    expect(describeError({ isTrusted: true })).toBe('{"isTrusted":true}')
  })

  it('null / undefined / 數字不會拋錯', () => {
    expect(() => describeError(null)).not.toThrow()
    expect(() => describeError(undefined)).not.toThrow()
    expect(() => describeError(42)).not.toThrow()
    expect(typeof describeError(null)).toBe('string')
  })

  it('name 與 message 相同時不重複印兩次', () => {
    const e = Object.create({ name: 'Oops', message: 'Oops' })
    expect(describeError(e)).toBe('Oops')
  })
})

/**
 * 模型下載失敗 —— 第一次使用最常撞到的那一面牆。
 *
 * 這一組的重點不是「多了一個代碼」,而是**不要把那面牆與一般的網路失敗混在一起**:
 * 兩者在使用者眼中的下一步不同(前者要說下載多大、下載完就能離線、可以換小模型;
 * 後者只能說「確認網路」)。而它們的底層訊息是同一句 `Failed to fetch`——
 * 所以判準只能來自「失敗發生在哪一步」,而那個資訊只有 whisper.worker.ts 有。
 */
describe('describeError:語音模型下載', () => {
  it('worker 標記過的載入失敗 → 專屬代碼,而且說出下載大小與下一步', () => {
    const e = new Error('模型下載失敗:TypeError: Failed to fetch')
    expect(classifyError(e)).toBe('E_MODEL_DOWNLOAD_FAILED')
    const m = describeError(e)
    expect(m).toContain('145MB')
    // 下一步必須是**他做得到的動作**(再按一次那顆鈕),不是「請檢查網路」這種指示。
    expect(m).toContain('再按一次「開始」')
    // 這是它與 E_NETWORK_GENERIC 的分野:不能只回一句泛用的網路訊息。
    expect(m).not.toBe(describeError('fetch failed'))
  })

  it('沒標記的 fetch failed 不得被誤判成模型下載(範圍放寬就是另一種錯診斷)', () => {
    expect(classifyError(new Error('TypeError: Failed to fetch'))).toBe('E_NETWORK_GENERIC')
  })

  it('transformers.js 的原文(帶 huggingface.co)也認得出來', () => {
    const e = new Error('Could not download file: https://huggingface.co/onnx-community/whisper-base')
    expect(classifyError(e)).toBe('E_MODEL_DOWNLOAD_FAILED')
  })

  it('與下載無關的 Whisper 訊息不得被判成下載失敗', () => {
    // 這條是防「規則写成 /whisper/i」那種過寬的寫法:模型切換中断與頁面離開
    // 都不是下載失敗,使用者在那兩種情況下要做的也不是「再按一次開始」。
    for (const msg of [
      'Whisper 已釋放(頁面離開或模型切換)',
      'Whisper worker 錯誤',
      '語音模型切換中:base:true → small:true,先前的載入已中止'
    ]) {
      expect(classifyError(new Error(msg)), msg).not.toBe('E_MODEL_DOWNLOAD_FAILED')
    }
  })

  it('磁碟/配額不足 → 說的是磁碟,不是網路(兩者的下一步完全相反)', () => {
    // 工人標記過的載入失敗會同時命中下載規則,所以這一條也固定了兩條規則的優先序:
    // 對一個磁碟滿的人說「確認外網/代理」,他會去查一個沒有問題的東西。
    for (const text of [
      '模型下載失敗:Error: ENOSPC: no space left on device',
      'QuotaExceededError: Failed to execute write',
      '磁碟空間不足'
    ]) {
      expect(classifyError(new Error(text)), text).toBe('E_MODEL_DISK_FULL')
    }
    const m = describeError(new Error('模型下載失敗:ENOSPC'))
    expect(m).toContain('磁碟')
    expect(m).not.toContain('外網')
    // 訊息與按鈕必須指同一個地方(errorActionSections.test.ts 也會再驗一次)
    expect(m).toContain('設定 → 語音辨識')
  })

  it('不給「重試」按鈕:規則表的 retry 不會有任何副作用(不能給做不到的建議)', () => {
    const m = describeError(new Error('模型下載失敗:Failed to fetch'))
    expect(m).toContain('再按一次')
    expect(m).not.toContain('重試')
  })
})

describe('講稿庫(ctx.store)的失敗要說講稿,不是語音模型(第十二輪 P2-2／P2-3)', () => {
  const quota = Object.assign(new Error('The current transaction exceeded its quota limitations.'), { name: 'QuotaExceededError' })
  const backing = Object.assign(new Error('Internal error opening backing store for indexedDB.open.'), { name: 'UnknownError' })

  it('寫入 + 空間不足 → E_STORAGE_DISK_FULL,而不是借用「語音模型下載失敗」', () => {
    expect(classifyError(quota)).toBe('E_MODEL_DISK_FULL') // 沒有 ctx 時維持舊行為
    expect(classifyError(quota, { store: 'write' })).toBe('E_STORAGE_DISK_FULL')
    const d = describeErrorAction(quota, { store: 'write' })
    expect(d.body).toContain('講稿')
    expect(d.body).toContain('不會遺失')
    expect(d.body).not.toContain('語音')
  })
  it('寫入 + 其他原因 → E_STORAGE_WRITE_FAILED,仍承諾內容還在、會重試', () => {
    const d = describeErrorAction(backing, { store: 'write' })
    expect(d.code).toBe('E_STORAGE_WRITE_FAILED')
    expect(d.body).toContain('自動重試')
  })
  it('讀取失敗 → 中文說明,且明講講稿沒有被刪除(原本是英文 UnknownError 原文)', () => {
    const d = describeErrorAction(backing, { store: 'read' })
    expect(d.code).toBe('E_STORAGE_READ_FAILED')
    expect(d.body).toContain('沒有被刪除')
    expect(d.body).not.toMatch(/backing store|UnknownError/)
  })
  it('我們自己拋的中文錯誤原樣保留(例如「講稿已不存在」)', () => {
    const d = describeErrorAction(new Error('講稿已不存在，請重新開啟講稿'), { store: 'write' })
    expect(d.known).toBe(false)
    expect(d.body).toBe('講稿已不存在，請重新開啟講稿')
  })
})
