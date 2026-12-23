// @vitest-environment jsdom
/**
 * 이어하기·되감기 때 이미 친 답이 지워지던 문제의 회귀 테스트.
 * seekTo 가 부르는 onShow 가 "앞 항목이 방금 끝났다"로 알고 빈 입력칸을 답·경계로 덮어썼다.
 */
import 'fake-indexeddb/auto'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../../app/App.tsx'
import { useApp } from '../../app/store.ts'
import * as repo from '../../lib/repo.ts'
import { DEFAULT_SETTINGS, type ScoringOptions, type SessionRecord, type Settings } from '../../lib/types.ts'
import { scoreSession } from '../scoring/score.ts'
import type { WorkerIn, WorkerOut } from '../scoring/scoring.worker.ts'

let lastInitTargets: string[] = []
let lastInitOptions = DEFAULT_SETTINGS.scoring
class EchoWorker {
  onmessage: ((e: { data: WorkerOut }) => void) | null = null
  onerror: ((e: ErrorEvent) => void) | null = null
  postMessage(msg: WorkerIn): void {
    if (msg.kind === 'batch') {
      const result = scoreSession(msg.req)
      queueMicrotask(() => this.onmessage?.({ data: { kind: 'batch', result } }))
    } else if (msg.kind === 'live-final') {
      const result = scoreSession({
        mode: 'continuous',
        targets: lastInitTargets,
        options: lastInitOptions,
        elapsedMs: msg.elapsedMs,
        fullText: msg.fullText,
        boundaries: msg.boundaries,
      })
      queueMicrotask(() => this.onmessage?.({ data: { kind: 'final', result } }))
    } else if (msg.kind === 'live-init') {
      lastInitTargets = msg.targets
      lastInitOptions = msg.options
    }
  }
  terminate(): void {}
}

let container: HTMLDivElement
let root: Root

beforeEach(async () => {
  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  vi.stubGlobal('Worker', EchoWorker)
  await act(async () => {
    await useApp.getState().init()
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  act(() => root.unmount())
  container.remove()
})

const click = (label: string) => {
  const btn = [...container.querySelectorAll('button')].find((b) => b.textContent?.includes(label))
  if (!btn) throw new Error(`버튼 없음: ${label}`)
  act(() => {
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}
const key = (k: string) =>
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
  })
const typeInto = (ta: HTMLTextAreaElement, text: string) =>
  act(() => {
    ta.value = text
    ta.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }))
  })
const waitFor = async (cond: () => boolean, why: string) => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > 4000) throw new Error(`대기 초과: ${why}`)
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25))
    })
  }
}
const shows = (t: string) => container.textContent!.includes(t)
const ta = () => container.querySelector('textarea')!

async function start(items: string[], over: Partial<Settings>, scoring: Partial<ScoringOptions> = {}) {
  useApp.setState({
    settings: {
      ...DEFAULT_SETTINGS,
      mode: 'typing',
      countdown: false,
      fullscreen: false,
      liveStats: false,
      ...over,
      scoring: { ...DEFAULT_SETTINGS.scoring, ...scoring },
    },
  })
  const ws = await repo.createWordset(`이어${Date.now()}${Math.random()}`, items)
  await act(async () => {
    await useApp.getState().reloadWordsets()
    useApp.getState().select(ws.id)
    root.render(<App />)
  })
  act(() => {
    useApp.getState().startPractice()
  })
  await act(async () => {})
  return ws
}

async function quitAndResume(wsId: string) {
  key('Escape')
  click('종료')
  await act(async () => {
    await new Promise((r) => setTimeout(r, 30))
  })
  const saved = await repo.getResume(wsId)
  act(() => {
    useApp.getState().startPracticeResume(saved!)
  })
  await act(async () => {})
  return saved!
}

async function resultItems() {
  await waitFor(() => useApp.getState().screen.name === 'result', '결과 화면')
  const sc = useApp.getState().screen as { name: 'result'; record: SessionRecord }
  return sc.record.result!.items.map((i) => [i.target, i.input, i.errors])
}

describe('이어하기·되감기: 이미 친 답 보존', () => {
  it('낱말별 입력: 이어하기 뒤에도 직전 항목 답이 남는다', async () => {
    const ws = await start(['하나', '둘', '셋'], { durationMode: 'manual' }, { inputStyle: 'discrete' })
    typeInto(ta(), '하나')
    key('Enter')
    await waitFor(() => shows('2 / 3'), '2번째')
    typeInto(ta(), '둘')
    key('Enter')
    await waitFor(() => shows('3 / 3'), '3번째')
    const saved = await quitAndResume(ws.id)
    expect(saved.typing).toMatchObject({ kind: 'discrete', answers: ['하나', '둘'] })
    await waitFor(() => shows('3 / 3'), '3번째부터 이어하기')
    typeInto(ta(), '셋')
    key('Enter')
    expect(await resultItems()).toEqual([
      ['하나', '하나', 0],
      ['둘', '둘', 0],
      ['셋', '셋', 0],
    ])
  })

  it('낱말별 입력: 일시정지 → ◀ 이전 으로 되감아도 그 앞 항목 답이 남는다', async () => {
    await start(['하나', '둘', '셋', '넷'], { durationMode: 'manual' }, { inputStyle: 'discrete' })
    for (const [w, next] of [
      ['하나', '2 / 4'],
      ['둘', '3 / 4'],
      ['셋', '4 / 4'],
    ]) {
      typeInto(ta(), w)
      key('Enter')
      await waitFor(() => shows(next), next)
    }
    key('Escape')
    click('◀ 이전') // 3번째로 — 1·2번째 답은 그대로여야 한다
    click('계속하기')
    typeInto(ta(), '셋')
    key('Enter')
    await waitFor(() => shows('4 / 4'), '다시 4번째')
    typeInto(ta(), '넷')
    key('Enter')
    expect((await resultItems()).map((r) => r[1])).toEqual(['하나', '둘', '셋', '넷'])
  })

  it('무제한 + 이어치기: 치다 만 낱말을 이어하기 뒤 마저 치면 넘어간다', async () => {
    const ws = await start(['가나', '대한민국', '끝'], { durationMode: 'untimed' })
    typeInto(ta(), '가나 ')
    await waitFor(() => shows('2 / 3'), '2번째')
    typeInto(ta(), '가나 대한')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 60))
    })
    const saved = await quitAndResume(ws.id)
    expect(saved.typing).toMatchObject({ kind: 'continuous', fullText: '가나 대한', boundaries: [3] })
    await waitFor(() => shows('2 / 3'), '2번째부터 이어하기')
    expect(ta().value).toBe('가나 대한')
    typeInto(ta(), ta().value + '민국 ')
    await waitFor(() => shows('3 / 3'), '마저 치면 3번째로')
  })

  it('이어치기: 마지막 항목에서 다음 ▶ 을 눌러도 친 글이 남는다', async () => {
    await start(['가나', '다라'], { durationMode: 'fixed', fixedMs: 60000 })
    typeInto(ta(), '가나 ')
    key('Escape')
    click('다음 ▶')
    click('계속하기')
    typeInto(ta(), '가나 다라')
    key('Escape')
    click('다음 ▶') // 이미 마지막 — 제자리
    expect(ta().value).toBe('가나 다라')
  })
})
