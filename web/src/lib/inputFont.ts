/**
 * 입력창 글자 크기 — 기기별 로컬 기억 (연습 · 모의고사 · 자유연습이 같이 쓴다).
 */
export const FONT_MIN = 16
export const FONT_MAX = 48
export const FONT_DEFAULT = 26

const KEY = 'steno-input-font'

function clampFont(n: unknown): number | null {
  return typeof n === 'number' && Number.isFinite(n) ? Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(n))) : null
}

function stored(): number | null {
  try {
    const raw = localStorage.getItem(KEY)
    return raw === null || raw.trim() === '' ? null : clampFont(Number(raw))
  } catch {
    return null
  }
}

export function loadInputFont(): number {
  return stored() ?? FONT_DEFAULT
}

export function saveInputFont(px: number): number {
  const v = clampFont(px) ?? FONT_DEFAULT
  try {
    localStorage.setItem(KEY, String(v))
  } catch {
    /* 기억 실패해도 이번 화면에는 적용된다 */
  }
  return v
}

/**
 * 예전 설정(IndexedDB 'steno' 의 settings)에 맞춰 둔 글자 크기를 옮겨 온다 — 이미 옮겼거나 새로 고른 값이 있으면 건드리지 않는다.
 * 저장소는 읽기만 한다. 없으면 만들지 않는다 (databases() 를 모르는 브라우저는 건너뛴다).
 * 옮길 값이 없었으면 아무것도 적지 않아, 값을 고르기 전까지는 열 때마다 다시 들여다본다 (읽기 한 번).
 */
export async function migrateInputFont(): Promise<number | null> {
  if (stored() !== null) return null
  try {
    if (typeof indexedDB === 'undefined' || !indexedDB.databases) return null
    if (!(await indexedDB.databases()).some((d) => d.name === 'steno')) return null
    const db = await new Promise<IDBDatabase>((res, rej) => {
      const req = indexedDB.open('steno')
      req.onsuccess = () => res(req.result)
      req.onerror = () => rej(req.error)
      req.onblocked = () => rej(new Error('blocked'))
    })
    try {
      if (!db.objectStoreNames.contains('settings')) return null
      const old = await new Promise<unknown>((res, rej) => {
        const req = db.transaction('settings').objectStore('settings').get('app')
        req.onsuccess = () => res(req.result)
        req.onerror = () => rej(req.error)
      })
      const px = clampFont((old as { inputFontPx?: unknown } | undefined)?.inputFontPx)
      // 읽는 사이에 새로 고른 값이 있으면 그 값이 이긴다
      return px === null || stored() !== null ? null : saveInputFont(px)
    } finally {
      db.close()
    }
  } catch {
    return null
  }
}
