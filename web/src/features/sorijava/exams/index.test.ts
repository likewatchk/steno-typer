/**
 * 모의고사 지문 — 목록(index.ts)과 본문(data/*.json)이 맞는지, 받아칠 수 있는 글자뿐인지, 메모리 예산 안인지.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { EXAM_GRADES, EXAM_MINUTES, FULL_MINUTES, cutExam, examFits, syllablesOf } from '../exam.ts'
import { ROW_BUDGET_BYTES, buildTarget, maxTypedFor } from '../liveAlign.ts'
import { TASU_MAX } from '../sjPrefs.ts'
import { EXAMS, loadExam } from './index.ts'

/** data/ 에 실제로 있는 파일 (index.ts 의 목록과 따로 센다) */
const FILES = Object.keys(import.meta.glob('./data/*.json'))
const all = new Map<string, string[]>()

beforeAll(async () => {
  for (const e of EXAMS) all.set(e.id, await loadExam(e.id))
})

describe('모의고사 지문', () => {
  it('목록과 파일이 하나씩 맞는다 — id 는 겹치지 않고 날짜순', () => {
    const files = FILES.map((f) => f.slice('./data/'.length, -'.json'.length)).sort()
    expect(EXAMS.map((e) => e.id).sort()).toEqual(files)
    expect(new Set(EXAMS.map((e) => e.id)).size).toBe(EXAMS.length)
    expect(EXAMS.length).toBe(166)
    for (let i = 1; i < EXAMS.length; i++) expect(EXAMS[i].date >= EXAMS[i - 1].date, EXAMS[i].id).toBe(true)
  })

  it('id · 날짜 · 종류 · 나눈 부분 표기가 서로 맞는다', () => {
    const MMDD: Record<string, string> = { lib: '08.15', m1: '03.01' }
    for (const e of EXAMS) {
      const mt = /^(inaug|lib|m1)-(\d{4})(?:-(\d))?$/.exec(e.id)
      expect(mt, e.id).toBeTruthy()
      expect(e.kind, e.id).toBe(mt![1])
      expect(e.date, e.id).toMatch(/^\d{4}\.\d{2}\.\d{2}$/)
      expect(e.date.slice(0, 4), e.id).toBe(mt![2])
      if (e.kind !== 'inaug') expect(e.date.slice(5), e.id).toBe(MMDD[e.kind])
      expect(e.pres, e.id).toMatch(/^[가-힣]{2,4}$/)
      // 나눈 연설: id 끝 번호 = part, 같은 연설의 조각이 모두 있다
      if (mt![3]) {
        expect(e.part, e.id).toBe(Number(mt![3]))
        expect(e.parts, e.id).toBeGreaterThan(1)
        const base = `${mt![1]}-${mt![2]}`
        for (let p = 1; p <= e.parts; p++) expect(EXAMS.some((x) => x.id === `${base}-${p}` && x.parts === e.parts), `${base}-${p}`).toBe(true)
      } else {
        expect([e.part, e.parts], e.id).toEqual([1, 1])
      }
    }
  })

  it('글자 수(n)는 채점기가 세는 본문 길이와 같고, 3급 실전 분량(1,350자) 이상', () => {
    for (const e of EXAMS) {
      const sents = all.get(e.id)!
      const norm = buildTarget(sents.join(' '), {}).norm.length
      expect(norm, e.id).toBe(e.n)
      expect(sents.reduce((a, t) => a + syllablesOf(t), 0), e.id).toBe(e.n)
      expect(e.n, e.id).toBeGreaterThanOrEqual(1350)
    }
  })

  it('문장 — 빈 문장·앞뒤 공백·겹친 공백 없이, 받아칠 수 있는 글자만 (NFC)', () => {
    const ALLOWED = /^[가-힣0-9A-Za-z .,·‘’“”!?%\-~&/]+$/u
    for (const e of EXAMS) {
      const sents = all.get(e.id)!
      expect(sents.length, e.id).toBeGreaterThan(5)
      for (const t of sents) {
        expect(typeof t, e.id).toBe('string')
        expect(t, e.id).toBe(t.normalize('NFC'))
        expect(t, e.id).toBe(t.trim())
        expect(t, `${e.id}: ${t}`).toMatch(ALLOWED)
        expect(/ {2}/.test(t), `${e.id}: ${t}`).toBe(false)
        expect(syllablesOf(t), `${e.id}: ${t}`).toBeGreaterThan(0)
      }
    }
  })

  it('급수마다 실전(5분)으로 볼 글이 넉넉하고, 자른 분량은 목표에서 크게 벗어나지 않는다', () => {
    for (const { tasu } of EXAM_GRADES) {
      const target = tasu * FULL_MINUTES
      const ok = EXAMS.filter((e) => examFits(e.n, tasu, FULL_MINUTES))
      expect(ok.length, `${tasu}자`).toBeGreaterThanOrEqual(120)
      for (const e of ok) {
        const got = cutExam(all.get(e.id)!, target).reduce((a, t) => a + syllablesOf(t), 0)
        // 문장 끝에서 끊으니 조금 넘치거나 모자란다 — 가장 긴 문장(265자)의 절반 남짓까지
        expect(Math.abs(got - target), `${e.id} ${tasu}자: ${got}`).toBeLessThanOrEqual(140)
      }
    }
    // 맛보기 분량은 모든 글로 볼 수 있다
    for (const mm of EXAM_MINUTES) if (mm < FULL_MINUTES) expect(EXAMS.every((e) => examFits(e.n, 330, mm))).toBe(true)
  })

  it('메모리 — 가장 긴 지문을 통째로 쳐도 채점 표가 예산(256MB) 안', () => {
    const longest = Math.max(...EXAMS.map((e) => e.n))
    // 직접 입력한 가장 빠른 자수 × 5분이라도 지문 길이를 넘지 못한다
    const m = Math.min(longest, TASU_MAX * FULL_MINUTES + 140)
    expect(m).toBeLessThanOrEqual(2300)
    expect(maxTypedFor(m) * (m + 1) * 2).toBeLessThanOrEqual(ROW_BUDGET_BYTES)
    // 상한은 본문의 몇 배 — 고쳐 치느라 늘어난 입력에도 채점이 멈추지 않는다
    expect(maxTypedFor(m)).toBeGreaterThan(m * 10)
  })

  it('없는 지문은 던진다', async () => {
    await expect(loadExam('nope')).rejects.toThrow()
    await expect(loadExam('../index')).rejects.toThrow()
  })
})
