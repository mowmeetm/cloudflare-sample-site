# cloudflare-sample-site

GitHub와 **Cloudflare Pages**를 가장 단순한 기본값으로 연동해 볼 수 있는 정적 웹사이트 샘플입니다.

## Cloudflare Pages 연동 방법

1. [Cloudflare 대시보드](https://dash.cloudflare.com/)에 로그인합니다.
2. 왼쪽 메뉴에서 **Workers & Pages** → **Create** → **Pages** → **Connect to Git**을 선택합니다.
3. GitHub 계정을 연결하고 `cloudflare-sample-site` 저장소를 선택합니다.
4. **Set up builds and deployments**에서 아래 기본값을 그대로 사용합니다:
   - **Production branch**: `main`
   - **Framework preset**: `None`
   - **Build command**: *(비워 두기)*
   - **Build output directory**: `/` *(또는 비워 두기)*
5. **Save and Deploy**를 클릭하면 `*.pages.dev` 주소로 즉시 배포됩니다.

## 포함된 파일

- `index.html`: 메인 랜딩 페이지
- `styles.css`: 라이트/다크 모드를 지원하는 반응형 스타일시트
- `script.js`: 테마 전환, 카테고리 필터링, 데모 폼 인터랙션
- `404.html`: Cloudflare Pages 기본 커스텀 404 페이지
