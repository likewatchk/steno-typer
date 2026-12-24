# 나희의 속기 깜빡이 (steno-typer)

소리자바 속기 연습 웹앱. 홈은 **연습 / 모의고사** 두 탭이다.

- **연습**: 교재 순서대로 기본자리(1~10단계) · 기본약어 총정리(11단계) · 응용약어(12~32단계) · 속도향상 단문(33단계).
  단계마다 자판 그림과 타법을 보고, 목표 자수로 흐르는 글을 따라 치면 실시간으로 색칠·채점한다.
- **모의고사**: 역대 대통령 취임사 · 광복절 · 3·1절 연설문 174편 받아치기.
  3급 270 · 2급 300 · 1급 330자/분, 5분 낭독 + 수정 10분, 원문 전체 기준 90% 합격.
- **자유연습**: 메모장형 백지 (자동 저장, .txt 저장).
- **속기계 방어 입력**: 비제어 textarea, input 이벤트만 신뢰, 키 절대 안 뺏음, IME 조합 보호,
  입력 진단 로그(JSON 내보내기)
- **저장**: 설정 · 모의고사 기록 · 자유연습 글은 이 브라우저(localStorage)에만 남는다. 앱은 서버 API 를 부르지 않는다.

예전 깜빡이(단어장 · 약어 깜빡이 · 채점 · 서버 동기화)는 2026-12 에 화면과 코드에서 뺐다.
그때의 코드는 git 기록(`7481146` 까지)에, 단어장 원본은 `seed/` · `seed-shortcuts/` 에 남아 있다.
`api/` (동기화 서버)는 그동안 올린 데이터를 보관한 채 떠 있을 뿐 앱에서는 쓰지 않는다.

## 구조

```
web/     Vite + React 19 + TS + zustand (라우터·UI킷 없음)
  src/app/                 홈 셸(탭) · 화면 전환
  src/features/sorijava/   연습 가이드 · 따라치기 · 모의고사 (지문은 exams/data/*.json — 고른 글만 내려받는다)
  src/features/typing/     입력창(StenoInput) · 자유연습 · 입력 진단
api/     FastAPI + stdlib sqlite3 — /api/health, /api/sync (예전 깜빡이 동기화 — 앱에서는 쓰지 않음)
deploy/  nginx.conf, docker-compose.yml, deploy.sh, verify-vpn.sh, size-gate.mjs
docs/    교재 전사 노트
```

## 개발

```bash
cd web
npm install
npm run dev     # http://localhost:5173
npm test        # vitest
npm run build
```

## 배포

```bash
deploy/deploy.sh   # 테스트 → 빌드 → 성능게이트 → rsync → compose up → VPN 무결성 확인
```

- 서버: `ssh saudi` (OCI 리야드, Oracle Linux 9 aarch64). 호스트 설치 0 — 전부 컨테이너.
- 포트: **1004/tcp 만 사용.**
- ⚠️ **서버의 OpenVPN(443/tcp·1194/udp)과 network-inspector(5000)는 절대 건드리지 않는다.**
  모든 배포는 `verify-vpn.sh` 무결성 확인으로 끝나며, 실패 시 즉시 중단·보고.

## 성능 예산 (빌드 게이트)

첫 로딩 JS ≤ 160KB gzip (연습 문장 데이터 포함) · 필요할 때 받는 조각은 하나 ≤ 20KB · 합계 ≤ 700KB (모의고사 지문) · CSS ≤ 15KB gzip · 웹폰트/이미지 0
