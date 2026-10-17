import { describe, expect, it } from 'vitest'
import { FRONTAL_GATE, eulerFromMatrix, isFrontalMatrix, isFrontalPose } from '../facePose'

/**
 * facePose.test.ts — 頭部姿態把關的座標系與門檻。
 *
 * ## 為什麼要自己造矩陣
 *
 * 官方**沒有**規定 Euler 的順序、軸向或單位,只給一個 4×4 矩陣。所以「這個函式
 * 讀的是哪一根軸」不能靠讀文件確認,只能靠合成矩陣釘死:先造出「已知是 yaw 20°
 * 的頭」的矩陣,再斷言量到的是 20° 而不是別的東西。少了這一組測試,把 yaw 讀成
 * roll、或把 pitch 的符號搞反,都會**安靜地**發生(門檻還是在擋人,只是擋錯人)。
 *
 * ## 這一組測試真正在防的四件事
 *
 *   1. 軸對應:yaw 是真的 yaw、pitch 是真的 pitch。
 *   2. 縮放與平移不得污染:矩陣是「縮放 × 旋轉 × 平移」的完整變換,不是純旋轉。
 *   3. storage 順序:column-major 讀成 row-major 等於讀到轉置 ——
 *      **判定結果必須不變**(見 facePose.ts 檔頭的說明)。
 *   4. 平面內旋轉(roll)不得改變判定 —— 距離用 hypot,天生對它不變。
 */
const deg = (d: number): number => (d * Math.PI) / 180

type M3 = [number[], number[], number[]]

/** R = Ry(yaw) · Rx(pitch) · Rz(roll):roll 最後轉(在影像平面內) */
function rotation(yawDeg: number, pitchDeg: number, rollDeg = 0): M3 {
  const [cy, sy, cx, sx, cz, sz] = [
    Math.cos(deg(yawDeg)),
    Math.sin(deg(yawDeg)),
    Math.cos(deg(pitchDeg)),
    Math.sin(deg(pitchDeg)),
    Math.cos(deg(rollDeg)),
    Math.sin(deg(rollDeg))
  ]
  const ry: M3 = [
    [cy, 0, sy],
    [0, 1, 0],
    [-sy, 0, cy]
  ]
  const rx: M3 = [
    [1, 0, 0],
    [0, cx, -sx],
    [0, sx, cx]
  ]
  const rz: M3 = [
    [cz, -sz, 0],
    [sz, cz, 0],
    [0, 0, 1]
  ]
  const mul = (a: M3, b: M3): M3 =>
    a.map((row, i) => [0, 1, 2].map((j) => row[0] * b[0][j] + row[1] * b[1][j] + row[2] * b[2][j]) as number[]) as M3
  return mul(mul(ry, rx), rz)
}

/**
 * 官方 `Matrix['data']` 的形狀:長度 16 的扁平陣列,column-major
 * （`M[i][j] = data[j*4+i]`),含均勻縮放與平移,最後一列是 [0,0,0,1]。
 */
function toColumnMajor(
  r: M3,
  opts: { scale?: number; translation?: [number, number, number] } = {}
): number[] {
  const s = opts.scale ?? 1
  const t = opts.translation ?? [0, 0, 0]
  const m: number[][] = [
    [r[0][0] * s, r[0][1] * s, r[0][2] * s, t[0]],
    [r[1][0] * s, r[1][1] * s, r[1][2] * s, t[1]],
    [r[2][0] * s, r[2][1] * s, r[2][2] * s, t[2]],
    [0, 0, 0, 1]
  ]
  const data: number[] = []
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) data.push(m[i][j])
  return data
}

const pose = (yawDeg: number, pitchDeg: number, rollDeg = 0): ReturnType<typeof eulerFromMatrix> =>
  eulerFromMatrix(toColumnMajor(rotation(yawDeg, pitchDeg, rollDeg)))

describe('eulerFromMatrix 取姿態', () => {
  it('單位矩陣(完全正面)→ yaw 與 pitch 都是 0', () => {
    const p = pose(0, 0)
    expect(p).not.toBeNull()
    expect(p!.yawDeg).toBeCloseTo(0, 6)
    expect(p!.pitchDeg).toBeCloseTo(0, 6)
  })

  it('繞 Y 軸 20° → yaw 讀到 20°(大小),pitch 不動', () => {
    const p = pose(20, 0)!
    expect(Math.abs(p.yawDeg)).toBeCloseTo(20, 4)
    expect(Math.abs(p.pitchDeg)).toBeCloseTo(0, 4)
  })

  it('繞 X 軸 12° → pitch 讀到 12°(大小),yaw 不動', () => {
    const p = pose(0, 12)!
    expect(Math.abs(p.pitchDeg)).toBeCloseTo(12, 4)
    expect(Math.abs(p.yawDeg)).toBeCloseTo(0, 4)
  })

  it('yaw 與 pitch 同時存在時兩者都讀得出來(不會互相吃掉)', () => {
    const p = pose(25, 10)!
    expect(Math.abs(p.yawDeg)).toBeCloseTo(25, 1)
    expect(Math.abs(p.pitchDeg)).toBeCloseTo(10, 1)
  })

  it('均勻縮放與平移不得污染角度(矩陣是完整變換,不是純旋轉)', () => {
    const plain = eulerFromMatrix(toColumnMajor(rotation(20, 8)))!
    const full = eulerFromMatrix(
      toColumnMajor(rotation(20, 8), { scale: 37.5, translation: [120, -40, 900] })
    )!
    expect(full.yawDeg).toBeCloseTo(plain.yawDeg, 6)
    expect(full.pitchDeg).toBeCloseTo(plain.pitchDeg, 6)
  })

  it('取不到或不合理時回 null,而不是回一個假的 0(假的 0 等於靜默放行)', () => {
    expect(eulerFromMatrix(null)).toBeNull()
    expect(eulerFromMatrix(undefined)).toBeNull()
    expect(eulerFromMatrix([])).toBeNull()
    expect(eulerFromMatrix([1, 2, 3])).toBeNull()
    // 15 個合法值 + 1 個 NaN → 整筆不可信
    const withNaN = toColumnMajor(rotation(20, 0))
    withNaN[5] = Number.NaN
    expect(eulerFromMatrix(withNaN)).toBeNull()
    // 退化矩陣(前方軸長度 0)
    const degenerate = toColumnMajor(rotation(0, 0))
    degenerate[8] = 0
    degenerate[9] = 0
    degenerate[10] = 0
    expect(eulerFromMatrix(degenerate)).toBeNull()
  })
})

describe('isFrontalPose 門檻', () => {
  it('門檻內合格、門檻外不合格,而且邊界是「含」', () => {
    expect(isFrontalPose({ yawDeg: 0, pitchDeg: 0 })).toBe(true)
    expect(isFrontalPose({ yawDeg: FRONTAL_GATE.yawDeg, pitchDeg: 0 })).toBe(true)
    expect(isFrontalPose({ yawDeg: -FRONTAL_GATE.yawDeg, pitchDeg: 0 })).toBe(true)
    expect(isFrontalPose({ yawDeg: FRONTAL_GATE.yawDeg + 0.01, pitchDeg: 0 })).toBe(false)
    expect(isFrontalPose({ yawDeg: 0, pitchDeg: FRONTAL_GATE.pitchDeg + 0.01 })).toBe(false)
  })

  it('正負兩側對稱(方向不進判定)', () => {
    for (const v of [5, 14, 20, 40]) {
      expect(isFrontalPose({ yawDeg: v, pitchDeg: 0 })).toBe(isFrontalPose({ yawDeg: -v, pitchDeg: 0 }))
      expect(isFrontalPose({ yawDeg: 0, pitchDeg: v })).toBe(isFrontalPose({ yawDeg: 0, pitchDeg: -v }))
    }
  })

  it('null / NaN 一律不合格(fail-closed):取不到姿態由呼叫端決定要不要把關', () => {
    expect(isFrontalPose(null)).toBe(false)
    expect(isFrontalPose(undefined)).toBe(false)
    expect(isFrontalPose({ yawDeg: Number.NaN, pitchDeg: 0 })).toBe(false)
    expect(isFrontalPose({ yawDeg: 0, pitchDeg: Number.POSITIVE_INFINITY })).toBe(false)
  })

  it('15° 的門檻對應的距離高估在 4% 以內(門檻不是隨手挑的)', () => {
    // 投影縮短 ≈ cos(yaw) → 距離高估 = 1/cos(yaw) - 1
    const worst = 1 / Math.cos(deg(FRONTAL_GATE.yawDeg)) - 1
    expect(worst).toBeGreaterThan(0.03)
    expect(worst).toBeLessThan(0.04)
  })
})

describe('storage 順序:為什麼把關要走 isFrontalMatrix', () => {
  /** 把 column-major 的資料當成 row-major 讀,等於讀到轉置矩陣。 */
  const transpose = (data: number[]): number[] => {
    const out = new Array<number>(16).fill(0)
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) out[j * 4 + i] = data[i * 4 + j]
    return out
  }

  const ANGLES = [-40, -20, -16, -15, -14, -5, 0, 5, 14, 15, 16, 20, 40]

  it('單一讀法在門檻角落上確實會分歧(這個函式存在的理由)', () => {
    // yaw 與 pitch 同時壓在門檻上時,轉置會把兩者互相混到,於是兩個讀法
    // 一個判合格、一個判不合格。留這條測試是因為:若它哪天不紅了,
    // 代表這裡的前提變了(那麼 isFrontalMatrix 的額外嚴格就不再有必要)。
    const data = toColumnMajor(rotation(15, -15))
    expect(isFrontalPose(eulerFromMatrix(data, true))).toBe(true)
    expect(isFrontalPose(eulerFromMatrix(data, false))).toBe(false)
  })

  it('isFrontalMatrix 的結論與 storage 順序無關(同一姿勢讀轉置矩陣答案相同)', () => {
    const disagreements: string[] = []
    for (const yaw of ANGLES) {
      for (const pitch of ANGLES) {
        const data = toColumnMajor(rotation(yaw, pitch))
        if (isFrontalMatrix(data) !== isFrontalMatrix(transpose(data))) {
          disagreements.push(`yaw=${yaw} pitch=${pitch}`)
        }
      }
    }
    expect(disagreements, '同一個姿勢的判定取決於 layout 猜測 —— 那就不是在量姿態了').toEqual([])
  })

  it('放行永遠比單一讀法嚴格:任一讀法說不合格,就不放行', () => {
    for (const yaw of ANGLES) {
      for (const pitch of ANGLES) {
        const data = toColumnMajor(rotation(yaw, pitch))
        if (isFrontalMatrix(data) === true) {
          expect(isFrontalPose(eulerFromMatrix(data, true)), `yaw=${yaw} pitch=${pitch}`).toBe(true)
          expect(isFrontalPose(eulerFromMatrix(data, false)), `yaw=${yaw} pitch=${pitch}`).toBe(true)
        }
      }
    }
  })

  it('取不到矩陣時回 null(不是 false):呼叫端才分得出「這台機器沒有姿態」與「他的頭歪了」', () => {
    expect(isFrontalMatrix(null)).toBeNull()
    expect(isFrontalMatrix([0, 1, 2])).toBeNull()
    expect(isFrontalMatrix(toColumnMajor(rotation(0, 0)))).toBe(true)
    expect(isFrontalMatrix(toColumnMajor(rotation(40, 0)))).toBe(false)
  })

  it('純 yaw 與純 pitch 的大小在兩種讀法下都相同(轉置只翻符號)', () => {
    for (const v of [10, 20, 30]) {
      const yawData = toColumnMajor(rotation(v, 0))
      expect(Math.abs(eulerFromMatrix(yawData, true)!.yawDeg)).toBeCloseTo(
        Math.abs(eulerFromMatrix(yawData, false)!.yawDeg),
        6
      )
      const pitchData = toColumnMajor(rotation(0, v))
      expect(Math.abs(eulerFromMatrix(pitchData, true)!.pitchDeg)).toBeCloseTo(
        Math.abs(eulerFromMatrix(pitchData, false)!.pitchDeg),
        6
      )
    }
  })
})

describe('roll(影像平面內旋轉)不進判定', () => {
  it('歪著頭不改變 yaw/pitch 的判定 —— 距離用 hypot,天生對 roll 不變', () => {
    for (const roll of [-30, -15, 0, 15, 30]) {
      const p = pose(10, 5, roll)!
      expect(isFrontalPose(p), `roll=${roll} 不該影響判定`).toBe(true)
      expect(Math.abs(p.yawDeg)).toBeCloseTo(10, 1)
    }
  })

  it('歪著頭也不會把不合格的姿勢變成合格', () => {
    for (const roll of [-30, 0, 30]) {
      expect(isFrontalPose(pose(30, 0, roll))).toBe(false)
    }
  })
})
