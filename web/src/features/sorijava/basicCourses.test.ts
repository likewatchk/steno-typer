import { describe, expect, it } from 'vitest'
import { decomposeSyllable } from '../../lib/hangul.ts'
import { BASIC_STAGES, NEW_CHO, NEW_JONG, NEW_JUNG, buildSessionItems, stageItems, syllableCount } from './basicCourses.ts'

function allowedUpTo(table: Record<number, string>, stage: number): Set<string> {
  const set = new Set<string>()
  for (const [k, v] of Object.entries(table)) if (Number(k) <= stage) for (const c of v) set.add(c)
  return set
}

describe('기본자리 코스 데이터', () => {
  it('1~10단계 + 11단계 총정리 + 12~32단계 응용약어 + 33단계 속도향상, 기본자리 단계는 항목이 비어 있지 않다', () => {
    expect(BASIC_STAGES.map((s) => s.no)).toEqual(Array.from({ length: 33 }, (_, i) => i + 1))
    expect(BASIC_STAGES.filter((s) => s.drills).map((s) => s.no)).toEqual([11])
    expect(BASIC_STAGES.filter((s) => s.sections).map((s) => s.no)).toEqual(Array.from({ length: 22 }, (_, i) => i + 12))
    expect(BASIC_STAGES.filter((s) => s.sentencesOnly).map((s) => s.no)).toEqual([33])
    for (const s of BASIC_STAGES.filter((st) => !st.drills && !st.sections)) {
      expect(s.bookWords.length).toBeGreaterThan(10)
      expect(s.extra.length, `${s.no}단계 추가 낱말 3배`).toBeGreaterThanOrEqual(s.bookWords.length * 3)
      expect(s.abbr.length).toBeGreaterThan(0)
      expect(s.sentences.length).toBeGreaterThan(0)
    }
  })

  for (const stage of BASIC_STAGES.filter((st) => !st.drills && !st.sections)) {
    it(`${stage.no}단계 추가 낱말은 배운 자리만 쓰고, 새 자리를 하나 이상 쓴다`, () => {
      const cho = allowedUpTo(NEW_CHO, stage.no)
      const jung = allowedUpTo(NEW_JUNG, stage.no)
      const jong = allowedUpTo(NEW_JONG, stage.no)
      const newCho = new Set(NEW_CHO[stage.no] ?? '')
      const newJung = new Set(NEW_JUNG[stage.no] ?? '')
      const newJong = new Set(NEW_JONG[stage.no] ?? '')
      const bad: string[] = []
      const unfocused: string[] = []
      for (const w of stage.extra) {
        let ok = true
        let usesNew = false
        for (const ch of w) {
          const d = decomposeSyllable(ch)
          if (!d) {
            ok = false
            continue
          }
          const [c, v, f] = d
          if (!cho.has(c) || !jung.has(v) || (f && !jong.has(f))) ok = false
          if (newCho.has(c) || newJung.has(v) || (f && newJong.has(f))) usesNew = true
        }
        if (!ok) bad.push(w)
        else if (!usesNew) unfocused.push(w)
      }
      expect(bad, '아직 안 배운 자리를 쓴 낱말').toEqual([])
      expect(unfocused, '이 단계의 새 자리를 안 쓰는 낱말').toEqual([])
    })
  }

  it('추가 낱말에 단계 내 중복이 없다', () => {
    for (const s of BASIC_STAGES) expect(new Set(s.extra).size, `${s.no}단계`).toBe(s.extra.length)
  })
})

describe('buildSessionItems', () => {
  const seeded = () => {
    let x = 42
    return () => ((x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff) / 2 ** 31)
  }

  it('목표 분량을 채운다 (모자라면 다시 섞어 이어 붙임)', () => {
    const items = buildSessionItems({ stage: 1, part: 'words', cumulative: false, shuffle: true, targetSyllables: 600, rand: seeded() })
    const total = items.reduce((n, it) => n + syllableCount(it.t), 0)
    expect(total).toBeGreaterThanOrEqual(600)
  })

  it('누적 끄면 해당 단계 항목만', () => {
    const own = new Set([...BASIC_STAGES[2].bookWords, ...BASIC_STAGES[2].extra])
    const items = buildSessionItems({ stage: 3, part: 'words', cumulative: false, shuffle: true, targetSyllables: 300, rand: seeded() })
    expect(items.every((it) => own.has(it.t))).toBe(true)
  })

  it('누적 켜면 앞 단계 항목도 섞여 들어온다', () => {
    const own = new Set([...BASIC_STAGES[4].bookWords, ...BASIC_STAGES[4].extra])
    const items = buildSessionItems({ stage: 5, part: 'words', cumulative: true, shuffle: true, targetSyllables: 400, rand: seeded() })
    expect(items.some((it) => !own.has(it.t))).toBe(true)
    expect(items.some((it) => own.has(it.t))).toBe(true)
  })

  it('약어 범위는 부호를 분량에 넣어 센다 — 채점 단위 수와 목표가 맞아떨어진다', () => {
    const items = buildSessionItems({ stage: 1, part: 'abbr', cumulative: false, shuffle: true, targetSyllables: 100, rand: seeded() })
    const withPunct = items.reduce((n, it) => n + syllableCount(it.t, { punct: true }), 0)
    const withoutPunct = items.reduce((n, it) => n + syllableCount(it.t), 0)
    expect(withPunct).toBeGreaterThanOrEqual(100)
    expect(withPunct).toBeLessThan(100 + 10) // 마지막 항목만큼만 넘친다
    expect(withoutPunct).toBeLessThan(withPunct)
  })

  it('Infinity 분량은 항목 상한(20000)에서 멈춘다', () => {
    const items = buildSessionItems({ stage: 1, part: 'words', cumulative: false, shuffle: false, targetSyllables: Infinity })
    expect(items.length).toBe(20000)
  })

  it("분량 '전부' — 범위 항목을 한 번씩, 누적이면 앞 단계에서 같은 수만큼 더", () => {
    const own = buildSessionItems({ stage: 3, part: 'words', cumulative: false, shuffle: true, targetSyllables: 'all', rand: seeded() })
    const expected = [...BASIC_STAGES[2].bookWords, ...BASIC_STAGES[2].extra]
    expect(own.map((i) => i.t).sort()).toEqual(expected.slice().sort())
    const cum = buildSessionItems({ stage: 3, part: 'words', cumulative: true, shuffle: true, targetSyllables: 'all', rand: seeded() })
    expect(cum.length).toBe(expected.length * 2)
  })

  it('섞기 끄면 교재 순서 그대로', () => {
    const items = buildSessionItems({ stage: 1, part: 'sentences', cumulative: false, shuffle: false, targetSyllables: 10 })
    expect(items[0].t).toBe(BASIC_STAGES[0].sentences[0])
  })

  it('섞으면 같은 글이 바로 이어 나오지 않는다 — 바퀴가 바뀌는 자리, 약어 되풀이(같은 글 5번), 누적에서도', () => {
    const rand = seeded()
    for (const st of BASIC_STAGES.filter((s) => !s.drills)) {
      for (const part of ['words', 'abbr', 'sentences', 'mix'] as const) {
        for (const cumulative of [false, true]) {
          const items = buildSessionItems({ stage: st.no, part, cumulative, shuffle: true, targetSyllables: 1500, rand })
          const twice = items.filter((it, k) => k > 0 && items[k - 1].t === it.t).map((it) => it.t)
          expect(twice, `${st.no}단계 ${part}${cumulative ? ' 누적' : ''}`).toEqual([])
        }
      }
    }
  })

  it('12단계~ 약어 범위 — 약어마다 되풀이가 한데 몰리지 않고 본문 전체에 고루 퍼진다', () => {
    for (const no of [12, 20, 32]) {
      const st = BASIC_STAGES.find((s) => s.no === no)!
      const items = buildSessionItems({ stage: no, part: 'abbr', cumulative: false, shuffle: true, targetSyllables: 'all', rand: seeded() })
      const n = items.length
      const where = new Map<string, number[]>()
      items.forEach((it, k) => where.set(it.t, [...(where.get(it.t) ?? []), k]))
      expect(where.size, `${no}단계`).toBeGreaterThanOrEqual(st.sections!.length)
      for (const [t, at] of where) {
        // c번 나오는 약어의 i번째는 본문의 i/c ~ (i+1)/c 구간에 (이웃과 맞바꾼 한두 칸은 봐준다)
        at.forEach((k, i) => {
          expect(k, `${no}단계 '${t}' ${i + 1}번째`).toBeGreaterThanOrEqual((i * n) / at.length - 2)
          expect(k, `${no}단계 '${t}' ${i + 1}번째`).toBeLessThan(((i + 1) * n) / at.length + 2)
        })
      }
      // 1분 분량만 쳐도 약어가 골고루 — 앞에서부터 약어 수만큼은 거의 다 다른 약어
      expect(new Set(items.slice(0, where.size).map((it) => it.t)).size, `${no}단계 앞부분`).toBeGreaterThanOrEqual(where.size - 2)
    }
  })

  it('섞기를 꺼도 누적 복습은 사이사이 낀다 — 짧은 분량에도 복습이 나오고, 현재 단계는 교재 순서 그대로', () => {
    for (const [no, part] of [[5, 'words'], [3, 'sentences'], [10, 'mix']] as const) {
      const book = stageItems(BASIC_STAGES[no - 1], part).map((i) => i.t)
      const before = new Set(BASIC_STAGES.slice(0, no - 1).flatMap((st) => stageItems(st, part).map((i) => i.t)))
      // 이 단계에만 있는 글 (앞 단계와 겹치는 글은 어느 쪽인지 알 수 없어 뺀다)
      const mineOnly = (ts: string[]) => ts.filter((t) => !before.has(t))
      const own = new Set(book)
      for (const target of [60, 'all'] as const) {
        const items = buildSessionItems({ stage: no, part, cumulative: true, shuffle: false, targetSyllables: target, rand: seeded() })
        const label = `${no}단계 ${part} ${target}`
        const review = items.filter((it) => !own.has(it.t)).length
        expect(review, `${label}: 복습`).toBeGreaterThan(0)
        const mine = mineOnly(items.map((it) => it.t))
        expect(mine.length, label).toBeGreaterThan(0)
        expect(mine, `${label}: 교재 순서`).toEqual(mineOnly(book).slice(0, mine.length))
        // 복습이 뒤에 몰리지 않는다 — 앞 절반에도, 뒤 절반에도
        const half = Math.floor(items.length / 2)
        expect(items.slice(0, half).some((it) => !own.has(it.t)), `${label}: 앞 절반`).toBe(true)
        expect(items.slice(half).some((it) => own.has(it.t)), `${label}: 뒤 절반`).toBe(true)
      }
    }
  })

  it('섞기를 끄고 누적 — 끼워 넣은 복습이 앞뒤 글과 같지 않다 (같은 글이 연달아 안 나온다)', () => {
    const rand = seeded()
    for (const st of BASIC_STAGES.filter((s) => !s.drills && !s.sections && s.no > 1 && s.no <= 10)) {
      for (const part of ['words', 'abbr', 'sentences', 'mix'] as const) {
        const book = stageItems(st, part).map((i) => i.t)
        // 교재 순서 자체에 같은 글이 붙어 있지는 않다 — 붙어 나오면 끼워 넣은 복습 탓
        expect(book.some((t, k) => k > 0 && book[k - 1] === t), `${st.no}단계 ${part}: 교재`).toBe(false)
        for (const target of [60, 300, 'all'] as const) {
          for (let n = 0; n < 40; n++) {
            const items = buildSessionItems({ stage: st.no, part, cumulative: true, shuffle: false, targetSyllables: target, rand })
            const twice = items.filter((it, k) => k > 0 && items[k - 1].t === it.t).map((it) => it.t)
            expect(twice, `${st.no}단계 ${part} ${target}`).toEqual([])
          }
        }
      }
    }
  })

  it('누적 — 현재 단계와 복습이 처음부터 번갈아 나온다 (어디서 끊어도 반반, 한 항목 차이)', () => {
    for (const target of ['all', 60, 2000] as const) {
      const items = buildSessionItems({ stage: 20, part: 'mix', cumulative: true, shuffle: true, targetSyllables: target, rand: seeded() })
      let own = 0
      let review = 0
      for (const it of items) {
        if (/^\d+단계 · /.test(it.h ?? '')) review++
        else own++
        expect(Math.abs(own - review), `${target}: ${own + review}번째`).toBeLessThanOrEqual(2)
      }
      expect(review).toBeGreaterThan(0)
    }
  })
})
