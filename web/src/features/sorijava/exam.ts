/**
 * 소리자바 모의고사 — 역대 대통령 연설문(취임사 · 광복절 경축사 · 3·1절 기념사)을 시험 분량만큼 받아친다.
 *
 * 한글속기 실기(연설체)는 5분 낭독 — 3급 1,350자 · 2급 1,500자 · 1급 1,650자, 낭독 뒤 수정 10분, 정확도 90% 이상 합격.
 * 지문(약 2,000자, 문장 배열)은 고를 때 하나씩 내려받고, 목표 자수 × 시간에 가장 가까운 문장 끝에서 자른다.
 * 채점은 시험 기준 — 띄어쓰기·문장부호 제외, 끝까지 못 친 뒷부분은 탈자.
 *
 * 소리 대신 글이 낭독 속도로 나타난다. '시험처럼'(flow)은 낭독이 끝나면 원문을 가리고 — 불러 준 말은 다시 들을 수
 * 없으니 — 친 글만 보며 고친다. '보고 치기'(all)는 원문이 끝까지 보이는 연습이라 기록에 남기지 않는다.
 */
import { examAccuracy, isScored } from './liveAlign.ts'
import { TASU_MAX, TASU_MIN } from './sjPrefs.ts'

export type ExamKind = 'inaug' | 'lib' | 'm1'
export const EXAM_KINDS: readonly ExamKind[] = ['inaug', 'lib', 'm1']
export const KIND_LABEL: Record<ExamKind, string> = { inaug: '취임사', lib: '광복절 경축사', m1: '3·1절 기념사' }

export interface ExamMeta {
  /** 지문 파일 이름 — 저장된 기록의 열쇠라 바꾸지 말 것 */
  id: string
  kind: ExamKind
  /** 연설한 날 'YYYY.MM.DD' */
  date: string
  pres: string
  /** 긴 연설은 둘로 나눴다 — 1부터 */
  part: number
  parts: number
  /** 지문 전체 채점 글자 수 */
  n: number
}

export function examTitle(e: ExamMeta): string {
  return `${e.date.slice(0, 4)}년 ${KIND_LABEL[e.kind]} · ${e.pres}${e.parts > 1 ? ` (${e.part}/${e.parts})` : ''}`
}

/** 급수별 연설체 낭독 속도 (분당 음절) */
export const EXAM_GRADES: ReadonlyArray<{ label: string; tasu: number }> = [
  { label: '3급', tasu: 270 },
  { label: '2급', tasu: 300 },
  { label: '1급', tasu: 330 },
]

/** 5분 = 실전, 나머지는 맛보기 (기록에 남기지 않는다) */
export const EXAM_MINUTES = [1, 2, 3, 5] as const
export type ExamMinutes = (typeof EXAM_MINUTES)[number]
export const FULL_MINUTES: ExamMinutes = 5

export const PASS_ACC = 0.9
/** 낭독이 끝난 뒤 고칠 시간 = 낭독 시간 × 2 (시험: 낭독 5분 + 수정 10분) */
export const FIX_RATIO = 2

/** 낭독이 끝나고 원문을 가리기까지 — 듣고 받아치는 사람은 몇 낱말 뒤따라 친다 */
export const HIDE_GRACE_MS = 5000

/** 연습 화면으로 넘기는 한 번의 시험 */
export interface ExamRun {
  id: string
  title: string
  /** 분량만큼 자른 문장들 */
  sents: string[]
  tasu: number
  minutes: ExamMinutes
  /** flow = 시험처럼 (낭독 속도로 나타나고 끝나면 가림), all = 보고 치기 (연습) */
  reveal: 'flow' | 'all'
}

/** 기록에 남는 시험인가 — 실전 분량(5분)을 시험처럼 본 것만 */
export function isRecorded(run: Pick<ExamRun, 'minutes' | 'reveal'>): boolean {
  return run.minutes === FULL_MINUTES && run.reveal === 'flow'
}

export function syllablesOf(text: string): number {
  let n = 0
  for (const ch of text.normalize('NFC')) if (isScored(ch)) n++
  return n
}

/** 목표 글자 수에 가장 가까운 문장 끝까지 — 적어도 한 문장. 같은 거리면 긴 쪽 */
export function cutExam(sents: readonly string[], target: number): string[] {
  let sum = 0
  let best = 1
  let bestD = Infinity
  for (let i = 0; i < sents.length; i++) {
    sum += syllablesOf(sents[i])
    const d = Math.abs(sum - target)
    if (d <= bestD) {
      bestD = d
      best = i + 1
    }
    if (sum >= target) break
  }
  return sents.slice(0, best)
}

/** 이 지문으로 그 분량을 채울 수 있나 — 조금(3%) 모자란 것까지는 쓴다 */
export function examFits(n: number, tasu: number, minutes: number): boolean {
  return n >= tasu * minutes * 0.97
}

/** 시간 제한 (ms) — 낭독(본문 ÷ 자수) + 수정 */
export function examLimitMs(total: number, tasu: number, minutes: number): { readMs: number; limitMs: number } {
  const readMs = (total / tasu) * 60000
  return { readMs, limitMs: readMs + minutes * FIX_RATIO * 60000 }
}

/** 합격 판정 — 원문 전체가 기준이라 못 친 뒷부분은 탈자 */
export function examVerdict(r: { sub: number; miss: number; ins: number; end: number }, total: number): { acc: number; left: number; pass: boolean } {
  const left = Math.max(0, total - r.end)
  const acc = examAccuracy({ sub: r.sub, miss: r.miss + left, ins: r.ins }, total)
  return { acc, left, pass: total > 0 && acc >= PASS_ACC }
}

/** 정확도 표시 — 버림 (89.96 → 89.9: 반올림한 '90.0%'가 불합격으로 보이지 않게) */
export function fmtAcc(acc: number): string {
  return (Math.floor(acc * 1000 + 1e-9) / 10).toFixed(1)
}

// ---- 설정 (기기별 기억) ----

export interface ExamPrefs {
  kind: ExamKind | 'all'
  /** 고른 지문 id — 없는 id 면 목록 첫 지문 */
  sel: string
  tasu: number
  minutes: ExamMinutes
  reveal: 'flow' | 'all'
}

export const DEFAULT_EXAM: ExamPrefs = { kind: 'all', sel: '', tasu: 270, minutes: FULL_MINUTES, reveal: 'flow' }

const PREFS_KEY = 'steno-sj-exam-prefs'
const LOG_KEY = 'steno-sj-exam-log'

/** 직접 넣는 낭독 속도의 아래쪽 끝 — 이보다 느리면 낭독만 몇십 분이라 시험이 아니다 (기록의 '합격한 자수'도 뜻이 없어진다) */
export const EXAM_TASU_MIN = 100

export function clampExamTasu(n: number): number {
  if (!Number.isFinite(n)) return DEFAULT_EXAM.tasu
  return Math.min(TASU_MAX, Math.max(EXAM_TASU_MIN, Math.round(n)))
}

export function sanitizeExam(raw: unknown): ExamPrefs {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const minutes = typeof v.minutes === 'number' ? v.minutes : NaN
  return {
    kind: EXAM_KINDS.includes(v.kind as ExamKind) ? (v.kind as ExamKind) : 'all',
    sel: typeof v.sel === 'string' && v.sel.length <= 40 ? v.sel : '',
    tasu: typeof v.tasu === 'number' ? clampExamTasu(v.tasu) : DEFAULT_EXAM.tasu,
    minutes: (EXAM_MINUTES as readonly number[]).includes(minutes) ? (minutes as ExamMinutes) : DEFAULT_EXAM.minutes,
    reveal: v.reveal === 'all' ? 'all' : 'flow',
  }
}

export function loadExamPrefs(): ExamPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY)
    return raw ? sanitizeExam(JSON.parse(raw)) : DEFAULT_EXAM
  } catch {
    return DEFAULT_EXAM
  }
}

export function saveExamPrefs(p: ExamPrefs): void {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p))
  } catch {
    /* 기억 실패해도 시험은 된다 */
  }
}

// ---- 기록 (실전 5분만) ----

export interface ExamRecord {
  /** 본 횟수 */
  tries: number
  /** 가장 높았던 정확도 (0~1) 와 그때 목표 자수 */
  acc: number
  tasu: number
  /** 합격한 가장 빠른 목표 자수 — 없으면 0 */
  pass: number
}

export type ExamLog = Record<string, ExamRecord>

function sanitizeLog(raw: unknown): ExamLog {
  const out: ExamLog = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [id, x] of Object.entries(raw as Record<string, unknown>)) {
    if (!x || typeof x !== 'object') continue
    const r = x as Record<string, unknown>
    const num = (k: string) => (typeof r[k] === 'number' && Number.isFinite(r[k]) ? (r[k] as number) : NaN)
    const tries = num('tries')
    const acc = num('acc')
    const tasu = num('tasu')
    const pass = num('pass')
    if (!(tries >= 1) || !(acc >= 0 && acc <= 1) || !(tasu >= TASU_MIN && tasu <= TASU_MAX)) continue
    out[id] = { tries: Math.round(tries), acc, tasu: Math.round(tasu), pass: pass >= TASU_MIN && pass <= TASU_MAX ? Math.round(pass) : 0 }
  }
  return out
}

export function loadExamLog(): ExamLog {
  try {
    const raw = localStorage.getItem(LOG_KEY)
    return raw ? sanitizeLog(JSON.parse(raw)) : {}
  } catch {
    return {}
  }
}

/**
 * 한 번 본 결과를 기록에 더한다 — 맛보기(5분 미만)·보고 치기는 남기지 않는다.
 * @returns 남길 기록인데 저장하지 못했으면 false (브라우저 저장소가 막혔거나 가득 참)
 */
export function recordExam(run: Pick<ExamRun, 'id' | 'tasu' | 'minutes' | 'reveal'>, acc: number, pass: boolean): boolean {
  if (!isRecorded(run)) return true
  try {
    const log = loadExamLog()
    const old = log[run.id]
    const better = !old || acc > old.acc || (acc === old.acc && run.tasu > old.tasu)
    log[run.id] = {
      tries: (old?.tries ?? 0) + 1,
      acc: better ? acc : old.acc,
      tasu: better ? run.tasu : old.tasu,
      pass: Math.max(old?.pass ?? 0, pass ? run.tasu : 0),
    }
    localStorage.setItem(LOG_KEY, JSON.stringify(log))
    return true
  } catch {
    // 기록 실패해도 결과는 화면에 있다 — 못 남겼다는 것만 알린다
    return false
  }
}
