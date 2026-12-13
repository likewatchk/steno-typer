import { describe, expect, it } from 'vitest'
import { decomposeSyllable } from '../../lib/hangul.ts'
import { ABBR_DRILLS } from './abbrReview.ts'
import { APPLIED_STAGES } from './appliedCourses.ts'
import { BASIC_STAGES, buildSessionItems, scoreOptsFor, stageGroups, syllableCount, type StageSection } from './basicCourses.ts'

const jong = (ch: string | undefined) => (ch ? (decomposeSyllable(ch)?.[2] ?? null) : null)

/** '니다.'·'니까?' 앞 글자가 받침 ㅂ (습·입·합 은 따로) */
const bEnding = (tail: string, except: string) => (t: string) => {
  for (let i = t.indexOf(tail); i > 0; i = t.indexOf(tail, i + 1)) {
    const prev = t[i - 1]
    if (jong(prev) === 'ㅂ' && !except.includes(prev)) return true
  }
  return false
}
/** 'ㄴ다' — 받침 ㄴ 글자 뒤 '다' (마침표 있으면 ㄴ다.) */
const nDa = (period: boolean) => (t: string) => {
  for (let i = 1; i < t.length; i++) {
    if (t[i] === '다' && jong(t[i - 1]) === 'ㄴ' && (t[i + 1] === '.') === period) return true
  }
  return false
}
const re = (r: RegExp) => (t: string) => r.test(t)
const END = String.raw`(?=\s|[.,!?]|$)`
const LIST = '가나다라마바사아자차카타파하'

/** 구간마다 '그 약어가 들어 있는가' */
const HAS: Record<string, (t: string) => boolean> = {
  // 12 조사 '이'
  igo: re(new RegExp(`이고${END}`)),
  ina: re(new RegExp(`이나${END}`)),
  ida: re(/이다(?=\s|$)/),
  idap: re(/이다\./),
  imyeo: re(new RegExp(`이며${END}`)),
  iji: re(new RegExp(`이지${END}`)),
  iraneun: re(/이라는/),
  irado: re(/이라도/),
  irago: re(/이라고/),
  // 13 조사 '에'
  eneun: re(/에는/),
  edo: re(/에도/),
  eseo: re(/에서(?![는도])/),
  ege: re(/에게/),
  euna: re(/으나/),
  eumyeo: re(/으며/),
  eseoneun: re(/에서는/),
  eseodo: re(/에서도/),
  // 14 어미
  seumnida: re(/습니다\./),
  seumnikka: re(/습니까\?/),
  bnida: bEnding('니다.', '습입'),
  imnida: re(/입니다\./),
  bnikka: bEnding('니까?', '습합'),
  hamnikka: re(/합니까\?/),
  nda: nDa(false),
  ndap: nDa(true),
  // 15 부사
  geuri: re(/그리(?!고)/),
  geurigo: re(/그리고/),
  geureona: re(/그러나/),
  geureonde: re(/그런데/),
  geuraeseo: re(/그래서/),
  geuraedo: re(/그래도/),
  geureomeuro: re(/그러므로/),
  geureomyeon: re(/그러면(?!서)/),
  geureomyeonseo: re(/그러면서/),
  // 16 숫자 (1)
  n15: re(/[1-5]/),
  n60: re(/[06-9]/),
  n10: re(/\d\d/),
  npunct: re(/\d[.,]/),
  nunit: re(/\d\s?(만|천|억|조|원)/),
  nphone: re(/\d-/),
  // 17 숫자 (2)
  n15dot: re(/(^|\s)\d{1,4}\.(?=\s|$)/),
  gadot: re(new RegExp(`(^|\\s)[${LIST}주]\\.(?=\\s|$)`)),
  hyphen2: re(/[\d가-힣]-\d/),
  colon: re(/:/),
  nyear: re(/\([123]년\)/),
  // 18 숫자 (3)
  pnum: re(/\([1-5]\)/),
  numparen: re(/(^|\s)[1-5]\)/),
  pga: re(new RegExp(`\\([${LIST}주]\\)`)),
  gaparen: re(new RegExp(`(^|\\s)[${LIST}]\\)`)),
  paren: re(/\([^)]*[^\d)][^)]*\)/),
}

const allItems = (sc: StageSection) => [...sc.words, ...sc.drill, ...sc.sentences]

describe('응용약어 12~18단계 데이터', () => {
  it('교재 제4장 대주제 7개 = 12~18단계, 교재 예시 낱말을 빠짐없이', () => {
    expect(APPLIED_STAGES.map((s) => s.no)).toEqual([12, 13, 14, 15, 16, 17, 18])
    // 교재 낱말 수 — 전사 노트(docs/sorijava-applied-book-notes.md)와 같게
    expect(APPLIED_STAGES.map((s) => s.sections!.reduce((n, sc) => n + sc.book, 0))).toEqual([40, 40, 20, 16, 15, 23, 39])
    for (const st of APPLIED_STAGES) {
      const ids = st.sections!.map((sc) => sc.id)
      expect(new Set(ids).size, `${st.no}단계 id 중복`).toBe(ids.length)
    }
    const allIds = APPLIED_STAGES.flatMap((s) => s.sections!.map((sc) => sc.id))
    expect(new Set(allIds).size).toBe(allIds.length)
  })

  it('분량 — 1~10단계처럼 단계마다 낱말 100개 이상·문장 18개 이상, 구간마다 낱말 10·약어 5·문장 3 이상', () => {
    for (const st of APPLIED_STAGES) {
      const secs = st.sections!
      expect(secs.reduce((n, sc) => n + sc.words.length, 0), `${st.no}단계 낱말`).toBeGreaterThanOrEqual(100)
      expect(secs.reduce((n, sc) => n + sc.sentences.length, 0), `${st.no}단계 문장`).toBeGreaterThanOrEqual(18)
      for (const sc of secs) {
        expect(sc.words.length, `${st.no}단계 ${sc.label} 낱말`).toBeGreaterThanOrEqual(10)
        expect(sc.drill.length, `${st.no}단계 ${sc.label} 약어`).toBe(5)
        expect(sc.sentences.length, `${st.no}단계 ${sc.label} 문장`).toBeGreaterThanOrEqual(3)
      }
    }
  })

  for (const st of APPLIED_STAGES) {
    for (const sc of st.sections!) {
      it(`${st.no}단계 '${sc.label}' — 낱말·약어·문장마다 그 약어가 있다, 중복 없음`, () => {
        const has = HAS[sc.id]
        expect(has, `${sc.id} 검사식`).toBeDefined()
        expect(allItems(sc).filter((t) => !has(t)), '약어가 안 들어간 항목').toEqual([])
        expect(sc.words.length, '낱말 중복').toBe(new Set(sc.words).size)
        expect(sc.sentences.length, '문장 중복').toBe(new Set(sc.sentences).size)
        // 띄어쓰기 두 칸·앞뒤 공백 없음
        expect(allItems(sc).filter((t) => t !== t.trim() || /\s\s/.test(t))).toEqual([])
      })
    }
  }

  it('11단계와 같은 약어는 같은 타법 문구', () => {
    const drillH = (id: string) => ABBR_DRILLS.find((d) => d.id === id)!.h
    const sec = (id: string) => APPLIED_STAGES.flatMap((s) => s.sections!).find((sc) => sc.id === id)!
    expect(sec('seumnida').h.startsWith(drillH('seumnida'))).toBe(true)
    expect(sec('seumnikka').h.startsWith(drillH('seumnikka'))).toBe(true)
    expect(sec('imnida').h).toBe(drillH('imnida'))
    // 조사 '이'·'에' 약어는 기본약어 이(㉿+ㅣ)·에(㉿+ㅓㅣ)에 종성을 더한 것
    for (const sc of APPLIED_STAGES[0].sections!) expect(sc.h.startsWith(drillH('i'))).toBe(true)
    for (const sc of APPLIED_STAGES[1].sections!.filter((x) => x.label.startsWith('에'))) expect(sc.h.startsWith(drillH('e'))).toBe(true)
  })
})

describe('응용약어 본문', () => {
  const seeded = () => {
    let x = 11
    return () => ((x = (x * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
  }
  const runs = (items: { g?: number }[]) => items.map((i) => i.g!).filter((g, k, a) => k === 0 || a[k - 1] !== g)

  for (const st of APPLIED_STAGES) {
    it(`${st.no}단계 — 범위마다 약어 구간 순서대로 한 덩어리씩, 시작 약어 고르기`, () => {
      const n = st.sections!.length
      const order = Array.from({ length: n }, (_, i) => i + 1)
      for (const part of ['words', 'abbr', 'sentences', 'mix'] as const) {
        const items = buildSessionItems({ stage: st.no, part, cumulative: false, shuffle: true, targetSyllables: 'all', rand: seeded() })
        expect(runs(items), `${part}`).toEqual(order)
        expect(items.every((i) => i.h && i.k)).toBe(true)
        for (const target of [60, 3000]) {
          const t = buildSessionItems({ stage: st.no, part, cumulative: false, shuffle: true, targetSyllables: target, rand: seeded() })
          expect(runs(t), `${part} ${target}`).toEqual(order)
          const opts = scoreOptsFor(part, st.no)
          expect(t.reduce((m, i) => m + syllableCount(i.t, opts), 0)).toBeGreaterThanOrEqual(target)
        }
      }
      const from = buildSessionItems({ stage: st.no, part: 'sentences', cumulative: false, shuffle: false, targetSyllables: 'all', from: n })
      expect(runs(from)).toEqual([n])
      expect(from.map((i) => i.t)).toEqual(st.sections![n - 1].sentences)
    })
  }

  it('누적 — 12단계는 없음, 13단계부터 끝에 앞 응용약어 단계 복습 묶음', () => {
    const s12 = BASIC_STAGES.find((s) => s.no === 12)!
    expect(stageGroups(s12, 'sentences', 'all', true).some((g) => g.label === '앞 단계 복습')).toBe(false)
    const s15 = BASIC_STAGES.find((s) => s.no === 15)!
    const groups = stageGroups(s15, 'sentences', 'all', true)
    const last = groups[groups.length - 1]
    expect(last.label).toBe('앞 단계 복습')
    expect(last.desc).toBe('12~14단계에서 섞어서')
    const items = buildSessionItems({ stage: 15, part: 'sentences', cumulative: true, shuffle: true, targetSyllables: 'all', rand: seeded() })
    expect(runs(items)).toEqual([...s15.sections!.map((_, i) => i + 1), last.g])
    const review = items.filter((i) => i.g === last.g)
    const own = s15.sections!.reduce((n, sc) => n + sc.sentences.length, 0)
    expect(review.length).toBe(own)
    expect(review.every((i) => /^1[234]단계 · /.test(i.h!))).toBe(true)
  })

  it('누적 + 뒤쪽 약어부터 — 복습이 이 단계 분량을 넘지 않는다, 13단계 복습은 12단계', () => {
    for (const no of [13, 15, 18]) {
      const st = BASIC_STAGES.find((s) => s.no === no)!
      const last = st.sections!.length
      for (const target of ['all', 100] as const) {
        const items = buildSessionItems({ stage: no, part: 'mix', cumulative: true, shuffle: true, targetSyllables: target, from: last, rand: seeded() })
        const review = items.filter((i) => i.g === last + 1).length
        expect(review, `${no}단계 ${target}`).toBeLessThanOrEqual(items.length - review)
      }
    }
    const s13 = BASIC_STAGES.find((s) => s.no === 13)!
    expect(stageGroups(s13, 'mix', 'all', true).at(-1)!.desc).toBe('12단계에서 섞어서')
  })

  it('응용약어는 범위와 상관없이 부호까지 채점 (이다. · 습니까? · (1))', () => {
    for (const part of ['words', 'abbr', 'sentences', 'mix'] as const) expect(scoreOptsFor(part, 12).punct).toBe(true)
    expect(scoreOptsFor('words', 10).punct).toBe(false)
  })
})
