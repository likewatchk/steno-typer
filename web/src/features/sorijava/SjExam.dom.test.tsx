// @vitest-environment jsdom
/**
 * 소리자바 모의고사 통합 — 지문 고르기 → 낭독(글이 흐름) → 원문 가리고 수정 → 제출·시간 종료 → 합격 판정·기록.
 */
import 'fake-indexeddb/auto'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../app/App.tsx'
import { useApp } from '../../app/store.ts'
import { EXAM_KINDS, KIND_LABEL, cutExam, loadExamLog, loadExamPrefs, syllablesOf, type ExamRun } from './exam.ts'
import { EXAMS, loadExam } from './exams/index.ts'
import { DEFAULT_SJ } from './sjPrefs.ts'
import s from './SjPractice.module.css'
import g from './SoriJava.module.css'

vi.mock('./exams/index.ts', async (orig) => {
  const m = await orig<typeof import('./exams/index.ts')>()
  return { ...m, loadExam: vi.fn(m.loadExam) }
})

let container: HTMLDivElement
let root: Root

// Node 내장 localStorage(파일 없이는 쓸 수 없음)가 jsdom 것을 가린다 — 기록을 시험하려고 메모리 저장소로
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

beforeEach(async () => {
  mem.clear()
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  await act(async () => {
    await useApp.getState().init()
  })
  useApp.setState({ screen: { name: 'home' }, plan: null, resumeFrom: null, track: 'sorijava' })
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const text = () => container.textContent ?? ''
const target = () => container.querySelector('[data-testid="sj-target"]')!
const count = (cls: string) => target().querySelectorAll(`.${cls}`).length
const button = (label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === label)
const click = (label: string) => {
  const b = button(label)
  if (!b) throw new Error(`버튼 없음: ${label}`)
  act(() => b.dispatchEvent(new MouseEvent('click', { bubbles: true })))
}
/** 제출 — 버튼은 한 번 묻고, 「제출하기」로 확인 */
const submit = () => {
  click('제출')
  click('제출하기')
}
const esc = (init: KeyboardEventInit = {}) => act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, ...init })))

/**
 * 시간을 손으로 흘린다 — 타이머·시계(performance.now)·화면 갱신(rAF)을 모두 가짜 시계에 맞춘다.
 * 0 에서 시작하면 '아직 시작 안 함'과 헷갈리니 조금 흘려 둔다.
 */
function fakeClock() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] })
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => window.setTimeout(() => cb(performance.now()), 16) as unknown as number)
  vi.advanceTimersByTime(1000)
}
async function advance(ms: number) {
  await act(async () => {
    vi.advanceTimersByTime(ms)
  })
}

function setValue(value: string, composing = false) {
  const ta = container.querySelector('textarea')!
  act(() => {
    if (composing) ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(ta, value)
    ta.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
/** 가짜 시계에서 치기 */
async function type(value: string, composing = false) {
  setValue(value, composing)
  await advance(40)
}

// 11 + 14 + 5 = 30자 → 300자/분이면 낭독 6초
const SENTS = ['국민 여러분, 안녕하십니까.', '오늘 우리는 새로운 시대를 엽니다.', '함께 갑시다.']
const FULL = SENTS.join(' ')
const READ_MS = 6000
const RUN: ExamRun = { id: 'test-1', title: '시험용 지문', sents: SENTS, tasu: 300, minutes: 1, reveal: 'flow' }

async function openRun(over: Partial<ExamRun> = {}) {
  const exam = { ...RUN, ...over }
  await act(async () => {
    useApp.setState({ track: 'exam' })
    useApp.getState().go({ name: 'sjPractice', config: { ...DEFAULT_SJ, tasu: exam.tasu, reveal: exam.reveal }, exam })
    root.render(<App />)
  })
}

/** 필요할 때 내려받는 화면·지문이 올 때까지 */
const settle = (check: () => void) => vi.waitFor(check)

async function openTab() {
  await act(async () => {
    root.render(<App />)
  })
  click('모의고사')
  await settle(() => expect(text()).toContain('대통령 연설문 받아치기'))
}
const rows = () => [...container.querySelectorAll(`.${g.steps} button`)]

describe('모의고사 탭 — 지문 고르기', () => {
  it('탭을 열면 목록(최근 연설부터) · 종류로 거르기 · 고른 글과 설정을 기억', async () => {
    await openTab()
    expect(useApp.getState().track).toBe('exam')
    expect(rows()).toHaveLength(EXAMS.length)
    expect(rows()[0].textContent).toContain(EXAMS[EXAMS.length - 1].date)
    // 나눈 연설은 앞부분이 먼저
    expect(rows()[0].textContent).toContain('(1/2)')
    expect(rows()[1].textContent).toContain('(2/2)')
    click(`취임사 ${EXAMS.filter((e) => e.kind === 'inaug').length}`)
    expect(rows()).toHaveLength(EXAMS.filter((e) => e.kind === 'inaug').length)
    expect(rows().every((b) => b.textContent!.includes('취임사'))).toBe(true)
    act(() => rows()[2].dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(rows()[2].getAttribute('aria-pressed')).toBe('true')
    const picked = loadExamPrefs().sel
    expect(picked).toMatch(/^inaug-/)
    expect(loadExamPrefs().kind).toBe('inaug')
    click('2급 300')
    click('3분')
    expect(text()).toContain('3분 맛보기 시작')
    expect(text()).toContain('낭독 3분 ≈ 900자')
    expect(loadExamPrefs()).toEqual({ kind: 'inaug', sel: picked, tasu: 300, minutes: 3, reveal: 'flow' })
    // 다른 탭에 다녀와도 그대로
    click('소리자바')
    click('모의고사')
    await settle(() => expect(text()).toContain('3분 맛보기 시작'))
    expect(rows()).toHaveLength(EXAMS.filter((e) => e.kind === 'inaug').length)
    expect(rows()[2].getAttribute('aria-pressed')).toBe('true')
  })

  it('소리자바 가이드의 모의고사 카드로도 들어온다', async () => {
    await act(async () => {
      root.render(<App />)
    })
    click('모의고사 열기')
    await settle(() => expect(text()).toContain('대통령 연설문 받아치기'))
    expect(useApp.getState().track).toBe('exam')
  })

  it('분량에 모자란 글은 흐리게 — 고르면 시작할 수 없고 까닭을 알린다', async () => {
    await openTab()
    click('1급 330')
    const short = EXAMS.filter((e) => e.n < 330 * 5 * 0.97)
    expect(short.length).toBeGreaterThan(0)
    expect(rows().filter((b) => b.textContent!.includes('분량 부족'))).toHaveLength(short.length)
    const row = rows().find((b) => b.textContent!.includes('분량 부족'))!
    act(() => row.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    expect(button('모의고사 시작')!.disabled).toBe(true)
    expect(text()).toContain('1,650자 분량에 모자랍니다')
    // 분량을 낮추면 된다
    click('3분')
    expect(button('3분 맛보기 시작')!.disabled).toBe(false)
    expect(text()).not.toContain('분량에 모자랍니다')
    // 숫자 칸에 친 자수는 확정하지 않아도 반영
    const num = container.querySelector<HTMLInputElement>('input[type="number"]')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(num, '400')
      num.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(text()).toContain('낭독 3분 ≈ 1,200자')
  })

  it('시작 — 고른 글을 내려받아 목표 분량만큼 시험 화면으로 · 치기 전엔 목록으로 바로 돌아온다', async () => {
    await openTab()
    click(`3·1절 기념사 ${EXAMS.filter((e) => e.kind === 'm1').length}`)
    const row = rows().find((b) => b.textContent!.includes('2019'))!
    act(() => row.dispatchEvent(new MouseEvent('click', { bubbles: true })))
    click('모의고사 시작')
    await settle(() => expect(text()).toContain('모의고사 · 2019년 3·1절 기념사 · 문재인'))
    const id = loadExamPrefs().sel
    const want = cutExam(await loadExam(id), 1350).join(' ')
    expect(target().textContent).toBe(want)
    expect(Math.abs(syllablesOf(want) - 1350)).toBeLessThanOrEqual(140)
    expect(text()).toContain('첫 글자를 치면 낭독이 시작됩니다')
    expect(text()).toContain('수정 10:00')
    expect(button('제출')).toBeUndefined()
    click('← 목록')
    await settle(() => expect(text()).toContain('대통령 연설문 받아치기'))
    expect(rows().find((b) => b.getAttribute('aria-pressed') === 'true')!.textContent).toContain('2019')
  })

  it('고른 글에서 Enter 는 시작 · 종류를 바꿔 고른 글이 안 보이면 목록 첫 글 · 아무거나 고르기', async () => {
    await openTab()
    act(() => rows()[3].dispatchEvent(new MouseEvent('click', { bubbles: true })))
    const picked = loadExamPrefs().sel
    const other = EXAM_KINDS.find((k) => k !== EXAMS.find((e) => e.id === picked)!.kind)!
    click(`${KIND_LABEL[other]} ${EXAMS.filter((e) => e.kind === other).length}`)
    // 고른 글은 이 종류에 없다 — 보이는 첫 글이 고른 글
    expect(rows()[0].getAttribute('aria-pressed')).toBe('true')
    expect(container.querySelector(`.${g.panelTitle}`)!.textContent).toContain(KIND_LABEL[other])
    // 종류를 되돌리면 고른 글도 돌아온다
    click(`전체 ${EXAMS.length}`)
    expect(rows()[3].getAttribute('aria-pressed')).toBe('true')
    // 아무거나 — 다른 글이 골라진다
    click('다른 글 아무거나 고르기')
    expect(loadExamPrefs().sel).not.toBe(picked)
    const now = rows().findIndex((b) => b.getAttribute('aria-pressed') === 'true')
    expect(now).toBeGreaterThanOrEqual(0)
    expect(now).not.toBe(3)
    // 다른 글에서 Enter 는 (버튼 기본 동작대로) 고르기만, 고른 글에서 Enter 는 시작
    const enter = (b: Element) => {
      const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      act(() => void b.dispatchEvent(e))
      return e.defaultPrevented
    }
    expect(enter(rows()[5 === now ? 6 : 5])).toBe(false)
    expect(useApp.getState().screen.name).toBe('home')
    expect(enter(rows()[now])).toBe(true)
    await settle(() => expect(useApp.getState().screen.name).toBe('sjPractice'))
  })

  it('지문을 못 내려받으면 알리고, 다시 누르면 된다', async () => {
    await openTab()
    vi.mocked(loadExam).mockRejectedValueOnce(new Error('offline'))
    click('모의고사 시작')
    await settle(() => expect(container.querySelector('[role="alert"]')?.textContent).toContain('지문을 불러오지 못했습니다'))
    expect(useApp.getState().screen.name).toBe('home')
    expect(button('모의고사 시작')!.disabled).toBe(false)
    click('모의고사 시작')
    await settle(() => expect(useApp.getState().screen.name).toBe('sjPractice'))
  })
})

describe('모의고사 — 시험 보기', () => {
  it('끝까지 쳐도 저절로 끝나지 않는다 — 고칠 수 있고, 제출하면 원문 전체 기준으로 판정', async () => {
    fakeClock()
    await openRun()
    expect(text()).toContain('모의고사 · 시험용 지문')
    expect(text()).toContain('낭독(0:06)이 끝나면 원문을 가리고 2분 동안 고칩니다')
    expect(button('제출')).toBeUndefined()
    await type(FULL.slice(0, 5))
    expect(button('제출')).toBeTruthy()
    expect(text()).toMatch(/낭독\s*0:06\s*남음/)
    // 마지막 글자를 틀리게
    await type(FULL.slice(0, -2) + '꽝.')
    await advance(1500)
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    expect(text()).toContain('끝까지 쳤습니다 — 고칠 곳을 고친 뒤 제출')
    await type(FULL)
    await advance(1500)
    // 다 맞아도 저절로 끝나지 않는다
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    submit()
    const dlg = container.querySelector('[role="dialog"]')!
    expect(dlg.getAttribute('aria-label')).toBe('모의고사 결과')
    expect(dlg.textContent).toContain('합격')
    expect(dlg.textContent).not.toContain('불합격')
    expect(dlg.textContent).toContain('100.0%')
    expect(dlg.textContent).toContain('원문30자')
    expect(dlg.textContent).not.toMatch(/못 친 뒷부분\d/)
    // 1분 맛보기는 기록에 남지 않는다
    expect(dlg.textContent).toContain('맛보기 분량(1분)이라 기록에는 남기지 않습니다')
    expect(loadExamLog()).toEqual({})
  })

  it('낭독이 끝나고 조금 뒤 원문과 실시간 채점을 가린다 — 제출하면 채점된 원문이 다시 보인다', async () => {
    fakeClock()
    await openRun()
    await type('국민 여러분 안넝')
    expect(count(s.sub)).toBe(1)
    expect(text()).toMatch(/정확도\s*\d/)
    // 흐르기 — 아직 안 나온 뒷글은 가려져 있다
    expect(count(s.hidden)).toBeGreaterThan(0)
    await advance(READ_MS + 100)
    expect(text()).toMatch(/수정\s*2:00\s*남음/)
    expect(text()).toContain('곧 원문을 가립니다')
    expect(target().textContent).toBe(FULL)
    expect(count(s.hidden)).toBe(0)
    await advance(5000)
    expect(target().textContent).toContain('낭독이 끝났습니다 — 원문은 가렸습니다')
    expect(target().textContent).not.toContain('국민')
    expect(text()).not.toContain('정확도')
    expect(text()).not.toContain('오자')
    expect(text()).toContain('원문과 실시간 채점은 가렸습니다')
    expect(container.querySelector('textarea')!.className).toContain(s.inputTall)
    // 가린 뒤에도 고친 글은 채점된다 (화면에는 안 보일 뿐)
    await type('국민 여러분 안녕하십니까 오늘 우리는 새로운 시대를 엽니다 함께 갑시다')
    expect(text()).not.toContain('끝까지 쳤습니다')
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    submit()
    expect(target().textContent).toBe(FULL)
    expect(count(s.sub)).toBe(0)
    expect(container.querySelector('[role="dialog"]')!.textContent).toContain('100.0%')
    expect(container.querySelector('[role="dialog"]')!.textContent).toMatch(/걸린 시간0:1\d \(낭독 0:06 · 수정 0:0\d\)/)
  })

  it('보고 치기 — 원문이 처음부터 끝까지 보이고 가리지 않는다 · 기록에 남지 않는다', async () => {
    fakeClock()
    await openRun({ reveal: 'all', minutes: 5 })
    expect(text()).toContain('원문을 보며 치는 연습 · 제한 시간 10:06')
    expect(count(s.hidden)).toBe(0)
    await type('국민')
    await advance(READ_MS + 6000)
    expect(target().textContent).toBe(FULL)
    expect(text()).toMatch(/정확도\s*\d/)
    expect(text()).toMatch(/수정\s*9:5\d\s*남음/)
    await type(FULL)
    submit()
    const dlg = container.querySelector('[role="dialog"]')!
    expect(dlg.textContent).toContain('합격')
    expect(dlg.textContent).toContain('원문을 보며 친 연습이라 기록에는 남기지 않습니다')
    expect(loadExamLog()).toEqual({})
  })

  it('시간이 다 되면 치던 글 그대로 제출 — 조합 중이던 글자까지, 못 친 뒷부분은 탈자', async () => {
    fakeClock()
    await openRun()
    await type('국민 여러분 안녕하십니')
    // 끝 글자는 조합 중 (확정 전)
    await type('국민 여러분 안녕하십니까', true)
    await advance(READ_MS + 120000 - 2000)
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    expect(text()).toMatch(/수정\s*0:0[12]\s*남음/)
    await advance(2100)
    const dlg = container.querySelector('[role="dialog"]')!
    expect(dlg.textContent).toContain('불합격')
    expect(dlg.textContent).toContain('시간이 다 되어 제출했습니다')
    expect(dlg.textContent).toContain('친 곳까지11자')
    expect(dlg.textContent).toContain('못 친 뒷부분19자 (탈자로 계산)')
    // 11 ÷ 30 = 36.66…% — 버림
    expect(dlg.textContent).toContain('36.6%')
    expect(dlg.textContent).toContain('걸린 시간2:06 (낭독 0:06 · 수정 2:00)')
    // 그 순간 치던 키가 버튼을 누르지 않게 잠깐 잠근다
    expect(button('같은 글 다시')!.disabled).toBe(true)
    await advance(800)
    expect(button('같은 글 다시')!.disabled).toBe(false)
    // 틀린 곳을 보고 돌아오면 다시 잠기지 않는다
    click('틀린 곳 보기')
    click('결과로 돌아가기')
    expect(button('같은 글 다시')!.disabled).toBe(false)
    // 머리글의 정확도도 판정과 같은 숫자
    expect(text()).toMatch(/정확도\s*36\.6%/)
  })

  it('Esc 한 번으로는 제출되지 않는다 — 묻고, 한 번 더 누르면 제출 · 계속 치면 질문이 닫힌다', async () => {
    fakeClock()
    await openRun()
    await type('국민 여러분')
    esc()
    expect(container.querySelector('[role="alertdialog"]')!.textContent).toContain('이대로 제출할까요?')
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    await type('국민 여러분 안녕')
    expect(container.querySelector('[role="alertdialog"]')).toBeNull()
    esc()
    click('계속 치기')
    expect(container.querySelector('[role="alertdialog"]')).toBeNull()
    esc()
    // 누른 채 있어 되풀이되는 Esc · 조합 취소 Esc 는 세지 않는다
    esc({ repeat: true })
    esc({ isComposing: true })
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    esc()
    expect(container.querySelector('[role="dialog"]')!.textContent).toContain('불합격')
    // 결과 창은 Esc 로 닫히지 않는다 (제출하던 Esc 가 한 번 더 눌려도 결과가 남는다) — 버튼으로 나간다
    esc()
    await advance(800)
    esc()
    expect(useApp.getState().screen.name).toBe('sjPractice')
    expect(container.querySelector('[role="dialog"]')).toBeTruthy()
    click('다른 글 고르기')
    expect(useApp.getState().screen.name).toBe('home')
    expect(useApp.getState().track).toBe('exam')
  })

  it('「제출」 버튼도 한 번 묻는다 — 계속 치기 · 입력창을 누르거나 키를 누르면 질문이 닫힌다', async () => {
    fakeClock()
    await openRun()
    await type('국민 여러분')
    const ta = container.querySelector('textarea')!
    const ask = () => container.querySelector('[role="alertdialog"]')
    // 묻는 버튼은 입력창 포커스를 가져가지 않는다 — 질문을 둔 채 그냥 이어 쳐도 글이 들어간다
    for (const label of ['제출', '← 목록']) {
      const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
      act(() => void button(label)!.dispatchEvent(down))
      expect(down.defaultPrevented, label).toBe(true)
    }
    click('제출')
    expect(ask()!.textContent).toContain('이대로 제출할까요?')
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    // 한 번 더 눌러도 그대로 묻기만
    click('제출')
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    click('계속 치기')
    expect(ask()).toBeNull()
    // 글이 안 바뀌는 키(화살표)·마우스로 입력창에 돌아와도 닫힌다 — Shift 같은 키 혼자서는 아니다
    click('제출')
    act(() => void ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true })))
    expect(ask()).toBeTruthy()
    act(() => void ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })))
    expect(ask()).toBeNull()
    click('제출')
    act(() => void ta.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })))
    expect(ask()).toBeNull()
    // 버튼으로 연 질문에서 Esc 는 취소 — 「제출하면 더 고칠 수 없습니다」를 보고 누른 Esc 가 제출이 되면 안 된다
    click('제출')
    expect(ask()!.textContent).toContain('제출하면 더 고칠 수 없습니다')
    esc()
    expect(ask()).toBeNull()
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    expect(ta.readOnly).toBe(false)
    // Esc 로 연 질문은 Esc 한 번 더로 제출
    esc()
    expect(ask()!.textContent).toContain('Esc 를 한 번 더 누르면 제출합니다')
    esc()
    expect(container.querySelector('[role="dialog"]')!.textContent).toContain('불합격')
    // 끝난 답안은 더 고칠 수 없다
    expect(ta.readOnly).toBe(true)
  })

  it('치는 중에 창을 닫으려 하면 브라우저가 묻는다 — 시작 전·끝난 뒤엔 아니다', async () => {
    fakeClock()
    await openRun()
    const leave = () => {
      const e = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(e)
      return e.defaultPrevented
    }
    expect(leave()).toBe(false)
    await type('국민')
    expect(leave()).toBe(true)
    submit()
    expect(leave()).toBe(false)
  })

  it('낭독 속도로만 나타난다 — 앞질러 쳐도 아직 안 불러 준 말은 안 보인다', async () => {
    fakeClock()
    await openRun()
    expect(text()).toMatch(/분당\s*300자/)
    const before = count(s.hidden)
    await type('국민 여러분 안녕하십니까 오늘 우리는')
    // 시작하자마자 18자를 쳤지만 낭독은 이제 막 시작 — 보이는 글은 그대로
    expect(count(s.hidden)).toBe(before)
    await advance(3000)
    expect(count(s.hidden)).toBeLessThan(before)
    expect(count(s.hidden)).toBeGreaterThan(0)
  })

  it('치는 중에 목록으로 나가려면 확인 — Esc 는 질문만 닫고, 나가면 기록이 남지 않는다', async () => {
    fakeClock()
    await openRun({ minutes: 5 })
    await type('국민 여러분')
    click('← 목록')
    expect(container.querySelector('[role="alertdialog"]')!.textContent).toContain('시험을 그만두고 목록으로 나갈까요?')
    expect(useApp.getState().screen.name).toBe('sjPractice')
    esc()
    expect(container.querySelector('[role="alertdialog"]')).toBeNull()
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    click('← 목록')
    click('나가기')
    expect(useApp.getState().screen.name).toBe('home')
    expect(loadExamLog()).toEqual({})
  })

  it('실전(5분 · 시험처럼)은 기록에 남는다 — 본 횟수 · 최고 정확도 · 합격한 자수, 한 번에 한 번만', async () => {
    fakeClock()
    const id = EXAMS[0].id
    await openRun({ minutes: 5, id })
    await type(FULL.slice(0, 20))
    submit()
    expect(container.querySelector('[role="dialog"]')!.textContent).toContain('불합격')
    expect(container.querySelector('[role="dialog"]')!.textContent).not.toContain('기록에는 남기지 않습니다')
    const first = loadExamLog()[id]
    expect(first.tries).toBe(1)
    expect(first.pass).toBe(0)
    expect(first.acc).toBeGreaterThan(0.3)
    expect(first.acc).toBeLessThan(0.9)
    // 같은 글 다시 — 같은 본문, 처음 상태로
    click('같은 글 다시')
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    expect(target().textContent).toBe(FULL)
    expect(container.querySelector('textarea')!.value).toBe('')
    expect(text()).toContain('첫 글자를 치면 낭독이 시작됩니다')
    await type(FULL)
    esc()
    esc()
    expect(container.querySelector('[role="dialog"]')!.textContent).toContain('합격')
    expect(loadExamLog()).toEqual({ [id]: { tries: 2, acc: 1, tasu: 300, pass: 300 } })
    // 결과 창에서 시간이 더 흘러도 (남아 있던 제한 시간 타이머) 다시 적히지 않는다
    await advance(READ_MS + 600000 + 1000)
    expect(loadExamLog()[id].tries).toBe(2)
    click('다른 글 고르기')
    expect(useApp.getState().screen.name).toBe('home')
    // 목록에 기록이 보인다
    await settle(() => expect(text()).toContain('실전 기록 1편 · 합격 1편'))
  })

  it('목록에서 빠진 글의 기록은 요약에 세지 않는다 — 줄로 보이는 글만', async () => {
    mem.set('steno-sj-exam-log', JSON.stringify({ 'gone-1': { tries: 3, acc: 0.95, tasu: 300, pass: 300 }, [EXAMS[0].id]: { tries: 1, acc: 0.5, tasu: 300, pass: 0 } }))
    await openTab()
    expect(text()).toContain('실전 기록 1편 · 합격 0편')
  })

  it('기록을 저장하지 못하면(저장소가 막힘·가득 참) 결과 창에서 알린다 — 조용히 넘어가지 않는다', async () => {
    fakeClock()
    await openRun({ minutes: 5 })
    await type(FULL)
    const set = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError')
    })
    submit()
    const dlg = container.querySelector('[role="dialog"]')!
    expect(dlg.textContent).toContain('합격')
    expect(dlg.textContent).toContain('이 결과를 기록에 저장하지 못했습니다')
    // 다시 볼 때는 안내가 지워져 있고, 저장이 되면 뜨지 않는다
    set.mockRestore()
    click('같은 글 다시')
    await type(FULL)
    submit()
    expect(container.querySelector('[role="dialog"]')!.textContent).not.toContain('저장하지 못했습니다')
    expect(loadExamLog()['test-1'].tries).toBe(1)
  })

  it('기록을 남기지 않는 방식(맛보기)은 저장소가 막혀 있어도 저장 실패 안내가 없다', async () => {
    fakeClock()
    await openRun()
    await type(FULL)
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError')
    })
    submit()
    const dlg = container.querySelector('[role="dialog"]')!
    expect(dlg.textContent).toContain('기록에는 남기지 않습니다')
    expect(dlg.textContent).not.toContain('저장하지 못했습니다')
  })

  it('틀린 곳 보기 — 결과 창을 접고 채점된 원문을 본다 · Esc 나 버튼으로 결과로 돌아온다', async () => {
    fakeClock()
    await openRun()
    await type('국민 여러분 안넝하십니까 오늘')
    submit()
    await advance(800)
    click('틀린 곳 보기')
    expect(container.querySelector('[role="dialog"]')).toBeNull()
    expect(text()).toContain('결과로 돌아가기')
    expect(count(s.sub)).toBe(1)
    expect(target().className).toContain(s.targetReview)
    // 못 친 뒷부분은 부호까지 흐린 채 — 친 곳의 부호만 칠한다
    const spans = [...target().querySelectorAll('span')]
    expect(spans[spans.length - 1].textContent).toBe('.')
    expect(spans[spans.length - 1].className).toContain(s.pending)
    expect(spans.find((sp) => sp.textContent === ',')!.className).toContain(s.ok)
    expect(text()).not.toContain('더 친 글자(첨가)')
    esc()
    expect(container.querySelector('[role="dialog"]')).toBeTruthy()
    expect(useApp.getState().screen.name).toBe('sjPractice')
    click('틀린 곳 보기')
    click('결과로 돌아가기')
    expect(container.querySelector('[role="dialog"]')!.textContent).toContain('불합격')
    // 더 친 글자(첨가)는 원문에 표시할 자리가 없다 — 몇 자인지 알린다
    click('같은 글 다시')
    await type('국민 꽝꽝 여러분')
    submit()
    click('틀린 곳 보기')
    expect(text()).toContain('더 친 글자(첨가) 2자는 원문에 없어 표시되지 않습니다')
  })

  it('90% 가 합격선 — 원문 전체에서 틀린 글자와 못 친 뒷부분을 함께 센다', async () => {
    fakeClock()
    // 30자 중 끝 3자 틀림 = 90.0% 합격 (실시간 채점은 끝의 틀린 글자를 오자 1 + 첨가 2 로 따라가지만, 판정은 오자 3)
    await openRun()
    await type('국민 여러분, 안녕하십니까. 오늘 우리는 새로운 시대를 엽니다. 함께 꽝꽝꽝.')
    submit()
    let dlg = container.querySelector('[role="dialog"]')!
    expect(dlg.textContent).toContain('90.0%')
    expect(dlg.textContent).toContain('합격')
    expect(dlg.textContent).not.toContain('불합격')
    expect(dlg.textContent).toContain('친 곳까지30자오자 · 탈자 · 첨가3 · 0 · 0')
    expect(dlg.textContent).not.toMatch(/못 친 뒷부분\d/)
    click('틀린 곳 보기')
    expect(count(s.sub)).toBe(3)
    click('결과로 돌아가기')
    click('같은 글 다시')
    // 끝 4자를 못 침 = 86.6% 불합격
    await type('국민 여러분, 안녕하십니까. 오늘 우리는 새로운 시대를 엽니다. 함')
    submit()
    dlg = container.querySelector('[role="dialog"]')!
    expect(dlg.textContent).toContain('86.6%')
    expect(dlg.textContent).toContain('불합격')
    expect(dlg.textContent).toContain('못 친 뒷부분4자')
  })
})
