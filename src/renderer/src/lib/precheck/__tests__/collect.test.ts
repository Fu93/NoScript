import 'fake-indexeddb/auto' // 必須在任何 import 到 db.ts 之前

import { afterEach, describe, expect, it } from 'vitest'
import { db } from '../../db'
import { latestScriptContent } from '../collect'

describe('latestScriptContent:自檢看哪一篇講稿', () => {
  afterEach(async () => {
    await db.scripts.clear()
  })

  it('一篇都沒用過時退回最近編輯的那篇(不誤報「沒有講稿」)', async () => {
    await db.scripts.add({ title: '舊', content: '舊稿', createdAt: 1, updatedAt: 10 } as never)
    await db.scripts.add({ title: '新', content: '新稿', createdAt: 2, updatedAt: 20 } as never)
    expect(await latestScriptContent()).toBe('新稿')
  })

  it('有用過的稿時以最近使用為準,即使別篇更新得更晚', async () => {
    await db.scripts.add({ title: '用過', content: '用過的稿', createdAt: 1, updatedAt: 10, lastUsedAt: 15 } as never)
    await db.scripts.add({ title: '剛改', content: '剛改的稿', createdAt: 2, updatedAt: 30 } as never)
    expect(await latestScriptContent()).toBe('用過的稿')
  })

  it('沒有任何講稿時回 null', async () => {
    expect(await latestScriptContent()).toBeNull()
  })
})
