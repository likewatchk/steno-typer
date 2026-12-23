/**
 * 소리자바 연습 가이드 — 기본자리연습 1~11단계 (11단계 = 기본약어 총정리) + 응용약어연습 1·2 (12~32단계) + 속도향상 단문연습 (33단계).
 * 단계 고르기 → 범위·누적·섞기·자수·분량 설정 → 따라치기(SjPractice).
 * 11단계는 범위·누적 대신 약어 고르기 (전체 · 교재 단계 묶음 · 약어 하나).
 * 11단계만 시작 주제(from) — 연습 화면 진행바로 고른 교재 단계 묶음부터.
 * 12단계~는 약어·타법 목록(누르면 그 타법 글쇠가 바로 아래와 키보드 그림에) — 본문은 단계 전체를 늘 섞어서.
 * 시작 버튼은 설정 칸 맨 위에 고정 (설정 칸이 길어도 스크롤 없이 바로 시작), 좁은 창에서는 화면 아래에 떠 있다.
 * 키보드 그림은 단계 목록 위(왼쪽 열) — 설정 칸이 그만큼 위로 올라와 낮은 화면에서도 시작 버튼이 첫 화면에 든다.
 */
import { useLayoutEffect, useMemo, useState } from 'react'
import { useApp } from '../../app/store.ts'
import { ABBR_DRILLS, DRILL_GROUPS, PICK_ALL, drillsFor, pickKeys, pickOfStage } from './abbrReview.ts'
import {
  BASIC_STAGES,
  FIRST_APPLIED,
  MIN_SYLLABLES,
  STAGE_BOOKS,
  buildSessionItems,
  effectivePart,
  isAlwaysShuffled,
  isGroupedStage,
  isReviewStage,
  partLabel,
  prevStagesFor,
  scoreOptsFor,
  stageGroups,
  stageItems,
  syllableCount,
  targetSyllablesFor,
  type CoursePart,
  type KeyRef,
} from './basicCourses.ts'
import { MINUTES_CHOICES, TASU_MAX, TASU_MIN, clampTasu, loadSj, saveSj, type SjConfig } from './sjPrefs.ts'
import s from './SoriJava.module.css'

/** 교재 그림 그대로의 소리자바 글쇠 배치 */
const LEFT = [
  ['ㅊ', 'ㅌ', 'ㅋ', 'ㅂ', 'ㅍ'],
  ['ㅅ', 'ㄷ', 'ㅈ', 'ㄱ', '㉿'],
  ['ㅁ', 'ㄹ', 'ㄴ', 'ㅎ', 'ㅢ'],
]
const RIGHT = [
  ['ㄲ', 'ㅎ', 'ㅌ', 'ㅊ', 'ㅍ'],
  ['ㄱ', 'ㄴ', 'ㄹ', 'ㅅ', 'ㅂ'],
  ['ㅆ', 'ㅇ', 'ㅁ', 'ㄷ', 'ㅈ'],
]
const THUMB_L = ['ㅗ', 'ㅏ', 'ㅜ']
const THUMB_R = ['ㅡ', 'ㅓ', 'ㅣ']

/** @param mini 설정 칸 안에 펼치는 작은 그림 — 글쇠만 (손 이름·설명 없이) */
function SjKeyboard({ keys, caption, mini, label }: { keys: KeyRef[]; caption?: string; mini?: boolean; label?: string }) {
  const on = new Set(keys.map((k) => `${k.side}:${k.key}`))
  const key = (side: KeyRef['side'], k: string) => (
    <span key={`${side}${k}`} className={`${s.key} ${on.has(`${side}:${k}`) ? s.keyOn : ''}`}>
      {k}
    </span>
  )
  return (
    <figure className={`${s.kbd} ${mini ? s.kbdMini : s.kbdMain}`} aria-label={label ?? '소리자바 기본자리 글쇠 배치'}>
      <div className={s.hands}>
        <div className={s.hand}>
          <div className={s.handLabel}>왼손 · 초성</div>
          {LEFT.map((row, i) => (
            <div key={i} className={s.keyRow}>
              {row.map((k) => key('L', k))}
            </div>
          ))}
        </div>
        <div className={s.hand}>
          <div className={s.handLabel}>오른손 · 종성(받침)</div>
          {RIGHT.map((row, i) => (
            <div key={i} className={s.keyRow}>
              {row.map((k) => key('R', k))}
            </div>
          ))}
        </div>
      </div>
      <div className={s.thumbs}>
        <span className={s.handLabel}>왼엄지</span>
        {THUMB_L.map((k) => key('T', k))}
        <span className={s.thumbGap} />
        {THUMB_R.map((k) => key('T', k))}
        <span className={s.handLabel}>오른엄지</span>
      </div>
      {caption && <figcaption className={s.caption}>{caption}</figcaption>}
    </figure>
  )
}

const TASU_PRESETS = [30, 60, 100, 150, 200, 250, 300, 330, 400]
const PARTS: CoursePart[] = ['words', 'abbr', 'sentences', 'mix']

/** 연습을 시작할 때의 가이드 스크롤 위치 — 돌아오면 고르던 단계 자리로 (다음 단계를 고르려고 다시 내리지 않게) */
let returnScrollY = 0

export default function SoriJava() {
  const { go, setTrack } = useApp.getState()
  const [cfg, setCfg] = useState<SjConfig>(loadSj)
  const [tasuText, setTasuText] = useState(String(cfg.tasu))
  /** 응용약어 목록에서 누른 약어 — 키보드에 그 타법만 강조 (연습 본문과는 상관없음) */
  const [keySecId, setKeySecId] = useState<string | null>(null)
  const stage = BASIC_STAGES.find((st) => st.no === cfg.stage)!

  useLayoutEffect(() => {
    if (returnScrollY > 0) window.scrollTo(0, returnScrollY)
    returnScrollY = 0
  }, [])

  /** 숫자 칸에 친 자수 — 비었거나 숫자가 아니면 null */
  function typedTasu(): number | null {
    if (tasuText.trim() === '') return null
    const n = Number(tasuText)
    return Number.isFinite(n) ? clampTasu(n) : null
  }

  function patch(p: Partial<SjConfig>) {
    // 숫자 칸에 치고 확정(Enter·포커스 이동) 없이 다른 것을 눌러도 친 값을 쓴다 — 터치 기기는 버튼을 눌러도 입력 칸 포커스가 안 빠진다
    const typed = p.tasu === undefined ? typedTasu() : null
    const next = { ...cfg, ...(typed !== null ? { tasu: typed } : {}), ...p }
    // 시작 주제(11단계 진행바로 고른 묶음)는 그 단계·고르기에서만 뜻이 있다
    if ((p.stage !== undefined && p.stage !== cfg.stage) || (p.pick !== undefined && p.pick !== cfg.pick)) next.from = 0
    // 펼쳐 둔 약어 타법도 그 단계 것
    if (p.stage !== undefined && p.stage !== cfg.stage) setKeySecId(null)
    setCfg(next)
    saveSj(next)
    setTasuText(String(next.tasu))
  }

  /** 숫자 칸 확정 — 비워 두면 원래 값으로 되돌린다 */
  function commitTasu() {
    const n = typedTasu()
    if (n === null) setTasuText(String(cfg.tasu))
    else patch({ tasu: n })
  }

  const review = isReviewStage(stage)
  const grouped = isGroupedStage(stage)
  const part = effectivePart(cfg.stage, cfg.part)
  const scoreOpts = scoreOptsFor(part, cfg.stage)
  const target = targetSyllablesFor(cfg.tasu, cfg.minutes)
  // 11단계: 시작 주제(from)부터 끝까지 — 실제로 만들어 센다 (섞지 않고 — 렌더마다 숫자가 흔들리지 않게).
  // 분 단위는 묶음마다 최소 1항목이라 목표보다 늘 수 있다
  const fixedRand = () => 0.5
  const groupedAll = grouped ? buildSessionItems({ ...cfg, part, shuffle: false, targetSyllables: 'all', rand: fixedRand }) : []
  const own = grouped ? groupedAll : stageItems(stage, part, cfg.pick)
  const ownCount = own.length
  const prevStages = prevStagesFor(cfg.stage)
  const canCumulate = prevStages.length > 0
  // 누적으로 섞여 들어올 앞 단계 항목 — 수와 분량 (단계가 뒤로 갈수록 수천 항목이라 설정이 바뀔 때만 센다)
  const prev = useMemo(() => {
    let count = 0
    let syl = 0
    if (cfg.cumulative) {
      const opts = scoreOptsFor(part, cfg.stage)
      for (const st of prevStagesFor(cfg.stage)) {
        for (const it of stageItems(st, part)) {
          count++
          syl += syllableCount(it.t, opts)
        }
      }
    }
    return { count, syl }
  }, [cfg.stage, cfg.cumulative, part])
  const prevCount = prev.count
  // 한 바퀴에 앞 단계에서 뽑는 수 — 현재 단계 항목 수만큼 (앞 단계가 그보다 적으면 전부)
  const prevTake = Math.min(ownCount, prevCount)
  const ownSyl = own.reduce((n, it) => n + syllableCount(it.t, scoreOpts), 0)
  const picked = drillsFor(cfg.pick)
  const avgSyl = ownSyl / Math.max(1, ownCount)
  // 전부: 현재 단계 전부 + (누적이면) 앞 단계에서 뽑는 만큼 (앞 단계 평균 길이로 어림)
  const volume =
    target === 'all'
      ? Math.round(ownSyl + (prevCount > 0 ? (prevTake * prev.syl) / prevCount : 0))
      : grouped
        ? buildSessionItems({ ...cfg, part, shuffle: false, targetSyllables: target, rand: fixedRand }).reduce((n, it) => n + syllableCount(it.t, scoreOpts), 0)
        : target
  const estMin = volume / cfg.tasu
  // 11단계는 묶음마다 한 문장씩은 들어가 실제 분량(volume)이 따로 정해진다 — 최소 안내를 붙이면 숫자와 안 맞는다
  const floored = !grouped && cfg.minutes !== 'all' && cfg.tasu * cfg.minutes < MIN_SYLLABLES
  // 11단계 진행바로 고른 시작 주제 — 처음 묶음이 아니면 알려 주고 되돌릴 수 있게
  const groups = grouped ? stageGroups(stage, cfg.pick) : []
  const fromGroup = cfg.from > 0 && groups.length >= 2 && cfg.from !== groups[0].g ? groups.find((gr) => gr.g === cfg.from) : undefined
  const applied = !!stage.sections
  const speed = !!stage.sentencesOnly
  const alwaysShuffled = isAlwaysShuffled(stage)
  // 목록에서 누른 약어 (다른 단계로 옮기면 풀린다 — patch)
  const keySection = stage.sections?.find((sc) => sc.id === keySecId)
  const prevRange = prevStages.length === 0 ? '' : prevStages.length === 1 ? `${prevStages[0].no}` : `${prevStages[0].no}~${prevStages.at(-1)!.no}`
  const stepCount = (st: (typeof BASIC_STAGES)[number]) =>
    st.drills
      ? `${st.drills.reduce((n, d) => n + d.sentences.length, 0)}문장`
      : st.sentencesOnly
        ? `${st.sections!.reduce((n, sc) => n + sc.sentences.length, 0)}문장`
        : st.sections
        ? `${st.sections.reduce((n, sc) => n + sc.words.length, 0)}낱말`
        : `${st.bookWords.length + st.extra.length}낱말`
  const stepButton = (st: (typeof BASIC_STAGES)[number]) => (
    <li key={st.no}>
      <button
        className={`${s.step} ${st.no === cfg.stage ? s.stepOn : ''}`}
        aria-pressed={st.no === cfg.stage}
        onClick={() => patch({ stage: st.no })}
      >
        <span className={`${s.stepNo} num`}>{st.no}</span>
        <span className={s.stepBody}>
          <span className={s.stepTitle}>{st.title}</span>
          <span className={s.stepDesc}>{st.focus}</span>
        </span>
        <span className={`${s.stepCount} num`}>{stepCount(st)}</span>
      </button>
    </li>
  )

  function start() {
    // 숫자 칸에 치고 바로 시작을 눌러도 친 자수로 (patch 와 같은 이유)
    const typed = typedTasu()
    const c = typed === null ? cfg : { ...cfg, tasu: typed }
    saveSj(c)
    returnScrollY = window.scrollY
    go({ name: 'sjPractice', config: { ...c } })
  }

  return (
    <div className={s.page}>
      <section className={s.hero}>
        <span className={s.eyebrow}>소리자바 속기</span>
        <h1 className={s.title}>기본자리 · 응용약어 연습</h1>
        <p className={s.lead}>
          교재 순서대로 자리와 약어를 익힙니다. 위에 이어지는 글을 아래에 따라 치면, 맞게 친 글자가 색으로 칠해지고
          속기 시험 기준으로 바로 채점됩니다. 목표 자수(분당 음절)로 속도를 정하세요.
        </p>
      </section>

      <div className={s.grid}>
        <SjKeyboard
          keys={review ? pickKeys(cfg.pick) : (keySection?.keys ?? stage.keys)}
          caption={
            speed
              ? '앞에서 배운 기본자리와 응용약어를 모두 살려서 칩니다'
              : review
              ? picked.length === 1
                ? `강조된 글쇠가 '${picked[0].label}' 약어 타법입니다 (${picked[0].stage}단계)`
                : '약어를 하나 고르면 그 타법 글쇠가 강조됩니다'
              : keySection
                ? `강조된 글쇠가 '${keySection.label}' 타법입니다 (${keySection.h})`
                : applied
                  ? '강조된 글쇠가 이 단계 약어에 쓰는 자리입니다 · 약어를 누르면 그 타법만 강조됩니다'
                  : '강조된 글쇠가 이 단계에서 새로 익히는 자리입니다'
          }
        />

        <section className={s.listArea} aria-label="연습 단계">
          {STAGE_BOOKS.map((bk, i) => (
            <div key={bk.title}>
              <h2 className={`${s.h2} ${i > 0 ? s.h2Gap : ''}`}>
                {bk.title} · {bk.from === bk.to ? `${bk.from}단계` : `${bk.from}~${bk.to}단계`}
              </h2>
              <ol className={s.steps}>{BASIC_STAGES.filter((st) => st.no >= bk.from && st.no <= bk.to).map(stepButton)}</ol>
            </div>
          ))}
        </section>

        <section className={s.panel} aria-label="연습 설정">
          {/* 맨 위 고정 — 설정 칸이 길어도 시작 버튼은 늘 보이게 (아래 설정은 칸 안에서 스크롤) */}
          <div className={s.panelTop}>
            <div className={s.panelHead}>
              <span className={s.panelNo}>{stage.no}단계</span>
              <span className={s.panelTitle}>{stage.title}</span>
            </div>
            <button className={`primary ${s.start}`} onClick={start}>
              {stage.no}단계 연습 시작
            </button>
          </div>
          {/* 단계를 바꾸면 새로 — 앞 단계에서 내려 둔 스크롤이 남아 새 단계 요령이 가려지지 않게 */}
          <div key={stage.no} className={s.panelBody}>
          <div className={s.focus}>{stage.focus}</div>
          <ul className={s.tips}>
            {stage.tips.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>

          {review ? (
            <div className={s.group}>
              <span className={s.label}>약어 고르기</span>
              <div className={s.picks} role="group" aria-label="약어 고르기">
                <button
                  className={`${s.chip} ${cfg.pick === PICK_ALL ? s.chipOn : ''}`}
                  aria-pressed={cfg.pick === PICK_ALL}
                  onClick={() => patch({ pick: PICK_ALL })}
                >
                  전체 · 1→10단계 차례로 ({ABBR_DRILLS.length}개)
                </button>
                {DRILL_GROUPS.map((g) => (
                  <div key={g.stage} className={s.pickRow}>
                    <button
                      className={`${s.chip} ${s.pickStage} ${cfg.pick === pickOfStage(g.stage) ? s.chipOn : ''}`}
                      aria-pressed={cfg.pick === pickOfStage(g.stage)}
                      onClick={() => patch({ pick: pickOfStage(g.stage) })}
                    >
                      {g.stage}단계
                    </button>
                    {g.drills.map((d) => (
                      <button
                        key={d.id}
                        className={`${s.chip} ${cfg.pick === d.id ? s.chipOn : ''}`}
                        aria-pressed={cfg.pick === d.id}
                        title={d.h}
                        onClick={() => patch({ pick: d.id })}
                      >
                        {d.label}
                      </button>
                    ))}
                  </div>
                ))}
              </div>
              <span className={s.dim}>
                {picked.length === 1
                  ? `${picked[0].label} — ${picked[0].h} · 문장 ${picked[0].sentences.length}개`
                  : `약어 ${fromGroup ? picked.filter((d) => d.stage >= fromGroup.g).length : picked.length}개 · 문장 ${ownCount}개${fromGroup ? ` (${fromGroup.label}부터)` : ''}`}
                {' · '}N단계 약어 문장은 N단계까지 배운 자리만 씁니다 · 부호도 채점
              </span>
            </div>
          ) : (
            <>
            {applied && !speed && (
              <div className={s.group}>
                <span className={s.label}>약어 · 타법</span>
                <div className={s.secs} role="group" aria-label="약어 타법">
                  {stage.sections!.map((sc) => {
                    const on = keySection?.id === sc.id
                    return (
                      <div key={sc.id} className={s.secItem}>
                        <button
                          className={`${s.secRow} ${on ? s.secOn : ''}`}
                          aria-pressed={on}
                          title={`'${sc.label}' 타법 글쇠 보기`}
                          onClick={() => setKeySecId(on ? null : sc.id)}
                        >
                          <b>{sc.label}</b>
                          <span>{sc.h}</span>
                        </button>
                        {/* 키보드 그림은 목록을 내리면 화면 밖 — 누른 자리 바로 아래에도 펼친다 */}
                        {on && <SjKeyboard mini keys={sc.keys} label={`'${sc.label}' 타법 글쇠`} />}
                      </div>
                    )
                  })}
                </div>
                <span className={s.dim}>누르면 그 타법 글쇠가 바로 아래에 펼쳐집니다 · 본문은 이 단계의 낱말·약어·문장을 모두 섞어서 냅니다</span>
              </div>
            )}
            {!speed && (
            <div className={s.group}>
              <span className={s.label}>연습 범위</span>
              <div className={s.seg} role="group" aria-label="연습 범위">
                {PARTS.map((p) => (
                  <button key={p} className={cfg.part === p ? s.segOn : ''} aria-pressed={cfg.part === p} onClick={() => patch({ part: p })}>
                    {partLabel(cfg.stage, p)}
                  </button>
                ))}
              </div>
            </div>
            )}
            </>
          )}

          {applied ? (
            <span className={s.dim}>
              {speed
                ? '문장 부호까지 채점합니다.'
                : "응용약어는 '이다.'·'습니까?'·'(1)' 처럼 부호가 약어의 일부라 범위와 상관없이 부호까지 채점합니다."}
              {cfg.part === 'abbr' && !speed && ' 약어 범위는 약어만 따로 — 약어마다 여러 번씩, 같은 약어가 몰리지 않게 고루 섞여 나옵니다.'}
            </span>
          ) : (
            !review && cfg.part === 'abbr' && <span className={s.dim}>약어 연습에서는 마침표·쉼표 같은 부호도 채점합니다.</span>
          )}
          <div className={s.toggles}>
            <label className={s.check}>
              <input
                type="checkbox"
                checked={alwaysShuffled || cfg.shuffle}
                disabled={alwaysShuffled}
                onChange={(e) => patch({ shuffle: e.target.checked })}
              />
              {review ? '섞기 (단계 안에서만 — 순서는 1→10단계)' : alwaysShuffled ? '섞기 (12단계부터는 늘 단계 전체를 섞어서)' : '섞기'}
            </label>
            <label className={s.check}>
              <input
                type="checkbox"
                checked={cfg.cumulative && canCumulate}
                disabled={!canCumulate}
                onChange={(e) => patch({ cumulative: e.target.checked })}
              />
              {review
                ? '누적 (총정리는 이미 1~10단계 전부)'
                : speed
                  ? '누적 (속도향상 단문은 그 자체가 전 단계 복습)'
                  : applied
                  ? cfg.stage === FIRST_APPLIED
                    ? '누적 (첫 응용약어 단계라 복습할 앞 단계가 없음)'
                    : `누적 (${prevRange}단계도 섞어서)`
                  : '누적 (앞 단계도 섞어서)'}
            </label>
          </div>

          <div className={s.group}>
            <span className={s.label}>
              목표 자수 <b className="num">{cfg.tasu}</b>자 <span className={s.dim}>· 분당 음절</span>
            </span>
            <div className={s.tasuRow}>
              <input
                type="range"
                min={TASU_MIN}
                max={TASU_MAX}
                step={5}
                value={cfg.tasu}
                aria-label="목표 자수"
                onChange={(e) => patch({ tasu: clampTasu(Number(e.target.value)) })}
              />
              <input
                className={s.tasuNum}
                type="number"
                inputMode="numeric"
                min={TASU_MIN}
                max={TASU_MAX}
                value={tasuText}
                aria-label="목표 자수 직접 입력"
                onChange={(e) => setTasuText(e.target.value)}
                onBlur={commitTasu}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitTasu()
                }}
              />
            </div>
            <div className={s.chips}>
              {TASU_PRESETS.map((t) => (
                <button key={t} className={`${s.chip} ${cfg.tasu === t ? s.chipOn : ''}`} aria-pressed={cfg.tasu === t} onClick={() => patch({ tasu: t })}>
                  {t === 330 ? '330 · 1급' : t}
                </button>
              ))}
            </div>
          </div>

          <div className={s.group}>
            <span className={s.label}>분량</span>
            <div className={s.seg} role="group" aria-label="분량">
              {MINUTES_CHOICES.map((mm) => (
                <button key={mm} className={cfg.minutes === mm ? s.segOn : ''} aria-pressed={cfg.minutes === mm} onClick={() => patch({ minutes: mm })}>
                  {mm === 'all' ? '전부' : `${mm}분`}
                </button>
              ))}
            </div>
            <span className={s.dim}>
              {cfg.minutes === 'all'
                ? `${speed ? `단문 ${ownCount}문장` : `이 범위 ${ownCount}항목`} 전부 한 번씩${prevCount > 0 ? (prevTake < prevCount ? ` + 앞 단계 ${prevCount}항목에서 ${prevTake}개` : ` + 앞 단계 ${prevCount}항목 전부`) : ''} ≈ ${volume}음절 · ${cfg.tasu}자로 약 ${estMin < 1 ? '1분 미만' : `${Math.round(estMin)}분`}`
                : `${cfg.tasu}자로 ${cfg.minutes}분 ≈ ${volume}음절${floored ? ` (최소 ${MIN_SYLLABLES}음절)` : ''} · ${speed ? `단문 ${ownCount}문장에서 섞어서(평균 ${avgSyl.toFixed(1)}음절)` : `이 범위 ${ownCount}항목(평균 ${avgSyl.toFixed(1)}음절)`}${prevCount > 0 ? (prevTake < ownCount ? ` + 앞 단계 ${prevCount}항목` : ` + 앞 단계 ${prevCount}항목에서 같은 수만큼`) : ''}`}
            </span>
          </div>

          {grouped && groups.length >= 2 && (
            <div className={s.group}>
              <span className={s.label}>시작 주제</span>
              <span className={s.dim}>
                {fromGroup ? (
                  <>
                    <b>{fromGroup.label}</b>부터 끝까지 ({fromGroup.desc}){' '}
                    <button className={s.linkBtn} onClick={() => patch({ from: 0 })}>
                      처음부터
                    </button>
                  </>
                ) : (
                  `처음(${groups[0].label})부터`
                )}
                {' · '}연습 화면의 진행바를 누르거나 끌어 원하는 주제부터 시작할 수 있습니다
              </span>
            </div>
          )}

          <div className={s.group}>
            <span className={s.label}>글 나타나기</span>
            <div className={s.seg} role="group" aria-label="글 나타나기">
              <button className={cfg.reveal === 'flow' ? s.segOn : ''} aria-pressed={cfg.reveal === 'flow'} onClick={() => patch({ reveal: 'flow' })}>
                자수만큼 흐르기
              </button>
              <button className={cfg.reveal === 'all' ? s.segOn : ''} aria-pressed={cfg.reveal === 'all'} onClick={() => patch({ reveal: 'all' })}>
                처음부터 전부
              </button>
            </div>
          </div>

          </div>
        </section>

        {/* 왼쪽 열 아래 — 설정 칸이 페이지 끝까지 화면에 붙어 있게 (단계 목록 끝에서도 시작 버튼이 보이게) */}
        <section className={s.later} aria-label="다음 과정">
          <h2 className={s.h2}>다음 과정</h2>
          <div className={s.laterRow}>
            <div className={s.card}>
              <div className={s.cardTitle}>모의고사</div>
              <p className={s.cardDesc}>역대 대통령 연설문을 시험 분량(5분)만큼 끊김 없이 받아칩니다.</p>
              <button onClick={() => setTrack('exam')}>모의고사 열기</button>
            </div>
            <div className={s.card}>
              <div className={s.cardTitle}>자유연습</div>
              <p className={s.cardDesc}>메모장처럼 자유롭게 쳐 봅니다.</p>
              <button onClick={() => go({ name: 'free' })}>자유연습 열기</button>
            </div>
            <div className={s.card}>
              <div className={s.cardTitle}>예전 깜빡이</div>
              <p className={s.cardDesc}>기존 단어장·약어 깜빡이 연습.</p>
              <button onClick={() => setTrack('legacy')}>예전거로 가기</button>
            </div>
          </div>
        </section>
      </div>

    </div>
  )
}
