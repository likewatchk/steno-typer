// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FONT_DEFAULT, loadInputFont, migrateInputFont, saveInputFont } from './inputFont.ts'

const mem = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
})

const KEY = 'steno-input-font'

function dropDb(): Promise<void> {
  return new Promise((res) => {
    const req = indexedDB.deleteDatabase('steno')
    req.onsuccess = req.onerror = req.onblocked = () => res()
  })
}

/** 예전 앱이 남긴 저장소 흉내 — settings 에 id 'app' 한 줄 */
function seedOld(settings: unknown, withStore = true): Promise<void> {
  return new Promise((res, rej) => {
    const req = indexedDB.open('steno', 2)
    req.onupgradeneeded = () => {
      if (withStore) req.result.createObjectStore('settings', { keyPath: 'id' })
      req.result.createObjectStore('meta')
    }
    req.onerror = () => rej(req.error)
    req.onsuccess = () => {
      const db = req.result
      if (!withStore || settings === undefined) {
        db.close()
        res()
        return
      }
      const tx = db.transaction('settings', 'readwrite')
      tx.objectStore('settings').put(settings)
      tx.oncomplete = () => {
        db.close()
        res()
      }
      tx.onerror = () => rej(tx.error)
    }
  })
}

beforeEach(async () => {
  mem.clear()
  await dropDb()
})

describe('입력창 글자 크기', () => {
  it('없거나 깨진 값은 기본값, 범위를 벗어나면 끝값', () => {
    expect(loadInputFont()).toBe(FONT_DEFAULT)
    for (const bad of ['', '  ', 'abc', 'NaN']) {
      mem.set(KEY, bad)
      expect(loadInputFont()).toBe(FONT_DEFAULT)
    }
    mem.set(KEY, '5')
    expect(loadInputFont()).toBe(16)
    mem.set(KEY, '999')
    expect(loadInputFont()).toBe(48)
    expect(saveInputFont(33.4)).toBe(33)
    expect(mem.get(KEY)).toBe('33')
    expect(saveInputFont(NaN)).toBe(FONT_DEFAULT)
  })

  it('저장소가 막혀 있어도 던지지 않는다', () => {
    const boom = () => {
      throw new Error('막힘')
    }
    vi.stubGlobal('localStorage', { getItem: boom, setItem: boom })
    try {
      expect(loadInputFont()).toBe(FONT_DEFAULT)
      expect(saveInputFont(30)).toBe(30)
    } finally {
      vi.stubGlobal('localStorage', {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => void mem.set(k, String(v)),
        removeItem: (k: string) => void mem.delete(k),
        clear: () => mem.clear(),
      })
    }
  })

  it('예전 설정의 글자 크기를 한 번 옮겨 온다', async () => {
    await seedOld({ id: 'app', inputFontPx: 34, sound: true })
    expect(await migrateInputFont()).toBe(34)
    expect(mem.get(KEY)).toBe('34')
    expect(loadInputFont()).toBe(34)
    // 두 번째는 아무 일도 하지 않는다
    expect(await migrateInputFont()).toBeNull()
  })

  it('새로 고른 값이 있으면 예전 값으로 덮지 않는다', async () => {
    await seedOld({ id: 'app', inputFontPx: 34 })
    saveInputFont(20)
    expect(await migrateInputFont()).toBeNull()
    expect(loadInputFont()).toBe(20)
  })

  it('옮겨 오는 사이에 고른 값이 이긴다', async () => {
    await seedOld({ id: 'app', inputFontPx: 34 })
    const moving = migrateInputFont()
    saveInputFont(20)
    expect(await moving).toBeNull()
    expect(loadInputFont()).toBe(20)
  })

  it('databases() 를 모르는 브라우저에서는 저장소를 열지 않는다', async () => {
    const real = indexedDB.databases
    ;(indexedDB as { databases?: unknown }).databases = undefined
    try {
      expect(await migrateInputFont()).toBeNull()
    } finally {
      indexedDB.databases = real
    }
    expect((await indexedDB.databases()).some((d) => d.name === 'steno')).toBe(false)
  })

  it('앱 상태는 기억한 크기로 시작하고, init 이 예전 값을 옮겨 온다', async () => {
    mem.set(KEY, '31')
    vi.resetModules()
    expect((await import('../app/store.ts')).useApp.getState().inputFontPx).toBe(31)

    mem.clear()
    await seedOld({ id: 'app', inputFontPx: 34 })
    vi.resetModules()
    const { useApp } = await import('../app/store.ts')
    expect(useApp.getState().inputFontPx).toBe(FONT_DEFAULT)
    await useApp.getState().init()
    expect(useApp.getState().inputFontPx).toBe(34)
    expect(mem.get(KEY)).toBe('34')
  })

  it('예전 저장소가 없으면 만들지 않고 넘어간다', async () => {
    expect(await migrateInputFont()).toBeNull()
    expect((await indexedDB.databases()).some((d) => d.name === 'steno')).toBe(false)
    expect(mem.has(KEY)).toBe(false)
  })

  it('예전 설정이 비어 있거나 글자 크기가 없거나 이상해도 넘어간다', async () => {
    await seedOld(undefined)
    expect(await migrateInputFont()).toBeNull()
    await dropDb()
    await seedOld({ id: 'app', sound: false })
    expect(await migrateInputFont()).toBeNull()
    await dropDb()
    await seedOld({ id: 'app', inputFontPx: '큰 글자' })
    expect(await migrateInputFont()).toBeNull()
    await dropDb()
    await seedOld(undefined, false)
    expect(await migrateInputFont()).toBeNull()
    expect(mem.has(KEY)).toBe(false)
    // 범위를 벗어난 값은 끝값으로
    await dropDb()
    await seedOld({ id: 'app', inputFontPx: 400 })
    expect(await migrateInputFont()).toBe(48)
  })

  it('옮겨 온 뒤에도 예전 저장소는 그대로다 (읽기만 한다)', async () => {
    await seedOld({ id: 'app', inputFontPx: 30, sound: true })
    await migrateInputFont()
    const db = await new Promise<IDBDatabase>((res) => {
      const req = indexedDB.open('steno')
      req.onsuccess = () => res(req.result)
    })
    expect(db.version).toBe(2)
    const got = await new Promise<unknown>((res) => {
      const req = db.transaction('settings').objectStore('settings').get('app')
      req.onsuccess = () => res(req.result)
    })
    db.close()
    expect(got).toEqual({ id: 'app', inputFontPx: 30, sound: true })
  })
})
