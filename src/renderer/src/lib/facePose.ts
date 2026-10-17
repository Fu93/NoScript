/**
 * facePose.ts — 由 MediaPipe 的臉部變換矩陣取頭部姿態,用途**只有一個**:把關。
 *
 * ## 為什麼需要把關
 *
 * 距離是從畫面上的瞳孔像素距離反推的(Z ∝ 1 / pixelIpd)。頭一轉,眼睛之間的
 * 實際連線在影像平面上的投影就會縮短 —— 縮短的比例約是 cos(yaw),而反推距離
 * 假設了它是正面投影。於是頭轉得越多,距離被高估得越多:
 *
 *   | yaw | 投影縮短 | 距離高估 |
 *   | 10° |   1.5%   |   1.5%   |
 *   | 15° |   3.4%   |   3.4%   |
 *   | 20° |   6.0%   |   6.4%   |
 *   | 30° |  13.4%   |  15.5%   |
 *
 * 這些是投影幾何的結果,不是量測精度;門檻取 15°(見 FRONTAL_GATE)。
 *
 * ## 為什麼不做「校正」而是「拒收」
 *
 * 校正的公式是 D_corrected = D_frontal × cos(yaw),代價是它跟一次性距離校正
 * (W4)會互相污染:那個校正是在某個 yaw 下量的參考,再乘上一個 cos 補償等於
 * 同一個誤差修兩次。拒收不需要知道使用者的真實距離,也不與 W4 衝突,而且在
 * 提示上完全誠實:「請正面對鏡頭」是使用者做得到的事。
 *
 * ## 座標系,以及為什麼把關要用 isFrontalMatrix 而不是 isFrontalPose
 *
 * 官方文件沒有規定 Euler 的順序、軸向或單位(Web API 只給一個 4×4 矩陣),也沒有
 * 明說 `data` 的 storage 順序 —— Java 文件與 face_geometry proto 說 column-major,
 * 而這件事**無法在這個 repo 裡驗證**(要有真的臉才能跑出一個矩陣來對)。
 *
 * 所以這裡不猜:只取**臉的前方軸**(正規化後的第三直行),它讓形狀變成
 * |yaw| = |atan2(f.x, f.z)|、|pitch| = |asin(-f.y)| —— 兩個都是**大小**,
 * 於是純 yaw 與純 pitch 在兩種讀法下大小相同(轉置只翻符號)。
 *
 * 但這條性質在**兩軸同時接近門檻**時失效:facePose.test.ts 的網格實測出
 * yaw=±15° 與 pitch=±15° 的四個角落上,兩種讀法一個判合格、一個判不合格。
 * 也就是說「單一讀法的門檻」其實取決於我們猜對了 storage 順序。
 * 因此對外把關用的是 isFrontalMatrix:它**把兩種讀法都算一次,都合格才放行** ——
 * 這樣「接受」的結論與 layout 無關(構造上就不依賴),代價只在邊界帶上收緊約 1–2°。
 * 對外的 isFrontalPose 留給已經確定讀法的場合(測試、以及未來的顯示)。
 *
 * ## roll 為什麼不進門檻
 *
 * 距離用的是 hypot(dx, dy) —— 對影像平面內的旋轉**天生不變**。把頭歪一邊
 * 不會改變量到的像素瞳距,所以拿 roll 擋人是擋了一個不影響結果的量。
 * (計畫原本寫了 roll ±15°,這一條是有依據的偏離,理由就是上面這句。)
 */
/** 頭部姿態(度)。只有大小有意義,方向不進判定。 */
export interface HeadPose {
  yawDeg: number
  /** 正=抬頭/低頭的方向;判定只用絕對值,所以符號不必與某個慣例對齊 */
  pitchDeg: number
}

export interface PoseGate {
  yawDeg: number
  pitchDeg: number
}

/**
 * 判定為「正面」的門檻。
 *
 * 15° 的來源:生產級人臉驗證 SDK(Neurotechnology)的姿態建議就是 yaw/pitch/roll
 * 各 ±15°;而 15° 對應的距離高估是 3.4%,比 65° 視場角假設本身的誤差小一個
 * 量級 —— 也就是說,比這個更嚴的門檻會開始擋掉「其實不影響結論」的姿態。
 *
 * pitch 另外給一個數字(不是共用):純 pitch 不會以 cos 縮短眼距,它影響的是
 * 透視與地標可見度,所以它的門檻比較接近「可靠度」而不是「已知誤差」。
 */
export const FRONTAL_GATE: PoseGate = { yawDeg: 15, pitchDeg: 15 }

const R2D = 180 / Math.PI

/**
 * 由 4×4 齊次變換矩陣取姿態。取不到或數值不合理時回 **null**(不是 0)。
 *
 * 為什麼是 null 而不是 0:0 的意思是「正面」,而回一個假的 0 等於**靜默放行**
 * 每一格。呼叫端對 null 的處理是「沒有姿態資訊 → 不把關」(見 Calibration.tsx),
 * 那是刻意的取捨:寧可維持現行行為,也不要讓一個取不到矩陣的環境把校準整個鎖死。
 *
 * @param data 官方 `Matrix['data']`:長度 16 的扁平陣列
 * @param columnMajor 預設 true(官方 proto/Java 文件為 column-major)
 */
export function eulerFromMatrix(
  data: readonly number[] | null | undefined,
  columnMajor = true
): HeadPose | null {
  if (!data || data.length < 16) return null
  for (let i = 0; i < 16; i++) if (!Number.isFinite(data[i])) return null

  // 臉的前方軸 = 旋轉矩陣的第三**直**行(正規化後)。
  //   column-major: M[i][2] = data[2*4+i] → data[8]、data[9]、data[10]
  //   row-major:    M[i][2] = data[i*4+2] → data[2]、data[6]、data[10]
  // 角落那個資料點(data[10])兩種讀法相同,所以它不帶任何 layout 資訊。
  const f0 = columnMajor ? data[8] : data[2]
  const f1 = columnMajor ? data[9] : data[6]
  const f2 = data[10]

  const norm = Math.hypot(f0, f1, f2)
  if (norm < 1e-6) return null

  // 先除掉均勻縮放(矩陣含 scale,官方文件明講),否則 asin 會吃到一個 >1 的值。
  const fx = f0 / norm
  const fy = f1 / norm
  const fz = f2 / norm

  return {
    yawDeg: Math.atan2(fx, fz) * R2D,
    pitchDeg: Math.asin(Math.min(1, Math.max(-1, -fy))) * R2D
  }
}

/**
 * 這個姿態算不算正面。
 *
 * 非有限值一律**不合格**(fail-closed):`eulerFromMatrix` 已經用 null 表示
 * 「取不到」,所以走到這裡還拿到 NaN 代表管線有問題 —— 那是不該放行的情況,
 * 而使用者看到的提示是可以行動的(「請正面對鏡頭」)。
 */
export function isFrontalPose(pose: HeadPose | null | undefined, gate: PoseGate = FRONTAL_GATE): boolean {
  if (!pose) return false
  if (!Number.isFinite(pose.yawDeg) || !Number.isFinite(pose.pitchDeg)) return false
  return Math.abs(pose.yawDeg) <= gate.yawDeg && Math.abs(pose.pitchDeg) <= gate.pitchDeg
}

/**
 * 由矩陣直接判定「正面嗎」—— **這個 repo 對外把關用的就是它**。
 *
 * 為什麼不是「eulerFromMatrix 讀一次再 isFrontalPose」:storage 順序沒有權威來源,
 * 而兩種讀法在門檻角落上結論相反(見檔頭)。這裡把兩種都算一次、都合格才放行,
 * 讓「放行」在構造上與 layout 無關 —— 代價只是邊界帶收緊約 1–2°,而那比
 * 「擋不擋取決於我們猜對了哪一種」誠實得多。
 *
 * 回傳**三態**:`null` = 這台機器拿不到姿態矩陣。呼叫端對 null 的處理是
 * 「不把關,但要留一筆痕」(見 Calibration.tsx),不是當成合格。
 */
export function isFrontalMatrix(
  data: readonly number[] | null | undefined,
  gate: PoseGate = FRONTAL_GATE
): boolean | null {
  const asColumnMajor = eulerFromMatrix(data, true)
  const asRowMajor = eulerFromMatrix(data, false)
  if (!asColumnMajor && !asRowMajor) return null
  // 讀不出來的那一種算不合格:能用來放行的資訊不存在時,不放行。
  return !!asColumnMajor && isFrontalPose(asColumnMajor, gate) && !!asRowMajor && isFrontalPose(asRowMajor, gate)
}
