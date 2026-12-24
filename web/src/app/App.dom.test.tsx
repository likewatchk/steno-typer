// @vitest-environment jsdom
/**
 * 앱 통합 스모크 — 홈 탭(연습 · 모의고사) 전환, 자유연습 진입/복귀, 테마 · 글자 크기 기억.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.tsx'
import { useApp } from './store.ts'

// jsdom 의 localStorage 는 실행 환경에 따라 없을 수 있다 — 메모리 저장소로 바꿔 끼운다
const mem = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => void mem.set(k, String(v)),
  removeItem: (k: string) => void mem.delete(k),
  clear: () => mem.clear(),
})

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  mem.clear()
  delete document.documentElement.dataset.theme
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  // 싱글턴 스토어 — 이전 테스트 실패 시 화면 오염 방지
  useApp.setState({ screen: { name: 'home' }, track: 'sorijava', inputFontPx: 26 })
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const text = () => container.textContent ?? ''

function clickByText(label: string) {
  const btn = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(label))
  if (!btn) throw new Error(`버튼 없음: ${label} — 현재 화면: ${text().slice(0, 200)}`)
  act(() => {
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

async function render() {
  await act(async () => {
    root.render(<App />)
  })
}

describe('앱 통합 스모크', () => {
  it('최상위 탭은 연습 · 모의고사 둘뿐이다', async () => {
    await render()
    const tabs = [...container.querySelectorAll('[role="tab"]')]
    expect(tabs.map((t) => t.textContent)).toEqual(['연습', '모의고사'])
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false'])
    expect(text()).toContain('기본자리연습 · 1~11단계')
    expect(text()).not.toContain('예전')

    clickByText('모의고사')
    expect(useApp.getState().track).toBe('exam')
    expect(mem.get('steno-track')).toBe('exam')
    expect(text()).not.toContain('기본자리연습 · 1~11단계')
    clickByText('연습')
    expect(useApp.getState().track).toBe('sorijava')
    expect(text()).toContain('기본자리연습 · 1~11단계')
  })

  it('없어진 탭(예전거)을 기억하고 있어도 연습으로 연다', async () => {
    mem.set('steno-track', 'legacy')
    vi.resetModules()
    const fresh = await import('./store.ts')
    expect(fresh.useApp.getState().track).toBe('sorijava')
    mem.set('steno-track', 'exam')
    vi.resetModules()
    expect((await import('./store.ts')).useApp.getState().track).toBe('exam')
  })

  it('테마 버튼 — 시스템 → 라이트 → 다크 → 시스템', async () => {
    await render()
    clickByText('테마: 시스템')
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(mem.get('steno-theme')).toBe('light')
    clickByText('테마: 라이트')
    expect(document.documentElement.dataset.theme).toBe('dark')
    clickByText('테마: 다크')
    expect(document.documentElement.dataset.theme).toBeUndefined()
    expect(mem.has('steno-theme')).toBe(false)
    expect(text()).toContain('테마: 시스템')
  })

  it('자유연습 진입/복귀', async () => {
    await render()
    clickByText('자유연습 열기')
    await act(async () => {})
    expect(useApp.getState().screen.name).toBe('free')
    expect(container.querySelector('textarea')).toBeTruthy()
    clickByText('← 홈')
    await act(async () => {})
    expect(useApp.getState().screen.name).toBe('home')
    expect(text()).toContain('기본자리연습')
  })

  it('자유연습: 포커스가 풀리면 배너 표시, 클릭하면 복귀 (주입 유실 방어)', async () => {
    await render()
    clickByText('자유연습 열기')
    await act(async () => {})
    const ta = container.querySelector('textarea')!
    act(() => {
      ta.focus()
      ta.blur()
    })
    expect(text()).toContain('입력 포커스가 풀렸습니다')
    clickByText('여기를 눌러 계속')
    expect(document.activeElement).toBe(ta)
    expect(text()).not.toContain('입력 포커스가 풀렸습니다')
    clickByText('← 홈')
    await act(async () => {})
  })

  it('자유연습의 글자 크기는 기억되고 입력창에 바로 적용된다', async () => {
    await render()
    clickByText('자유연습 열기')
    await act(async () => {})
    const ta = container.querySelector('textarea')!
    expect(ta.style.fontSize).toBe('26px')
    const range = container.querySelector<HTMLInputElement>('input[type="range"]')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(range, '34')
      range.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(ta.style.fontSize).toBe('34px')
    expect(mem.get('steno-input-font')).toBe('34')
    expect(useApp.getState().inputFontPx).toBe(34)
  })
})
