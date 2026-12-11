# HWP 뷰어 (개인용 PWA)

안드로이드 휴대폰에서 HWP·HWPX 문서를 페이지 모양 그대로 보는 설치형 웹앱(PWA)입니다.
처음 한 번만 인터넷으로 내려받고, 이후에는 오프라인에서도 동작합니다. 문서는 휴대폰 안에서만 처리됩니다.

## 구성
- 렌더러: [`@rhwp/core`](https://github.com/edwardkim/rhwp) 0.9.2 (MIT, Rust+WebAssembly) — HWP 5.0/HWPX를 페이지별 SVG로 그림
- 글꼴(모두 OFL-1.1): Noto Serif KR, Noto Sans KR, Pretendard — 한컴 글꼴 대신 쓰이는 대체 글꼴
- `public/` 폴더 전체가 배포 대상입니다(약 45MB, 대부분 WASM 29MB와 글꼴).

## 기능
- 파일 열기 버튼, 최근 파일 10개(휴대폰 안 IndexedDB에 저장)
- 다른 앱에서 **공유 → HWP 뷰어** (앱을 홈 화면에 설치한 뒤 동작)
- 화면 폭 맞춤, +/− 확대, 두 손가락 확대/축소, 쪽 번호 눌러 이동
- 보이는 페이지만 그려서 긴 문서도 가볍게 표시

## 빌드
```bash
npm install
node build.mjs          # node_modules → public/vendor 복사, 오프라인 캐시 목록 생성
python3 -m http.server 8765 -d public   # PC에서 확인: http://localhost:8765
```
의존성을 업데이트하거나 `public/`의 파일을 고치면 `node build.mjs`를 다시 실행하세요(캐시 버전이 바뀌어 휴대폰 앱도 갱신됨).

## 휴대폰에 설치
1. `public/` 폴더를 HTTPS 정적 호스팅(GitHub Pages, Cloudflare Pages, Netlify 등)에 올립니다. PWA는 HTTPS가 필요합니다.
2. 안드로이드 Chrome으로 주소를 열고, 메뉴 → **홈 화면에 추가**(또는 "앱 설치")를 누릅니다.
3. 첫 실행 때 약 45MB를 내려받아 저장합니다(와이파이 권장). 이후엔 오프라인 가능.

## 한계
- 한컴 전용 글꼴(함초롬바탕 등)은 대체 글꼴로 표시되므로 줄바꿈 위치·글자 간격이 원본과 조금 다를 수 있습니다.
- 암호가 걸린 문서는 열지 못합니다.
- 복잡한 도형·수식·특수 개체는 렌더러 지원 범위에 따라 원본과 다르게 보일 수 있습니다.
