# 문서 뷰어 (개인용 PWA)

안드로이드 휴대폰에서 HWP·HWPX·PDF·엑셀(xlsx·xlsm·xls·csv·ods) 문서를 원본 모양에 가깝게 보는 설치형 웹앱(PWA)입니다.
처음 한 번만 인터넷으로 내려받고, 이후에는 오프라인에서도 동작합니다. 문서는 휴대폰 안에서만 처리됩니다.

## 구성
- ZIP 처리: [`fflate`](https://github.com/101arrowz/fflate) (MIT)
- HWP 렌더러: [`@rhwp/core`](https://github.com/edwardkim/rhwp) 0.9.2 (MIT, Rust+WebAssembly) — HWP 5.0/HWPX를 페이지별 SVG로 그림
- PDF: [`pdfjs-dist`](https://github.com/mozilla/pdf.js) 6.5 (Apache-2.0) — 캔버스로 그리고 투명 글자층으로 검색
- 엑셀: [`exceljs`](https://github.com/exceljs/exceljs) 4.4 (MIT, xlsx 서식), [SheetJS `xlsx`](https://sheetjs.com) 0.20.3 (Apache-2.0, xls·csv·ods와 숫자 표시 형식)
- 글꼴(모두 OFL-1.1): Noto Serif KR, Noto Sans KR, Pretendard — 한컴 글꼴 대신 쓰이는 대체 글꼴
- `public/` 폴더 전체가 배포 대상입니다(약 53MB, 대부분 HWP 렌더러 WASM 29MB와 글꼴).

## 기능
- 파일 열기 버튼, 최근 파일 10개(휴대폰 안 IndexedDB에 저장)
- 다른 앱에서 **공유 → 문서 뷰어** (앱을 홈 화면에 설치한 뒤 동작)
- 화면 폭 맞춤, +/− 확대, 두 손가락 확대/축소, 쪽 번호 눌러 이동
- 문서 내 검색(돋보기 버튼): 띄어쓰기·영문 대소문자 무시, 결과를 형광펜으로 표시하고 ↑/↓로 이동
- PDF: 비밀번호 PDF(입력창), 확대하면 선명하게 다시 그림, 글자 검색
- 엑셀: 시트 탭, 글꼴·채우기·테두리·정렬·합친 셀·열 너비·행 높이·숨긴 행/열·그림, 숫자/날짜 표시 형식, 행·열 머리글 고정, 셀 검색
- 보이는 페이지만 그려서 긴 문서도 가볍게 표시
- HWPX 줄 배치 자동 보정: 줄 위치 정보가 불완전한 HWPX에서 문단 겹침·표 칸 글자 잘림이 검사되면, 줄 정보를 지우고 다시 계산한 판이 더 나을 때만 바꿔서 보여줌(정상 문서는 그대로)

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
3. 첫 실행 때 약 53MB를 내려받아 저장합니다(와이파이 권장). 이후엔 오프라인 가능.

## 안드로이드 앱(APK)
`android/` 폴더는 위 웹앱(`public/`)을 통째로 넣은 WebView 앱입니다. 인터넷 없이 동작하고, 휴대폰의 **연결 앱**(파일 열기)과 **공유** 목록에 "문서 뷰어"로 나타납니다.

설치: 휴대폰에서 https://tjrdncks-sys.github.io/hwp-viewer/apk/doc-viewer.apk 를 내려받아 실행 → "출처를 알 수 없는 앱 설치" 허용. (`apk/doc-viewer.apk`를 바꿔 올리면 Pages 배포 때 같이 올라감)

빌드(Android SDK, JDK 17 이상 필요):
```bash
node build.mjs
cd android
echo "sdk.dir=/path/to/android-sdk" > local.properties
DV_KEYSTORE=/path/docviewer.jks DV_KEYSTORE_PASSWORD=... DV_VERSION_CODE=2 DV_VERSION_NAME=1.1 ./gradlew assembleRelease
# 결과: android/app/build/outputs/apk/release/app-release.apk
```
- 서명 키(`.jks`)는 저장소에 넣지 않습니다. **업데이트 APK는 처음과 같은 키로 서명해야** 기존 앱 위에 설치됩니다(키가 다르면 지우고 새로 설치해야 하며, 최근 파일 목록이 지워집니다).
- 업데이트할 때마다 `DV_VERSION_CODE`를 1씩 올립니다.

## 한계
- 한컴 전용 글꼴(함초롬바탕 등)은 대체 글꼴로 표시되므로 줄바꿈 위치·글자 간격이 원본과 조금 다를 수 있습니다.
- 암호가 걸린 HWP 문서는 열지 못합니다(PDF는 가능).
- HWP(바이너리) 문서의 배치 오류는 자동 보정 대상이 아닙니다(렌더러 한계).
- 줄 배치를 다시 계산하면 쪽 나눔이 원본과 달라질 수 있습니다.
- 그림으로 들어간 글자(워드아트, 스캔 이미지 등)는 검색되지 않습니다.
- 복잡한 도형·수식·특수 개체는 렌더러 지원 범위에 따라 원본과 다르게 보일 수 있습니다.
- PDF: 스캔본(글자가 그림인 PDF)은 검색되지 않습니다. 양식 입력·주석 편집은 지원하지 않습니다.
- 엑셀: 차트·도형·조건부 서식·데이터 막대는 표시하지 않습니다. 수식은 파일에 저장된 마지막 계산값을 보여줍니다.
- 엑셀: 예전 형식(.xls)·ods는 값과 합친 셀 위주로 보이고 글꼴·테두리 서식이 빠질 수 있습니다.
- 엑셀: 휴대폰 성능을 위해 한 시트에서 약 6만 칸(열은 200개)까지만 표시합니다.
