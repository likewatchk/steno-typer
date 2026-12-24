import { create } from 'zustand'
import { loadInputFont, migrateInputFont, saveInputFont } from '../lib/inputFont.ts'
import type { ExamRun } from '../features/sorijava/exam.ts'
import type { SjConfig } from '../features/sorijava/sjPrefs.ts'

export type Screen =
  | { name: 'home' }
  | { name: 'free' } // 자유연습 (메모장형)
  | { name: 'sjPractice'; config: SjConfig; exam?: ExamRun } // 따라치기 — exam 이 있으면 모의고사

/** 홈 최상위 탭 — 연습(단계별 가이드) / 모의고사(연설문 받아치기) */
export type Track = 'sorijava' | 'exam'
const TRACK_KEY = 'steno-track'
function loadTrack(): Track {
  try {
    // 없어진 탭(예전 깜빡이)을 기억하고 있으면 연습으로
    return localStorage.getItem(TRACK_KEY) === 'exam' ? 'exam' : 'sorijava'
  } catch {
    return 'sorijava'
  }
}

interface AppState {
  screen: Screen
  track: Track
  /** 입력창 글자 크기(px) */
  inputFontPx: number

  /** 예전 설정에 있던 글자 크기를 옮겨 온다 */
  init(): Promise<void>
  setTrack(track: Track): void
  go(screen: Screen): void
  setInputFontPx(px: number): void
}

export const useApp = create<AppState>((set) => ({
  screen: { name: 'home' },
  track: loadTrack(),
  inputFontPx: loadInputFont(),

  async init() {
    const px = await migrateInputFont()
    if (px !== null) set({ inputFontPx: px })
  },

  setTrack(track) {
    set({ track })
    try {
      localStorage.setItem(TRACK_KEY, track)
    } catch {
      /* 기억 실패해도 전환은 된다 */
    }
  },

  go(screen) {
    set({ screen })
  },

  setInputFontPx(px) {
    set({ inputFontPx: saveInputFont(px) })
  },
}))
