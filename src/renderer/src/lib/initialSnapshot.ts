/** IPC 初始快照可能晚於推播回來；一旦收到較新的推播，就不採用舊快照。 */
export function createInitialSnapshot<T>(apply: (value: T) => void): {
  load: (read: () => Promise<T>) => Promise<void>
  update: (value: T) => void
  dispose: () => void
} {
  let version = 0
  let disposed = false
  return {
    load: async (read) => {
      const startedAt = version
      const value = await read()
      if (!disposed && version === startedAt) apply(value)
    },
    update: (value) => {
      if (disposed) return
      version += 1
      apply(value)
    },
    dispose: () => { disposed = true }
  }
}
