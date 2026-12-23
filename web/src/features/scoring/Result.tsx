import { useState } from 'react'
import { useApp } from '../../app/store.ts'
import { copyText } from '../../lib/copy.ts'
import * as repo from '../../lib/repo.ts'
import { prepareItems } from '../../lib/scheduler.ts'
import { initSound } from '../../lib/sound.ts'
import type { SessionRecord } from '../../lib/types.ts'
import s from './Result.module.css'

function fmtMs(ms: number): string {
  const sec = Math.round(ms / 1000)
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
}

export default function Result({ record }: { record: SessionRecord }) {
  const { go, reloadWordsets, select, startPracticeWith } = useApp.getState()
  const settings = useApp((st) => st.settings)
  const [copyLabel, setCopyLabel] = useState('복사')
  const result = record.result
  if (!result) return null

  const wrongTargets = [...new Set(result.items.filter((it) => it.errors > 0).map((it) => it.target))]
  // 구버전 기록엔 typedText 가 없다 — 항목 입력을 이어붙여 폴백
  const typedText = result.typedText ?? result.items.map((it) => it.input).join('\n')

  async function onCopy() {
    const ok = await copyText(typedText)
    setCopyLabel(ok ? '복사됨 ✓' : '복사 실패 — 직접 선택해 주세요')
    window.setTimeout(() => setCopyLabel('복사'), 2500)
  }

  function enterFullscreenMaybe() {
    initSound()
    if (settings.fullscreen && !document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.().catch(() => {})
    }
  }

  async function retryWrong() {
    if (!wrongTargets.length) return
    const d = new Date()
    const stamp = `${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    // 원본 단어장이 남아 있으면 힌트(약어 타법)도 오답장에 승계
    const source = useApp.getState().wordsets.find((w) => w.id === record.wordsetId)
    const hintOf = new Map(source?.items.map((it) => [it.t, it.h] as const) ?? [])
    const wrongItems = wrongTargets.map((t) => {
      const h = hintOf.get(t)
      return h ? { t, h } : { t }
    })
    const ws = await repo.createWordset(`오답 — ${record.wordsetName} (${stamp})`, wrongItems)
    await reloadWordsets()
    select(ws.id)
    enterFullscreenMaybe()
    startPracticeWith(ws, prepareItems(ws.items, { kind: 'all' }, settings.order, 1))
  }

  function retrySameSettings() {
    const { wordsets } = useApp.getState()
    if (!wordsets.some((w) => w.id === record.wordsetId)) {
      alert('원본 단어장이 삭제되어 다시 실행할 수 없습니다.')
      return
    }
    select(record.wordsetId)
    enterFullscreenMaybe()
    useApp.getState().startPractice()
  }

  return (
    <div className={s.page}>
      <header className={s.header}>
        <button className="ghost" onClick={() => go({ name: 'home' })}>
          ← 홈
        </button>
        <span className={s.title}>{record.wordsetName} — 결과</span>
        <span className={s.subStats}>
          <span>
            {record.settings.scoring.profile === 'exam'
              ? '공인시험 기준'
              : `${{ syllable: '음절', jamo: '자모', keystroke: '타수' }[record.settings.scoring.unit]} 단위${record.settings.scoring.ignoreSpace ? ' · 띄어쓰기 무시' : ''}`}
          </span>
          <span className="num">
            오타 {result.items.reduce((a, b) => a + b.substituted, 0)} · 누락{' '}
            {result.items.reduce((a, b) => a + b.deleted, 0)} · 삽입{' '}
            {result.items.reduce((a, b) => a + b.inserted, 0)}
          </span>
        </span>
      </header>

      {result.items.some((it) => it.approx) && (
        <p className={s.approx} role="note">
          아주 긴 항목은 글자끼리 맞춰 보지 못하고 어림으로 세었습니다 — 정확도가 실제보다 낮게 나옵니다. 단어장에서 그
          항목을 여러 줄로 나누면 제대로 채점됩니다.
        </p>
      )}

      <section className={s.stats}>
        <div className={s.stat}>
          <div className={`${s.statNum} num`}>{(result.accuracy * 100).toFixed(1)}%</div>
          <div className={s.statLabel}>정확도 ({result.correctUnits}/{result.totalUnits})</div>
        </div>
        <div className={s.stat}>
          <div className={`${s.statNum} num`}>{Math.round(result.kpm)}</div>
          <div className={s.statLabel}>타수/분</div>
        </div>
        <div className={s.stat}>
          <div className={`${s.statNum} num`}>{fmtMs(result.elapsedMs)}</div>
          <div className={s.statLabel}>연습 시간</div>
        </div>
      </section>

      <div className={s.legend}>
        <span className={s.sub}>오타</span>
        <span className={s.del}>누락</span>
        <span className={s.ins}>삽입</span>
      </div>

      <section className={s.list}>
        {result.items.map((it, i) => (
          <div key={i} className={s.row}>
            <span className={`${s.rowNo} num`}>{i + 1}</span>
            <div className={s.rowBody}>
              <div className={s.rowTarget}>{it.target}</div>
              <div className={s.rowDiff}>
                {it.input.trim() === '' && it.errors > 0 ? (
                  <span className={s.del}>(입력 없음)</span>
                ) : (
                  it.diff.map(([op, text], j) => (
                    <span key={j} className={s[op]}>
                      {text}
                    </span>
                  ))
                )}
              </div>
            </div>
            {it.errors === 0 ? (
              <span className={s.rowOk}>정확</span>
            ) : (
              <span className={`${s.rowErr} num`}>-{it.errors}</span>
            )}
          </div>
        ))}
      </section>

      <details className={s.typedBox}>
        <summary>
          내가 친 전문 보기
          <button
            className={s.copyBtn}
            onClick={(e) => {
              e.preventDefault() // summary 토글 방지
              void onCopy()
            }}
          >
            {copyLabel}
          </button>
        </summary>
        <textarea className={s.typedText} readOnly value={typedText} rows={Math.min(14, typedText.split('\n').length + 2)} />
      </details>

      <div className={s.actions}>
        <button className="primary" disabled={!wrongTargets.length} onClick={() => void retryWrong()}>
          오답만 다시 ({wrongTargets.length})
        </button>
        <button onClick={retrySameSettings}>이 단어장 다시 (현재 설정)</button>
        <button onClick={() => go({ name: 'home' })}>홈</button>
      </div>
    </div>
  )
}
