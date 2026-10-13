/**
 * orchestrator.ts — Panic 狀態機(自 flowprompt-v3 panicOrchestrator 移植,純函數)
 *
 * - 1.5s cooldown 防連按
 * - AI 失敗後 3s 內直接走場景模板(退避)
 * - 記錄 AI vs template 比率供會後統計
 *
 * ── 這一支目前沒有接上產品路徑(2026-10-06 實測)──
 *   執行期的 Panic 是 liveCoaching.handlePanic:它有 in-flight 守衛,
 *   但沒有這裡的 1.5s cooldown 與 AI/模板比率統計。原本跟著移植過來的
 *   per-window registry(getOrchestrator / dropOrchestrator / listOrchestrators)
 *   連測試都沒有,已移除 —— 留著它會讓「這一支已經接上了」看起來像真的,
 *   而 docs/archive/INTEGRATION_PLAN.md 就是那樣寫的。要嘛接上、要嘛刪掉,
 *   兩個都比留著一個看起來在運作的狀態機好。
 */

import type { ScenePreset, ConversationTracker } from './scenes'
import { buildPanicSystemPrompt, pickFallbackTemplate } from './scenes'

export const PANIC_COOLDOWN_MS = 1500
export const PANIC_FAILURE_BACKOFF_MS = 3000

export interface PanicTriggerResult {
  ok: boolean
  text: string
  source: 'ai' | 'template' | 'cooldown'
  meta?: {
    scene: string
    followUpType: string
    tokens: number
    aiError?: string
    confidence?: number
  }
}

export interface PanicHistoryEntry {
  scene: string
  followUpType: string
  usedTemplate: boolean
  t: number
}

export interface PanicDeps {
  scene: ScenePreset
  tracker: ConversationTracker
  /** 由呼叫端注入的 AI 呼叫;回傳空字串或丟錯視為失敗 */
  aiCall: (systemPrompt: string, userText: string) => Promise<string>
}

export class PanicOrchestrator {
  private deps: PanicDeps
  private lastPanicAt = 0
  private lastFailureAt = 0
  private history: PanicHistoryEntry[] = []

  constructor(deps: PanicDeps) {
    this.deps = deps
  }

  reset(): void {
    this.lastPanicAt = 0
    this.lastFailureAt = 0
    this.history = []
    this.deps.tracker.reset()
  }

  async trigger(now = Date.now()): Promise<PanicTriggerResult> {
    const { scene, tracker, aiCall } = this.deps

    // (a) cooldown
    if (now - this.lastPanicAt < PANIC_COOLDOWN_MS) {
      return { ok: false, text: '', source: 'cooldown' }
    }

    const lastQ = tracker.lastQuestion()
    const followUpType = lastQ?.followUpType ?? 'unknown'

    // (b) 失敗退避:AI 失敗後 3s 內直接用模板
    if (now - this.lastFailureAt < PANIC_FAILURE_BACKOFF_MS) {
      this.lastPanicAt = now
      this.record(scene.key, followUpType, true)
      return {
        ok: true,
        text: pickFallbackTemplate(scene, tracker),
        source: 'template',
        meta: { scene: scene.key, followUpType, tokens: scene.lengthBudget }
      }
    }

    // (c) 正常路徑:組 prompt 呼叫 AI
    this.lastPanicAt = now
    const systemPrompt = buildPanicSystemPrompt(scene, tracker)
    const userText = lastQ?.text || 'Help me respond naturally.'

    let text = ''
    let aiError: string | undefined
    try {
      text = (await aiCall(systemPrompt, userText)) ?? ''
    } catch (err) {
      aiError = err instanceof Error ? err.message : String(err)
    }

    if (!text.trim()) {
      this.lastFailureAt = now
      this.record(scene.key, followUpType, true)
      return {
        ok: true,
        text: pickFallbackTemplate(scene, tracker),
        source: 'template',
        meta: { scene: scene.key, followUpType, tokens: scene.lengthBudget, aiError }
      }
    }

    this.record(scene.key, followUpType, false)
    return {
      ok: true,
      text,
      source: 'ai',
      meta: { scene: scene.key, followUpType, tokens: scene.lengthBudget, aiError }
    }
  }

  private record(scene: string, followUpType: string, usedTemplate: boolean): void {
    this.history.push({ scene, followUpType, usedTemplate, t: Date.now() })
    if (this.history.length > 50) this.history = this.history.slice(-50)
  }

  stats(): { total: number; templateRate: number; aiRate: number } {
    const total = this.history.length
    if (total === 0) return { total: 0, templateRate: 0, aiRate: 0 }
    const used = this.history.filter((h) => h.usedTemplate).length
    const templateRate = Math.round((used / total) * 100) / 100
    return { total, templateRate, aiRate: Math.round((1 - used / total) * 100) / 100 }
  }
}
