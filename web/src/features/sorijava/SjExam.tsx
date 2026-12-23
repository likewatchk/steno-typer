/**
 * 소리자바 모의고사 — 역대 대통령 연설문(취임사 · 광복절 경축사 · 3·1절 기념사)에서 하나를 골라 시험 분량만큼 받아친다.
 * 지문 본문은 시작할 때 그 글 하나만 내려받는다. 시험 화면은 따라치기(SjPractice)를 모의고사 방식으로 쓴다.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../../app/store.ts'
import {
  EXAM_GRADES,
  EXAM_KINDS,
  EXAM_MINUTES,
  EXAM_TASU_MIN,
  FIX_RATIO,
  FULL_MINUTES,
  KIND_LABEL,
  PASS_ACC,
  clampExamTasu,
  cutExam,
  examFits,
  examTitle,
  fmtAcc,
  isRecorded,
  loadExamLog,
  loadExamPrefs,
  saveExamPrefs,
  type ExamKind,
  type ExamMeta,
  type ExamPrefs,
} from './exam.ts'
import { EXAMS, loadExam } from './exams/index.ts'
import { DEFAULT_SJ, TASU_MAX } from './sjPrefs.ts'
import g from './SoriJava.module.css'
import s from './SjExam.module.css'

/** 최근 연설부터 — 둘로 나눈 연설은 앞부분 먼저 */
const LIST: readonly ExamMeta[] = [...EXAMS].sort((a, b) => (a.date === b.date ? a.part - b.part : a.date < b.date ? 1 : -1))
const COUNT: Record<ExamKind, number> = { inaug: 0, lib: 0, m1: 0 }
for (const e of EXAMS) COUNT[e.kind]++

/** 시험을 시작할 때의 목록 스크롤 위치 — 돌아오면 고르던 자리로 */
let returnScrollY = 0

function rowTitle(e: ExamMeta): string {
  return `${e.pres} ${KIND_LABEL[e.kind]}${e.parts > 1 ? ` (${e.part}/${e.parts})` : ''}`
}

export default function SjExam() {
  const { go } = useApp.getState()
  const [prefs, setPrefs] = useState<ExamPrefs>(loadExamPrefs)
  const [tasuText, setTasuText] = useState(String(prefs.tasu))
  const [log] = useState(loadExamLog)
  const [loading, setLoading] = useState(false)
  const [err, setErr] = useState('')
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // 시험에서 돌아오면 고르던 자리로, 가이드에서 넘어왔으면(가이드를 보던 스크롤이 남아 있다) 맨 위로
  useLayoutEffect(() => {
    const y = returnScrollY
    if (y > 0 || window.scrollY > 0) window.scrollTo(0, y)
    // 돌아갈 자리는 한 번만 쓴다 — 다음 틱에 지운다 (개발 모드의 effect 두 번 실행에도 같은 자리로 가게)
    const id = window.setTimeout(() => {
      returnScrollY = 0
    }, 0)
    return () => window.clearTimeout(id)
  }, [])

  const shown = useMemo(() => (prefs.kind === 'all' ? LIST : LIST.filter((e) => e.kind === prefs.kind)), [prefs.kind])
  // 고른 글이 지금 종류에 없으면 목록 첫 글 — 목록에 안 보이는 글로 시작하지 않게 (종류를 되돌리면 고른 글도 돌아온다)
  const sel = shown.find((e) => e.id === prefs.sel) ?? shown[0] ?? LIST[0]
  const listRef = useRef<HTMLOListElement>(null)
  /** 아무거나 고른 글이 목록에서 보이게 */
  const showSel = useRef(false)
  useEffect(() => {
    if (!showSel.current) return
    showSel.current = false
    // 한 줄로 쌓인 좁은 화면에선 설정 칸(고른 글 이름)이 위에 있다 — 목록까지 끌어내리지 않는다
    if (!window.matchMedia?.('(min-width: 861px)').matches) return
    listRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest' })
  }, [sel.id])

  /** 숫자 칸에 친 자수 — 비었거나 숫자가 아니면 null */
  function typedTasu(): number | null {
    if (tasuText.trim() === '') return null
    const n = Number(tasuText)
    return Number.isFinite(n) ? clampExamTasu(n) : null
  }
  // 숫자 칸은 확정(Enter·포커스 이동) 없이 시작해도 친 값대로
  const tasu = typedTasu() ?? prefs.tasu
  const target = tasu * prefs.minutes
  const fits = (e: ExamMeta) => examFits(e.n, tasu, prefs.minutes)
  const run = { minutes: prefs.minutes, reveal: prefs.reveal }
  const rec = log[sel.id]
  // 목록에 있는 글의 기록만 센다 (지문이 빠지거나 이름이 바뀌어 남은 옛 기록은 빼고)
  const seen = EXAMS.filter((e) => log[e.id])
  const tried = seen.length
  const passed = seen.filter((e) => log[e.id].pass > 0).length

  function patch(p: Partial<ExamPrefs>) {
    // 지문을 받는 중엔 설정을 바꾸지 않는다 — 받고 나면 누른 때의 설정으로 시작한다
    if (loading) return
    setErr('')
    setPrefs((old) => {
      const next = { ...old, ...p }
      saveExamPrefs(next)
      return next
    })
    if (p.tasu !== undefined) setTasuText(String(p.tasu))
  }
  function commitTasu() {
    const n = typedTasu()
    if (n === null) setTasuText(String(prefs.tasu))
    else patch({ tasu: n })
  }

  async function start(e: ExamMeta = sel) {
    if (loading || !fits(e)) return
    setLoading(true)
    setErr('')
    const next = { ...prefs, tasu, sel: e.id }
    saveExamPrefs(next)
    try {
      const sents = cutExam(await loadExam(e.id), target)
      if (!alive.current) return
      returnScrollY = window.scrollY
      go({
        name: 'sjPractice',
        // 단계·범위는 쓰지 않는다 — 자수와 글 나타나기만
        config: { ...DEFAULT_SJ, tasu, reveal: prefs.reveal },
        exam: { id: e.id, title: examTitle(e), sents, tasu, minutes: prefs.minutes, reveal: prefs.reveal },
      })
    } catch {
      if (!alive.current) return
      setLoading(false)
      setErr('지문을 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요. 계속 안 되면 새로고침해 주세요.')
    }
  }

  /** 아무거나 고를 수 있는 다른 글 */
  const others = shown.filter((e) => fits(e) && e.id !== sel.id)
  function pickRandom() {
    if (loading || others.length === 0) return
    showSel.current = true
    patch({ sel: others[Math.floor(Math.random() * others.length)].id })
  }

  return (
    <div className={g.page}>
      <section className={g.hero}>
        <span className={g.eyebrow}>소리자바 속기 · 모의고사</span>
        <h1 className={g.title}>대통령 연설문 받아치기</h1>
        <p className={g.lead}>
          역대 대통령의 취임사 · 광복절 경축사 · 3·1절 기념사 {EXAMS.length}편을 속기 시험(연설체)처럼 받아칩니다. 소리 대신 글이
          낭독 속도로 나타나고, 낭독이 끝나면 원문을 가린 채 고친 뒤 제출합니다. 원문 전체에서 {PASS_ACC * 100}% 이상 맞으면 합격입니다.
        </p>
      </section>

      <div className={s.grid}>
        <section className={s.listArea} aria-label="지문 고르기">
          <div className={s.filter}>
            <div className={g.chips} role="group" aria-label="연설 종류">
              <button className={`${g.chip} ${prefs.kind === 'all' ? g.chipOn : ''}`} aria-pressed={prefs.kind === 'all'} onClick={() => patch({ kind: 'all' })}>
                전체 {EXAMS.length}
              </button>
              {EXAM_KINDS.map((k) => (
                <button key={k} className={`${g.chip} ${prefs.kind === k ? g.chipOn : ''}`} aria-pressed={prefs.kind === k} onClick={() => patch({ kind: k })}>
                  {KIND_LABEL[k]} {COUNT[k]}
                </button>
              ))}
            </div>
            <span className={g.dim}>
              {tried > 0 ? `실전 기록 ${tried}편 · 합격 ${passed}편` : '실전(5분 · 시험처럼)으로 보면 기록이 남습니다'}
            </span>
          </div>
          <ol ref={listRef} className={g.steps}>
            {shown.map((e) => {
              const r = log[e.id]
              const ok = fits(e)
              return (
                <li key={e.id}>
                  <button
                    className={`${g.step} ${e.id === sel.id ? g.stepOn : ''} ${ok ? '' : s.short}`}
                    aria-pressed={e.id === sel.id}
                    onClick={() => patch({ sel: e.id })}
                    onDoubleClick={() => void start(e)}
                    // 이미 고른 글에서 Enter — 바로 시작 (다른 글에서는 고르기만)
                    onKeyDown={(ev) => {
                      if (ev.key !== 'Enter' || ev.repeat || e.id !== sel.id) return
                      ev.preventDefault()
                      void start(e)
                    }}
                  >
                    <span className={`${s.year} num`}>{e.date.slice(0, 4)}</span>
                    <span className={g.stepBody}>
                      <span className={g.stepTitle}>{rowTitle(e)}</span>
                      <span className={g.stepDesc}>
                        {e.date} · {e.n.toLocaleString()}자
                      </span>
                    </span>
                    {!ok ? (
                      <span className={g.stepCount}>분량 부족</span>
                    ) : r ? (
                      <span className={r.pass > 0 ? s.passBadge : s.badge}>{r.pass > 0 ? `합격 ${r.pass}자` : `최고 ${fmtAcc(r.acc)}%`}</span>
                    ) : null}
                  </button>
                </li>
              )
            })}
          </ol>
          <p className={`${g.dim} ${s.source}`}>
            지문 출처: 행정안전부 대통령기록관 연설기록 (1960~2024년) · 대한민국 정책브리핑 연설문 (2025년~). 받아치기에 맞게
            한자·옛 표기·띄어쓰기와 옮겨 적으며 생긴 오탈자를 다듬었고, 긴 연설은 둘로 나눴습니다. 낱말과 말투는 연설 그대로입니다.
          </p>
        </section>

        <section className={g.panel} aria-label="시험 설정">
          <div className={g.panelTop}>
            <div className={g.panelHead}>
              <span className={`${g.panelTitle} ${s.selTitle}`}>{examTitle(sel)}</span>
            </div>
            {/* 좁은 화면에선 시작 버튼이 화면 아래에 떠 있다 — 못 시작한 까닭도 버튼과 함께 떠 있게 한 묶음으로 */}
            <div className={s.startBox}>
              <button className={`primary ${g.start}`} disabled={loading || !fits(sel)} onClick={() => void start()}>
                {loading ? '지문을 불러오는 중…' : `${prefs.minutes === FULL_MINUTES ? '모의고사' : `${prefs.minutes}분 맛보기`} 시작`}
              </button>
              {err && (
                <p className={s.err} role="alert">
                  {err}
                </p>
              )}
              {!fits(sel) && (
                <p className={s.err} role="status">
                  이 글({sel.n.toLocaleString()}자)은 {target.toLocaleString()}자 분량에 모자랍니다 — 다른 글을 고르거나 자수·분량을 낮추세요.
                </p>
              )}
            </div>
          </div>
          <div className={g.panelBody}>
            <div className={g.group}>
              <span className={g.label}>
                낭독 속도 <b className="num">{tasu}</b>자 <span className={g.dim}>· 분당 음절</span>
              </span>
              <div className={s.tasuRow}>
                <div className={g.seg} role="group" aria-label="급수">
                  {EXAM_GRADES.map((gr) => (
                    <button key={gr.tasu} className={tasu === gr.tasu ? g.segOn : ''} aria-pressed={tasu === gr.tasu} onClick={() => patch({ tasu: gr.tasu })}>
                      {gr.label} {gr.tasu}
                    </button>
                  ))}
                </div>
                <input
                  className={g.tasuNum}
                  type="number"
                  inputMode="numeric"
                  min={EXAM_TASU_MIN}
                  max={TASU_MAX}
                  value={tasuText}
                  aria-label="낭독 속도 직접 입력"
                  onChange={(e) => setTasuText(e.target.value)}
                  onBlur={commitTasu}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitTasu()
                  }}
                />
              </div>
            </div>

            <div className={g.group}>
              <span className={g.label}>분량</span>
              <div className={g.seg} role="group" aria-label="분량">
                {EXAM_MINUTES.map((mm) => (
                  <button key={mm} className={prefs.minutes === mm ? g.segOn : ''} aria-pressed={prefs.minutes === mm} onClick={() => patch({ minutes: mm })}>
                    {mm === FULL_MINUTES ? `${mm}분 · 실전` : `${mm}분`}
                  </button>
                ))}
              </div>
              <span className={g.dim}>
                낭독 {prefs.minutes}분 ≈ {target.toLocaleString()}자 (문장 끝에서 끊습니다) + 수정 {prefs.minutes * FIX_RATIO}분
              </span>
            </div>

            <div className={g.group}>
              <span className={g.label}>글 나타나기</span>
              <div className={g.seg} role="group" aria-label="글 나타나기">
                <button className={prefs.reveal === 'flow' ? g.segOn : ''} aria-pressed={prefs.reveal === 'flow'} onClick={() => patch({ reveal: 'flow' })}>
                  시험처럼
                </button>
                <button className={prefs.reveal === 'all' ? g.segOn : ''} aria-pressed={prefs.reveal === 'all'} onClick={() => patch({ reveal: 'all' })}>
                  보고 치기
                </button>
              </div>
              <span className={g.dim}>
                {prefs.reveal === 'flow'
                  ? '글이 낭독 속도로 나타나고, 낭독이 끝나면 원문과 실시간 채점을 가립니다 — 불러 준 말은 다시 들을 수 없으니 친 글만 보고 고칩니다.'
                  : '원문이 처음부터 끝까지 보이는 연습입니다. 기록에는 남지 않습니다.'}
              </span>
            </div>

            <div className={g.group}>
              <span className={g.label}>이 글의 기록</span>
              <span className={g.dim}>
                {rec
                  ? `${rec.tries}번 봄 · 최고 ${fmtAcc(rec.acc)}% (${rec.tasu}자)${rec.pass > 0 ? ` · 합격한 가장 빠른 속도 ${rec.pass}자` : ' · 아직 합격 없음'}`
                  : '아직 본 적 없습니다'}
                {!isRecorded(run) && ' · 지금 설정(맛보기·보고 치기)은 기록에 남지 않습니다'}
              </span>
              <button className={s.random} disabled={loading || others.length === 0} onClick={pickRandom}>
                다른 글 아무거나 고르기
              </button>
            </div>

            <ul className={g.tips}>
              <li>실제 시험(연설체)은 5분 낭독 — 3급 1,350자 · 2급 1,500자 · 1급 1,650자 — 을 받아친 뒤 10분 동안 고칩니다.</li>
              <li>띄어쓰기와 문장부호는 채점하지 않습니다. 끝까지 못 친 뒷부분은 탈자로 셉니다.</li>
              <li>다 쳤으면 「제출」을 누르고 한 번 더 확인합니다 (Esc 두 번도 같습니다). 시간이 다 되면 저절로 제출됩니다.</li>
            </ul>
          </div>
        </section>
      </div>
    </div>
  )
}
