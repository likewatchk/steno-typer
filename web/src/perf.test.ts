/**
 * 성능 예산 테스트 — O(n²) 폭발·회귀를 잡기 위한 상한 검증.
 * 예산은 CI 변동을 감안해 실측의 ~10배 여유 — 통과 실패는 복잡도 회귀를 뜻한다.
 * (받아치기 채점의 시간·메모리 상한은 features/sorijava/liveAlign.test.ts 가 본다)
 */
import { describe, expect, it } from 'vitest'
import { countKeystrokes } from './lib/hangul.ts'

const SYLL = [...'가나다라마바사아자차카타파하고노도로모보소오조초코토포호']
function word(i: number, len: number): string {
  let out = ''
  for (let k = 0; k < len; k++) out += SYLL[(i * 7 + k * 13) % SYLL.length]
  return out
}

describe('성능 예산 — 100,000자', () => {
  it('countKeystrokes: 100,000자 < 1s', () => {
    const text = word(1, 100_000)
    const t0 = performance.now()
    const n = countKeystrokes(text)
    expect(performance.now() - t0).toBeLessThan(1000)
    expect(n).toBeGreaterThan(100_000) // 자모 분해로 글자수보다 많다
  })
})
