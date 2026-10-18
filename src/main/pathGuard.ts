/**
 * pathGuard.ts — 路徑是否落在某根目錄內。
 * 不用 abs.startsWith(root):`/data/root-evil/x` 會通過 `/data/root` 的前綴比對。
 */
import { isAbsolute, relative, resolve } from 'path'

export function isInsideDir(root: string, target: string): boolean {
  const rel = relative(resolve(root), resolve(target))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}