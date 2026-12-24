// @vitest-environment jsdom
/**
 * 소리자바 따라치기 통합 — 입력 → 실시간 색칠·채점 → 완주/중단 결과.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../app/App.tsx'
import { useApp } from '../../app/store.ts'
import { ABBR_DRILLS } from './abbrReview.ts'
import { BASIC_STAGES, buildSessionItems, stageItems } from './basicCourses.ts'
import { maxTypedFor } from './liveAlign.ts'
import { DEFAULT_SJ, loadSj, saveSj, type SjConfig } from './sjPrefs.ts'
import s from './SjPractice.module.css'
import g from './SoriJava.module.css'

let container: HTMLDivElement
let root: Root

// Node 내장 localStorage(파일 없이는 쓸 수 없음)가 jsdom 것을 가린다 — 설정 기억을 시험하려고 메모리 저장소로
const mem = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => void mem.set(k, String(v)),
    removeItem: (k: string) => void mem.delete(k),
    clear: () => mem.clear(),
  },
})

const CFG: SjConfig = {
  stage: 1,
  part: 'sentences',
  cumulative: false,
  shuffle: false,
  tasu: 30,
  minutes: 1,
  reveal: 'all',
  pick: 'all',
  from: 0,
}

beforeEach(async () => {
  mem.clear()
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  useApp.setState({ screen: { name: 'home' }, track: 'sorijava' })
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const text = () => container.textContent ?? ''
const frames = async (n = 3) => {
  for (let i = 0; i < n; i++) {
    await act(async () => {
      await new Promise((r) => requestAnimationFrame(() => r(null)))
    })
  }
}

async function typeAll(value: string) {
  const ta = container.querySelector('textarea')!
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, value)
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await frames()
}

/** IME 조합 중 상태로 값을 넣는다 (compositionstart 뒤 input) */
async function composeTo(value: string) {
  const ta = container.querySelector('textarea')!
  act(() => {
    ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, value)
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await frames()
}

/** 조합 확정 */
async function commit() {
  const ta = container.querySelector('textarea')!
  act(() => {
    ta.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' }))
  })
  await frames()
}

async function open(cfg: SjConfig = CFG) {
  await act(async () => {
    useApp.getState().go({ name: 'sjPractice', config: cfg })
    root.render(<App />)
  })
}

const count = (cls: string) => container.querySelectorAll(`[data-testid="sj-target"] .${cls}`).length

describe('소리자바 따라치기', () => {
  it('위에 이어지는 본문, 아래 입력창 — 처음엔 전부 흐릿', async () => {
    await open()
    const expected = buildSessionItems({ ...CFG, targetSyllables: 30 }).map((i) => i.t).join(' ')
    expect(container.querySelector('[data-testid="sj-target"]')!.textContent).toBe(expected)
    expect(container.querySelector('textarea')).toBeTruthy()
    // 입력창 글자 크기는 앱 상태를 따른다
    expect(container.querySelector('textarea')!.style.fontSize).toBe(`${useApp.getState().inputFontPx}px`)
    act(() => useApp.getState().setInputFontPx(34))
    expect(container.querySelector('textarea')!.style.fontSize).toBe('34px')
    expect(count(s.ok)).toBe(0)
    expect(text()).toContain('첫 글자를 치면 시작')
  })

  it('맞게 친 글자는 색칠, 틀린 글자는 오자 표시 (띄어쓰기 무시)', async () => {
    await open()
    // 원문: 그자가 다 주고 가다. ...
    await typeAll('그자가다주')
    expect(count(s.ok)).toBeGreaterThanOrEqual(5)
    expect(count(s.sub)).toBe(0)
    await typeAll('그자가다주거')
    expect(count(s.sub)).toBe(1)
    expect(text()).toMatch(/정확도\s*\d/)
  })

  it('탈자 — 낱말을 건너뛰면 빠뜨린 글자에 탈자 표시', async () => {
    await open()
    await typeAll('그자가 주고 가다')
    expect(count(s.miss)).toBe(1) // '다'
  })

  it('끝까지 치면 완주 결과 (시험 기준 정확도)', async () => {
    await open()
    const full = buildSessionItems({ ...CFG, targetSyllables: 30 }).map((i) => i.t).join(' ')
    await typeAll(full)
    expect(text()).toContain('완주')
    expect(text()).toContain('100.0%')
  })

  it('중간에 그만하면 친 곳까지 정확도 + 페이스 기준(못 친 글자=탈자) 둘 다 보여주고, 마지막 입력도 반영', async () => {
    await open({ ...CFG, reveal: 'flow' })
    await typeAll('그자가다주고가다')
    // rAF 전에 바로 그만하기 — 아직 채점 안 된 마지막 입력('거기')까지 결과에 들어가야 한다
    const ta = container.querySelector('textarea')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, '그자가다주고가다거기')
      ta.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const btn = [...container.querySelectorAll('button')].find((b) => b.textContent === '그만하기')!
    act(() => btn.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(text()).toContain('연습 결과')
    expect(text()).toContain('친 곳까지10자')
    expect(text()).toContain('페이스 기준')
    // 수동 종료는 버튼이 바로 활성
    const back = [...container.querySelectorAll('button')].find((b) => b.textContent === '가이드로')! as HTMLButtonElement
    expect(back.disabled).toBe(false)
    act(() => back.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(useApp.getState().screen.name).toBe('home')
  })

  it('마지막 글자를 틀리면 자동 완주되지 않고 고칠 수 있다 · 자동 완주 직후엔 버튼이 잠깐 잠긴다', async () => {
    await open()
    const full = buildSessionItems({ ...CFG, targetSyllables: 30 }).map((i) => i.t).join(' ')
    // 마지막 '음절'(부호 제외)을 틀리게
    const chars = [...full]
    let k = chars.length - 1
    while (k > 0 && !/[가-힣]/.test(chars[k])) k--
    chars[k] = '꽝'
    await typeAll(chars.join(''))
    expect(text()).not.toContain('완주')
    expect(count(s.sub)).toBe(1)
    await typeAll(full)
    expect(text()).toContain('완주')
    const again = [...container.querySelectorAll('button')].find((b) => b.textContent?.startsWith('다시 하기'))! as HTMLButtonElement
    expect(again.disabled).toBe(true)
    // 그만하려고 누르던 Esc 가 완주와 겹쳐도 결과를 건너뛰고 나가지 않는다
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    expect(useApp.getState().screen.name).toBe('sjPractice')
    expect(text()).toContain('완주')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 800))
    })
    expect(again.disabled).toBe(false)
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    expect(useApp.getState().screen.name).toBe('home')
  })

  it('같은 프레임에 마지막 글자가 두 번 들어와도(중복 타건) 완주로 치지 않는다', async () => {
    await open()
    const full = buildSessionItems({ ...CFG, targetSyllables: 30 }).map((i) => i.t).join(' ')
    const chars = [...full]
    let k = chars.length - 1
    while (k > 0 && !/[가-힣]/.test(chars[k])) k--
    chars.splice(k + 1, 0, chars[k])
    await typeAll(chars.join(''))
    expect(text()).not.toContain('완주')
    expect(text()).toContain('첨가 1')
  })

  // 원문 끝이 한글 음절이면(마침표를 안 치는 1~11단계·낱말) 마지막 음절은 IME 조합 중으로 남는다 —
  // 다음 키가 없어도 끝 음절이 맞게 완성됐으면 완주
  it('마지막 음절이 조합 중인 채로 멈춰도, 끝 글자가 맞으면 잠깐 뒤 완주', async () => {
    await open()
    const full = buildSessionItems({ ...CFG, targetSyllables: 30 }).map((i) => i.t).join(' ')
    const noDot = full.replace(/[.\s]+$/u, '') // 1단계는 부호를 채점하지 않으니 끝 마침표는 안 쳐도 된다
    await typeAll(noDot.slice(0, -1))
    expect(text()).not.toContain('완주')
    await composeTo(noDot)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 450))
    })
    await frames()
    expect(text()).toContain('완주')
    expect(text()).toContain('100.0%')
  })

  it('끝 음절이 조합 중일 때 아직 완성 전(받침 전 꼴)이면 기다린다', async () => {
    await open({ ...CFG, part: 'words' })
    const full = buildSessionItems({ ...CFG, part: 'words', targetSyllables: 30 }).map((i) => i.t).join(' ')
    const last = full.at(-1)!
    // 끝 글자의 앞 꼴 (받침 빼기 또는 홑자음) — 아직 끝 글자가 될 수 있지만 같지 않다
    const code = last.charCodeAt(0) - 0xac00
    const partial = code % 28 ? String.fromCharCode(last.charCodeAt(0) - (code % 28)) : 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'[Math.floor(code / 588)]
    await typeAll(full.slice(0, -1))
    await composeTo(full.slice(0, -1) + partial)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 450))
    })
    await frames()
    expect(text()).not.toContain('완주')
    expect(text()).not.toContain('끝까지 쳤습니다') // 치는 흐름 중엔 안 띄운다
    // 그대로 멈춰 있으면 — 왜 안 끝나는지 알려 준다 (그만하기를 눌러야 하는 줄 알지 않게)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 750))
    })
    expect(text()).toContain(`끝까지 쳤습니다 — 마지막 글자(${last})를 마저 치면 바로 끝납니다`)
    await composeTo(full)
    expect(text()).not.toContain('끝까지 쳤습니다')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 450))
    })
    await frames()
    expect(text()).toContain('완주')
  })

  it('끝 음절을 기다리는 사이 조합이 풀려도(다시 채점되기 전) 끝 음절까지 점수에 넣고 완주', async () => {
    await open()
    const full = buildSessionItems({ ...CFG, targetSyllables: 30 }).map((i) => i.t).join(' ')
    const noDot = full.replace(/[.\s]+$/u, '')
    await typeAll(noDot.slice(0, -1))
    await composeTo(noDot)
    // 조합 끝(포커스 이동·한영 전환) 뒤 화면 갱신이 밀린 채로 기다림이 끝난다
    const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0)
    try {
      const ta = container.querySelector('textarea')!
      act(() => {
        ta.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '' }))
      })
      await act(async () => {
        await new Promise((r) => setTimeout(r, 450))
      })
    } finally {
      raf.mockRestore()
    }
    await frames()
    expect(text()).toContain('완주')
    expect(text()).toContain('100.0%')
    expect(text()).toContain('0 · 0 · 0')
  })

  it('끝까지 다 치고 안내를 읽다가 그만하기 — 걸린 시간은 마지막 입력까지만 (자수가 깎이지 않는다)', async () => {
    await open()
    const full = buildSessionItems({ ...CFG, targetSyllables: 30 }).map((i) => i.t).join(' ')
    const chars = [...full]
    let k = chars.length - 1
    while (k > 0 && !/[가-힣]/.test(chars[k])) k--
    chars[k] = '꽝'
    await typeAll(chars.join('').slice(0, 5))
    await typeAll(chars.join(''))
    expect(text()).toContain('끝까지 쳤습니다')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1100))
    })
    const btn = [...container.querySelectorAll('button')].find((b) => b.textContent === '그만하기')!
    act(() => btn.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(text()).toContain('완주!')
    expect(text()).toContain('걸린 시간0:00')
  })

  it('안내를 읽다가 그만하기 — 누르는 순간 포커스가 빠져 조합 끝 이벤트만 와도 걸린 시간은 마지막 입력까지', async () => {
    await open({ ...CFG, part: 'words' })
    const full = buildSessionItems({ ...CFG, part: 'words', targetSyllables: 30 }).map((i) => i.t).join(' ')
    const last = full.at(-1)!
    const code = last.charCodeAt(0) - 0xac00
    const partial = code % 28 ? String.fromCharCode(last.charCodeAt(0) - (code % 28)) : 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'[Math.floor(code / 588)]
    await typeAll(full.slice(0, -1))
    await composeTo(full.slice(0, -1) + partial)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1200))
    })
    expect(text()).toContain('끝까지 쳤습니다')
    // 그만하기 버튼을 누르면 입력창 포커스가 빠지며 조합이 끝난다 — 글은 그대로
    await commit()
    expect(text()).toContain('끝까지 쳤습니다') // 안내가 꺼졌다 다시 뜨지 않는다
    const btn = [...container.querySelectorAll('button')].find((b) => b.textContent === '그만하기')!
    act(() => btn.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(text()).toContain('연습 결과')
    expect(text()).toContain('걸린 시간0:00')
  })

  it('끝 부호만 남았다는 안내를 보고 그만하기 — 걸린 시간은 마지막 입력까지만', async () => {
    await open({ ...CFG, stage: 12, part: 'sentences' })
    const full = container.querySelector('[data-testid="sj-target"]')!.textContent!
    await typeAll(full.slice(0, 5))
    await typeAll(full.slice(0, -1))
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1150))
    })
    expect(text()).toContain('이대로 끝내려면 그만하기')
    const btn = [...container.querySelectorAll('button')].find((b) => b.textContent === '그만하기')!
    act(() => btn.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(text()).toContain('연습 결과')
    expect(text()).toContain('걸린 시간0:00')
  })

  it('조합 이벤트 없이 끝 글자가 홑자모로 들어오면 — 치는 중일 수 있으니 멈춘 뒤에만 안내한다', async () => {
    await open({ ...CFG, part: 'words' })
    const full = buildSessionItems({ ...CFG, part: 'words', targetSyllables: 30 }).map((i) => i.t).join(' ')
    const first = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ'[Math.floor((full.at(-1)!.charCodeAt(0) - 0xac00) / 588)]
    await typeAll(full.slice(0, -1))
    await typeAll(full.slice(0, -1) + first)
    expect(text()).not.toContain('끝까지 쳤습니다')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1150))
    })
    expect(text()).toContain('끝까지 쳤습니다')
    await typeAll(full)
    expect(text()).toContain('완주')
  })

  it('조합 끝 이벤트가 안 와도(조합 상태가 남음) 마침표까지 다 쳤으면 완주', async () => {
    await open()
    const full = buildSessionItems({ ...CFG, targetSyllables: 30 }).map((i) => i.t).join(' ')
    expect(full).toMatch(/[가-힣]\.$/u)
    await typeAll(full.slice(0, -2))
    await composeTo(full.slice(0, -1)) // 끝 음절 조합 중
    await typeAll(full) // 마침표가 들어왔는데 compositionend 는 안 옴 — 조합 플래그만 남는다
    expect(text()).toContain('완주')
    expect(text()).toContain('100.0%')
  })

  it('끝까지 왔는데 끝 글자가 틀렸거나 더 쳤으면 왜 안 끝나는지 알려 준다', async () => {
    await open()
    const full = buildSessionItems({ ...CFG, targetSyllables: 30 }).map((i) => i.t).join(' ')
    const chars = [...full]
    let k = chars.length - 1
    while (k > 0 && !/[가-힣]/.test(chars[k])) k--
    expect(text()).not.toContain('끝까지 쳤습니다')
    chars[k] = '꽝'
    await typeAll(chars.join(''))
    expect(text()).not.toContain('완주')
    expect(text()).toContain('끝까지 쳤습니다')
    expect(text()).toContain('마지막 글자')
    await typeAll(full + '다')
    expect(text()).not.toContain('완주')
    expect(text()).toContain('끝에 더 친 글자')
    await typeAll(full)
    expect(text()).toContain('완주')
  })

  it('부호까지 채점하는 단계에서 끝 마침표만 남기고 멈추면 잠깐 뒤 마침표를 치라고 알린다', async () => {
    await open({ ...CFG, stage: 12, part: 'sentences' })
    // 12단계~는 늘 섞으니 본문은 화면에서 읽는다
    const full = container.querySelector('[data-testid="sj-target"]')!.textContent!
    expect(full).toMatch(/[.?!]$/u)
    const name = { '.': '마침표', '?': '물음표', '!': '느낌표' }[full.at(-1)!]
    await typeAll(full.slice(0, -1))
    expect(text()).not.toContain('끝까지 쳤습니다') // 치는 흐름 중엔 안 띄운다
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1150))
    })
    expect(text()).toContain(`마지막 ${name}를 치면 바로 끝납니다`)
    expect(text()).not.toContain('완주')
    await typeAll(full)
    expect(text()).toContain('완주')
  })

  it('채점된 글자가 하나도 없이 그만하면 정확도는 100.0% 가 아니라 —', async () => {
    await open({ ...CFG, reveal: 'flow' })
    await typeAll('.')
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    await frames()
    expect(text()).toContain('연습 결과')
    expect(text()).not.toContain('100.0%')
    expect(container.querySelector(`.${s.bigNum}`)!.textContent).toBe('—')
  })

  it('그만하기 순간 조합 중이던 홑자모는 첨가로 세지 않는다', async () => {
    await open()
    await typeAll('그자가다')
    const ta = container.querySelector('textarea')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, '그자가다ㅈ')
      ta.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const btn = [...container.querySelectorAll('button')].find((b) => b.textContent === '그만하기')!
    act(() => btn.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(text()).toContain('연습 결과')
    expect(text()).toContain('0 · 0 · 0')
  })

  it("'처음부터 전부' 모드의 조기 종료 결과엔 페이스 기준 줄이 없다", async () => {
    await open({ ...CFG, reveal: 'all' })
    await typeAll('그자가')
    const btn = [...container.querySelectorAll('button')].find((b) => b.textContent === '그만하기')!
    act(() => btn.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(text()).toContain('연습 결과')
    expect(text()).not.toContain('페이스 기준')
  })

  it('IME 조합 중 Esc 는 종료가 아니다', async () => {
    await open()
    await typeAll('그자')
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }))
    })
    expect(text()).not.toContain('연습 결과')
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(text()).toContain('연습 결과')
  })

  it('그만하기 Esc 를 누른 채 있거나 바로 한 번 더 눌러도 결과를 건너뛰지 않는다 — 잠깐 뒤 Esc 는 가이드로', async () => {
    await open()
    await typeAll('그자가')
    const esc = (repeat = false) => act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat, bubbles: true })))
    esc()
    expect(text()).toContain('연습 결과')
    esc(true) // 누른 채 — 되풀이
    esc() // 바로 한 번 더
    expect(useApp.getState().screen.name).toBe('sjPractice')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 750))
    })
    esc(true)
    expect(useApp.getState().screen.name).toBe('sjPractice')
    esc()
    expect(useApp.getState().screen.name).toBe('home')
  })

  it('치는 중에 누른 채 되풀이되는 Esc 는 그만하기가 아니다', async () => {
    await open()
    await typeAll('그자가')
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', repeat: true, bubbles: true })))
    expect(text()).not.toContain('연습 결과')
  })

  it('조합 중인 음절도 화면에 바로 반영 — 오타를 고쳐 치면 확정 전에 빨강이 사라진다 (점수는 확정분만)', async () => {
    await open()
    // 원문 '그자가 다 …' 에서 '다' 대신 '티라' 를 침 → '다' 자리에 오자, 첨가 1
    await typeAll('그자가티라')
    expect(count(s.sub)).toBe(1)
    expect(text()).toContain('오자 1')
    // '다' 를 조합 중 (아직 미확정): 화면은 잠정 정답으로 바뀌고 커서가 '주' 로 간다
    await composeTo('그자가티라다')
    expect(count(s.sub)).toBe(0)
    expect(count(s.tent)).toBe(1)
    expect(text()).toContain('오자 1') // 점수는 아직 확정분(티라)
    const cur = container.querySelector<HTMLElement>(`[data-testid="sj-target"] .${s.cur}`)!
    expect(cur.textContent).toBe('주')
    // 확정되면 정답색, 점수도 갱신
    await commit()
    expect(count(s.tent)).toBe(0)
    expect(count(s.sub)).toBe(0)
    expect(text()).toContain('오자 0')
    expect(text()).toContain('첨가 2')
  })

  it('조합 중 글자 — 아직 맞을 수 있으면 잠정, 완성형인데 틀렸으면 바로 오자, 홑자모가 다르면 흐릿', async () => {
    await open()
    await typeAll('그자가')
    await composeTo('그자가ㄷ') // '다' 가 될 수 있다
    expect(count(s.tent)).toBe(1)
    await composeTo('그자가닺') // 받침 ㅈ 은 다음 음절 '주' 로 넘어갈 수 있다
    expect(count(s.tent)).toBe(1)
    expect(count(s.sub)).toBe(0)
    await composeTo('그자가담') // 다음이 '주' 라 ㅁ 은 못 넘어간다 → 이미 틀림
    expect(count(s.tent)).toBe(0)
    expect(count(s.sub)).toBe(1)
    await composeTo('그자가티') // 완성형인데 '다' 가 못 된다 → 오자
    expect(count(s.tent)).toBe(0)
    expect(count(s.sub)).toBe(1)
    expect(text()).toContain('오자 0') // 점수는 미확정이라 그대로
    await composeTo('그자가ㅌ') // 홑자모가 다르면 아직 모름
    expect(count(s.sub)).toBe(0)
    expect(count(s.tent)).toBe(0)
    // 오자 뒤 다음 음절 첫 자음을 조합 중 — 오자 빨강이 꺼지지 않고 커서는 다음 자리로
    await typeAll('그자거')
    expect(count(s.sub)).toBe(1)
    await composeTo('그자거ㄷ')
    expect(count(s.sub)).toBe(1)
    expect(count(s.tent)).toBe(1)
    // 탈자 뒤 — 탈자 표시가 유지되고 맞게 친 글자가 흐려지지 않는다 ('그자 다' — '가' 를 건너뜀)
    await typeAll('그자다')
    expect(count(s.miss)).toBe(1)
    await composeTo('그자다ㅈ')
    expect(count(s.miss)).toBe(1)
    expect(count(s.tent)).toBe(1)
    // 이미 맞은 마지막 글자를 조합 중에 한 번 더 쳐도(중복 타건) 그 글자가 잠정으로 되돌아가지 않는다
    await typeAll('그자가')
    await composeTo('그자가가')
    expect(count(s.tent)).toBe(0)
    expect(count(s.ok)).toBeGreaterThanOrEqual(3)
  })

  it('약어 범위는 부호도 채점한다 (마침표 빠뜨리면 탈자)', async () => {
    await open({ ...CFG, stage: 1, part: 'abbr' })
    // 1단계 약어 첫 항목들: 가 자 다 사 고 저 더 / 가. 자. ...
    await typeAll('가자다사고저더가자.')
    expect(count(s.miss)).toBe(1)
  })

  it('흐르기 — 시작 전엔 앞 낱말만 보이고 나머지는 숨김', async () => {
    await open({ ...CFG, reveal: 'flow' })
    const hidden = count(s.hidden)
    expect(hidden).toBeGreaterThan(0)
    await typeAll('그자가다주고')
    expect(count(s.hidden)).toBeLessThan(hidden)
  })

  it('약어 범위는 현재 항목의 약어 타법 힌트를 보여준다', async () => {
    await open({ ...CFG, stage: 2, part: 'abbr' })
    await typeAll('시')
    expect(text()).toContain(BASIC_STAGES[1].abbr[0].h!)
  })
})

describe('11단계 기본약어 총정리', () => {
  it('약어 문장 — 부호까지 채점, 힌트에 약어·배운 단계가 보인다', async () => {
    await open({ ...CFG, stage: 11, part: 'words', pick: 'seumnikka', shuffle: false })
    const first = ABBR_DRILLS.find((d) => d.id === 'seumnikka')!.sentences[0]
    expect(container.querySelector('[data-testid="sj-target"]')!.textContent!.startsWith(first)).toBe(true)
    expect(text()).toContain('기본약어 총정리 · 습니까?')
    await typeAll('점')
    expect(text()).toContain('약어 습니까? — 10단계 · 종성 ㅅㅊ')
    // 물음표 빠뜨리면 탈자 (부호 채점)
    await typeAll(first.replace('?', '') + ' 숙')
    expect(count(s.miss)).toBe(1)
  })

  it('가이드 — 11단계를 고르면 범위 대신 약어 고르기, 고른 약어 글쇠 강조', async () => {
    await act(async () => {
      root.render(<App />)
    })
    const step11 = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('기본약어 총정리'))!
    act(() => step11.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(container.querySelector('[aria-label="연습 범위"]')).toBeNull()
    expect(container.querySelector('[aria-label="약어 고르기"]')).toBeTruthy()
    const chip = [...container.querySelectorAll('[aria-label="약어 고르기"] button')].find((b) => b.textContent === '와(과)')!
    act(() => chip.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(text()).toContain("'와(과)' 약어 타법입니다 (8단계)")
    const startBtn = [...container.querySelectorAll('button')].find((b) => b.textContent === '11단계 연습 시작')!
    act(() => startBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    const sc = useApp.getState().screen
    expect(sc.name === 'sjPractice' && sc.config.stage === 11 && sc.config.pick === 'wa').toBe(true)
  })
})

describe('진행바로 시작 주제 고르기 (묶음 단계)', () => {
  const REVIEW: SjConfig = { ...CFG, stage: 11, part: 'abbr', pick: 'all', minutes: 'all', shuffle: false }
  const slider = () => container.querySelector('[role="slider"]') as HTMLElement
  const firstLine = () => container.querySelector('[data-testid="sj-target"]')!.textContent!
  const key = (k: string) => act(() => slider().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })))
  const firstOf = (stage: number) => ABBR_DRILLS.find((d) => d.stage === stage)!.sentences[0]

  it('11단계 — 진행바가 1~10단계 구간, 치기 전엔 바로 그 주제부터 (10단계까지만), 고른 주제는 기억', async () => {
    saveSj(REVIEW) // 가이드에서 시작하면 설정이 먼저 저장된다
    await open(REVIEW)
    expect(slider()).toBeTruthy()
    expect(slider().getAttribute('aria-valuemax')).toBe('10')
    expect(firstLine().startsWith(firstOf(1))).toBe(true)
    key('ArrowRight')
    await frames()
    expect(firstLine().startsWith(firstOf(2))).toBe(true)
    key('End')
    await frames()
    expect(firstLine().startsWith(firstOf(10))).toBe(true)
    // 10단계부터면 10단계 문장만 — 앞 단계로 되돌아가지 않는다
    const tenAll = ABBR_DRILLS.filter((d) => d.stage === 10).flatMap((d) => d.sentences)
    expect(firstLine()).toBe(tenAll.join(' '))
    expect(loadSj().from).toBe(10)
    key('Home')
    await frames()
    expect(firstLine().startsWith(firstOf(1))).toBe(true)
    expect(loadSj().from).toBe(0)
  })

  it('치는 중에 고르면 확인을 받는다 — 계속 치기는 그대로, 다시 시작은 그 주제부터 새로', async () => {
    await open(REVIEW)
    await typeAll(firstOf(1).slice(0, 3))
    key('ArrowRight')
    await frames()
    const ask = () => container.querySelector('[role="alertdialog"]')
    expect(ask()?.textContent).toContain('2단계부터 다시 시작할까요?')
    const btn = (label: string) => [...ask()!.querySelectorAll('button')].find((b) => b.textContent === label)!
    act(() => btn('계속 치기').dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(ask()).toBeNull()
    expect(container.querySelector('textarea')!.value).toBe(firstOf(1).slice(0, 3))
    key('ArrowRight')
    await frames()
    act(() => btn('다시 시작').dispatchEvent(new MouseEvent('click', { bubbles: true })))
    await frames()
    expect(ask()).toBeNull()
    expect(container.querySelector('textarea')!.value).toBe('')
    expect(firstLine().startsWith(firstOf(2))).toBe(true)
    expect(text()).toContain('첫 글자를 치면 시작')
  })

  it('키보드로 옮기면 진행바가 포커스를 지켜 연달아 옮길 수 있다, 끝에서 더 눌러도 그대로', async () => {
    await open(REVIEW)
    const keyOnActive = (k: string) =>
      act(() => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })))
    slider().focus()
    keyOnActive('ArrowRight')
    await frames()
    expect(document.activeElement?.getAttribute('role')).toBe('slider')
    keyOnActive('ArrowRight')
    await frames()
    expect(firstLine().startsWith(firstOf(3))).toBe(true)
    keyOnActive('Home')
    await frames()
    keyOnActive('ArrowLeft') // 처음에서 더 왼쪽 — 아무 일 없음
    await frames()
    expect(firstLine().startsWith(firstOf(1))).toBe(true)
    // 위·아래 화살표는 슬라이더 관례대로 — 위 = 다음(값 올림), 아래 = 이전
    keyOnActive('ArrowUp')
    await frames()
    expect(firstLine().startsWith(firstOf(2))).toBe(true)
    keyOnActive('ArrowDown')
    await frames()
    expect(firstLine().startsWith(firstOf(1))).toBe(true)
    // 진행바에 포커스가 있다는 걸 알리고, 글자를 치기 시작하면 입력창으로 넘긴다
    expect(text()).toContain('입력 포커스가 풀렸습니다')
    keyOnActive('가')
    expect(document.activeElement?.tagName).toBe('TEXTAREA')
    // 치는 중에도 끝에서 더 누르면 묻지 않는다
    await typeAll(firstOf(1).slice(0, 2))
    key('Home')
    await frames()
    expect(container.querySelector('[role="alertdialog"]')).toBeNull()
  })

  it('묻는 중 Esc 는 질문만 닫고 계속 칠 수 있다 · 되돌아오면 질문 취소', async () => {
    await open(REVIEW)
    await typeAll(firstOf(1).slice(0, 3))
    key('ArrowRight')
    await frames()
    expect(container.querySelector('[role="alertdialog"]')).toBeTruthy()
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    await frames()
    expect(container.querySelector('[role="alertdialog"]')).toBeNull()
    expect(text()).not.toContain('연습 결과')
    key('ArrowRight')
    await frames()
    expect(container.querySelector('[role="alertdialog"]')).toBeTruthy()
    key('ArrowLeft')
    await frames()
    expect(container.querySelector('[role="alertdialog"]')).toBeNull()
    // 묻는 중 그만하기 → 질문은 사라지고 결과
    key('ArrowRight')
    await frames()
    const stop = [...container.querySelectorAll('button')].find((b) => b.textContent === '그만하기')!
    act(() => stop.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    await frames()
    expect(container.querySelector('[role="alertdialog"]')).toBeNull()
    expect(slider().getAttribute('aria-valuenow')).toBe('1')
  })

  it('묶음이 하나뿐이면(약어 하나 고르기) 보통 진행바', async () => {
    await open({ ...REVIEW, pick: 'wa' })
    expect(slider()).toBeNull()
  })

  it('가이드 — 고른 시작 주제를 보여 주고 처음부터로 되돌릴 수 있다, 단계를 바꾸면 처음부터', async () => {
    saveSj({ ...DEFAULT_SJ, stage: 11, from: 6 })
    await act(async () => {
      root.render(<App />)
    })
    expect(text()).toContain('6단계부터 끝까지')
    const reset = [...container.querySelectorAll('button')].find((b) => b.textContent === '처음부터')!
    act(() => reset.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(text()).toContain('처음(1단계)부터')
    expect(loadSj().from).toBe(0)
    saveSj({ ...DEFAULT_SJ, stage: 11, from: 6 })
    act(() => root.unmount())
    root = createRoot(container)
    await act(async () => {
      root.render(<App />)
    })
    const step3 = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('아랫줄 초성'))!
    act(() => step3.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(loadSj().from).toBe(0)
  })
})

describe('응용약어 12~18단계', () => {
  const panelButtons = () => [...container.querySelectorAll('section[aria-label="연습 설정"] button')]
  const targetText = () => container.querySelector('[data-testid="sj-target"]')!.textContent ?? ''

  it('가이드 — 시작 버튼은 설정 칸 맨 위, 약어 목록은 타법 보기(시작 주제 아님), 섞기는 늘 켜짐', async () => {
    saveSj({ ...DEFAULT_SJ, stage: 12, part: 'sentences', shuffle: false, minutes: 'all', reveal: 'all' })
    await act(async () => {
      root.render(<App />)
    })
    expect(text()).toContain('응용약어연습 1 · 12~18단계')
    expect(panelButtons()[0].textContent).toBe('12단계 연습 시작')
    const row = [...container.querySelectorAll('[aria-label="약어 타법"] button')].find((b) => b.textContent?.startsWith('이라고'))!
    act(() => row.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(text()).toContain("강조된 글쇠가 '이라고' 타법입니다")
    expect(row.getAttribute('aria-pressed')).toBe('true')
    // 누른 줄 바로 아래에도 그 타법 글쇠 (큰 키보드 그림은 목록을 내리면 화면 밖)
    const mini = container.querySelector('[aria-label="약어 타법"] figure')!
    expect(mini.getAttribute('aria-label')).toBe("'이라고' 타법 글쇠")
    expect(row.parentElement!.contains(mini)).toBe(true)
    const onKeys = (fig: Element) => [...fig.querySelectorAll(`.${g.keyOn}`)].map((k) => k.textContent).join('')
    expect(onKeys(mini).length).toBeGreaterThan(0)
    expect(onKeys(mini)).toBe(onKeys(container.querySelector('figure')!))
    expect(loadSj().from).toBe(0)
    expect(text()).not.toContain('시작 주제')
    act(() => row.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(text()).toContain('강조된 글쇠가 이 단계 약어에 쓰는 자리입니다')
    expect(container.querySelector('[aria-label="약어 타법"] figure')).toBeNull()
    const shuffleBox = [...container.querySelectorAll('label')].find((l) => l.textContent?.startsWith('섞기'))!
    const box = shuffleBox.querySelector('input') as HTMLInputElement
    expect(box.checked).toBe(true)
    expect(box.disabled).toBe(true)
    expect(shuffleBox.textContent).toContain('12단계부터는 늘 단계 전체를 섞어서')
  })

  it('연습 화면 — 주제 진행바 없이 보통 진행바, 본문은 단계 전체를 섞어서 (섞기 꺼 둔 설정이어도)', async () => {
    saveSj({ ...DEFAULT_SJ, stage: 12, part: 'sentences', shuffle: false, minutes: 'all', reveal: 'all' })
    await act(async () => {
      root.render(<App />)
    })
    await act(async () => {
      panelButtons()[0].dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(container.querySelector('[role="slider"]')).toBeNull()
    const s12 = BASIC_STAGES.find((st) => st.no === 12)!
    const book = s12.sections!.flatMap((sc) => sc.sentences)
    expect(targetText()).not.toBe(book.join(' '))
    expect(targetText().length).toBe(book.join(' ').length)
    for (const t of book) expect(targetText()).toContain(t)
    expect(text()).toContain('12단계 조사')
    expect(text()).toContain('· 문장')
    expect(text()).not.toContain('진행바를 누르거나 끌면')
  })

  it('부호까지 채점 — 예시 낱말 범위에서도 이다. 의 마침표를 빠뜨리면 탈자', async () => {
    await open({ ...CFG, stage: 12, part: 'words', shuffle: false, minutes: 'all' })
    const t = targetText()
    const k = t.indexOf('이다.')
    expect(k).toBeGreaterThan(0)
    await typeAll(t.slice(0, k + 2)) // 마침표 앞까지 — 힌트는 그 낱말의 약어 타법
    expect(text()).toMatch(/약어 \S+ — 초성/)
    await typeAll(t.slice(0, k + 2) + t.slice(k + 3, k + 5)) // 마침표를 건너뛰고 다음 낱말
    expect(count(s.miss)).toBe(1)
  })
})

describe('소리자바 가이드', () => {
  const stepBtn = (title: string) => [...container.querySelectorAll('ol button')].find((b) => b.textContent?.includes(title))!
  const click = (el: Element) => act(() => el.dispatchEvent(new MouseEvent('click', { bubbles: true })))
  const pressed = (label: string) =>
    [...container.querySelectorAll(`[aria-label="${label}"] button`)].filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.textContent)

  it('펼쳐 둔 약어 타법은 다른 단계로 옮기면 접힌다 — 같은 이름의 약어가 다음 단계에서 저절로 펼쳐지지 않게', async () => {
    saveSj({ ...DEFAULT_SJ, stage: 12 })
    await act(async () => {
      root.render(<App />)
    })
    const rows = () => [...container.querySelectorAll('[aria-label="약어 타법"] button')]
    const opened = () => container.querySelector('[aria-label="약어 타법"] figure')
    click(rows()[0])
    expect(opened()).toBeTruthy()
    for (const st of BASIC_STAGES.filter((b) => b.no >= 13 && b.no <= 32)) {
      click(stepBtn(st.title))
      expect(text()).toContain(`${st.no}단계 연습 시작`)
      expect(opened(), `${st.no}단계`).toBeNull()
      expect(rows().every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true)
      // 되돌아가도 접힌 채
      click(stepBtn(BASIC_STAGES[st.no - 2].title))
      expect(text()).toContain(`${st.no - 1}단계 연습 시작`)
      expect(opened(), `${st.no - 1}단계로 되돌아옴`).toBeNull()
      click(stepBtn(st.title))
      click(rows()[0])
      expect(opened()).toBeTruthy()
    }
  })

  it('고른 값은 눌림 상태로도 알린다 (범위 · 분량 · 글 나타나기 · 자수)', async () => {
    saveSj({ ...DEFAULT_SJ, stage: 3, part: 'sentences', minutes: 2, reveal: 'all', tasu: 150 })
    await act(async () => {
      root.render(<App />)
    })
    expect(pressed('연습 범위').length).toBe(1)
    expect(pressed('분량')).toEqual(['2분'])
    expect(pressed('글 나타나기').length).toBe(1)
    expect([...container.querySelectorAll('button')].filter((b) => b.getAttribute('aria-pressed') === 'true' && b.textContent === '150').length).toBe(1)
  })

  it('분량 안내 — 누적 전부는 실제로 섞여 들어오는 만큼, 너무 적은 분량은 최소 30음절이라고 알린다', async () => {
    // 2단계 낱말 누적: 앞 단계(1단계) 낱말이 2단계보다 적으면 전부, 많으면 2단계 수만큼
    for (const stage of [2, 13, 20]) {
      const cfg: SjConfig = { ...DEFAULT_SJ, stage, part: 'mix', cumulative: true, minutes: 'all' }
      saveSj(cfg)
      await act(async () => {
        root.render(<App />)
      })
      const items = buildSessionItems({ ...cfg, targetSyllables: 'all' })
      const own = stageItems(BASIC_STAGES[stage - 1], 'mix').length
      const m = text().match(/이 범위 (\d+)항목 전부 한 번씩 \+ 앞 단계 (\d+)항목(?:에서 (\d+)개| 전부) ≈ (\d+)음절/)!
      expect(m, `${stage}단계`).toBeTruthy()
      expect(Number(m[1])).toBe(own)
      expect(Number(m[3] ?? m[2])).toBe(items.length - own)
      // 어림(앞 단계 평균 길이)이 실제 본문과 15% 안
      const opts = { punct: stage >= 12 }
      const real = items.reduce((n, it) => n + [...it.t].filter((ch) => /\S/.test(ch) && (opts.punct || /[가-힣ㄱ-ㅎㅏ-ㅣ0-9A-Za-z]/.test(ch))).length, 0)
      expect(Math.abs(Number(m[4]) - real) / real, `${stage}단계 어림 ${m[4]} 실제 ${real}`).toBeLessThan(0.15)
      act(() => root.unmount())
      root = createRoot(container)
    }
    saveSj({ ...DEFAULT_SJ, stage: 1, tasu: 10, minutes: 1 })
    await act(async () => {
      root.render(<App />)
    })
    expect(text()).toContain('10자로 1분 ≈ 30음절 (최소 30음절)')
    click([...container.querySelectorAll('[aria-label="분량"] button')].find((b) => b.textContent === '3분')!)
    expect(text()).toContain('10자로 3분 ≈ 30음절')
    expect(text()).not.toContain('최소 30음절')
  })

  it('자수를 숫자 칸에 치고 확정(Enter·포커스 이동) 없이 다른 설정·시작을 눌러도 친 값으로', async () => {
    saveSj({ ...DEFAULT_SJ, stage: 1, tasu: 100, minutes: 1 })
    await act(async () => {
      root.render(<App />)
    })
    const num = () => container.querySelector('[aria-label="목표 자수 직접 입력"]') as HTMLInputElement
    const typeNum = (v: string) =>
      act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(num(), v)
        num().dispatchEvent(new Event('input', { bubbles: true }))
      })
    const minutes = (label: string) => [...container.querySelectorAll('[aria-label="분량"] button')].find((b) => b.textContent === label)!
    typeNum('250')
    click(minutes('2분'))
    expect(text()).toContain('250자로 2분 ≈ 500음절')
    expect(loadSj().tasu).toBe(250)
    // 범위를 벗어난 값은 맞춰서, 비워 둔 칸은 원래 값으로
    typeNum('999')
    click(minutes('1분'))
    expect(num().value).toBe('400')
    typeNum('')
    click(minutes('2분'))
    expect(num().value).toBe('400')
    typeNum('333')
    click([...container.querySelectorAll('button')].find((b) => b.textContent === '1단계 연습 시작')!)
    const sc = useApp.getState().screen
    expect(sc.name).toBe('sjPractice')
    if (sc.name === 'sjPractice') expect(sc.config.tasu).toBe(333)
    expect(loadSj().tasu).toBe(333)
  })

  it('11단계 분량 안내에는 최소 30음절 말이 없다 (주제마다 한 문장씩은 들어가 실제 분량이 따로) · 실제 본문과 거의 같다', async () => {
    const cfg: SjConfig = { ...DEFAULT_SJ, stage: 11, tasu: 10, minutes: 1 }
    saveSj(cfg)
    await act(async () => {
      root.render(<App />)
    })
    const shown = Number(text().match(/10자로 1분 ≈ (\d+)음절/)![1])
    expect(text()).not.toContain('최소 30음절')
    click([...container.querySelectorAll('[aria-label="분량"] button')].find((b) => b.textContent === '5분')!)
    click([...container.querySelectorAll('button')].find((b) => b.textContent === '400')!)
    const big = Number(text().match(/400자로 5분 ≈ (\d+)음절/)![1])
    expect(big).toBeGreaterThanOrEqual(2000)
    expect(big).toBeLessThan(2060)
    expect(shown).toBeGreaterThanOrEqual(30)
    expect(shown).toBeLessThan(140)
  })

  it('앞 단계가 없는 단계는 누적을 켤 수 없다 — 켜 둔 설정이어도 꺼진 것으로 보인다', async () => {
    const box = () => [...container.querySelectorAll('label')].find((l) => l.textContent?.startsWith('누적'))!.querySelector('input')!
    for (const stage of [1, 11, 12, 33]) {
      saveSj({ ...DEFAULT_SJ, stage, cumulative: true })
      await act(async () => {
        root.render(<App />)
      })
      expect(box().disabled, `${stage}단계`).toBe(true)
      expect(box().checked, `${stage}단계`).toBe(false)
      act(() => root.unmount())
      root = createRoot(container)
    }
    saveSj({ ...DEFAULT_SJ, stage: 2, cumulative: true })
    await act(async () => {
      root.render(<App />)
    })
    expect(box().disabled).toBe(false)
    expect(box().checked).toBe(true)
  })

  it('연습하고 돌아오면 고르던 단계 자리로 — 스크롤을 다시 내리지 않게', async () => {
    const scrollTo = vi.fn()
    vi.stubGlobal('scrollTo', scrollTo)
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 0, writable: true })
    try {
      await act(async () => {
        root.render(<App />)
      })
      expect(scrollTo).not.toHaveBeenCalled()
      click(stepBtn('아랫줄 초성'))
      ;(window as unknown as { scrollY: number }).scrollY = 640
      click([...container.querySelectorAll('button')].find((b) => b.textContent === '3단계 연습 시작')!)
      expect(useApp.getState().screen.name).toBe('sjPractice')
      ;(window as unknown as { scrollY: number }).scrollY = 0
      act(() => useApp.getState().go({ name: 'home' }))
      expect(scrollTo).toHaveBeenCalledTimes(1)
      expect(scrollTo).toHaveBeenCalledWith(0, 640)
      // 한 번만 — 다른 화면에 다녀와도 다시 끌어내리지 않는다
      act(() => root.unmount())
      root = createRoot(container)
      await act(async () => {
        root.render(<App />)
      })
      expect(scrollTo).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
      delete (window as unknown as { scrollY?: number }).scrollY
    }
  })

  it('33단계 — 연습 힌트는 지금 치는 단문의 교재 번호와 쪽', async () => {
    await open({ ...CFG, stage: 33, minutes: 'all' })
    const full = container.querySelector('[data-testid="sj-target"]')!.textContent!
    const all = stageItems(BASIC_STAGES[32], 'sentences')
    const first = all.find((it) => full.startsWith(it.t))!
    const no = all.indexOf(first) + 1
    await typeAll(full.slice(0, 2))
    expect(text()).toContain(`단문 ${no}번 — 교재 p${no <= 30 ? 167 : no <= 60 ? 168 : 169}`)
    expect(text()).not.toMatch(/약어 \d+번/)
  })

  it('단계 선택 → 시작하면 따라치기 화면', async () => {
    await act(async () => {
      root.render(<App />)
    })
    expect(text()).toContain('기본자리연습 · 1~11단계')
    const step3 = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes('아랫줄 초성'))!
    act(() => step3.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    const startBtn = [...container.querySelectorAll('button')].find((b) => b.textContent === '3단계 연습 시작')!
    act(() => startBtn.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    const sc = useApp.getState().screen
    expect(sc.name).toBe('sjPractice')
    if (sc.name === 'sjPractice') {
      expect(sc.config.stage).toBe(3)
      expect(sc.config.shuffle).toBe(true) // 섞기 기본
    }
  })
})

describe('속도 단위는 자수 (분당 음절) — 공인시험과 같은 말', () => {
  const noTasu = () => {
    expect(text()).not.toMatch(/타수|\d+타(?![가-힣])/)
  }

  it('설정 화면', async () => {
    await act(async () => {
      root.render(<App />) // 홈 + 소리자바 트랙 (beforeEach)
    })
    expect(text()).toContain('목표 자수')
    expect(text()).toContain('자수만큼 흐르기')
    expect(container.querySelector('[aria-label="목표 자수"]')).toBeTruthy()
    expect(container.querySelector('[aria-label="목표 자수 직접 입력"]')).toBeTruthy()
    noTasu()
  })

  it('연습 중 · 결과 화면', async () => {
    await open()
    expect(text()).toContain('목표 30자 = 1분에 30음절')
    noTasu()
    await typeAll('그자가')
    expect(text()).toContain('목표 30자')
    expect(text()).toContain('내 자수')
    noTasu()
    const full = buildSessionItems({ ...CFG, targetSyllables: 30 }).map((i) => i.t).join(' ')
    await typeAll(full)
    expect(text()).toContain('완주')
    expect(text()).toContain('자수 (목표 30)')
    expect(text()).toContain('자수 = 분당 음절')
    noTasu()
  })
})

describe('입력 상한 안내', () => {
  it('원문보다 훨씬 많이 쳐서 상한을 넘으면 조용히 멈추지 않고 알린다', async () => {
    await open()
    await typeAll('그자가')
    expect(container.querySelector('[role="alert"]')).toBeNull()
    await typeAll('그자가' + '흐'.repeat(65000))
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('채점하지 못합니다')
    // 그만하기로 결과는 그대로 볼 수 있다
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    await frames()
    expect(text()).toContain('정확도')
    expect(container.querySelector('[role="alert"]')).toBeNull()
    // 결과에도 남긴다 — 상한 뒤는 반영되지 않은 점수라는 것
    expect(text()).toContain('상한을 넘은 뒷부분은 채점하지 못했습니다')
  })

  it('상한에 딱 닿은 뒤 조합 중인 음절 — 그 음절부터 채점에 안 들어가니 확정을 기다리지 않고 바로 알린다', async () => {
    await open()
    const cap = maxTypedFor(10)
    await typeAll('그자가' + '흐'.repeat(cap - 3))
    expect(container.querySelector('[role="alert"]')).toBeNull()
    await composeTo('그자가' + '흐'.repeat(cap - 3) + '흐')
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('채점하지 못합니다')
  })

  it('보통 결과에는 상한 안내가 없다', async () => {
    await open()
    await typeAll('그자가')
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    await frames()
    expect(text()).toContain('연습 결과')
    expect(text()).not.toContain('채점하지 못했습니다')
  })
})
