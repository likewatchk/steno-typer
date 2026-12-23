/**
 * 홈 최상위 셸 — [소리자바] / [모의고사] / [예전거] 탭.
 * 소리자바·모의고사 탭은 고유 액센트(청록)로 구분 — data-track 으로 토큰만 바꿔 하위 전체에 적용.
 * 모의고사 화면(지문 목록)은 그 탭을 열 때 내려받는다.
 */
import { Component, Suspense, lazy, type ReactNode } from 'react'
import { useApp, type Track } from './store.ts'
import Home from '../features/home/Home.tsx'
import SoriJava from '../features/sorijava/SoriJava.tsx'
import s from './HomeShell.module.css'

const SjExam = lazy(() => import('../features/sorijava/SjExam.tsx'))

const TABS: Array<[Track, string]> = [
  ['sorijava', '소리자바'],
  ['exam', '모의고사'],
  ['legacy', '예전거'],
]

/** 모의고사 화면을 못 내려받았을 때(오프라인 · 새 버전 배포 직후) — 빈 화면 대신 알리고 다른 탭은 그대로 쓴다 */
class ExamBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <p className={s.warn} role="alert">
        모의고사 화면을 불러오지 못했습니다. 인터넷 연결을 확인하고 새로고침해 보세요.{' '}
        <button onClick={() => window.location.reload()}>새로고침</button>
      </p>
    )
  }
}

export default function HomeShell() {
  const track = useApp((st) => st.track)
  const setTrack = useApp((st) => st.setTrack)
  const storageDown = useApp((st) => st.storageDown)

  return (
    <div className={s.shell} data-track={track}>
      <nav className={s.bar} aria-label="연습 구분">
        <span className={s.logo}>⌨️ 나희의 속기 깜빡이</span>
        <span className={s.tabs} role="tablist">
          {TABS.map(([t, label]) => (
            <button
              key={t}
              role="tab"
              aria-selected={track === t}
              className={track === t ? s.tabOn : s.tab}
              onClick={() => setTrack(t)}
            >
              {label}
            </button>
          ))}
        </span>
      </nav>
      {track === 'legacy' && storageDown && (
        <p className={s.warn} role="alert">
          브라우저 저장소를 열 수 없어 단어장과 기록을 불러오지 못했습니다. 사생활 보호 창이면 일반 창으로 열거나, 다른 탭을
          닫고 새로고침해 보세요. 소리자바 탭은 그대로 쓸 수 있습니다.
        </p>
      )}
      {track === 'sorijava' ? (
        <SoriJava />
      ) : track === 'exam' ? (
        <ExamBoundary>
          <Suspense fallback={<p className={s.loading}>모의고사를 불러오는 중…</p>}>
            <SjExam />
          </Suspense>
        </ExamBoundary>
      ) : (
        <Home />
      )}
    </div>
  )
}
