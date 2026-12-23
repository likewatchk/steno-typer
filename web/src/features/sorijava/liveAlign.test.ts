import { describe, expect, it, vi } from 'vitest'
import { LiveAligner, ROW_BUDGET_BYTES, maxTypedFor, ST_MISS, ST_OK, ST_PENDING, ST_SUB, buildTarget, examAccuracy, normalizeTyped } from './liveAlign.ts'

const run = (target: string, typed: string) => {
  const t = buildTarget(target)
  return new LiveAligner(t.norm).update(normalizeTyped(typed))
}

describe('buildTarget', () => {
  it('공백·부호는 채점에서 빠진다', () => {
    const t = buildTarget('가다. 오고, 가자')
    expect(t.norm.join('')).toBe('가다오고가자')
    expect(t.normOf[2]).toBe(-1) // '.'
    expect(t.normOf[3]).toBe(-1) // ' '
    expect(t.normOf[4]).toBe(2)
  })
})

describe('LiveAligner — 시험 기준', () => {
  it('완전 일치', () => {
    const r = run('가자 다사', '가자다사')
    expect(r).toMatchObject({ end: 4, ok: 4, sub: 0, miss: 0, ins: 0 })
  })

  it('띄어쓰기·부호 차이는 무시', () => {
    const r = run('가다. 오고, 가자', '가다 오고가자.')
    expect(r).toMatchObject({ ok: 6, sub: 0, miss: 0, ins: 0 })
  })

  it('아직 안 친 뒷부분은 감점하지 않는다', () => {
    const r = run('가자 다사 고기', '가자다')
    expect(r.end).toBe(3)
    expect(r.miss).toBe(0)
    expect(r.status[3]).toBe(ST_PENDING)
  })

  it('오자', () => {
    const r = run('가자 다사', '가저다사')
    expect(r).toMatchObject({ ok: 3, sub: 1, miss: 0, ins: 0 })
    expect(r.status[1]).toBe(ST_SUB)
  })

  it('탈자 — 낱말 하나를 건너뛰고 계속 침', () => {
    const r = run('가자 다사 고기 도시', '가자고기도시')
    expect(r).toMatchObject({ ok: 6, sub: 0, miss: 2, ins: 0, end: 8 })
    expect(r.status[2]).toBe(ST_MISS)
    expect(r.status[3]).toBe(ST_MISS)
    expect(r.status[4]).toBe(ST_OK)
  })

  it('첨가', () => {
    const r = run('가자 다사', '가자자다사')
    expect(r).toMatchObject({ ok: 4, sub: 0, miss: 0, ins: 1 })
  })

  it('틀린 한 글자는 그 자리 오자로 보이고, 잡음이 여러 개면 커서가 1만 전진 (나머지 첨가)', () => {
    const one = run('가나다라마', '가나ㅋ')
    expect(one).toMatchObject({ end: 3, sub: 1, ins: 0 })
    expect(one.status[2]).toBe(ST_SUB)
    const two = run('가나다라마', '가나ㅋㅋ')
    expect(two.end).toBe(3)
    expect(two.sub + two.ins).toBe(2)
    expect(two.status[3]).toBe(ST_PENDING) // '라'는 아직 안 친 것
  })

  it('끝 직전 중복 타건은 첨가로 보고 끝까지 간 것으로 치지 않는다 (자동 완주 안 됨)', () => {
    const r = run('가나다라마바사', '가나다라마바바')
    expect(r).toMatchObject({ end: 6, ins: 1, sub: 0 })
    expect(r.status[6]).toBe(ST_PENDING)
    // 마지막 글자 오타 — 그 자리에 오자, 끝까지는 왔지만 OK 가 아님 (화면이 완주로 안 봄)
    const r2 = run('가나다', '가나라')
    expect(r2).toMatchObject({ end: 3, sub: 1 })
    expect(r2.status[2]).toBe(ST_SUB)
  })

  it('마지막 입력이 원문과 맞으면 거기까지 간 것으로 본다 (중간 탈자 1 > 첨가 해석)', () => {
    const t = buildTarget('가. 자. 다.', { punct: true })
    const r = new LiveAligner(t.norm).update(normalizeTyped('가자.', { punct: true }))
    expect(r).toMatchObject({ end: 4, miss: 1, ins: 0, sub: 0 })
    // 반복 낱말에서도 끝까지 간 것으로
    const r2 = run('하하 허허 하하', '하하허허하하')
    expect(r2).toMatchObject({ end: 6, ok: 6 })
  })

  it('부호 채점 옵션 — 부호 연습에서는 마침표·쉼표도 센다', () => {
    const t = buildTarget('가. 자,', { punct: true })
    expect(t.norm).toEqual(['가', '.', '자', ','])
    const r = new LiveAligner(t.norm).update(normalizeTyped('가 자,', { punct: true }))
    expect(r.miss).toBe(1)
  })

  it('입력 길이 상한 — 상한을 넘는 입력은 잘라서 채점하고 capped 로 알린다', () => {
    const t = buildTarget('가나다')
    const cap = maxTypedFor(3)
    const r = new LiveAligner(t.norm).update(normalizeTyped('가나다' + 'ㅋ'.repeat(cap)))
    expect(r.typed).toBe(cap)
    expect(r.capped).toBe(true)
  })

  it('꼬리 첨가 — 끝까지 다 친 뒤 마지막 글자를 한 번 더 쳐도 "끝에 닿은 것"으로 완주 처리하지 않는다', () => {
    const t = buildTarget('가나다 라마자')
    const al = new LiveAligner(t.norm)
    expect(al.update(normalizeTyped('가나다라마자')).tailExtra).toBe(false)
    const r = al.update(normalizeTyped('가나다라마자자'))
    expect(r.end).toBe(6)
    expect(r.ins).toBe(1)
    expect(r.tailExtra).toBe(true)
    // 반복 낱말의 정상 진행은 꼬리 첨가가 아니다
    const t2 = buildTarget('자자')
    expect(new LiveAligner(t2.norm).update(normalizeTyped('자자')).tailExtra).toBe(false)
  })

  it('% 는 부호 — 시험 기준에서는 제외, 약어 연습에서는 채점', () => {
    expect(buildTarget('30% 굵다').norm.join('')).toBe('30굵다')
    expect(buildTarget('25%', { punct: true }).norm.join('')).toBe('25%')
  })

  it('lastJ — 마지막 입력이 맞붙은 원문 자리 (첨가면 -1)', () => {
    expect(run('가나다', '가나').lastJ).toBe(1)
    expect(run('가나다', '가노').lastJ).toBe(1) // 오자 자리
    // 중복 타건은 비용이 같은 두 해석 중 역추적이 '뒤의 바 = 정답, 앞의 바 = 첨가' 를 고른다 (end 는 안 나아감)
    expect(run('가나다라마바사', '가나다라마바바')).toMatchObject({ lastJ: 5, end: 6, ins: 1 })
    expect(run('가나다', '가나다ㅋ').lastJ).toBe(-1) // 끝 넘어 잡음은 첨가
    expect(run('가나다', '').lastJ).toBe(-1)
    // 사진 사례: '앞치마' 를 '앞티라치' 로 — 마지막 '치' 가 원문 '치' 에 맞붙고 티·라는 첨가
    const r = run('덮다 앞치마 높다', '덮다앞티라치')
    expect(r).toMatchObject({ end: 4, ins: 2, sub: 0, lastJ: 3 })
    expect(r.status[3]).toBe(ST_OK)
  })

  it('peek — 잠정 음절은 맞을 수 있는 자리에 비용 0 으로 붙고, 저장된 행은 그대로', () => {
    const t = buildTarget('가나다라')
    const al = new LiveAligner(t.norm)
    const fitsD = (j: number) => t.norm[j] === '다' // 'ㄷ' 조합 중
    // 오자 뒤: '가너' + ㄷ — 오자 표시가 유지되고 ㄷ 은 '다' 자리로
    const r = al.update(normalizeTyped('가너'))
    const v = al.peek(fitsD)
    expect(v).toMatchObject({ end: 3, lastJ: 2, sub: 1, ins: 0 })
    expect(v.status[1]).toBe(ST_SUB)
    expect(al.update(normalizeTyped('가너'))).toEqual(r) // peek 이 상태를 안 바꿈
    // 탈자 뒤: '가다' + ㄹ — 탈자 표시 유지, 커서가 뒤로 안 튐
    al.update(normalizeTyped('가다'))
    const v2 = al.peek((j) => t.norm[j] === '라')
    expect(v2).toMatchObject({ end: 4, lastJ: 3, miss: 1 })
    expect(v2.status[1]).toBe(ST_MISS)
    expect(v2.status[2]).toBe(ST_OK)
  })

  it('peek near — 홑자모는 같은 비용이면 가장 가까운 맞는 자리 (커서가 앞으로 튀지 않게)', () => {
    // '가나다 아어' 에 '가나가' 를 쳐 오자 뒤, 'ㅇ' 조합 중: '아'(3)·'어'(4) 둘 다 맞을 수 있다
    const t = buildTarget('가나다 아어 오')
    const al = new LiveAligner(t.norm)
    al.update(normalizeTyped('가나가'))
    const fitsO = (j: number) => t.norm[j].startsWith('아') || t.norm[j] === '어' || t.norm[j] === '오'
    expect(al.peek(fitsO, true).end).toBeLessThanOrEqual(al.peek(fitsO).end)
    expect(al.peek(fitsO, true)).toMatchObject({ end: 4, lastJ: 3 })
  })

  it('증분 갱신 = 처음부터 계산과 같다 (백스페이스 포함)', () => {
    const t = buildTarget('소시지 자두 가지 우거지 어디서 오고')
    const al = new LiveAligner(t.norm)
    const steps = ['소', '소시', '소시자', '소시', '소시지', '소시지자두', '소시지자두가지우', '소시지자두가지우거지어디']
    for (const s of steps) {
      const inc = al.update(normalizeTyped(s))
      const fresh = new LiveAligner(t.norm).update(normalizeTyped(s))
      expect(inc).toEqual(fresh)
    }
  })

  it('정확도 = (원문 − 오자 − 탈자 − 첨가) / 원문', () => {
    expect(examAccuracy({ sub: 1, miss: 1, ins: 1 }, 100)).toBeCloseTo(0.97)
    expect(examAccuracy({ sub: 5, miss: 0, ins: 0 }, 3)).toBe(0)
  })

  it('whole — 시험 판정: 원문 전체 기준으로 맞춘다 (끝의 틀린 글자를 첨가 + 못 친 뒷부분으로 두 번 깎지 않게)', () => {
    const whole = (target: string, typed: string) => {
      const al = new LiveAligner(buildTarget(target).norm)
      al.update(normalizeTyped(typed))
      return al.whole()
    }
    // 실시간: 끝 3자를 틀리면 오자 1 + 첨가 2, 끝은 한 칸만 — 뒷부분 2자를 탈자로 더하면 5
    const live = run('가나다라마바사', '가나다라꽝꽝꽝')
    expect(live).toMatchObject({ end: 5, sub: 1, ins: 2 })
    // 판정: 오자 3
    const w = whole('가나다라마바사', '가나다라꽝꽝꽝')
    expect(w).toMatchObject({ end: 7, ok: 4, sub: 3, miss: 0, ins: 0 })
    expect([...w.status.slice(4)]).toEqual([ST_SUB, ST_SUB, ST_SUB])
    // 못 친 뒷부분은 한 덩어리로 — 틀린 끝 글자는 친 자리의 오자, 그 뒤가 못 친 부분
    expect(whole('가나다라마바', '가나다꽝')).toMatchObject({ end: 4, sub: 1, miss: 0, ins: 0 })
    expect(whole('가나다라마바', '가나다')).toMatchObject({ end: 3, ok: 3, sub: 0, miss: 0, ins: 0 })
    // 다 맞으면 실시간 결과와 같다 · 아무것도 안 쳤으면 끝 0
    expect(whole('가나다', '가나다')).toMatchObject({ end: 3, ok: 3, sub: 0, miss: 0, ins: 0 })
    expect(whole('가나다', '')).toMatchObject({ end: 0, ok: 0, typed: 0 })
    // 끝에 더 친 글자는 첨가
    expect(whole('가나다', '가나다라마')).toMatchObject({ end: 3, ok: 3, ins: 2 })
  })

  it('whole — 오류 합 + 못 친 뒷부분 = 원문 전체와의 편집 거리 (실시간 결과로 셈한 것보다 크지 않다)', () => {
    const lev = (a: string[], b: string[]) => {
      let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
      for (let i = 1; i <= a.length; i++) {
        const cur = [i]
        for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), prev[j] + 1, cur[j - 1] + 1)
        prev = cur
      }
      return prev[b.length]
    }
    let seed = 7
    const rnd = (k: number) => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return seed % k
    }
    const pick = (len: number) => Array.from({ length: len }, () => '가나다라마'[rnd(5)])
    for (let c = 0; c < 300; c++) {
      const target = pick(1 + rnd(14))
      const typed = pick(rnd(18))
      const al = new LiveAligner(target)
      const live = al.update(typed)
      const w = al.whole()
      const m = target.length
      const total = w.sub + w.miss + w.ins + (m - w.end)
      expect(total, `${target.join('')} ← ${typed.join('')}`).toBe(lev(typed, target))
      expect(total).toBeLessThanOrEqual(live.sub + live.miss + live.ins + (m - live.end))
      expect(w.ok + w.sub + w.miss).toBe(w.end)
      expect(w.ok + w.sub + w.ins).toBe(typed.length)
      // 판정을 내도 실시간 채점은 그대로 이어진다
      expect(al.update(typed)).toEqual(live)
    }
  })

  it('긴 원문(2000자)·긴 입력에서도 증분 갱신이 빠르다', () => {
    const base = '가자다사고기도시'
    const text = Array.from({ length: 250 }, () => base).join(' ')
    const t = buildTarget(text)
    const al = new LiveAligner(t.norm)
    const typed = normalizeTyped(text)
    const t0 = performance.now()
    for (let i = 1; i <= typed.length; i += 1) al.update(typed.slice(0, i))
    const per = (performance.now() - t0) / typed.length
    expect(per).toBeLessThan(5) // 타건당 ms
  })
})

describe('입력 상한', () => {
  const target = [...'가나다라마바사아자차'.repeat(10)] // 100음절

  it('고쳐 치기로 첨가가 원문보다 많이 쌓여도(예전 상한 m+256 초과) 계속 채점된다', () => {
    const a = new LiveAligner(target)
    const junk: string[] = Array(400).fill('흐')
    const before = a.update(junk)
    const after = a.update([...junk, ...'가나다라마'])
    expect(after.capped).toBe(false)
    expect(after.typed).toBe(405)
    expect(after.ok).toBeGreaterThan(before.ok)
  })

  it('상한을 넘으면 capped — 확정분까지만 채점하고 알린다', () => {
    const a = new LiveAligner(target)
    const cap = maxTypedFor(target.length)
    const at = a.update(Array(cap).fill('흐'))
    expect(at.capped).toBe(false)
    const over = a.update(Array(cap + 1).fill('흐'))
    expect(over.capped).toBe(true)
    expect(over.typed).toBe(cap)
    // 잠정 음절(조합 중)도 상한 밖이면 확정분 그대로
    expect(a.peek(() => true).typed).toBe(cap)
    // 딱 상한까지 친 뒤 조합 중인 음절 — 넘친 것은 그 음절뿐이어도 못 넣었다고 알린다
    expect(a.update(Array(cap).fill('흐')).capped).toBe(false)
    expect(a.peek(() => true).capped).toBe(true)
    // 지워서 상한 안으로 돌아오면 해제
    expect(a.update(Array(10).fill('흐')).capped).toBe(false)
  })

  it('예산 안인데도 메모리가 모자라 행을 못 만들면 — 던지지 않고 만든 데까지만 채점, capped 로 알린다', () => {
    const a = new LiveAligner(target)
    a.update([...'가나다'])
    const Real = Uint16Array
    let left = 2 // 행 두 개만 더 만들 수 있는 기기
    vi.stubGlobal('Uint16Array', function (len: number) {
      if (left-- <= 0) throw new RangeError('Array buffer allocation failed')
      return new Real(len)
    })
    try {
      const r = a.update([...'가나다라마바사'])
      expect(r.capped).toBe(true)
      expect(r.typed).toBe(5)
      expect(r.ok).toBe(5)
      // 잠정 음절(조합 중)도 확정분 그대로
      expect(a.peek(() => true).typed).toBe(5)
    } finally {
      vi.unstubAllGlobals()
    }
    // 메모리가 돌아오면 이어서 채점
    const r = a.update([...'가나다라마바사'])
    expect(r.capped).toBe(false)
    expect(r.ok).toBe(7)
  })

  it('결과 배열을 만들 메모리조차 없으면 — 던지지 않고 앞서 낸 결과를 capped 로 돌려준다 (그만하기가 먹게)', () => {
    const a = new LiveAligner(target)
    const good = a.update([...'가나다'])
    expect(good.ok).toBe(3)
    const Real = Uint8Array
    vi.stubGlobal('Uint8Array', function () {
      throw new RangeError('Array buffer allocation failed')
    })
    try {
      const r = a.update([...'가나다라마'])
      expect(r.capped).toBe(true)
      expect(r.ok).toBe(3)
      expect(r.status).toBe(good.status)
      // 조합 중 음절을 붙여 봐도, 같은 입력으로 다시 채점해도(그만하기) 던지지 않는다
      expect(a.peek(() => true).capped).toBe(true)
      expect(a.update([...'가나다라마']).capped).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
    expect(Uint8Array).toBe(Real)
    // 메모리가 돌아오면 이어서 채점
    const r = a.update([...'가나다라마'])
    expect(r.capped).toBe(false)
    expect(r.ok).toBe(5)
  })

  it('조합 중 음절의 행을 못 만들면 확정분 그대로 capped', () => {
    const a = new LiveAligner(target)
    a.update([...'가나다'])
    vi.stubGlobal('Uint16Array', function () {
      throw new RangeError('Array buffer allocation failed')
    })
    try {
      const r = a.peek(() => true)
      expect(r.capped).toBe(true)
      expect(r.typed).toBe(3)
    } finally {
      vi.unstubAllGlobals()
    }
    expect(a.peek(() => true).capped).toBe(false)
  })

  it('상한은 메모리 예산 안에서 최대 — Uint16 비용도 넘치지 않는다', () => {
    for (const m of [10, 100, 1000, 4000, 8000]) {
      const cap = maxTypedFor(m)
      expect(cap * (m + 1) * 2, `원문 ${m}`).toBeLessThanOrEqual(ROW_BUDGET_BYTES)
      expect(cap, `원문 ${m}`).toBeLessThanOrEqual(65000)
      // 지금 가장 긴 세션(약 4천 음절)까지는 원문의 4배, 그 2배 길이도 2배는 받는다
      expect(cap, `원문 ${m}`).toBeGreaterThanOrEqual(Math.min(65000, m <= 4000 ? m * 4 : m * 2))
    }
    // 원문이 아주 길어도 끝까지 칠 수는 있다
    expect(maxTypedFor(40000)).toBeGreaterThanOrEqual(40256)
  })
})
