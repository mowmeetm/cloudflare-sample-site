# Misc Cloud Sync & Personal MCP Server

Cloudflare Pages + Pages Functions 기반의 개인용 무료 클라우드 백엔드입니다.

## Yuniku 통합 MCP 서버 (단일 엔드포인트)
- **통합 MCP 엔드포인트**: `/mcp` (카카오 PlayMCP `kakao_*` · Google Tasks MCP/REST `task_*` · Google Calendar REST v3 `cal_*`)
- **통합 설정 페이지**: `/mcp-setup` (카카오 OTT + Google OAuth 일괄 연동, `/tasks-oauth/callback` 콜백 유지)
- **OAuth 2.1 서버**: `/oauth/*`, `/.well-known/*`
- **Yuniku 아이콘 자산**: `/mcp-icons/yuniku.png`, `/favicon.png`, `/favicon.ico`, `/apple-touch-icon.png`

## 추가된 Misc 클라우드 동기화 API (`/api/misc/*`)
- `GET /api/misc/ping` — 서버 상태 확인
- `GET /api/misc/health` — 백엔드(D1/KV) 및 데이터 건수 조회
- `GET/POST/DELETE /api/misc/music/history` — Android · Chrome 확장 프로그램 음악 청취 기록 통합 저장 (30분 중복 방지)
- `GET /api/misc/music/stats` — 최근 청취 순위 집계
- `GET/PUT /api/misc/sync/ddays` — 디데이 카운트다운 양방향 동기화
- `GET/PUT /api/misc/sync/phrases` — 문구 보관함 양방향 동기화
- `GET /api/misc/sync/bundle` — 전체 동기화 번들 조회

## 무료 데이터베이스 구성
1. **별도 설정 없이 즉시 동작**: 기존에 바인딩된 `PLAYMCP_KV`를 자동으로 폴백 스토리지로 사용합니다.
2. **D1 SQLite로 업그레이드 (권장 · 완전 무료)**:
   - Cloudflare Dashboard → **Storage & Databases → D1 SQLite** → 데이터베이스 생성 (예: `misc-db`)
   - 이 Pages 프로젝트 → **Settings → Bindings → Add → D1 database** → 변수명 `MISC_DB`로 연결 후 재배포
   - 첫 요청 시 테이블(`music_play_history`, `misc_kv_docs`)이 자동 생성됩니다 (`migrations/0001_misc_init.sql` 참고).
3. **인증 키**: 기존 `ADMIN_PASSWORD` (또는 별도 `MISC_SYNC_KEY` 환경 변수)를 사용합니다.
