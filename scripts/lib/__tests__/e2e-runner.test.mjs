import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runE2E } from '../../release-gate.mjs'
import { runGroup } from '../../run-e2e.mjs'

const dirs = []
const makeDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'scriptzen-e2e-runner-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('E2E runner 空清單與重試', () => {
  it('advisory 空清單不啟動 Playwright，並留下可辨識的零測試報告', async () => {
    const dir = makeDir()
    const path = join(dir, 'e2e-advisory.json')
    let launched = false
    const code = await runGroup('advisory', [], path, async () => { launched = true; return 1 })
    expect(code).toBe(0)
    expect(launched).toBe(false)
    const report = JSON.parse(readFileSync(path, 'utf8'))
    expect(report).toEqual({ group: 'advisory', status: 'no-specs', specs: [] })
  })

  it('blocking 清單若變空，不能用零測試冒充通過', async () => {
    const dir = makeDir()
    let launched = false
    const code = await runGroup('blocking', [], join(dir, 'e2e-blocking.json'), async () => { launched = true; return 0 })
    expect(code).toBe(1)
    expect(launched).toBe(false)
  })

  it('第一次失敗的重跑使用同一套環境，不會額外開啟 audit 橋', async () => {
    const dir = makeDir()
    const invocations = []
    const runCommand = async (_cmd, _args, opts = {}) => {
      invocations.push(opts)
      if (invocations.length === 1) {
        writeFileSync(opts.env.PLAYWRIGHT_JSON_OUTPUT_NAME, JSON.stringify({
          suites: [{ specs: [{
            file: 'e2e/smoke.spec.ts', title: 'start app',
            tests: [{ results: [{ status: 'failed' }] }]
          }] }]
        }))
        return 1
      }
      return 0
    }
    const result = await runE2E(runCommand, dir)
    expect(result.code).toBe(0)
    expect(result.flaky).toHaveLength(1)
    expect(invocations).toHaveLength(2)
    expect(invocations[1].env?.AI_TP_AUDIT).toBe(invocations[0].env?.AI_TP_AUDIT)
  })
})
