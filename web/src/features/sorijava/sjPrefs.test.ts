import { describe, expect, it } from 'vitest'
import { DEFAULT_SJ, clampTasu, sanitizeSj } from './sjPrefs.ts'

describe('sjPrefs', () => {
  it('clampTasu — 10~400, 정수, 비정상은 기본값', () => {
    expect(clampTasu(5)).toBe(10)
    expect(clampTasu(9999)).toBe(400)
    expect(clampTasu(12.6)).toBe(13)
    expect(clampTasu(NaN)).toBe(DEFAULT_SJ.tasu)
  })

  it('sanitizeSj — 손상된 저장값을 전부 안전하게 정리', () => {
    expect(sanitizeSj({ part: 'zzz', minutes: 'abc', reveal: 'x', shuffle: 'no', tasu: '150', stage: '3' })).toEqual({
      ...DEFAULT_SJ,
      tasu: 150,
      stage: 3,
      shuffle: true,
    })
    expect(sanitizeSj(null)).toEqual(DEFAULT_SJ)
    // 빈 문자열은 숫자 0 이 아니다 — 자수가 최솟값(10)이 아니라 기본값으로
    expect(sanitizeSj({ tasu: '', stage: ' ', from: '' })).toEqual(DEFAULT_SJ)
    // 33단계(속도향상)까지, 약어 고르기 값은 화이트리스트
    expect(sanitizeSj({ stage: 11 }).stage).toBe(11)
    expect(sanitizeSj({ stage: 99 }).stage).toBe(33)
    expect(sanitizeSj({ pick: 'wa' }).pick).toBe('wa')
    expect(sanitizeSj({ pick: 's3' }).pick).toBe('s3')
    expect(sanitizeSj({ pick: 'nope' }).pick).toBe('all')
    expect(sanitizeSj('garbage')).toEqual(DEFAULT_SJ)
    expect(sanitizeSj({ minutes: 4 }).minutes).toBe(DEFAULT_SJ.minutes)
    expect(sanitizeSj({ minutes: 'all' }).minutes).toBe('all')
    expect(sanitizeSj({ minutes: '3' }).minutes).toBe(3)
    // 문자열 불리언은 양쪽 다 같은 규칙
    expect(sanitizeSj({ shuffle: 'false', cumulative: 'true' })).toMatchObject({ shuffle: false, cumulative: true })
    expect(sanitizeSj({ shuffle: 'maybe' }).shuffle).toBe(DEFAULT_SJ.shuffle)
    // 시작 묶음 — 0~99 정수만
    expect(sanitizeSj({ from: 6 }).from).toBe(6)
    expect(sanitizeSj({ from: '4' }).from).toBe(4)
    for (const bad of [-1, 2.5, 'x', 1000, null]) expect(sanitizeSj({ from: bad }).from).toBe(0)
    expect(sanitizeSj({ minutes: 5, cumulative: true, shuffle: false, reveal: 'all' })).toMatchObject({
      minutes: 5,
      cumulative: true,
      shuffle: false,
      reveal: 'all',
    })
  })
})
