/**
 * 소리자바 기본자리 따라치기 — 위: 따라 칠 글(이어지는 본문), 아래: 입력창.
 *
 * - 본문 글자는 흐릿하게 시작해서, 맞게 친 글자가 색으로 칠해진다 (오자 빨강·탈자 주황).
 * - 채점은 속기 시험 기준 실시간 (liveAlign.ts). 약어 범위에서는 부호도 채점한다.
 * - 목표 자수(분당 음절)로 페이스 표시가 움직이고, '흐르기'면 글이 그 속도로 나타난다.
 * - 입력은 StenoInput (속기계 주입 방어) — 값은 rAF 에서 한 번에 읽는다.
 * - 조합 중인 마지막 음절: 점수(오자·탈자·첨가·정확도)에는 넣지 않지만 화면에는 잠정 반영한다.
 *   IME 는 다음 음절 첫 키까지 앞 음절을 조합 상태로 두므로, 확정만 기다리면 화면이 항상 한 글자
 *   늦어 "고쳐 쳤는데 반영이 안 된다"고 느낀다. 아직 맞을 수 있으면 잠정 정답(.tent), 완성형인데
 *   이미 틀렸으면 오자로 바로 보여 준다.
 * - 본문(수천 span)은 채점·위치가 바뀔 때만 다시 그린다. 시계 틱은 통계만 갱신.
 * - 11단계(총정리)는 진행바가 주제 지도(GroupBar) — 누르거나 끌거나 ←/→ 로 시작 주제를 고르면
 *   그 주제부터 끝까지로 본문을 새로 만든다. 치는 중이면 확인을 받는다. 고른 주제는 설정(from)에 기억.
 *   12단계~는 단계 전체를 섞어 내므로 보통 진행바.
 * - 모의고사(exam): 본문은 고른 연설문. 자동 완주 없이 제출(Esc)하거나 시간(낭독 + 수정)이 다 되면 끝난다.
 *   '시험처럼'은 낭독이 끝나면 원문과 실시간 채점을 가리고 친 글만 보며 고친다. 판정은 원문 전체 기준(못 친 뒷부분 = 탈자).
 */
import { memo, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { useApp } from '../../app/store.ts'
import { canBecomeSyllable } from '../../lib/hangul.ts'
import StenoInput, { type StenoInputHandle } from '../typing/StenoInput.tsx'
import { pickLabel } from './abbrReview.ts'
import {
  BASIC_STAGES,
  buildSessionItems,
  effectivePart,
  groupSyllables,
  isAlwaysShuffled,
  isGroupedStage,
  isReviewStage,
  partLabel,
  prevStagesFor,
  scoreOptsFor,
  stageGroups,
  targetSyllablesFor,
  type SjItem,
} from './basicCourses.ts'
import {
  LiveAligner,
  ST_MISS,
  ST_OK,
  ST_SUB,
  buildTarget,
  examAccuracy,
  maxTypedFor,
  normalizeTyped,
  type AlignResult,
  type ScoreOpts,
} from './liveAlign.ts'
import { FIX_RATIO, HIDE_GRACE_MS, PASS_ACC, examLimitMs, examVerdict, fmtAcc, isRecorded, recordExam, type ExamRun } from './exam.ts'
import { loadSj, saveSj, type SjConfig } from './sjPrefs.ts'
import s from './SjPractice.module.css'

/** 결과 패널이 뜬 직후 버튼 무시 시간 — 자동 완주 순간 치던 띄어쓰기·엔터가 버튼을 누르지 않게 */
const RESULT_GUARD_MS = 700
/** 혼자서는 아무것도 하지 않는 키 */
const MOD_KEY_RE = /^(Shift|Control|Alt|Meta|CapsLock|Process|Unidentified|Dead)$/

interface Session {
  items: SjItem[]
  opts: ScoreOpts
  chars: string[]
  normOf: Int32Array
  norm: string[]
  /** 화면 글자 → 낱말 번호 (흐르기 공개 단위) */
  wordOfChar: Int32Array
  /** 채점 인덱스 → 낱말 번호 */
  wordOfNorm: Int32Array
  /** 채점 인덱스 → 항목 번호 (약어 힌트용) */
  itemOfNorm: Int32Array
  /** 채점 인덱스 → 화면 글자 인덱스 */
  charOfNorm: Int32Array
  /** 진행바 묶음 지도 — 단계의 묶음 전부(시작 위치 앞 묶음도 — 되돌아가 고를 수 있게). 2개 미만이면 보통 진행바 */
  segs: BarSeg[]
  /** 본문 안 묶음 구간 (채점 인덱스, 순서대로 한 덩어리씩) */
  spans: Span[]
}

/** 진행바 구간 — 너비는 그 묶음 한 바퀴 분량에 비례 (0~1) */
interface BarSeg {
  g: number
  short: string
  label: string
  desc: string
  left: number
  width: number
}

interface Span {
  g: number
  start: number
  end: number
}

function makeSession(cfg: SjConfig, exam?: ExamRun): Session {
  const stage = exam ? undefined : BASIC_STAGES.find((st) => st.no === cfg.stage)
  const part = effectivePart(cfg.stage, cfg.part)
  // 모의고사: 문장 하나가 항목 하나 — 시험 기준이라 부호는 채점하지 않는다
  const items: SjItem[] = exam
    ? exam.sents.map((t) => ({ t }))
    : buildSessionItems({
        stage: cfg.stage,
        part,
        cumulative: cfg.cumulative,
        shuffle: cfg.shuffle,
        targetSyllables: targetSyllablesFor(cfg.tasu, cfg.minutes),
        pick: cfg.pick,
        from: cfg.from,
      })
  const opts: ScoreOpts = exam ? {} : scoreOptsFor(part, cfg.stage)
  const text = items.map((it) => it.t).join(' ')
  const t = buildTarget(text, opts)
  const wordOfChar = new Int32Array(t.chars.length)
  const itemOfChar = new Int32Array(t.chars.length)
  let w = 0
  t.chars.forEach((ch, i) => {
    if (/\s/u.test(ch)) w++
    wordOfChar[i] = w
  })
  // 항목 경계: 항목 텍스트 길이 + 사이 공백 1
  let pos = 0
  items.forEach((it, k) => {
    const len = [...it.t.normalize('NFC')].length
    for (let i = pos; i < pos + len + 1 && i < t.chars.length; i++) itemOfChar[i] = k
    pos += len + 1
  })
  const wordOfNorm = new Int32Array(t.norm.length)
  const itemOfNorm = new Int32Array(t.norm.length)
  const charOfNorm = new Int32Array(t.norm.length)
  t.normOf.forEach((n, i) => {
    if (n >= 0) {
      wordOfNorm[n] = wordOfChar[i]
      itemOfNorm[n] = itemOfChar[i]
      charOfNorm[n] = i
    }
  })
  // 진행바 묶음 지도
  const groups = stage && isGroupedStage(stage) ? stageGroups(stage, cfg.pick) : []
  // 구간 너비 = 한 바퀴 분량 — 다만 짧은 구간도 누를 수 있게 최소 너비 (전체의 3.5%)
  const raw = groups.map((gr) => Math.max(1, groupSyllables(gr, opts)))
  const rawSum = raw.reduce((a, b) => a + b, 0)
  const syl = raw.map((x) => Math.max(x, rawSum * 0.035))
  const sum = syl.reduce((a, b) => a + b, 0)
  let left = 0
  const segs: BarSeg[] = groups.map((gr, i) => {
    const seg = { g: gr.g, short: gr.short, label: gr.label, desc: gr.desc, left, width: syl[i] / sum }
    left += seg.width
    return seg
  })
  const spans: Span[] = []
  for (let n = 0; segs.length >= 2 && n < t.norm.length; n++) {
    const g = items[itemOfNorm[n]]?.g ?? 0
    const last = spans[spans.length - 1]
    if (last && last.g === g) last.end = n + 1
    else spans.push({ g, start: n, end: n + 1 })
  }
  return { items, opts, chars: t.chars, normOf: t.normOf, norm: t.norm, wordOfChar, wordOfNorm, itemOfNorm, charOfNorm, segs, spans }
}

/** 채점 위치 → 진행바 위치 (0~1) — 묶음 지도가 있으면 그 묶음 구간 안의 비율로 */
function barX(sess: Session, n: number): number {
  const m = sess.norm.length
  if (sess.segs.length < 2 || sess.spans.length === 0) return m ? n / m : 0
  const at = Math.min(Math.max(0, n), m)
  const span = sess.spans.find((sp) => at < sp.end) ?? sess.spans[sess.spans.length - 1]
  const seg = sess.segs.find((sg) => sg.g === span.g)
  if (!seg) return m ? at / m : 0
  const frac = Math.min(1, (at - span.start) / Math.max(1, span.end - span.start))
  return seg.left + seg.width * frac
}

const EMPTY: AlignResult = { status: new Uint8Array(0), end: 0, ok: 0, sub: 0, miss: 0, ins: 0, typed: 0, tailExtra: false, lastJ: -1, capped: false }

/** 화면용 정렬 — 확정 입력(res)과 달리 조합 중인 음절까지 넣은 결과 + 그 음절이 맞붙은 자리의 표시 방식 */
interface LiveView {
  res: AlignResult
  /** 조합 중 음절이 맞붙은 원문 채점 인덱스, 없으면 -1 */
  compAt: number
  /** 그 자리에 강제할 클래스 — 잠정 정답(.tent)·아직 모름(.pending). null 이면 정렬 결과(오자) 그대로 */
  compCls: string | null
  /** 조합 중 음절 (없으면 null) — 끝 글자를 덜 친 채 멈췄는지 */
  comp: string | null
  /** 조합 이벤트 없이 들어온 입력의 끝이 홑자모 — 아직 치는 중일 수 있다 (조합 이벤트를 안 내는 입력기) */
  bareTail: boolean
}
const EMPTY_VIEW: LiveView = { res: EMPTY, compAt: -1, compCls: null, comp: null, bareTail: false }

/** 입력창 끝 글자가 IME 조합 대상(한글)인가 — 끝이 공백·부호면 조합 중 플래그가 남아 있어도 조합 음절이 아니다 */
const HANGUL_END_RE = /[가-힣ㄱ-ㅎㅏ-ㅣ]$/u
const BARE_JAMO_RE = /^[ㄱ-ㅎㅏ-ㅣ]$/u

/** 조합 중인 끝 음절이 원문 끝 글자와 같아진 뒤 완주까지 기다리는 시간 — 속기 주입 한 음절은 수 ms 안에 끝난다 */
const SETTLE_MS = 300

/** 끝 부호만 남기고(또는 끝 글자를 덜 친 채) 이만큼 멈추면 '마저 치면 끝난다' 고 알린다 */
const END_IDLE_MS = 1000
const END_PUNCT_RE = /^[^\p{L}\p{N}]$/u
const PUNCT_NAME: Record<string, string> = { '.': '마침표', '?': '물음표', '!': '느낌표', ',': '쉼표' }

/** 부호 타법 힌트인가 — 부호를 채점하지 않는 범위(전부 섞기)에서는 숨긴다 */
// 앞에 고정 — '입니까?:'·'습니까?:' 는 부호가 아니라 약어라서 숨기지 않는다
const PUNCT_HINT_RE = /^(띄어쓰기|마침표|쉼표|[?!%-]):/

/** 종료 시 꼬리에 남은 미완성 자모(조합 중이던 것) 제거 — 버튼 클릭으로 포커스가 빠지며 확정된 홑자모는 입력이 아니다 */
function stripDanglingJamo(raw: string): string {
  return raw.replace(/[ㄱ-ㅎㅏ-ㅣ]+$/u, '')
}

function fmtTime(ms: number): string {
  const sec = Math.floor(Math.max(0, ms) / 1000)
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
}

/** 남은 시간 — 올림 (5분이 4:59 로 시작하지 않고, 0:00 은 정말 끝났을 때만) */
function fmtLeft(ms: number): string {
  return fmtTime(Math.ceil(Math.max(0, ms) / 1000) * 1000)
}

/** 자수 표시 — 너무 짧은 시간(붙여넣기 등)엔 0 */
function tasuOf(count: number, minutes: number): number {
  return minutes > 0.02 ? Math.round(count / minutes) : 0
}

export default function SjPractice({ config, exam }: { config: SjConfig; exam?: ExamRun }) {
  const [cfg, setCfg] = useState(config)
  const [round, setRound] = useState(0)
  /** 키보드로 시작 주제를 옮겼으면 새 본문에서도 진행바에 포커스 — 연달아 ←/→ 로 옮길 수 있게 */
  const [focusBar, setFocusBar] = useState(false)
  // 다시 하기 = 새로 섞은 본문으로 통째 리마운트 (모의고사는 같은 글). 시작 주제 바꾸기도 같은 식으로 — 고른 묶음은 기억한다
  return (
    <Run
      key={round}
      config={cfg}
      exam={exam}
      focusBar={focusBar}
      onRestart={() => {
        setFocusBar(false)
        setRound((r) => r + 1)
      }}
      onJump={(from, byKey) => {
        setCfg({ ...cfg, from })
        // 저장된 설정은 그대로 두고 시작 묶음만 — 같은 단계·고르기일 때만 (다른 탭에서 바꾼 설정을 덮지 않게)
        const saved = loadSj()
        if (saved.stage === cfg.stage && saved.pick === cfg.pick) saveSj({ ...saved, from })
        setFocusBar(byKey)
        setRound((r) => r + 1)
      }}
    />
  )
}

/** @property timeUp 모의고사 제한 시간이 다 돼 끝났다 */
type Ended = { at: number; auto: boolean; timeUp: boolean }

/**
 * 모의고사를 치는 중의 확인 질문 — 목록으로 나가려 함(leave — 친 글이 사라진다) ·
 * 「제출」 버튼을 누름(submit) · Esc 로 제출하려 함(escSubmit — 한 번 더 누르면 제출)
 */
type ExamAsk = 'leave' | 'submit' | 'escSubmit'
const isSubmitAsk = (a: ExamAsk | null) => a === 'submit' || a === 'escSubmit'

function Run({
  config,
  exam,
  focusBar,
  onRestart,
  onJump,
}: {
  config: SjConfig
  exam?: ExamRun
  focusBar: boolean
  onRestart: () => void
  onJump: (from: number, byKey: boolean) => void
}) {
  const { go } = useApp.getState()
  const inputFontPx = useApp((st) => st.settings.inputFontPx)
  // 세션 본문은 state 로 한 번만 만든다 (섞기 결과와 채점기의 원문이 항상 같은 것을 가리키게)
  const [sess] = useState(() => makeSession(config, exam))
  const [aligner] = useState(() => new LiveAligner(sess.norm))
  const m = sess.norm.length
  const stage = BASIC_STAGES.find((st) => st.no === config.stage)!
  /** 모의고사 시간 — 낭독(본문 ÷ 자수)이 끝나면 수정, 다 되면 저절로 제출 */
  const limit = exam ? examLimitMs(m, exam.tasu, exam.minutes) : null

  const inputRef = useRef<StenoInputHandle>(null)
  const boxRef = useRef<HTMLDivElement>(null)

  const [res, setRes] = useState<AlignResult>(EMPTY)
  const [view, setView] = useState<LiveView>(EMPTY_VIEW)
  const [startedAt, setStartedAt] = useState<number | null>(null)
  const [now, setNow] = useState(0)
  /** 마지막 입력 시각 — 끝 부호만 남기고 멈췄는지 */
  const [lastInputAt, setLastInputAt] = useState(0)
  const [ended, setEnded] = useState<Ended | null>(null)
  // 키보드로 시작 주제를 옮긴 뒤엔 진행바가 포커스 — 입력창이 아니라는 걸 처음부터 알린다
  const [focusLost, setFocusLost] = useState(focusBar)
  /** 치는 중에 진행바로 고른 시작 묶음 — 확인을 받는다 */
  const [jumpAsk, setJumpAsk] = useState<number | null>(null)
  const jumpAskRef = useRef<number | null>(null)
  jumpAskRef.current = jumpAsk
  /** 모의고사를 치는 중의 확인 질문 (잘못 누른 버튼·키에 끝나지 않게) */
  const [examAsk, setExamAsk] = useState<ExamAsk | null>(null)
  const examAskRef = useRef<ExamAsk | null>(null)
  examAskRef.current = examAsk
  /** 모의고사 기록을 저장하지 못했다 (브라우저 저장소가 막혔거나 가득 참) — 결과 창에서 알린다 */
  const [recFailed, setRecFailed] = useState(false)
  /** 모의고사 결과 창을 접고 채점된 본문을 보는 중 */
  const [reviewing, setReviewing] = useState(false)
  const reviewingRef = useRef(false)
  reviewingRef.current = reviewing
  /** 틀린 곳을 한 번이라도 봤다 — 결과 창으로 돌아올 때 버튼을 다시 잠그지 않는다 */
  const [reviewed, setReviewed] = useState(false)
  /** 모의고사에서 원문을 가린 뒤(수정 단계) — 실시간 채점을 쉰다 */
  const hiddenRef = useRef(false)
  const pendingRef = useRef(false)
  const startedRef = useRef<number | null>(null)
  const endedRef = useRef(false)
  /** 실제 마지막 입력 시각 — 입력창 글이 바뀐 때만 (종료 시 다시 채점, 조합 끝 이벤트만 온 다시 채점은 빼고) */
  const lastInputRef = useRef(0)
  const lastRawRef = useRef('')
  /** 지금 떠 있는 '끝까지 쳤습니다' 안내 — 그걸 보고 그만하기를 누르면 걸린 시간은 마지막 입력까지만 */
  const endBlockRef = useRef<string | null>(null)
  /** 결과가 뜬 직후 Esc 를 무시할 때까지 — 그만하려고 누르던(또는 누른 채 있던) Esc 가 결과를 건너뛰고 가이드로 나가지 않게 */
  const escGuardRef = useRef(0)

  // ---- 입력 → 채점 (rAF 로 합침) ----
  /**
   * @param final 종료 시점 — 조합 중인 음절도 포함해 마지막 입력까지 반영
   * @returns r = 점수(확정분), comp = 점수에서 뺀 조합 중 끝 음절(없으면 null), v = 그 음절까지 넣은 화면용 결과
   */
  function score(final: boolean): { r: AlignResult; comp: string | null; v: AlignResult } | null {
    const h = inputRef.current
    if (!h) return null
    const raw = final ? stripDanglingJamo(h.value()) : h.value()
    const all = normalizeTyped(raw, sess.opts)
    // 조합 중인 마지막 음절은 아직 미완성 — 점수에서는 뺀다 (종료 시엔 포함)
    const composing = !final && h.isComposing() && all.length > 0 && HANGUL_END_RE.test(raw)
    const typed = composing ? all.slice(0, -1) : all
    const t = performance.now()
    if (startedRef.current === null && raw.trim().length > 0) {
      startedRef.current = t
      setStartedAt(t)
    }
    setNow(t) // 내 자수가 시계 틱(0.1초)을 기다리지 않게
    // 글이 바뀐 때만 '마지막 입력' — 그만하기를 누르려다 포커스가 빠져 조합 끝 이벤트만 온 것은 입력이 아니다
    if (!final && raw !== lastRawRef.current) {
      lastRawRef.current = raw
      lastInputRef.current = t
      setLastInputAt(t)
    }
    // 원문을 가린 뒤엔 채점 결과를 보여 주지 않는다 — 글 한가운데를 고칠 때마다 표를 다시 채우지 않고, 끝낼 때 한 번에 채점한다.
    // (상한을 넘은 것만은 바로 알린다)
    if (!final && hiddenRef.current) {
      // 조합 중인 음절까지 센다 — 상한에 딱 닿은 뒤 치는 글자부터 바로 알린다
      const over = all.length > maxTypedFor(m)
      setRes((prev) => (prev.capped === over ? prev : { ...prev, capped: over }))
      return null
    }
    const r = aligner.update(typed)
    setRes(r)
    if (!composing) {
      setView({ res: r, compAt: -1, compCls: null, comp: null, bareTail: !final && all.length > 0 && BARE_JAMO_RE.test(all[all.length - 1]) })
      return { r, comp: null, v: r }
    }
    // 화면은 조합 중 음절까지 — 고쳐 치는 즉시 색이 바뀌고 커서가 나아간다.
    // 아직 그 음절이 될 수 있는 자리엔 비용 0 으로 맞붙인다 ('ㄷ' 이 앞 오자 칸에 겹쳐 붙지 않게)
    const comp = all[all.length - 1]
    const norm = sess.norm
    const fits = (j: number) => canBecomeSyllable(comp, norm[j], norm[j + 1])
    const bare = BARE_JAMO_RE.test(comp)
    const v = aligner.peek(fits, bare)
    // 중복 타건(이미 맞은 자리에 다시 맞붙고 커서도 안 나아감)은 그 글자를 잠정으로 되돌리지 않는다
    const dup = v.lastJ >= 0 && v.end <= r.end && r.status[v.lastJ] === ST_OK
    const compAt = dup ? -1 : v.lastJ
    // 맞을 수 있으면 잠정 정답, 홑자모인데 안 맞으면 아직 모름(흐릿), 완성형인데 안 맞으면 정렬대로 오자
    const compCls = compAt < 0 ? null : fits(compAt) ? s.tent : bare ? s.pending : null
    setView({ res: v, compAt, compCls, comp, bareTail: false })
    return { r, comp, v }
  }

  /** 끝 음절이 조합 중인 채로 원문 끝에 닿았을 때 — 잠깐 기다렸다 완주 (그새 입력이 바뀌면 취소) */
  const settleRef = useRef<number | null>(null)
  function cancelSettle() {
    if (settleRef.current !== null) window.clearTimeout(settleRef.current)
    settleRef.current = null
  }
  useEffect(() => cancelSettle, [])

  function recompute() {
    pendingRef.current = false
    cancelSettle()
    if (endedRef.current) return
    const h = inputRef.current
    const out = score(false)
    if (!out || !h || m === 0) return
    const { r, comp, v } = out
    // 모의고사는 자동 완주가 없다 — 끝까지 친 뒤에도 수정 시간에 고치고, 제출하거나 시간이 다 되면 끝난다
    if (exam) return
    // 자동 완주: 끝까지 왔고 마지막 글자가 맞았을 때만 — 끝 직전 오타·중복 타건(꼬리 첨가)은 고칠 기회를 준다.
    // 조합 중 여부는 입력창 끝 글자로 판단 (끝이 부호면 조합 끝 이벤트가 안 와 플래그만 남아 있어도 완주)
    if (comp === null) {
      if (r.end >= m && r.status[m - 1] === ST_OK && !r.tailExtra) finish(true)
      return
    }
    // 끝 음절이 IME 조합 중 — 마침표를 안 치는 범위·낱말은 그 음절을 확정할 다음 키가 오지 않는다.
    // 조합 중 음절이 원문 끝 글자와 똑같아졌으면 잠깐 뒤 완주 (속기 주입 도중의 중간 꼴에서 끝내지 않게).
    // 끝낸 시각은 그 음절이 들어온 때 — 기다린 시간은 기록에 넣지 않는다
    if (comp === sess.norm[m - 1] && v.end >= m && v.lastJ === m - 1 && v.status[m - 1] === ST_OK && !v.tailExtra) {
      const raw = h.value()
      const at = performance.now()
      settleRef.current = window.setTimeout(() => {
        settleRef.current = null
        // 그새 조합이 풀렸어도(포커스 이동·한영 전환) 끝 음절은 아직 점수 밖 — 반드시 다시 채점하고 끝낸다
        if (!endedRef.current && inputRef.current?.value() === raw) finish(true, at, true)
      }, SETTLE_MS)
    }
  }

  function onDirty() {
    // 제출할지 묻는 중에 계속 치면 — 계속 치겠다는 뜻
    if (isSubmitAsk(examAskRef.current)) setExamAsk(null)
    if (!pendingRef.current) {
      pendingRef.current = true
      requestAnimationFrame(recompute)
    }
  }

  /**
   * @param at 끝낸 시각 — 조합 중 끝 음절 완주는 그 음절이 들어온 때
   * @param rescore 아직 점수에 안 들어간 마지막 입력(조합 중 음절)까지 채점 — 그만하기·Esc, 조합 중 끝 음절 완주
   * @param timeUp 모의고사 제한 시간이 다 됐다
   */
  function finish(auto: boolean, at = performance.now(), rescore = !auto, timeUp = false) {
    if (endedRef.current) return
    cancelSettle()
    // 제한 시간이 지난 뒤에 불렸다 (탭이 뒤에 있어 타이머가 늦었거나, 그새 제출을 눌렀다) — 끝난 시각은 제한 시간
    if (limit && startedRef.current !== null && at >= startedRef.current + limit.limitMs) {
      at = startedRef.current + limit.limitMs
      timeUp = true
    }
    const out = rescore ? score(true) : null
    // 모의고사 기록 — 끝낼 때 한 번만 (effect 가 아니라 여기서: 개발 모드의 effect 두 번 실행에 두 번 적히지 않게)
    if (exam) {
      // 판정은 원문 전체 기준으로 다시 맞춘 결과로 — 화면(틀린 곳 보기)과 결과 창의 숫자도 이것 하나로 맞춘다
      const fin = aligner.whole()
      setRes(fin)
      setView({ res: fin, compAt: -1, compCls: null, comp: null, bareTail: false })
      const v = examVerdict(fin, m)
      // 상한에 걸려 다 채점하지 못한 결과는 기록하지 않는다
      if (!fin.capped && !recordExam(exam, v.acc, v.pass)) setRecFailed(true)
    }
    // 끝까지 다 치고 (안내를 읽다가) 그만하기를 누른 경우 — 걸린 시간은 마지막 입력까지만 (자수가 깎이지 않게).
    // 끝 부호·끝 글자 받침만 남긴 안내('이대로 끝내려면 그만하기')를 보고 누른 것도 같다
    const atEnd = m > 0 && ((out !== null && out.r.end >= m) || endBlockRef.current !== null)
    // (모의고사는 제출한 때까지가 걸린 시간 — 수정하며 살펴본 시간도 시험 시간이다)
    if (!exam && !auto && atEnd && lastInputRef.current > 0) at = Math.min(at, lastInputRef.current)
    endedRef.current = true
    escGuardRef.current = performance.now() + RESULT_GUARD_MS
    setJumpAsk(null)
    setExamAsk(null)
    setEnded({ at, auto, timeUp })
  }

  // 조합 확정 뒤에 input 이 안 올 수 있다 — compositionend 에서도 다시 채점
  useEffect(() => {
    const el = inputRef.current?.el()
    if (!el) return
    if (!focusBar) el.focus() // 키보드로 시작 주제를 옮긴 뒤면 진행바가 포커스를 가진다 (GroupBar)
    const onEnd = () => onDirty()
    // 제출할지 묻는 중에 입력창으로 돌아와 커서를 옮기거나 누르면 — 계속 치겠다는 뜻 (글이 안 바뀌는 키라도)
    const onBack = (e: Event) => {
      if (!isSubmitAsk(examAskRef.current) || endedRef.current) return
      if (e instanceof KeyboardEvent && (e.key === 'Escape' || MOD_KEY_RE.test(e.key))) return
      setExamAsk(null)
    }
    el.addEventListener('compositionend', onEnd)
    el.addEventListener('keydown', onBack)
    el.addEventListener('mousedown', onBack)
    return () => {
      el.removeEventListener('compositionend', onEnd)
      el.removeEventListener('keydown', onBack)
      el.removeEventListener('mousedown', onBack)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ---- 시계 (시작 후 ~ 끝까지) ----
  useEffect(() => {
    if (startedAt === null || ended !== null) return
    const id = window.setInterval(() => {
      const t = performance.now()
      setNow(t)
      // 제한 시간은 아래 타이머가 맡지만, 그게 늦거나 빠져도 여기서 끝낸다
      if (limit && t >= startedAt + limit.limitMs) finish(true, startedAt + limit.limitMs, true, true)
    }, 100)
    return () => window.clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startedAt, ended])

  // ---- 모의고사 제한 시간 — 다 되면 치던 글 그대로 제출 (그 순간 치던 키가 결과 창 버튼을 누르지 않게 auto 로) ----
  useEffect(() => {
    if (!limit || startedAt === null || ended !== null) return
    const endAt = startedAt + limit.limitMs
    const id = window.setTimeout(() => finish(true, endAt, true, true), Math.max(0, endAt - performance.now()))
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startedAt, ended])

  // 모의고사를 치는 중에 창을 닫거나 새로고침하면 친 글이 사라진다 — 브라우저가 한 번 묻게
  useEffect(() => {
    if (!exam || startedAt === null || ended !== null) return
    const onLeave = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onLeave)
    return () => window.removeEventListener('beforeunload', onLeave)
  }, [exam, startedAt, ended])

  // 모의고사가 끝나면 답안은 더 고칠 수 없다 — 틀린 곳을 볼 때 친 글이 채점된 그대로 남게
  useEffect(() => {
    const el = inputRef.current?.el()
    if (exam && ended !== null && el) el.readOnly = true
  }, [exam, ended])

  // Esc = 그만하고 결과 보기 (IME 조합 취소용 Esc 는 무시)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 누른 채 있어 되풀이되는 Esc 도 무시 — 그만하기 Esc 가 결과 창까지 닫아 버리지 않게
      if (e.key !== 'Escape' || e.repeat || e.isComposing || e.keyCode === 229) return
      // 나갈지 묻는 중이면 Esc 는 그 질문만 닫는다
      if (examAskRef.current === 'leave' && !endedRef.current) {
        setExamAsk(null)
        inputRef.current?.focus()
        return
      }
      // 시작 주제 확인을 묻는 중이면 Esc 는 그 질문만 닫는다
      if (jumpAskRef.current !== null && !endedRef.current) {
        setJumpAsk(null)
        inputRef.current?.focus()
        return
      }
      if (endedRef.current) {
        if (performance.now() < escGuardRef.current) return
        // 틀린 곳을 보는 중이면 결과 창으로 돌아간다.
        // 모의고사 결과는 Esc 로 닫지 않는다 (제출하려고 두 번 누르던 Esc 가 한 번 더 눌려 결과가 사라지지 않게) — 버튼으로 나간다
        if (reviewingRef.current) setReviewing(false)
        else if (!exam) go({ name: 'home' })
      } else if (startedRef.current === null) go({ name: 'home' })
      // 모의고사는 Esc 한 번으로 끝나지 않는다 (15분 친 글이 잘못 누른 키에 제출되지 않게) — 한 번 더 누르면 제출.
      // 「제출」 버튼으로 연 질문에서는 Esc 가 닫기다 (나갈지 묻는 질문과 같게 — 닫으려던 Esc 에 제출되지 않게)
      else if (exam && examAskRef.current === 'submit') {
        setExamAsk(null)
        inputRef.current?.focus()
      } else if (exam && examAskRef.current !== 'escSubmit') setExamAsk('escSubmit')
      else finish(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const elapsed = startedAt === null ? 0 : (ended?.at ?? now) - startedAt
  const minutes = elapsed / 60000
  const pace = startedAt === null ? 0 : Math.min(m, Math.floor(minutes * config.tasu))
  const myTasu = tasuOf(res.typed, minutes)
  // 끝난 모의고사는 판정(원문 전체 기준)과 같은 숫자로 — 결과 창과 머리글이 다르게 보이지 않게.
  // (모의고사는 치는 중에도 결과 창처럼 버림으로 적는다 — '90.0%'로 보이다 불합격하지 않게)
  const liveAcc = exam && ended !== null ? examVerdict(res, m).acc : examAccuracy(res, res.end)
  // 위치(커서·진행·페이스 차·공개 범위)는 조합 중 음절까지 반영한 화면용 결과로
  const viewEnd = view.res.end
  const gap = viewEnd - pace

  // 흐르기: 페이스(또는 내 위치) 낱말 + 다음 낱말까지만 보인다
  const revealWord =
    config.reveal === 'all' || ended !== null
      ? Number.MAX_SAFE_INTEGER
      : // 모의고사는 낭독 속도로만 나타난다 — 앞질러 쳐도 아직 안 불러 준 말은 안 보인다
        (m === 0 ? 0 : sess.wordOfNorm[Math.min(exam ? pace : Math.max(pace, viewEnd), m - 1)]) + 1
  const curChar = viewEnd < m ? sess.charOfNorm[viewEnd] : sess.chars.length
  const paceChar = startedAt !== null && pace < m ? sess.charOfNorm[pace] : -1
  const curItem = sess.items[sess.itemOfNorm[Math.min(viewEnd, m - 1)] ?? 0]

  // 현재 위치가 보이도록 본문 스크롤
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!box) return
    const el = box.querySelector<HTMLElement>(`[data-i="${Math.min(curChar, sess.chars.length - 1)}"]`)
    if (!el) return
    const top = el.offsetTop - box.scrollTop
    if (top < box.clientHeight * 0.1 || top > box.clientHeight * 0.6) {
      box.scrollTop = Math.max(0, el.offsetTop - box.clientHeight * 0.3)
    }
  }, [curChar, sess.chars.length])

  const running = startedAt !== null && ended === null
  // 모의고사 단계 — 낭독(글이 나타나는 동안) → 수정. '시험처럼'은 낭독이 끝나고 조금 뒤 원문을 가린다
  const reading = limit !== null && startedAt !== null && elapsed < limit.readMs
  const hidden = exam?.reveal === 'flow' && limit !== null && running && elapsed >= limit.readMs + HIDE_GRACE_MS
  hiddenRef.current = hidden
  const leftMs = limit === null ? 0 : reading ? limit.readMs - elapsed : limit.limitMs - elapsed

  const title = exam
    ? `모의고사 · ${exam.title}`
    : isReviewStage(stage)
      ? `${config.stage}단계 ${stage.title} · ${pickLabel(config.pick)}`
      : stage.sentencesOnly
        ? `${config.stage}단계 ${stage.title}`
        : `${config.stage}단계 ${stage.title} · ${partLabel(config.stage, config.part)}${config.cumulative && prevStagesFor(config.stage).length > 0 ? ' · 누적' : ''}`
  // 끝까지 왔는데 자동 완주가 안 되는 까닭 — 끝에 더 쳤거나, 끝 글자가 틀렸다 (조합 중이라 아직 모르는 글자는 빼고)
  const vr = view.res
  // 상한 알림은 조합 중인 음절까지 넣은 결과로 — 그 음절부터 이미 채점에 안 들어간다
  const capped = res.capped || (!hidden && vr.capped)
  // 부호까지 채점하는 범위에서 끝 부호만 남기고 멈췄을 때도 (잠깐 멈춘 뒤에만 — 치는 흐름 중엔 안 띄운다)
  const lastCh = sess.norm[m - 1] ?? ''
  const idle = now - lastInputAt >= END_IDLE_MS
  const endBlock = !running || exam
    ? null
    : m > 1 && vr.end === m - 1 && END_PUNCT_RE.test(lastCh) && idle
      ? 'punct'
      : m === 0 || vr.end < m
        ? null
        : vr.tailExtra
          ? 'extra'
          : view.compAt === m - 1 && view.compCls !== null
            ? // 끝 글자가 조합 중 — 다 쳤으면 곧 완주(SETTLE_MS). 덜 친 채('길' 자리에 '기') 또는 안 맞는 홑자모로 멈췄으면 알린다
              view.comp === lastCh || !idle
              ? null
              : view.compCls === s.tent
                ? 'partial'
                : 'last'
            : vr.status[m - 1] !== ST_OK && !(view.bareTail && !idle) // 홑자모로 끝났으면 아직 치는 중일 수 있다 — 멈춘 뒤에만
              ? 'last'
              : null
  endBlockRef.current = endBlock
  const endHow =
    endBlock === 'punct'
      ? `마지막 ${PUNCT_NAME[lastCh] ?? '부호'}를 치면`
      : endBlock === 'extra'
        ? '끝에 더 친 글자를 지우면'
        : endBlock === 'partial'
          ? `마지막 글자(${lastCh})를 마저 치면`
          : '마지막 글자를 맞게 고치면'

  // 진행바 묶음 지도 — 시작 주제 고르기
  const grouped = sess.segs.length >= 2
  const startG = sess.spans[0]?.g ?? 0
  const firstG = sess.segs[0]?.g ?? 0
  const segLabel = (g: number) => sess.segs.find((sg) => sg.g === g)?.label ?? ''
  function jump(g: number, byKey = false) {
    onJump(g === firstG ? 0 : g, byKey)
  }
  function pickStart(g: number, byKey: boolean) {
    if (endedRef.current) return
    if (startedRef.current === null) {
      if (g !== startG) jump(g, byKey)
      return
    }
    // 치는 중: 묻는 중에 지금 시작 묶음으로 돌아오면 질문 취소 (누르면 그 묶음 처음부터 다시 — 확인 후)
    if (byKey && g === startG && jumpAsk !== null) setJumpAsk(null)
    else setJumpAsk(g)
  }

  // 시험 중 묻는 버튼(목록 · 제출)은 입력창 포커스를 가져가지 않는다 — 묻는 줄을 두고 그냥 이어 쳐도 글이 들어가게
  const keepFocus = (e: ReactMouseEvent) => {
    if (exam && running) e.preventDefault()
  }

  return (
    <div className={s.page}>
      <header className={s.header}>
        <button className="ghost" onMouseDown={keepFocus} onClick={() => (exam && running ? setExamAsk('leave') : go({ name: 'home' }))}>
          {exam ? '← 목록' : '← 가이드'}
        </button>
        <span className={s.title}>{title}</span>
        <div className={s.stats} aria-live="off">
          <span className={s.stat}>
            {exam ? '분당' : '목표'} <b className="num">{config.tasu}</b>자
          </span>
          {/* 원문을 가린 뒤엔 실시간 채점도 가린다 — 시험에선 어디가 틀렸는지 알려 주지 않는다 */}
          {!hidden && (
            <>
              {/* 모의고사의 내 자수는 낭독 중에만 — 수정 시간까지 나눈 숫자는 속도가 아니다 */}
              {(!exam || startedAt === null || reading) && (
                <span className={s.stat}>
                  내 자수 <b className="num">{myTasu}</b>
                </span>
              )}
              <span className={s.stat}>
                정확도 <b className="num">{exam && ended !== null ? fmtAcc(liveAcc) : res.end === 0 ? '—' : exam ? fmtAcc(liveAcc) : (liveAcc * 100).toFixed(1)}</b>%
              </span>
            </>
          )}
          {limit === null || ended !== null ? (
            <span className={`${s.stat} num`}>{fmtTime(elapsed)}</span>
          ) : startedAt === null ? (
            <span className={`${s.stat} num`}>
              낭독 {fmtLeft(limit.readMs)} · 수정 {fmtLeft(Math.round(limit.limitMs - limit.readMs))}
            </span>
          ) : (
            <span className={`${s.stat} ${!reading && leftMs <= 60000 ? s.timeLow : ''}`}>
              {reading ? '낭독' : '수정'} <b className="num">{fmtLeft(leftMs)}</b> 남음
            </span>
          )}
          {running && (limit === null || reading) && (
            <span className={`${s.gap} ${gap >= 0 ? s.ahead : s.behind}`}>
              {gap >= 0 ? `페이스 +${gap}` : `페이스 ${gap}`}
            </span>
          )}
        </div>
        {ended === null &&
          (exam ? (
            // 바로 끝내지 않고 한 번 묻는다 — 15분 친 글이 잘못 누른 버튼에 제출되지 않게 (Esc 첫 번과 같다)
            running && (
              <button onMouseDown={keepFocus} onClick={() => setExamAsk('submit')}>
                제출
              </button>
            )
          ) : (
            <button onClick={() => (startedRef.current === null ? go({ name: 'home' }) : finish(false))}>그만하기</button>
          ))}
      </header>

      {grouped ? (
        <GroupBar
          segs={sess.segs}
          startG={startG}
          selected={jumpAsk ?? startG}
          from={barX(sess, 0)}
          mine={barX(sess, viewEnd)}
          pace={startedAt !== null ? barX(sess, pace) : null}
          focusOnMount={focusBar}
          onPick={pickStart}
          onType={() => inputRef.current?.focus()}
        />
      ) : (
        <div className={s.progress} aria-hidden>
          {/* 원문을 가린 동안엔 내 위치 대신 수정 시간이 흐른 만큼 */}
          {hidden && limit ? (
            <div className={s.progressTime} style={{ width: `${Math.min(100, ((elapsed - limit.readMs) / (limit.limitMs - limit.readMs)) * 100)}%` }} />
          ) : (
            <>
              <div className={s.progressMine} style={{ width: `${m ? (viewEnd / m) * 100 : 0}%` }} />
              {startedAt !== null && <div className={s.progressPace} style={{ left: `${m ? (pace / m) * 100 : 0}%` }} />}
            </>
          )}
        </div>
      )}

      {examAsk !== null && ended === null && (
        <div className={s.jumpAsk} role="alertdialog" aria-label={examAsk === 'leave' ? '시험 그만두기' : '제출하기'}>
          {examAsk === 'leave' ? (
            <>
              <span>시험을 그만두고 목록으로 나갈까요? 친 글과 결과는 남지 않습니다.</span>
              <button onClick={() => go({ name: 'home' })}>나가기</button>
            </>
          ) : (
            <>
              <span>{examAsk === 'escSubmit' ? '이대로 제출할까요? Esc 를 한 번 더 누르면 제출합니다.' : '이대로 제출할까요? 제출하면 더 고칠 수 없습니다.'}</span>
              <button className="primary" onClick={() => finish(false)}>
                제출하기
              </button>
            </>
          )}
          <button
            onClick={() => {
              setExamAsk(null)
              inputRef.current?.focus()
            }}
          >
            계속 치기
          </button>
        </div>
      )}

      {jumpAsk !== null && ended === null && (
        <div className={s.jumpAsk} role="alertdialog" aria-label="시작 주제 바꾸기">
          <span>
            <b>{segLabel(jumpAsk)}</b>부터 다시 시작할까요? 지금까지 친 글은 지워집니다.
          </span>
          <button className="primary" onClick={() => jump(jumpAsk, false)}>
            다시 시작
          </button>
          <button
            onClick={() => {
              setJumpAsk(null)
              inputRef.current?.focus()
            }}
          >
            계속 치기
          </button>
        </div>
      )}

      <div ref={boxRef} className={hidden ? `${s.target} ${s.targetOff}` : reviewing ? `${s.target} ${s.targetReview}` : s.target} data-testid="sj-target">
        {hidden ? (
          <p className={s.offNote} role="status">
            낭독이 끝났습니다 — 원문은 가렸습니다. 친 글을 살펴 고친 뒤 제출하세요.
          </p>
        ) : (
          <TargetText
            chars={sess.chars}
            normOf={sess.normOf}
            wordOfChar={sess.wordOfChar}
            res={view.res}
            compAt={view.compAt}
            compCls={view.compCls}
            curChar={ended === null ? curChar : -1}
            passedChar={ended !== null && !exam ? sess.chars.length : curChar}
            paceChar={paceChar}
            revealWord={revealWord}
          />
        )}
      </div>

      {/* 모의고사의 시작 전·원문 가린 뒤 안내는 길다 — 좁은 화면에서 두 줄로 잘리지 않게 다 보인다 */}
      <div className={exam && ended === null && (startedAt === null || hidden) ? `${s.hintBar} ${s.hintWrap}` : s.hintBar}>
        {exam && limit && startedAt === null ? (
          <span>
            {exam.reveal === 'flow'
              ? `첫 글자를 치면 낭독이 시작됩니다 · 1분에 ${exam.tasu}자씩 글이 나타나고, 낭독(${fmtLeft(limit.readMs)})이 끝나면 원문을 가리고 ${exam.minutes * FIX_RATIO}분 동안 고칩니다`
              : `첫 글자를 치면 시작합니다 · 원문을 보며 치는 연습 · 제한 시간 ${fmtLeft(limit.limitMs)}`}
          </span>
        ) : hidden ? (
          <span>원문과 실시간 채점은 가렸습니다 · 다 고쳤으면 제출을 누르세요 (Esc 두 번) · 시간이 다 되면 저절로 제출됩니다</span>
        ) : startedAt === null ? (
          <span>
            첫 글자를 치면 시작합니다 · 목표 {config.tasu}자 = 1분에 {config.tasu}음절
            {sess.opts.punct && ' · 부호도 채점합니다'}
            {grouped && ' · 진행바를 누르거나 끌면 원하는 주제부터 시작합니다'}
          </span>
        ) : (
          <span>
            오자 <b className={s.subTxt}>{res.sub}</b> · 탈자 <b className={s.missTxt}>{res.miss}</b> · 첨가{' '}
            <b>{res.ins}</b>
            {curItem?.h && ended === null && (sess.opts.punct || !PUNCT_HINT_RE.test(curItem.h)) && (
              <>
                {'\u00a0\u00a0·\u00a0\u00a0'}
                {stage.sentencesOnly ? '단문' : '약어'} <b>{curItem.k ?? curItem.t}</b> — {curItem.h}
              </>
            )}
            {exam?.reveal === 'flow' && limit && running && !reading && '  ·  낭독이 끝났습니다 — 곧 원문을 가립니다'}
          </span>
        )}
      </div>

      {capped && ended === null && (
        <div className={s.capBanner} role="alert">
          입력이 너무 많아 더 친 글자는 채점하지 못합니다 — {exam ? '제출을' : '그만하기(Esc)를'} 눌러 결과를 보세요
        </div>
      )}

      {exam && running && !hidden && vr.end >= m && m > 0 && !capped && (
        <div className={s.endBanner} role="status">
          끝까지 쳤습니다 — 고칠 곳을 고친 뒤 제출을 누르세요 (Esc 두 번)
        </div>
      )}

      {exam && ended !== null && reviewing && (
        <div className={s.reviewBar}>
          <span>
            <b className={s.subTxt}>빨간 글자</b> = 틀리게 친 곳(오자) · <b className={s.missTxt}>줄 그은 글자</b> = 빠뜨린 곳(탈자) · 흐린 글자 = 못 친
            뒷부분
            {res.ins > 0 && ` · 더 친 글자(첨가) ${res.ins}자는 원문에 없어 표시되지 않습니다`}
          </span>
          <button className="primary" onClick={() => setReviewing(false)}>
            결과로 돌아가기
          </button>
        </div>
      )}

      {endBlock && !capped && (
        <div className={s.endBanner} role="status">
          끝까지 쳤습니다 — {endHow} 바로 끝납니다 · 이대로 끝내려면 그만하기(Esc)
        </div>
      )}

      <div className={s.inputWrap}>
        <StenoInput
          ref={inputRef}
          className={hidden ? `${s.input} ${s.inputTall}` : s.input}
          style={{ fontSize: inputFontPx }}
          placeholder="여기에 따라 치세요"
          onDirty={onDirty}
          onBlurred={() => endedRef.current || setFocusLost(true)}
          onFocused={() => setFocusLost(false)}
        />
        {/* 제출·나가기를 묻는 중엔 띄우지 않는다 — 버튼을 누르느라 풀린 포커스 안내가 다시 읽어 볼 답안을 가리지 않게 */}
        {focusLost && ended === null && examAsk === null && (
          <button
            className={s.focusBanner}
            onClick={() => {
              inputRef.current?.focus()
              setFocusLost(false)
            }}
          >
            입력 포커스가 풀렸습니다 — 여기를 눌러 계속
          </button>
        )}
      </div>

      {ended !== null && exam && limit && !reviewing && (
        <ExamResult
          res={res}
          total={m}
          elapsed={elapsed}
          readMs={limit.readMs}
          run={exam}
          auto={ended.auto && !reviewed}
          timeUp={ended.timeUp}
          recFailed={recFailed}
          onRestart={onRestart}
          onExit={() => go({ name: 'home' })}
          onReview={() => {
            setReviewed(true)
            setReviewing(true)
          }}
        />
      )}
      {ended !== null && !exam && (
        <ResultPanel
          res={res}
          total={m}
          pace={pace}
          elapsed={elapsed}
          tasu={config.tasu}
          auto={ended.auto}
          showPace={config.reveal === 'flow'}
          punct={sess.opts.punct === true}
          capped={res.capped}
          shuffle={config.shuffle || isAlwaysShuffled(stage)}
          onRestart={onRestart}
          onExit={() => go({ name: 'home' })}
        />
      )}
    </div>
  )
}

/**
 * 묶음 진행바 (11단계) — 구간마다 주제(교재 단계). 누르거나 끌면 그 주제부터 시작.
 * 누르는 동안 입력창 포커스를 뺏지 않는다 (치던 손을 떼지 않고 고를 수 있게). 키보드: ←/→(↓/↑) · Home/End.
 */
function GroupBar(p: {
  segs: BarSeg[]
  /** 지금 본문이 시작한 묶음 */
  startG: number
  /** 확인을 기다리는 묶음 또는 startG — 키보드 이동 기준 */
  selected: number
  /** 진행바 위치 (0~1) — 시작점 · 내 위치 · 페이스 */
  from: number
  mine: number
  pace: number | null
  focusOnMount: boolean
  onPick(g: number, byKey: boolean): void
  /** 진행바에 포커스가 있을 때 글자를 치기 시작하면 — 입력창으로 넘긴다 */
  onType(): void
}) {
  const [drag, setDrag] = useState<number | null>(null)
  /** 끄는 손가락·마우스 — 왼쪽 버튼·첫 손가락만 */
  const dragId = useRef<number | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  // 진행바 폭 — 좁은 구간은 이름을 숨긴다 (겹치거나 '적입…' 처럼 잘려 헷갈리지 않게, 끌면 위에 이름이 뜬다)
  const [barW, setBarW] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setBarW(el.clientWidth))
    ro.observe(el)
    setBarW(el.clientWidth)
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    if (p.focusOnMount) ref.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const idxAt = (clientX: number): number | null => {
    const r = ref.current?.getBoundingClientRect()
    if (!r || r.width <= 0) return null
    const x = Math.min(1, Math.max(0, (clientX - r.left) / r.width))
    const i = p.segs.findIndex((sg) => x < sg.left + sg.width)
    return i < 0 ? p.segs.length - 1 : i
  }
  const selIdx = Math.max(0, p.segs.findIndex((sg) => sg.g === p.selected))
  // 끄는 중이면 그 구간, 아니면 확인을 기다리는 구간
  const shown = drag ?? (p.selected !== p.startG ? selIdx : null)
  const tip = drag !== null ? p.segs[drag] : null
  const pct = (x: number) => `${(x * 100).toFixed(3)}%`
  return (
    <div
      ref={ref}
      className={s.gbar}
      role="slider"
      tabIndex={0}
      aria-label="시작 주제 — 누르거나 끌어서 고르기"
      aria-valuemin={1}
      aria-valuemax={p.segs.length}
      aria-valuenow={selIdx + 1}
      aria-valuetext={`${p.segs[selIdx]?.label} — ${p.segs[selIdx]?.desc}`}
      // 마우스 기본 동작(글자 선택·진행바로 포커스 이동)을 막는다 — 치던 입력창 포커스 유지
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return
        e.preventDefault() // 입력창 포커스 유지
        const i = idxAt(e.clientX)
        if (i === null) return
        e.currentTarget.setPointerCapture?.(e.pointerId)
        dragId.current = e.pointerId
        setDrag(i)
      }}
      onPointerMove={(e) => {
        if (drag === null || e.pointerId !== dragId.current) return
        const i = idxAt(e.clientX)
        if (i !== null) setDrag(i)
      }}
      onPointerUp={(e) => {
        if (drag === null || e.pointerId !== dragId.current) return
        const g = p.segs[drag].g
        dragId.current = null
        setDrag(null)
        p.onPick(g, false)
      }}
      onPointerCancel={() => {
        dragId.current = null
        setDrag(null)
      }}
      onKeyDown={(e) => {
        // 글자(속기 입력·IME 포함)는 입력창 몫 — 포커스를 넘기면 이 키부터 입력창에 들어간다
        if (e.nativeEvent.isComposing || e.keyCode === 229 || (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey)) {
          p.onType()
          return
        }
        let i = selIdx
        if (e.key === 'ArrowRight' || e.key === 'ArrowUp') i = Math.min(p.segs.length - 1, selIdx + 1)
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') i = Math.max(0, selIdx - 1)
        else if (e.key === 'Home') i = 0
        else if (e.key === 'End') i = p.segs.length - 1
        else return
        e.preventDefault()
        if (i !== selIdx) p.onPick(p.segs[i].g, true) // 끝에서 더 누르는 건 아무 일 없음
      }}
    >
      <div className={s.gtrack}>
        {p.segs.map((sg, i) => (
          <div
            key={sg.g}
            className={`${s.gseg} ${sg.g < p.startG ? s.gskip : ''} ${i === shown ? s.gsegOn : ''}`}
            style={{ left: pct(sg.left), width: pct(sg.width) }}
          />
        ))}
        <div className={s.gfill} style={{ left: pct(p.from), width: pct(Math.max(0, p.mine - p.from)) }} />
        {p.pace !== null && <div className={s.progressPace} style={{ left: pct(p.pace) }} />}
      </div>
      <div className={s.glabels} aria-hidden>
        {p.segs.map((sg, i) => (
          <span
            key={sg.g}
            className={i === shown || (shown === null && sg.g === p.startG) ? s.glabelOn : ''}
            style={{ left: pct(sg.left), width: pct(sg.width) }}
            title={`${sg.label} — ${sg.desc}`}
          >
            {barW === 0 || sg.width * barW >= Math.max(24, [...sg.short].reduce((n, c) => n + (c < '\u0100' ? 7 : 11), 0)) ? sg.short : ''}
          </span>
        ))}
      </div>
      {tip && (
        <div className={s.gtip}>
          <b>{tip.label}</b>부터 · {tip.desc}
        </div>
      )}
    </div>
  )
}

/** 본문 — 채점·커서·페이스·공개 범위가 바뀔 때만 다시 그린다 (시계 틱엔 안 그림) */
const TargetText = memo(function TargetText(p: {
  chars: string[]
  normOf: Int32Array
  wordOfChar: Int32Array
  /** 조합 중 음절까지 넣은 화면용 정렬 결과 */
  res: AlignResult
  /** 조합 중 음절이 맞붙은 채점 인덱스(-1 = 없음)와 그 자리에 강제할 클래스 */
  compAt: number
  compCls: string | null
  /** -1 = 커서 표시 안 함 (종료) */
  curChar: number
  /** 여기까지 지나왔다 — 그 앞의 공백·부호는 친 것으로 칠한다 (모의고사는 끝난 뒤에도 못 친 뒷부분의 부호를 칠하지 않는다) */
  passedChar: number
  paceChar: number
  revealWord: number
}) {
  const { res } = p
  const status = res.status
  const cursorAt = p.passedChar
  return (
    <>
      {p.chars.map((ch, i) => {
        const n = p.normOf[i]
        let cls = s.pending
        if (n >= 0) {
          const st = n < res.end ? status[n] : 0
          if (n === p.compAt && p.compCls) cls = p.compCls
          else if (st === ST_OK) cls = s.ok
          else if (st === ST_SUB) cls = s.sub
          else if (st === ST_MISS) cls = s.miss
        } else if (i < cursorAt) cls = s.ok // 지나온 공백·부호
        const classes = [cls]
        if (i === p.curChar) classes.push(s.cur)
        if (i === p.paceChar) classes.push(s.pace)
        if (p.wordOfChar[i] > p.revealWord) classes.push(s.hidden)
        return (
          <span key={i} data-i={i} className={classes.join(' ')}>
            {ch}
          </span>
        )
      })}
    </>
  )
})

/** 결과 창 버튼 잠금 — 자동으로 끝난 직후엔 잠깐 잠근다 (치던 띄어쓰기(ㄴㄹ)·엔터가 '다시 하기'를 누르지 않게) */
function useArmed(auto: boolean) {
  const [armed, setArmed] = useState(!auto)
  const panelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (armed) return
    const id = window.setTimeout(() => setArmed(true), RESULT_GUARD_MS)
    return () => window.clearTimeout(id)
  }, [armed])
  // 버튼이 열리면 패널로 포커스 — 입력창에 계속 쳐지지 않게, 스크린리더에도 결과가 읽히게
  useEffect(() => {
    if (armed) panelRef.current?.focus()
  }, [armed])
  return { armed, panelRef }
}

/** 모의고사 결과 — 원문 전체 기준 정확도로 합격(90%) 판정 */
function ExamResult(props: {
  res: AlignResult
  total: number
  elapsed: number
  readMs: number
  run: ExamRun
  /** 시간이 다 돼 저절로 제출됐다 — 버튼을 잠깐 잠근다 */
  auto: boolean
  timeUp: boolean
  /** 기록을 저장하지 못했다 */
  recFailed: boolean
  onRestart(): void
  onExit(): void
  onReview(): void
}) {
  const { res, total, elapsed, run } = props
  const v = examVerdict(res, total)
  const { armed, panelRef } = useArmed(props.auto)
  // 초 단위로 내림한 뒤 나눈다 — 낭독 + 수정이 걸린 시간과 1초 어긋나 보이지 않게
  const totalS = Math.floor(elapsed / 1000)
  const readS = Math.min(totalS, Math.floor(props.readMs / 1000))
  return (
    <div className={s.resultBack} role="dialog" aria-modal="true" aria-label="모의고사 결과">
      <div ref={panelRef} tabIndex={-1} className={s.result}>
        <div className={`${s.resultTitle} ${v.pass ? s.pass : s.fail}`}>
          {v.pass ? '합격' : '불합격'}
          {props.timeUp && <span className={s.resultSub}> · 시간이 다 되어 제출했습니다</span>}
        </div>
        <div className={s.resultGrid}>
          <div className={s.big}>
            <div className={`${s.bigNum} ${v.pass ? '' : s.fail} num`}>{fmtAcc(v.acc)}%</div>
            <div className={s.bigLabel}>정확도 (합격선 {PASS_ACC * 100}%)</div>
          </div>
          <div className={s.big}>
            <div className={`${s.bigNum} num`}>{run.tasu}</div>
            <div className={s.bigLabel}>낭독 속도 (자/분)</div>
          </div>
        </div>
        <dl className={s.detail}>
          <dt>원문</dt>
          <dd className="num">{total}자</dd>
          <dt>친 곳까지</dt>
          <dd className="num">{res.end}자</dd>
          <dt>오자 · 탈자 · 첨가</dt>
          <dd className="num">
            {res.sub} · {res.miss} · {res.ins}
          </dd>
          {v.left > 0 && (
            <>
              <dt>못 친 뒷부분</dt>
              <dd className="num">{v.left}자 (탈자로 계산)</dd>
            </>
          )}
          <dt>걸린 시간</dt>
          <dd className="num">
            {fmtTime(totalS * 1000)} (낭독 {fmtTime(readS * 1000)} · 수정 {fmtTime((totalS - readS) * 1000)})
          </dd>
        </dl>
        {res.capped && (
          <p className={s.capNote}>
            입력이 너무 많아 상한을 넘은 뒷부분은 채점하지 못했습니다 — 그 앞까지만 반영한 결과입니다{isRecorded(run) && ' (기록에는 남기지 않습니다)'}.
          </p>
        )}
        {props.recFailed && <p className={s.capNote}>이 결과를 기록에 저장하지 못했습니다 — 브라우저 저장소가 막혀 있거나 가득 찼습니다.</p>}
        {!isRecorded(run) && (
          <p className={s.note}>
            {run.reveal === 'all' ? '원문을 보며 친 연습' : `맛보기 분량(${run.minutes}분)`}이라 기록에는 남기지 않습니다 — 기록은 5분 분량을
            시험처럼 봤을 때만 남습니다.
          </p>
        )}
        <p className={s.note}>
          정확도 = (원문 글자수 − 오자 − 탈자 − 첨가) ÷ 원문 글자수 · 띄어쓰기·문장부호 제외 · 못 친 뒷부분은 탈자
        </p>
        <div className={s.resultBtns}>
          <button disabled={!armed} onClick={props.onReview}>
            틀린 곳 보기
          </button>
          <button className="primary" disabled={!armed} onClick={props.onRestart}>
            같은 글 다시
          </button>
          <button disabled={!armed} onClick={props.onExit}>
            다른 글 고르기
          </button>
        </div>
      </div>
    </div>
  )
}

function ResultPanel(props: {
  res: AlignResult
  total: number
  /** 종료 시점의 목표 페이스 위치 — 조기 종료 시 '불러줬는데 못 친' 분량의 기준 */
  pace: number
  elapsed: number
  tasu: number
  auto: boolean
  /** 흐르기 모드였을 때만 '페이스 기준' 줄 — 전부 보기에선 불러준 분량이란 게 없다 */
  showPace: boolean
  punct: boolean
  /** 입력 상한에 걸려 뒷부분을 채점하지 못했다 */
  capped: boolean
  /** 섞기를 켰나 — 다시 하기 버튼 문구 */
  shuffle: boolean
  onRestart(): void
  onExit(): void
}) {
  const { res, total, elapsed, tasu } = props
  const minutes = elapsed / 60000
  const myTasu = tasuOf(res.typed, minutes)
  const done = res.end >= total
  const accReached = examAccuracy(res, res.end)
  // 조기 종료: 시험처럼 '불러준(페이스) 곳까지' 중 못 친 글자를 탈자로 본다. 아직 안 불러준 뒷부분은 감점 아님
  const dictated = Math.max(res.end, Math.min(total, props.pace))
  const left = dictated - res.end
  const accDictated = examAccuracy({ sub: res.sub, miss: res.miss + left, ins: res.ins }, dictated)
  const { armed, panelRef } = useArmed(props.auto)

  return (
    <div className={s.resultBack} role="dialog" aria-modal="true" aria-label="연습 결과">
      <div ref={panelRef} tabIndex={-1} className={s.result}>
        <div className={s.resultTitle}>{done ? '완주!' : '연습 결과'}</div>
        <div className={s.resultGrid}>
          <div className={s.big}>
            {/* 채점된 글자가 없으면 — (머리글과 같게: 0자를 두고 100% 라고 하지 않는다) */}
            <div className={`${s.bigNum} num`}>{res.end === 0 ? '—' : `${(accReached * 100).toFixed(1)}%`}</div>
            <div className={s.bigLabel}>정확도 (시험 기준{done ? '' : ' · 친 곳까지'})</div>
          </div>
          <div className={s.big}>
            <div className={`${s.bigNum} num`}>{myTasu}</div>
            <div className={s.bigLabel}>자수 (목표 {tasu})</div>
          </div>
        </div>
        <dl className={s.detail}>
          <dt>원문</dt>
          <dd className="num">{total}자</dd>
          <dt>친 곳까지</dt>
          <dd className="num">{res.end}자</dd>
          <dt>오자 · 탈자 · 첨가</dt>
          <dd className="num">
            {res.sub} · {res.miss} · {res.ins}
          </dd>
          {!done && props.showPace && dictated > 0 && (
            <>
              <dt>페이스 기준</dt>
              <dd className="num">
                {dictated}자 중 못 친 {left}자 → {(accDictated * 100).toFixed(1)}%
              </dd>
            </>
          )}
          <dt>걸린 시간</dt>
          <dd className="num">{fmtTime(elapsed)}</dd>
        </dl>
        {props.capped && <p className={s.capNote}>입력이 너무 많아 상한을 넘은 뒷부분은 채점하지 못했습니다 — 그 앞까지만 반영한 결과입니다.</p>}
        <p className={s.note}>
          정확도 = (글자수 − 오자 − 탈자 − 첨가) ÷ 글자수 · 띄어쓰기 제외{props.punct ? ' · 부호 포함' : ' · 문장부호 제외'} ·
          자수 = 분당 음절
        </p>
        <div className={s.resultBtns}>
          <button className="primary" disabled={!armed} onClick={props.onRestart}>
            {props.shuffle ? '다시 하기 (새로 섞기)' : '다시 하기'}
          </button>
          <button disabled={!armed} onClick={props.onExit}>
            가이드로
          </button>
        </div>
      </div>
    </div>
  )
}
