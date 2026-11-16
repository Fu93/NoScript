/** 同一份講稿的自動存檔與手動儲存必須依請求順序落盤。 */
export function createScriptWriteQueue(): {
  run: <T>(write: () => Promise<T>) => Promise<T>
} {
  let tail: Promise<void> = Promise.resolve()
  return {
    run: <T>(write: () => Promise<T>): Promise<T> => {
      const pending = tail.then(write)
      tail = pending.then(() => undefined, () => undefined)
      return pending
    }
  }
}
