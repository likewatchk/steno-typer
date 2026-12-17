/**
 * 소리자바 연습 가이드 — 기본자리연습 1~11단계 (11단계 = 기본약어 총정리) + 응용약어연습 1·2 (12~32단계) + 속도향상 단문연습 (33단계).
 * 단계 고르기 → 범위·누적·섞기·자수·분량 설정 → 따라치기(SjPractice).
 * 11단계는 범위·누적 대신 약어 고르기 (전체 · 교재 단계 묶음 · 약어 하나).
 * 11단계만 시작 주제(from) — 연습 화면 진행바로 고른 교재 단계 묶음부터.
 * 12단계~는 약어·타법 목록(누르면 키보드에 그 타법 강조) — 본문은 단계 전체를 늘 섞어서.
 * 시작 버튼은 설정 칸 맨 위에 고정 (설정 칸이 길어도 스크롤 없이 바로 시작).
 */
import { useState } from 'react'
import { useApp } from '../../app/store.ts'
import { ABBR_DRILLS, DRILL_GROUPS, PICK_ALL, drillsFor, pickKeys, pickOfStage } from './abbrReview.ts'
import {
  BASIC_STAGES,
  FIRST_APPLIED,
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

function SjKeyboard({ keys, caption }: { keys: KeyRef[]; caption: string }) {
  const on = new Set(keys.map((k) => `${k.side}:${k.key}`))
  const key = (side: KeyRef['side'], k: string) => (
    <span key={`${side}${k}`} className={`${s.key} ${on.has(`${side}:${k}`) ? s.keyOn : ''}`}>
      {k}
    </span>
  )
  return (
    <figure className={s.kbd} aria-label="소리자바 기본자리 글쇠 배치">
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
      <figcaption className={s.caption}>{caption}</figcaption>
    </figure>
  )
}

const TASU_PRESETS = [30, 60, 100, 150, 200, 250, 300, 330, 400]
const PARTS: CoursePart[] = ['words', 'abbr', 'sentences', 'mix']

export default function SoriJava() {
  const { go, setTrack } = useApp.getState()
  const [cfg, setCfg] = useState<SjConfig>(loadSj)
  const [tasuText, setTasuText] = useState(String(cfg.tasu))
  /** 응용약어 목록에서 누른 약어 — 키보드에 그 타법만 강조 (연습 본문과는 상관없음) */
  const [keySecId, setKeySecId] = useState<string | null>(null)
  const stage = BASIC_STAGES.find((st) => st.no === cfg.stage)!

  function patch(p: Partial<SjConfig>) {
    const next = { ...cfg, ...p }
    // 시작 주제(11단계 진행바로 고른 묶음)는 그 단계·고르기에서만 뜻이 있다
    if ((p.stage !== undefined && p.stage !== cfg.stage) || (p.pick !== undefined && p.pick !== cfg.pick)) next.from = 0
    setCfg(next)
    saveSj(next)
    if (p.tasu !== undefined) setTasuText(String(p.tasu))
  }

  /** 숫자 칸 확정 — 비워 두면 원래 값으로 되돌린다 */
  function commitTasu() {
    if (tasuText.trim() === '') {
      setTasuText(String(cfg.tasu))
      return
    }
    const n = Number(tasuText)
    if (!Number.isFinite(n)) {
      setTasuText(String(cfg.tasu))
      return
    }
    patch({ tasu: clampTasu(n) })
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
  const prevCount = cfg.cumulative ? prevStagesFor(cfg.stage).reduce((n, st) => n + stageItems(st, part).length, 0) : 0
  const ownSyl = own.reduce((n, it) => n + syllableCount(it.t, scoreOpts), 0)
  const picked = drillsFor(cfg.pick)
  const avgSyl = ownSyl / Math.max(1, ownCount)
  // 전부: 현재 단계 전부 + (누적이면) 앞 단계에서 같은 수만큼 → 대략 두 배.
  const volume =
    target === 'all'
      ? Math.round(ownSyl * (prevCount > 0 ? 2 : 1))
      : grouped
        ? buildSessionItems({ ...cfg, part, shuffle: false, targetSyllables: target, rand: fixedRand }).reduce((n, it) => n + syllableCount(it.t, scoreOpts), 0)
        : target
  const estMin = volume / cfg.tasu
  // 11단계 진행바로 고른 시작 주제 — 처음 묶음이 아니면 알려 주고 되돌릴 수 있게
  const groups = grouped ? stageGroups(stage, cfg.pick) : []
  const fromGroup = cfg.from > 0 && groups.length >= 2 && cfg.from !== groups[0].g ? groups.find((gr) => gr.g === cfg.from) : undefined
  const applied = !!stage.sections
  const speed = !!stage.sentencesOnly
  const alwaysShuffled = isAlwaysShuffled(stage)
  // 목록에서 누른 약어 (다른 단계로 옮기면 저절로 풀린다)
  const keySection = stage.sections?.find((sc) => sc.id === keySecId)
  const prevStages = prevStagesFor(cfg.stage)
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
    saveSj(cfg)
    go({ name: 'sjPractice', config: { ...cfg } })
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

      <div className={s.grid}>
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
          <div className={s.panelBody}>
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
                      <button
                        key={sc.id}
                        className={`${s.secRow} ${on ? s.secOn : ''}`}
                        aria-pressed={on}
                        title={`'${sc.label}' 타법을 키보드에 강조`}
                        onClick={() => setKeySecId(on ? null : sc.id)}
                      >
                        <b>{sc.label}</b>
                        <span>{sc.h}</span>
                      </button>
                    )
                  })}
                </div>
                <span className={s.dim}>누르면 위 키보드에 그 타법이 강조됩니다 · 본문은 이 단계의 낱말·약어·문장을 모두 섞어서 냅니다</span>
              </div>
            )}
            {!speed && (
            <div className={s.group}>
              <span className={s.label}>연습 범위</span>
              <div className={s.seg} role="group" aria-label="연습 범위">
                {PARTS.map((p) => (
                  <button key={p} className={cfg.part === p ? s.segOn : ''} onClick={() => patch({ part: p })}>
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
              {cfg.part === 'abbr' && !speed && ' 약어 범위는 교재대로 약어마다 단독으로 되풀이해 칩니다.'}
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
                checked={cfg.cumulative && cfg.stage > 1 && cfg.stage !== FIRST_APPLIED && !review && !speed}
                disabled={cfg.stage === 1 || cfg.stage === FIRST_APPLIED || review || speed}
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
                <button key={t} className={`${s.chip} ${cfg.tasu === t ? s.chipOn : ''}`} onClick={() => patch({ tasu: t })}>
                  {t === 330 ? '330 · 1급' : t}
                </button>
              ))}
            </div>
          </div>

          <div className={s.group}>
            <span className={s.label}>분량</span>
            <div className={s.seg} role="group" aria-label="분량">
              {MINUTES_CHOICES.map((mm) => (
                <button key={mm} className={cfg.minutes === mm ? s.segOn : ''} onClick={() => patch({ minutes: mm })}>
                  {mm === 'all' ? '전부' : `${mm}분`}
                </button>
              ))}
            </div>
            <span className={s.dim}>
              {cfg.minutes === 'all'
                ? `${speed ? `단문 ${ownCount}문장` : `이 범위 ${ownCount}항목`} 전부 한 번씩${prevCount > 0 ? ` + 앞 단계 ${prevCount}항목에서 ${ownCount}개` : ''} ≈ ${volume}음절 · ${cfg.tasu}자로 약 ${estMin < 1 ? '1분 미만' : `${Math.round(estMin)}분`}`
                : `${cfg.tasu}자로 ${cfg.minutes}분 ≈ ${volume}음절 · ${speed ? `단문 ${ownCount}문장에서 섞어서(평균 ${avgSyl.toFixed(1)}음절)` : `이 범위 ${ownCount}항목(평균 ${avgSyl.toFixed(1)}음절)`}${prevCount > 0 ? ` + 앞 단계 ${prevCount}항목에서 같은 수만큼` : ''}`}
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
              <button className={cfg.reveal === 'flow' ? s.segOn : ''} onClick={() => patch({ reveal: 'flow' })}>
                자수만큼 흐르기
              </button>
              <button className={cfg.reveal === 'all' ? s.segOn : ''} onClick={() => patch({ reveal: 'all' })}>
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
              <div className={s.cardTitle}>장문 연습</div>
              <p className={s.cardDesc}>긴 글을 끊김 없이 받아치는 실전형 연습입니다.</p>
              <span className={s.soon}>준비 중</span>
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
