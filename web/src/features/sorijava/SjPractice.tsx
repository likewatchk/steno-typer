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
 */
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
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
  normalizeTyped,
  type AlignResult,
  type ScoreOpts,
} from './liveAlign.ts'
import { loadSj, saveSj, type SjConfig } from './sjPrefs.ts'
import s from './SjPractice.module.css'

/** 결과 패널이 뜬 직후 버튼 무시 시간 — 자동 완주 순간 치던 띄어쓰기·엔터가 버튼을 누르지 않게 */
const RESULT_GUARD_MS = 700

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

function makeSession(cfg: SjConfig): Session {
  const stage = BASIC_STAGES.find((st) => st.no === cfg.stage)
  const part = effectivePart(cfg.stage, cfg.part)
  const items = buildSessionItems({
    stage: cfg.stage,
    part,
    cumulative: cfg.cumulative,
    shuffle: cfg.shuffle,
    targetSyllables: targetSyllablesFor(cfg.tasu, cfg.minutes),
    pick: cfg.pick,
    from: cfg.from,
  })
  const opts: ScoreOpts = scoreOptsFor(part, cfg.stage)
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

/** 자수 표시 — 너무 짧은 시간(붙여넣기 등)엔 0 */
function tasuOf(count: number, minutes: number): number {
  return minutes > 0.02 ? Math.round(count / minutes) : 0
}

export default function SjPractice({ config }: { config: SjConfig }) {
  const [cfg, setCfg] = useState(config)
  const [round, setRound] = useState(0)
  /** 키보드로 시작 주제를 옮겼으면 새 본문에서도 진행바에 포커스 — 연달아 ←/→ 로 옮길 수 있게 */
  const [focusBar, setFocusBar] = useState(false)
  // 다시 하기 = 새로 섞은 본문으로 통째 리마운트. 시작 주제 바꾸기도 같은 식으로 — 고른 묶음은 기억한다
  return (
    <Run
      key={round}
      config={cfg}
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

type Ended = { at: number; auto: boolean }

function Run({
  config,
  focusBar,
  onRestart,
  onJump,
}: {
  config: SjConfig
  focusBar: boolean
  onRestart: () => void
  onJump: (from: number, byKey: boolean) => void
}) {
  const { go } = useApp.getState()
  const inputFontPx = useApp((st) => st.settings.inputFontPx)
  // 세션 본문은 state 로 한 번만 만든다 (섞기 결과와 채점기의 원문이 항상 같은 것을 가리키게)
  const [sess] = useState(() => makeSession(config))
  const [aligner] = useState(() => new LiveAligner(sess.norm))
  const m = sess.norm.length
  const stage = BASIC_STAGES.find((st) => st.no === config.stage)!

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
    if (!pendingRef.current) {
      pendingRef.current = true
      requestAnimationFrame(recompute)
    }
  }

  /**
   * @param at 끝낸 시각 — 조합 중 끝 음절 완주는 그 음절이 들어온 때
   * @param rescore 아직 점수에 안 들어간 마지막 입력(조합 중 음절)까지 채점 — 그만하기·Esc, 조합 중 끝 음절 완주
   */
  function finish(auto: boolean, at = performance.now(), rescore = !auto) {
    if (endedRef.current) return
    cancelSettle()
    const out = rescore ? score(true) : null
    // 끝까지 다 치고 (안내를 읽다가) 그만하기를 누른 경우 — 걸린 시간은 마지막 입력까지만 (자수가 깎이지 않게).
    // 끝 부호·끝 글자 받침만 남긴 안내('이대로 끝내려면 그만하기')를 보고 누른 것도 같다
    const atEnd = m > 0 && ((out !== null && out.r.end >= m) || endBlockRef.current !== null)
    if (!auto && atEnd && lastInputRef.current > 0) at = Math.min(at, lastInputRef.current)
    endedRef.current = true
    escGuardRef.current = performance.now() + RESULT_GUARD_MS
    setJumpAsk(null)
    setEnded({ at, auto })
  }

  // 조합 확정 뒤에 input 이 안 올 수 있다 — compositionend 에서도 다시 채점
  useEffect(() => {
    const el = inputRef.current?.el()
    if (!el) return
    if (!focusBar) el.focus() // 키보드로 시작 주제를 옮긴 뒤면 진행바가 포커스를 가진다 (GroupBar)
    const onEnd = () => onDirty()
    el.addEventListener('compositionend', onEnd)
    return () => el.removeEventListener('compositionend', onEnd)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ---- 시계 (시작 후 ~ 끝까지) ----
  useEffect(() => {
    if (startedAt === null || ended !== null) return
    const id = window.setInterval(() => setNow(performance.now()), 100)
    return () => window.clearInterval(id)
  }, [startedAt, ended])

  // Esc = 그만하고 결과 보기 (IME 조합 취소용 Esc 는 무시)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 누른 채 있어 되풀이되는 Esc 도 무시 — 그만하기 Esc 가 결과 창까지 닫아 버리지 않게
      if (e.key !== 'Escape' || e.repeat || e.isComposing || e.keyCode === 229) return
      // 시작 주제 확인을 묻는 중이면 Esc 는 그 질문만 닫는다
      if (jumpAskRef.current !== null && !endedRef.current) {
        setJumpAsk(null)
        inputRef.current?.focus()
        return
      }
      if (endedRef.current) {
        if (performance.now() >= escGuardRef.current) go({ name: 'home' })
      } else if (startedRef.current !== null) finish(false)
      else go({ name: 'home' })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const elapsed = startedAt === null ? 0 : (ended?.at ?? now) - startedAt
  const minutes = elapsed / 60000
  const pace = startedAt === null ? 0 : Math.min(m, Math.floor(minutes * config.tasu))
  const myTasu = tasuOf(res.typed, minutes)
  const liveAcc = examAccuracy(res, res.end)
  // 위치(커서·진행·페이스 차·공개 범위)는 조합 중 음절까지 반영한 화면용 결과로
  const viewEnd = view.res.end
  const gap = viewEnd - pace

  // 흐르기: 페이스(또는 내 위치) 낱말 + 다음 낱말까지만 보인다
  const revealWord =
    config.reveal === 'all' || ended !== null
      ? Number.MAX_SAFE_INTEGER
      : (m === 0 ? 0 : sess.wordOfNorm[Math.min(Math.max(pace, viewEnd), m - 1)]) + 1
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

  const title = isReviewStage(stage)
    ? `${config.stage}단계 ${stage.title} · ${pickLabel(config.pick)}`
    : stage.sentencesOnly
      ? `${config.stage}단계 ${stage.title}`
      : `${config.stage}단계 ${stage.title} · ${partLabel(config.stage, config.part)}${config.cumulative && prevStagesFor(config.stage).length > 0 ? ' · 누적' : ''}`
  const running = startedAt !== null && ended === null
  // 끝까지 왔는데 자동 완주가 안 되는 까닭 — 끝에 더 쳤거나, 끝 글자가 틀렸다 (조합 중이라 아직 모르는 글자는 빼고)
  const vr = view.res
  // 부호까지 채점하는 범위에서 끝 부호만 남기고 멈췄을 때도 (잠깐 멈춘 뒤에만 — 치는 흐름 중엔 안 띄운다)
  const lastCh = sess.norm[m - 1] ?? ''
  const idle = now - lastInputAt >= END_IDLE_MS
  const endBlock = !running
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

  return (
    <div className={s.page}>
      <header className={s.header}>
        <button className="ghost" onClick={() => go({ name: 'home' })}>
          ← 가이드
        </button>
        <span className={s.title}>{title}</span>
        <div className={s.stats} aria-live="off">
          <span className={s.stat}>
            목표 <b className="num">{config.tasu}</b>자
          </span>
          <span className={s.stat}>
            내 자수 <b className="num">{myTasu}</b>
          </span>
          <span className={s.stat}>
            정확도 <b className="num">{res.end > 0 ? (liveAcc * 100).toFixed(1) : '—'}</b>%
          </span>
          <span className={`${s.stat} num`}>{fmtTime(elapsed)}</span>
          {running && (
            <span className={`${s.gap} ${gap >= 0 ? s.ahead : s.behind}`}>
              {gap >= 0 ? `페이스 +${gap}` : `페이스 ${gap}`}
            </span>
          )}
        </div>
        {ended === null && (
          <button onClick={() => (startedRef.current === null ? go({ name: 'home' }) : finish(false))}>그만하기</button>
        )}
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
          <div className={s.progressMine} style={{ width: `${m ? (viewEnd / m) * 100 : 0}%` }} />
          {startedAt !== null && <div className={s.progressPace} style={{ left: `${m ? (pace / m) * 100 : 0}%` }} />}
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

      <div ref={boxRef} className={s.target} data-testid="sj-target">
        <TargetText
          chars={sess.chars}
          normOf={sess.normOf}
          wordOfChar={sess.wordOfChar}
          res={view.res}
          compAt={view.compAt}
          compCls={view.compCls}
          curChar={ended === null ? curChar : -1}
          paceChar={paceChar}
          revealWord={revealWord}
        />
      </div>

      <div className={s.hintBar}>
        {startedAt === null ? (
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
          </span>
        )}
      </div>

      {res.capped && ended === null && (
        <div className={s.capBanner} role="alert">
          입력이 너무 많아 더 친 글자는 채점하지 못합니다 — 그만하기(Esc)를 눌러 결과를 보세요
        </div>
      )}

      {endBlock && !res.capped && (
        <div className={s.endBanner} role="status">
          끝까지 쳤습니다 — {endHow} 바로 끝납니다 · 이대로 끝내려면 그만하기(Esc)
        </div>
      )}

      <div className={s.inputWrap}>
        <StenoInput
          ref={inputRef}
          className={s.input}
          style={{ fontSize: inputFontPx }}
          placeholder="여기에 따라 치세요"
          onDirty={onDirty}
          onBlurred={() => endedRef.current || setFocusLost(true)}
          onFocused={() => setFocusLost(false)}
        />
        {focusLost && ended === null && (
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

      {ended !== null && (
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
  paceChar: number
  revealWord: number
}) {
  const { res } = p
  const status = res.status
  const cursorAt = p.curChar < 0 ? p.chars.length : p.curChar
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
  // 자동 완주 직후엔 버튼을 잠깐 잠근다 — 치던 띄어쓰기(ㄴㄹ)·엔터가 '다시 하기'를 누르지 않게
  const [armed, setArmed] = useState(!props.auto)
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

  return (
    <div className={s.resultBack} role="dialog" aria-modal="true" aria-label="연습 결과">
      <div ref={panelRef} tabIndex={-1} className={s.result}>
        <div className={s.resultTitle}>{done ? '완주!' : '연습 결과'}</div>
        <div className={s.resultGrid}>
          <div className={s.big}>
            <div className={`${s.bigNum} num`}>{(accReached * 100).toFixed(1)}%</div>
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
          {!done && props.showPace && (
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
