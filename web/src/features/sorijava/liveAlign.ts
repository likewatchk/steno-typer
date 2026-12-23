/**
 * 소리자바 따라치기 실시간 채점 — 속기 시험 기준.
 *
 * - 단위: 음절. 띄어쓰기·문장부호는 채점에서 뺀다 (부호 연습에서는 부호를 채점에 넣을 수 있다).
 * - 오자(치환)·탈자(빠뜨림)·첨가(더 침) 모두 1개씩 감점.
 * - 정확도 = (원문 글자수 − 오자 − 탈자 − 첨가) / 원문 글자수.
 *
 * 증분 DP: 입력 1음절 = 행 1개(O(원문 길이)). 앞부분이 그대로면 행을 재사용하므로
 * 타건마다 전체를 다시 계산하지 않는다. 원문 끝은 자유(semi-global) — 아직 안 친
 * 뒷부분은 감점하지 않고, 지금까지 친 곳이 원문 어디까지 왔는지(end)를 찾는다.
 */

const PUNCT_RE = /[.,!?;:…·‥"'“”‘’()[\]{}<>「」『』【】—–\-~/\\%&]/u

export interface ScoreOpts {
  /** 문장부호도 채점 단위로 센다 (부호 연습용). 기본 false = 시험 기준 */
  punct?: boolean
}

/** 채점 대상 글자인가 (공백 제외, 부호는 옵션) */
export function isScored(ch: string, opts: ScoreOpts = {}): boolean {
  if (/\s/u.test(ch)) return false
  return opts.punct ? true : !PUNCT_RE.test(ch)
}

export function normalizeTyped(raw: string, opts: ScoreOpts = {}): string[] {
  return [...raw.normalize('NFC')].filter((ch) => isScored(ch, opts))
}

export interface TargetText {
  /** 화면 표시용 글자 (공백 포함) */
  chars: string[]
  /** 채점용 음절 열 */
  norm: string[]
  /** chars[i] 의 채점 인덱스, 채점 대상이 아니면 -1 */
  normOf: Int32Array
}

export function buildTarget(text: string, opts: ScoreOpts = {}): TargetText {
  const chars = [...text.normalize('NFC')]
  const normOf = new Int32Array(chars.length).fill(-1)
  const norm: string[] = []
  chars.forEach((ch, i) => {
    if (isScored(ch, opts)) {
      normOf[i] = norm.length
      norm.push(ch)
    }
  })
  return { chars, norm, normOf }
}

/** 원문 음절별 상태 */
export const ST_PENDING = 0
export const ST_OK = 1
export const ST_SUB = 2 // 오자
export const ST_MISS = 3 // 탈자

export interface AlignResult {
  /** 원문 음절별 상태 (ST_*) — end 이후는 PENDING */
  status: Uint8Array
  /** 입력이 원문 어디까지 왔는가 (채점 인덱스, 배타적) */
  end: number
  ok: number
  sub: number
  miss: number
  /** 첨가 */
  ins: number
  /** 채점에 들어간 입력 음절 수 */
  typed: number
  /** 마지막 입력이 없어도 이미 같은 비용으로 원문 끝에 닿아 있었다 — 마지막 입력은 꼬리 첨가 (자동 완주 금지 근거) */
  tailExtra: boolean
  /** 마지막 입력 음절이 맞붙은 원문 인덱스(OK/오자 자리). 첨가로 처리됐거나 입력이 없으면 -1 — 조합 중 글자 잠정 표시용 */
  lastJ: number
  /** 입력이 상한(maxTypedFor)을 넘었거나 메모리가 모자라 뒷부분을 채점하지 못하고 있다 — 화면에 알린다 */
  capped: boolean
}

/** Uint16 비용이 넘치지 않게 */
const HARD_CAP = 65000

/** DP 행 메모리 예산 — 입력 1음절 = 행 1개 = (원문+1)×2B. PC 브라우저 탭에서 넉넉히 버티는 선 */
export const ROW_BUDGET_BYTES = 256 * 1024 * 1024

/**
 * 입력 길이 상한 — 메모리(입력×원문×2B)가 예산을 넘지 않는 한 최대로 받는다.
 * 고쳐 치기로 첨가가 쌓이는 긴 연습도 멈추지 않게 (원문 4천 음절 ≈ 3만 음절까지).
 * 원문을 끝까지 칠 수 있도록 원문+256 은 늘 보장 — 그보다 긴 원문(1만 음절 이상)이 생기면
 * 예산을 넘을 수 있으니 지나간 행을 확정·해제하는 방식으로 바꿔야 한다 (abbrReview.test 가 감시).
 */
export function maxTypedFor(targetLen: number): number {
  const byBudget = Math.floor(ROW_BUDGET_BYTES / ((targetLen + 1) * 2))
  return Math.min(HARD_CAP, Math.max(targetLen + 256, byBudget))
}

/** DP 행 하나 — 메모리가 모자라면 던지지 않고 null */
function allocRow(len: number): Uint16Array | null {
  try {
    return new Uint16Array(len)
  } catch {
    return null
  }
}

/** 결과의 음절별 상태 배열 — 마찬가지로 메모리가 모자라면 null */
function allocStatus(len: number): Uint8Array | null {
  try {
    return new Uint8Array(len)
  } catch {
    return null
  }
}

const NO_STATUS = new Uint8Array(0)

/** 비용은 최대 입력 길이(≤ HARD_CAP) 이내라 Uint16 으로 충분 — 메모리 = 입력×원문×2B */
export class LiveAligner {
  private readonly m: number
  private rows: Uint16Array[] = []
  private typed: string[] = []
  /** peek 중일 때만 — 마지막(잠정) 입력이 원문 j 자리에 맞는가 */
  private tentFits: ((j: number) => boolean) | null = null
  /** peek 중일 때만 — 같은 비용이면 가장 가까운 맞는 자리를 끝으로 (홑자모는 여러 칸에 맞아 커서가 앞으로 튀지 않게) */
  private tentNear = false
  private capped = false
  /** 마지막으로 온전히 낸 확정 결과 — 결과를 만들 메모리조차 모자라면 이것을 상한 표시와 함께 돌려준다 */
  private good: AlignResult = { status: NO_STATUS, end: 0, ok: 0, sub: 0, miss: 0, ins: 0, typed: 0, tailExtra: false, lastJ: -1, capped: false }

  constructor(private readonly target: string[]) {
    this.m = target.length
    const r0 = new Uint16Array(this.m + 1)
    for (let j = 0; j <= this.m; j++) r0[j] = j
    this.rows.push(r0)
  }

  /** 현재 입력(정규화된 음절 열)으로 갱신하고 결과를 돌려준다 */
  update(typedIn: string[]): AlignResult {
    const cap = maxTypedFor(this.m)
    this.capped = typedIn.length > cap
    let typed = this.capped ? typedIn.slice(0, cap) : typedIn
    // 공통 앞부분까지 행 재사용
    let k = 0
    const prev = this.typed
    while (k < prev.length && k < typed.length && prev[k] === typed[k]) k++
    this.rows.length = k + 1
    const t = this.target
    const m = this.m
    for (let i = k; i < typed.length; i++) {
      const up = this.rows[i]
      const row = allocRow(m + 1)
      // 예산 안인데도 기기 메모리가 모자라면 — 만든 데까지만 채점하고 상한처럼 알린다 (조용히 멈추지 않게)
      if (!row) {
        typed = typed.slice(0, i)
        this.capped = true
        break
      }
      row[0] = i + 1
      const a = typed[i]
      for (let j = 1; j <= m; j++) {
        const diag = up[j - 1] + (t[j - 1] === a ? 0 : 1)
        const ins = up[j] + 1 // 첨가
        const del = row[j - 1] + 1 // 탈자
        row[j] = diag < ins ? (diag < del ? diag : del) : ins < del ? ins : del
      }
      this.rows.push(row)
    }
    this.typed = typed.slice()
    return this.result()
  }

  /**
   * 마지막 update 입력 뒤에 '잠정' 음절 하나(IME 조합 중)를 붙여 본 결과 — 저장된 행은 바꾸지 않는다.
   * `fits(j)` 가 참인 원문 자리에는 비용 0 으로 맞붙는다 ('ㄷ'·'담' 이 아직 '다' 가 될 수 있으면 맞은 것으로).
   * 그래야 조합 중 홑자모가 앞의 오자 칸에 겹쳐 붙어 빨강이 꺼지거나 커서가 뒤로 튀지 않는다.
   * 잠정 음절 자리는 lastJ 로 알려 준다 (status 는 맞으면 OK).
   * @param near 같은 비용의 맞는 자리 중 가장 가까운 곳을 끝으로 — 홑자모('ㅇ' 은 ㅇ 초성 모든 칸에 맞는다)용
   */
  peek(fits: (j: number) => boolean, near = false): AlignResult {
    // 상한에 닿았으면 잠정 음절도 채점 밖 — 확정분 그대로, 못 넣었다고 알린다
    if (this.typed.length >= maxTypedFor(this.m)) return { ...this.result(), capped: true }
    const m = this.m
    const n = this.typed.length
    const up = this.rows[n]
    const row = allocRow(m + 1)
    if (!row) return { ...this.result(), capped: true }
    row[0] = n + 1
    for (let j = 1; j <= m; j++) {
      const diag = up[j - 1] + (fits(j - 1) ? 0 : 1)
      const ins = up[j] + 1
      const del = row[j - 1] + 1
      row[j] = diag < ins ? (diag < del ? diag : del) : ins < del ? ins : del
    }
    this.rows.push(row)
    this.typed.push('\u0000')
    this.tentFits = fits
    this.tentNear = near
    try {
      return this.result()
    } finally {
      this.rows.pop()
      this.typed.pop()
      this.tentFits = null
      this.tentNear = false
    }
  }

  /**
   * 시험 판정용 — 마지막 update 입력을 원문 '전체'에 가장 유리하게 맞춘 결과.
   * 실시간 결과의 끝(end)은 '지금 어디를 치고 있나'를 따라가느라 끝부분의 틀린 글자를 첨가로 세기도 한다.
   * 거기에 못 친 뒷부분을 탈자로 더하면 같은 글자가 두 번 깎인다 ('갑시다' 를 '꽝꽝꽝' 으로 치면 오자 3 이 아니라 5).
   * 여기서는 (친 곳까지의 오류 + 못 친 뒷부분) 이 최소(= 원문 전체와의 편집 거리)가 되는 끝을 고른다 —
   * 같은 값이면 앞쪽 끝: 못 친 뒷부분은 한 덩어리 탈자로 보여 준다.
   */
  whole(): AlignResult {
    return this.result(true)
  }

  /** 입력 i(1부터)가 원문 j(1부터)와 맞는가 — 잠정 입력은 fits 로 */
  private same(i: number, j: number): boolean {
    if (this.tentFits && i === this.typed.length) return this.tentFits(j - 1)
    return this.target[j - 1] === this.typed[i - 1]
  }

  private result(whole = false): AlignResult {
    const n = this.typed.length
    const m = this.m
    const status = allocStatus(m)
    // 행은 만들었는데 결과 배열을 못 만들면 — 던지지 않고(던지면 그만하기도 안 먹는다) 앞서 낸 결과에 상한 표시
    if (!status) {
      this.capped = true
      return { ...this.good, capped: true }
    }
    const capped = this.capped
    if (n === 0) return this.keep({ status, end: 0, ok: 0, sub: 0, miss: 0, ins: 0, typed: 0, tailExtra: false, lastJ: -1, capped })
    const last = this.rows[n]
    // 끝 위치: 비용 최소 중에서
    //  1) 마지막 입력이 원문과 '맞아떨어지는' 가장 먼 곳 — 사용자가 실제로 거기까지 쳤다는 뜻
    //  2) 그런 곳이 없으면(마지막이 오타) 가장 가까운 최소점에서 1만 더 — 틀린 한 글자는 그 자리에
    //     오자로 보여 주되(타자 교본식), 잡음이 여러 개여도 커서가 멀리 튀지 않게 나머지는 첨가로 센다.
    let best = last[0]
    for (let j = 1; j <= m; j++) if (last[j] < best) best = last[j]
    const up = this.rows[n - 1]
    let end = -1
    const isEnd = (j: number) => last[j] === best && up[j - 1] === best && this.same(n, j)
    if (this.tentNear) {
      for (let j = 1; j <= m && end < 0; j++) if (isEnd(j)) end = j
    } else {
      for (let j = m; j >= 1 && end < 0; j--) if (isEnd(j)) end = j
    }
    if (whole) {
      end = 0
      while (last[end] + (m - end) !== last[m]) end++
    }
    if (end < 0) {
      let nearest = 0
      while (last[nearest] !== best) nearest++
      end = nearest + 1 <= m && last[nearest + 1] === best ? nearest + 1 : nearest
    }
    // 역추적
    let i = n
    let j = end
    let ok = 0
    let sub = 0
    let miss = 0
    let ins = 0
    let lastJ = -1
    while (i > 0 || j > 0) {
      const cur = this.rows[i][j]
      if (i > 0 && j > 0) {
        const same = this.same(i, j)
        if (this.rows[i - 1][j - 1] + (same ? 0 : 1) === cur) {
          status[j - 1] = same ? ST_OK : ST_SUB
          if (same) ok++
          else sub++
          if (i === n) lastJ = j - 1
          i--
          j--
          continue
        }
      }
      if (j > 0 && this.rows[i][j - 1] + 1 === cur) {
        status[j - 1] = ST_MISS
        miss++
        j--
        continue
      }
      ins++
      i--
    }
    // 직전 입력이 이미 끝에 닿아 있고 거기서 1(첨가)만 더한 것이 최적 비용이면, 지금 친 글자는 끝에 덧붙은 첨가다
    const tailExtra = end === m && n > 1 && this.rows[n - 1][m] + 1 === best
    return this.keep({ status, end, ok, sub, miss, ins, typed: n, tailExtra, lastJ, capped })
  }

  /** 확정 결과만 기억 (잠정 음절을 붙여 본 peek 결과는 빼고) */
  private keep(r: AlignResult): AlignResult {
    if (!this.tentFits) this.good = r
    return r
  }
}

/** 시험식 정확도 — base 글자수 기준 (0~1) */
export function examAccuracy(r: Pick<AlignResult, 'sub' | 'miss' | 'ins'>, base: number): number {
  if (base <= 0) return 1
  return Math.max(0, (base - r.sub - r.miss - r.ins) / base)
}
