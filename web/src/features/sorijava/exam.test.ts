import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_EXAM,
  EXAM_TASU_MIN,
  FIX_RATIO,
  cutExam,
  examFits,
  examLimitMs,
  examTitle,
  examVerdict,
  fmtAcc,
  isRecorded,
  loadExamLog,
  loadExamPrefs,
  recordExam,
  sanitizeExam,
  saveExamPrefs,
  syllablesOf,
} from './exam.ts'
import { isScored } from './liveAlign.ts'

// Node 내장 localStorage(파일 없이는 쓸 수 없음) 대신 메모리 저장소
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

beforeEach(() => mem.clear())

describe('모의고사 — 분량 · 시간 · 판정', () => {
  it('글자 수는 채점 기준 — 띄어쓰기·문장부호(& 포함)는 세지 않는다', () => {
    expect(syllablesOf('국민 여러분, 안녕하십니까?')).toBe(11)
    expect(syllablesOf('3·1 운동 100주년')).toBe(9)
    expect(isScored('&')).toBe(false)
    expect(syllablesOf('연구&개발')).toBe(4)
  })

  it('cutExam — 목표에 가장 가까운 문장 끝에서 끊는다 (적어도 한 문장, 같은 거리면 긴 쪽)', () => {
    const sents = ['가나다라마.', '바사아자차.', '카타파하.', '거너더러머버.']
    expect(cutExam(sents, 10)).toEqual(sents.slice(0, 2))
    expect(cutExam(sents, 11)).toEqual(sents.slice(0, 2))
    // 10 과 14 사이 12 — 같은 거리면 긴 쪽
    expect(cutExam(sents, 12)).toEqual(sents.slice(0, 3))
    expect(cutExam(sents, 13)).toEqual(sents.slice(0, 3))
    expect(cutExam(sents, 1)).toEqual(sents.slice(0, 1))
    expect(cutExam(sents, 0)).toEqual(sents.slice(0, 1))
    // 지문보다 큰 목표 — 있는 만큼 전부
    expect(cutExam(sents, 999)).toEqual(sents)
    // 원본은 건드리지 않는다
    expect(sents).toHaveLength(4)
  })

  it('examFits — 3% 모자란 것까지는 쓴다', () => {
    expect(examFits(1350, 270, 5)).toBe(true)
    expect(examFits(1310, 270, 5)).toBe(true)
    expect(examFits(1309, 270, 5)).toBe(false)
    expect(examFits(1600, 330, 5)).toBe(false)
    expect(examFits(1601, 330, 5)).toBe(true)
  })

  it('examLimitMs — 낭독은 본문 ÷ 자수, 수정은 분량의 2배 (5분 → 10분)', () => {
    expect(FIX_RATIO).toBe(2)
    expect(examLimitMs(1350, 270, 5)).toEqual({ readMs: 300000, limitMs: 900000 })
    const l = examLimitMs(1380, 270, 5)
    expect(Math.round(l.readMs)).toBe(306667)
    expect(Math.round(l.limitMs - l.readMs)).toBe(600000)
    expect(examLimitMs(300, 300, 1)).toEqual({ readMs: 60000, limitMs: 180000 })
  })

  it('examVerdict — 원문 전체 기준, 못 친 뒷부분은 탈자, 90% 부터 합격', () => {
    expect(examVerdict({ sub: 0, miss: 0, ins: 0, end: 1000 }, 1000)).toEqual({ acc: 1, left: 0, pass: true })
    const v = examVerdict({ sub: 30, miss: 20, ins: 10, end: 960 }, 1000)
    expect(v.left).toBe(40)
    expect(v.acc).toBeCloseTo(0.9, 10)
    expect(v.pass).toBe(true)
    expect(examVerdict({ sub: 30, miss: 20, ins: 11, end: 960 }, 1000).pass).toBe(false)
    // 하나도 안 침 · 오류가 원문보다 많음 — 0% 아래로 내려가지 않는다
    expect(examVerdict({ sub: 0, miss: 0, ins: 0, end: 0 }, 1000)).toEqual({ acc: 0, left: 1000, pass: false })
    expect(examVerdict({ sub: 0, miss: 0, ins: 5000, end: 1000 }, 1000).acc).toBe(0)
    expect(examVerdict({ sub: 0, miss: 0, ins: 0, end: 0 }, 0).pass).toBe(false)
  })

  it('fmtAcc — 버림: 불합격인데 90.0% 로 보이지 않는다', () => {
    expect(fmtAcc(0.8996)).toBe('89.9')
    expect(fmtAcc(0.89999)).toBe('89.9')
    expect(fmtAcc(0.9)).toBe('90.0')
    expect(fmtAcc(1)).toBe('100.0')
    expect(fmtAcc(0)).toBe('0.0')
    // 뺄셈 오차로 한 칸 내려가지 않는다 (1 − 100/1000)
    expect(fmtAcc((1000 - 100) / 1000)).toBe('90.0')
    expect(fmtAcc((1350 - 135) / 1350)).toBe('90.0')
    expect(fmtAcc((1350 - 136) / 1350)).toBe('89.9')
  })

  it('examTitle — 나눈 연설은 (1/2)', () => {
    expect(examTitle({ id: 'inaug-1988-1', kind: 'inaug', date: '1988.02.25', pres: '노태우', part: 1, parts: 2, n: 2000 })).toBe('1988년 취임사 · 노태우 (1/2)')
    expect(examTitle({ id: 'm1-2019', kind: 'm1', date: '2019.03.01', pres: '문재인', part: 1, parts: 1, n: 2000 })).toBe('2019년 3·1절 기념사 · 문재인')
    expect(examTitle({ id: 'lib-1970', kind: 'lib', date: '1970.08.15', pres: '박정희', part: 1, parts: 1, n: 2000 })).toBe('1970년 광복절 경축사 · 박정희')
  })
})

describe('모의고사 — 설정 · 기록', () => {
  it('sanitizeExam — 손상된 저장값은 기본값으로', () => {
    expect(sanitizeExam(null)).toEqual(DEFAULT_EXAM)
    expect(sanitizeExam('x')).toEqual(DEFAULT_EXAM)
    expect(sanitizeExam({ kind: 'zzz', sel: 5, tasu: '300', minutes: 4, reveal: 'x' })).toEqual(DEFAULT_EXAM)
    expect(sanitizeExam({ kind: 'lib', sel: 'lib-1970', tasu: 9999, minutes: 2, reveal: 'all' })).toEqual({
      kind: 'lib',
      sel: 'lib-1970',
      tasu: 400,
      minutes: 2,
      reveal: 'all',
    })
    expect(sanitizeExam({ sel: 'x'.repeat(41) }).sel).toBe('')
    expect(sanitizeExam({ tasu: NaN }).tasu).toBe(DEFAULT_EXAM.tasu)
    // 너무 느린 속도는 시험이 아니다 — 100자부터
    expect(sanitizeExam({ tasu: 10 }).tasu).toBe(EXAM_TASU_MIN)
    expect(EXAM_TASU_MIN).toBe(100)
  })

  it('설정 기억 — 저장 · 불러오기, 깨진 값은 기본값', () => {
    expect(loadExamPrefs()).toEqual(DEFAULT_EXAM)
    saveExamPrefs({ kind: 'm1', sel: 'm1-2019', tasu: 330, minutes: 5, reveal: 'flow' })
    expect(loadExamPrefs()).toEqual({ kind: 'm1', sel: 'm1-2019', tasu: 330, minutes: 5, reveal: 'flow' })
    mem.set('steno-sj-exam-prefs', '{broken')
    expect(loadExamPrefs()).toEqual(DEFAULT_EXAM)
  })

  it('기록 — 실전(5분 · 시험처럼)만 남는다', () => {
    expect(isRecorded({ minutes: 5, reveal: 'flow' })).toBe(true)
    expect(isRecorded({ minutes: 3, reveal: 'flow' })).toBe(false)
    expect(isRecorded({ minutes: 5, reveal: 'all' })).toBe(false)
    recordExam({ id: 'a', tasu: 270, minutes: 3, reveal: 'flow' }, 0.95, true)
    recordExam({ id: 'a', tasu: 270, minutes: 5, reveal: 'all' }, 0.95, true)
    expect(loadExamLog()).toEqual({})
    recordExam({ id: 'a', tasu: 270, minutes: 5, reveal: 'flow' }, 0.85, false)
    expect(loadExamLog()).toEqual({ a: { tries: 1, acc: 0.85, tasu: 270, pass: 0 } })
  })

  it('기록 — 최고 정확도와 그때 자수, 합격한 가장 빠른 자수', () => {
    const run = (tasu: number) => ({ id: 'a', tasu, minutes: 5 as const, reveal: 'flow' as const })
    recordExam(run(270), 0.93, true)
    recordExam(run(300), 0.91, true)
    recordExam(run(330), 0.8, false)
    expect(loadExamLog().a).toEqual({ tries: 3, acc: 0.93, tasu: 270, pass: 300 })
    // 같은 정확도면 빠른 쪽을 최고로
    recordExam(run(300), 0.93, true)
    expect(loadExamLog().a).toEqual({ tries: 4, acc: 0.93, tasu: 300, pass: 300 })
    recordExam({ ...run(270), id: 'b' }, 0.5, false)
    expect(Object.keys(loadExamLog()).sort()).toEqual(['a', 'b'])
  })

  it('기록 — 깨진 저장값은 버리고 멀쩡한 것만', () => {
    mem.set(
      'steno-sj-exam-log',
      JSON.stringify({
        ok: { tries: 2, acc: 0.9, tasu: 270, pass: 270 },
        noPass: { tries: 1, acc: 0.5, tasu: 300, pass: 'x' },
        badAcc: { tries: 1, acc: 3, tasu: 270, pass: 0 },
        badTries: { tries: 0, acc: 0.5, tasu: 270, pass: 0 },
        str: 'x',
        nul: null,
      }),
    )
    expect(loadExamLog()).toEqual({ ok: { tries: 2, acc: 0.9, tasu: 270, pass: 270 }, noPass: { tries: 1, acc: 0.5, tasu: 300, pass: 0 } })
    mem.set('steno-sj-exam-log', '[1,2]')
    expect(loadExamLog()).toEqual({})
    mem.set('steno-sj-exam-log', 'nope')
    expect(loadExamLog()).toEqual({})
    // 깨진 기록 위에도 새 기록은 적힌다
    recordExam({ id: 'a', tasu: 270, minutes: 5, reveal: 'flow' }, 0.95, true)
    expect(loadExamLog()).toEqual({ a: { tries: 1, acc: 0.95, tasu: 270, pass: 270 } })
  })

  it('저장소가 막혀 있어도 던지지 않는다', () => {
    const real = globalThis.localStorage
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: () => {
          throw new Error('denied')
        },
        setItem: () => {
          throw new Error('denied')
        },
      },
    })
    try {
      expect(loadExamPrefs()).toEqual(DEFAULT_EXAM)
      expect(loadExamLog()).toEqual({})
      expect(() => saveExamPrefs(DEFAULT_EXAM)).not.toThrow()
      expect(() => recordExam({ id: 'a', tasu: 270, minutes: 5, reveal: 'flow' }, 1, true)).not.toThrow()
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: real })
    }
  })
})
