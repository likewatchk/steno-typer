import { describe, expect, it } from 'vitest'
import { decomposeSyllable } from '../../lib/hangul.ts'
import { APPLIED2_STAGES, SPEED_STAGES } from './appliedCourses2.ts'
import { BASIC_STAGES, buildSessionItems, effectivePart, prevStagesFor, scoreOptsFor, stageGroups, stageItems, syllableCount, type StageSection } from './basicCourses.ts'

/** 섞기 시험이 운에 달리지 않게 — 정해진 난수 */
const seeded = () => {
  let x = 42
  return () => ((x = (Math.imul(x, 1103515245) + 12345) & 0x7fffffff) / 2 ** 31)
}

const jong = (ch: string | undefined) => (ch ? (decomposeSyllable(ch)?.[2] ?? null) : null)
const open = (ch: string | undefined) => jong(ch) === '' // 받침 없는 한글 글자
/** 19~30단계 약어 글자 — 동시처리 앞에 와도 된다 (왼손만 쓰는 약어라 오른손 종성과 함께 칠 수 있다) */
const STEMS = '하되보주않없있것했적같좋'

const allItems = (sc: StageSection) => [...sc.words, ...sc.drill, ...sc.sentences]

/** 구간마다 '그 약어가 들어 있는가' */
function has(stageNo: number, sc: StageSection, siblings: Set<string>): (t: string) => boolean {
  const L = sc.label
  if (stageNo === 32) {
    // 동시처리: 받침 없는 글자(또는 약어 글자) 바로 뒤에 그 꼴
    if (L === '.') return (t) => [...t].some((c, i) => c === '.' && open(t[i - 1]))
    const m = /^ㄹ ?(.+)$/.exec(L)
    if (m) {
      // ㄹ 수·ㄹ 때·ㄹ지·ㄹ까 — 받침 ㄹ 글자 뒤에
      const tail = m[1]
      const sep = L.includes(' ') ? ' ' : ''
      return (t) => {
        for (let i = t.indexOf(sep + tail); i >= 0; i = t.indexOf(sep + tail, i + 1)) if (jong(t[i - 1]) === 'ㄹ') return true
        return false
      }
    }
    return (t) => {
      for (let i = t.indexOf(L); i >= 0; i = t.indexOf(L, i + 1)) if (open(t[i - 1]) || STEMS.includes(t[i - 1])) return true
      return false
    }
  }
  // 그 밖: 약어 글자가 그대로 들어 있다. '하다' 처럼 마침표 꼴(하다.)이 따로 있으면 마침표 없이.
  // 끝 글자가 받침 없는 약어는 동시처리로 받침이 붙은 꼴도 (것이 + ㄹ까 = 것일까)
  const noPeriod = siblings.has(`${L}.`)
  const last = decomposeSyllable(L[L.length - 1])
  const head = L.slice(0, -1)
  return (t) => {
    for (let i = t.indexOf(L); i >= 0; i = t.indexOf(L, i + 1)) if (!noPeriod || t[i + L.length] !== '.') return true
    if (last && last[2] === '' && head) {
      for (let i = t.indexOf(head); i >= 0; i = t.indexOf(head, i + 1)) {
        const d = decomposeSyllable(t[i + head.length])
        if (d && d[0] === last[0] && d[1] === last[1] && d[2] !== '') return true
      }
    }
    return false
  }
}

describe('응용약어연습 2 (19~32단계) 데이터', () => {
  it('교재 제5장 대주제 14개 = 19~32단계, 교재 예시 낱말을 빠짐없이', () => {
    expect(APPLIED2_STAGES.map((s) => s.no)).toEqual([19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32])
    // 교재 낱말 수 — 전사 노트(docs/sorijava-applied2-book-notes.md)와 같게
    expect(APPLIED2_STAGES.map((s) => s.sections!.reduce((n, sc) => n + sc.book, 0))).toEqual([
      25, 20, 28, 26, 20, 20, 23, 24, 26, 16, 17, 16, 30, 51,
    ])
    // 교재 표의 약어 수
    expect(APPLIED2_STAGES.map((s) => s.sections!.length)).toEqual([11, 11, 10, 11, 11, 13, 12, 11, 11, 16, 14, 13, 7, 14])
    const ids = BASIC_STAGES.flatMap((s) => s.sections?.map((sc) => sc.id) ?? [])
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('분량 — 단계마다 낱말 60개·문장 16개 이상, 구간마다 낱말 5·약어 5·문장 2 이상', () => {
    for (const st of APPLIED2_STAGES) {
      const secs = st.sections!
      expect(secs.reduce((n, sc) => n + sc.words.length, 0), `${st.no}단계 낱말`).toBeGreaterThanOrEqual(60)
      expect(secs.reduce((n, sc) => n + sc.sentences.length, 0), `${st.no}단계 문장`).toBeGreaterThanOrEqual(16)
      for (const sc of secs) {
        expect(sc.words.length, `${st.no}단계 ${sc.label} 낱말`).toBeGreaterThanOrEqual(5)
        expect(sc.drill.length, `${st.no}단계 ${sc.label} 약어`).toBe(5)
        expect(sc.sentences.length, `${st.no}단계 ${sc.label} 문장`).toBeGreaterThanOrEqual(2)
      }
    }
  })

  for (const st of APPLIED2_STAGES) {
    const siblings = new Set(st.sections!.map((sc) => sc.label))
    for (const sc of st.sections!) {
      it(`${st.no}단계 '${sc.label}' — 낱말·약어·문장마다 그 약어가 있다, 중복·빈칸 없음`, () => {
        const ok = has(st.no, sc, siblings)
        expect(allItems(sc).filter((t) => !ok(t)), '약어가 안 들어간 항목').toEqual([])
        expect(sc.words.length, '낱말 중복').toBe(new Set(sc.words).size)
        expect(sc.sentences.length, '문장 중복').toBe(new Set(sc.sentences).size)
        expect(allItems(sc).filter((t) => t !== t.trim() || /\s\s/.test(t))).toEqual([])
        expect(sc.h.length).toBeGreaterThan(0)
        expect(sc.keys.length).toBeGreaterThan(0)
      })
    }
  }

  it('타법 문구 — 마침표 꼴이 따로 있는 약어는 (마침표 없이), 동시처리는 받침 없는 글자와', () => {
    const s19 = APPLIED2_STAGES[0].sections!
    expect(s19.find((sc) => sc.label === '하다')!.h).toBe('초성 ㅎ + 종성 ㄷ (마침표 없이)')
    expect(s19.find((sc) => sc.label === '하다.')!.h).toBe('초성 ㅎ + 종성 ㅂ')
    const s26 = APPLIED2_STAGES[7].sections!
    expect(s26.find((sc) => sc.label === '것과')!.h).toBe('초성 ㄱㅅ + 중성 ㅗㅏ')
    expect(APPLIED2_STAGES[10].sections!.find((sc) => sc.label === '같')!.h).toBe('초성 ㄱㅌ (같이 = ㄱㅌ + 중성 ㅣ — 것이·없이 와 같은 꼴)')
    for (const sc of APPLIED2_STAGES[13].sections!) expect(sc.h.startsWith('받침 없는 글자 + 종성 ')).toBe(true)
  })

  it('문장이 겹치지 않는다 — 단계 안에서 같은 문장이 두 구간에 없다', () => {
    for (const st of APPLIED2_STAGES) {
      const all = st.sections!.flatMap((sc) => sc.sentences)
      expect(all.length, `${st.no}단계`).toBe(new Set(all).size)
    }
  })
})

describe('속도향상 단문연습 (33단계)', () => {
  const st = SPEED_STAGES[0]
  it('교재 단문 90개를 10개씩 9구간 — 문장만', () => {
    expect(st.no).toBe(33)
    const secs = st.sections!
    expect(secs.length).toBe(9)
    expect(secs.every((sc) => sc.sentences.length === 10 && sc.words.length === 0 && sc.drill.length === 0)).toBe(true)
    const all = secs.flatMap((sc) => sc.sentences)
    expect(new Set(all).size).toBe(90)
    expect(secs.map((sc) => sc.label)).toEqual(['1~10', '11~20', '21~30', '31~40', '41~50', '51~60', '61~70', '71~80', '81~90'])
  })

  it('범위와 상관없이 늘 문장, 누적 없음, 90문장을 통째로 섞는다 (섞기 꺼도)', () => {
    for (const part of ['words', 'abbr', 'sentences', 'mix'] as const) expect(effectivePart(33, part)).toBe('sentences')
    expect(stageGroups(st)).toEqual([])
    expect(prevStagesFor(33)).toEqual([])
    const all = st.sections!.flatMap((sc) => sc.sentences)
    for (const shuffle of [true, false]) {
      const items = buildSessionItems({ stage: 33, part: 'words', cumulative: true, shuffle, targetSyllables: 'all', rand: seeded() })
      expect(items.length).toBe(90)
      expect(items.map((i) => i.t).sort()).toEqual(all.slice().sort())
      expect(items.map((i) => i.t)).not.toEqual(all)
    }
    expect(scoreOptsFor('sentences', 33).punct).toBe(true)
  })

  it('연습 힌트 — 단문마다 교재 번호와 쪽 (1~30번 p167 · 31~60번 p168 · 61~90번 p169)', () => {
    const items = stageItems(st, 'sentences')
    expect(items.map((i) => i.k)).toEqual(Array.from({ length: 90 }, (_, n) => `${n + 1}번`))
    expect(items[0].h).toBe('교재 p167')
    expect(items[29].h).toBe('교재 p167')
    expect(items[30].h).toBe('교재 p168')
    expect(items[89].h).toBe('교재 p169')
    expect(items[56].t).toBe(st.sections![5].sentences[6])
  })
})

describe('속도향상 단문 분량', () => {
  it('분 단위는 섞인 단문에서 그만큼 — 1·2·3·5분이 다르게 늘어나고 1번 구간에 몰리지 않는다', () => {
    const opts = scoreOptsFor('sentences', 33)
    const syl = (n: number) => buildSessionItems({ stage: 33, part: 'sentences', cumulative: false, shuffle: false, targetSyllables: n, rand: seeded() })
    const lens = [100, 200, 300, 500].map((n) => syl(n).reduce((m, i) => m + syllableCount(i.t, opts), 0))
    for (let k = 1; k < lens.length; k++) expect(lens[k]).toBeGreaterThan(lens[k - 1])
    lens.forEach((l, k) => expect(l).toBeLessThan([100, 200, 300, 500][k] + 40))
    const blocks = new Set(syl(300).map((i) => i.g))
    expect(blocks.size).toBeGreaterThanOrEqual(3)
  })
})

describe('응용약어연습 2 본문', () => {
  for (const st of APPLIED2_STAGES) {
    it(`${st.no}단계 — 범위마다 단계 전체를 섞어서, 분량 목표 채움`, () => {
      const n = st.sections!.length
      for (const part of ['words', 'abbr', 'sentences', 'mix'] as const) {
        const items = buildSessionItems({ stage: st.no, part, cumulative: false, shuffle: false, targetSyllables: 'all', rand: seeded() })
        const runs = items.map((i) => i.g!).filter((g, k, a) => k === 0 || a[k - 1] !== g)
        expect(runs.length, part).toBeGreaterThan(n)
        const t = buildSessionItems({ stage: st.no, part, cumulative: true, shuffle: true, targetSyllables: 300, rand: seeded() })
        expect(t.reduce((m, i) => m + syllableCount(i.t, scoreOptsFor(part, st.no)), 0)).toBeGreaterThanOrEqual(300)
      }
    })
  }
})
