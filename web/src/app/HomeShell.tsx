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

/**
 * 받다 만 스타일시트를 다시 청한다 — 번들러는 한 번 청한 CSS 를 다시 받지 않아, 화면 조각만 다시 받으면 꾸밈 없이 뜬다.
 * 이번에도 못 받으면 던져서 실패 안내가 그대로 남게 한다.
 */
function reloadFailedCss(): Promise<unknown> {
  // 못 받은 시트는 sheet 가 없거나(브라우저에 따라) 규칙을 읽으려 하면 던진다
  const broken = (l: HTMLLinkElement) => {
    try {
      return !l.sheet || !l.sheet.cssRules
    } catch {
      return true
    }
  }
  const failed = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].filter(broken)
  return Promise.all(
    failed.map(
      (l) =>
        new Promise<void>((res, rej) => {
          const again = l.cloneNode() as HTMLLinkElement
          again.onload = () => res()
          again.onerror = () => rej(new Error(`CSS: ${again.href}`))
          l.replaceWith(again)
        }),
    ),
  )
}

let examFailed = false
/**
 * 못 내려받았으면 그 자리에서 새로 만든다 — lazy 는 실패한 결과를 붙들고 있어, 그대로는 다시 눌러도 · 탭을 다시 열어도 다시 받지 않는다.
 * (받는 중에 다른 탭으로 갔다가 실패해도 돌아오면 다시 받는다)
 */
const importExam = (): Promise<typeof import('../features/sorijava/SjExam.tsx')> =>
  (examFailed ? reloadFailedCss() : Promise.resolve())
    .then(() => import('../features/sorijava/SjExam.tsx'))
    .catch((e: unknown) => {
      examFailed = true
      SjExam = lazy(importExam)
      throw e
    })
let SjExam = lazy(importExam)

const TABS: Array<[Track, string]> = [
  ['sorijava', '소리자바'],
  ['exam', '모의고사'],
  ['legacy', '예전거'],
]

/** 모의고사 화면을 못 내려받았을 때(오프라인 · 새 버전 배포 직후) — 빈 화면 대신 알리고 다른 탭은 그대로 쓴다 */
class ExamBoundary extends Component<{ children: () => ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  // 실패한 SjExam 은 importExam 이 이미 새로 만들어 두었다 — 다시 그리기만 하면 다시 받는다 (다른 탭에 다녀와도 같다)
  retry = () => this.setState({ failed: false })
  render() {
    // 다시 만든 SjExam 을 쓰도록 그릴 때마다 새로 읽는다
    if (!this.state.failed) return this.props.children()
    return (
      <p className={s.warn} role="alert">
        모의고사 화면을 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 보세요. 계속 안 되면 새로고침해 주세요.{' '}
        <button onClick={this.retry}>다시 시도</button> <button onClick={() => window.location.reload()}>새로고침</button>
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
          {() => (
            <Suspense fallback={<p className={s.loading}>모의고사를 불러오는 중…</p>}>
              <SjExam />
            </Suspense>
          )}
        </ExamBoundary>
      ) : (
        <Home />
      )}
    </div>
  )
}
