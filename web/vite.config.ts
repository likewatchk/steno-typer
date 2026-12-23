/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    // 로컬 API 테스트용 (uvicorn :8000) — 프로덕션은 nginx 가 프록시
    proxy: { '/api': 'http://localhost:8000' },
  },
  build: {
    target: 'es2022',
    // 앱 코드는 한 조각 — 모의고사 화면과 지문(연설문 한 편씩)만 필요할 때 따로 내려받는다
    chunkSizeWarningLimit: 600,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
  },
})
