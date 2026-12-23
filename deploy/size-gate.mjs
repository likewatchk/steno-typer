#!/usr/bin/env node
/**
 * 성능 예산 게이트 — 초과 시 non-zero exit 로 배포를 중단시킨다.
 * 예산 (플랜 §1): 첫 로딩 JS ≤ 160KB gzip, CSS ≤ 15KB gzip, 웹폰트·이미지 0.
 * JS 는 처음 120KB 였다 — 2026-12 소리자바 응용약어 12~18단계 연습 데이터(낱말·문장 텍스트, 약 12KB gzip)로
 * 넘어서 140KB, 응용약어연습 2 데이터를 앞두고 160KB 로 올렸다. 늘어난 것은 코드가 아니라 연습 문장이다.
 *
 * 2026-12 모의고사부터 '첫 로딩'과 '필요할 때 내려받는 조각'을 따로 잰다 — 연설문 지문 166편(합쳐 약 0.5MB gzip)은
 * 고른 글 하나만 내려받으므로 첫 로딩에 들지 않는다.
 * - 첫 로딩 JS = index.html 이 가리키는 스크립트(modulepreload 포함) ≤ 160KB
 * - 나머지 조각 = 하나하나 ≤ 20KB (한 번 누를 때 내려받는 양), 합쳐서 ≤ 700KB (서버·캐시에 쌓이는 양)
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const DIST = resolve(dirname(fileURLToPath(import.meta.url)), '../web/dist')
const BUDGET = { js: 160 * 1024, lazyEach: 20 * 1024, lazyAll: 700 * 1024, css: 15 * 1024 }

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* walk(p)
    else yield p
  }
}

// 첫 로딩 스크립트 — index.html 의 <script src> 와 <link rel="modulepreload" href>
const html = readFileSync(join(DIST, 'index.html'), 'utf8')
const first = new Set()
for (const tag of html.match(/<(?:script|link)\b[^>]*>/g) ?? []) {
  if (/^<link/.test(tag) && !/rel=["']?modulepreload/.test(tag)) continue
  const url = /(?:src|href)=["']?([^"'\s>]+\.js)/.exec(tag)?.[1]
  if (url) first.add(resolve(DIST, url.replace(/^\//, '')))
}

let js = 0
let lazyAll = 0
let lazyMax = 0
let lazyMaxFile = ''
let lazyCount = 0
let css = 0
const banned = []
for (const file of walk(DIST)) {
  const gz = gzipSync(readFileSync(file), { level: 9 }).length
  if (/\.js$/.test(file)) {
    if (first.has(file)) js += gz
    else {
      lazyAll += gz
      lazyCount++
      if (gz > lazyMax) {
        lazyMax = gz
        lazyMaxFile = basename(file)
      }
    }
  } else if (/\.css$/.test(file)) css += gz
  else if (/\.(woff2?|ttf|otf|eot|png|jpe?g|gif|webp|avif)$/i.test(file)) banned.push(file)
}

const kb = (n) => (n / 1024).toFixed(1) + 'KB'
let fail = false
const check = (label, actual, budget) => {
  const ok = actual <= budget
  if (!ok) fail = true
  console.log(`${ok ? '✓' : '✗'} ${label}: ${kb(actual)} gzip (예산 ${kb(budget)})`)
}
if (first.size === 0 || js === 0) {
  fail = true
  console.log('✗ index.html 에서 첫 로딩 스크립트를 찾지 못했습니다 — 게이트를 고쳐야 합니다')
}
check('첫 로딩 JS', js, BUDGET.js)
check(`나머지 조각 가장 큰 것 (${lazyMaxFile || '없음'})`, lazyMax, BUDGET.lazyEach)
check(`나머지 조각 합계 (${lazyCount}개)`, lazyAll, BUDGET.lazyAll)
check('CSS', css, BUDGET.css)
if (banned.length) {
  fail = true
  console.log(`✗ 웹폰트/이미지 금지 위반: ${banned.join(', ')}`)
} else {
  console.log('✓ 웹폰트·이미지 0')
}

if (fail) {
  console.error('\n성능 예산 초과 — 배포 중단')
  process.exit(1)
}
console.log('\n성능 게이트 통과')
