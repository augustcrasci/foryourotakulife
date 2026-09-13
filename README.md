# 취미의 시간 · foryourotakulife

라디오, 애니메이션, 아이돌마스터 일정을 한곳에서 보는 **공개판**입니다. 기존 캘린더 프로그램 없이 실행하며, 기본 자료 DB와 갱신용 수집기가 포함되어 있습니다.

**이 저장소의 모든 실행 방법은 공개 모드입니다. 라디오 파일 다운로드는 제공하지 않습니다.**

![통합 캘린더 화면](docs/calendar.png)

## Windows에서 시작하기

1. GitHub의 **Code → Download ZIP**으로 받아 압축을 풀거나 아래 명령으로 복제합니다.
   ```powershell
   git clone https://github.com/augustcrasci/foryourotakulife.git
   cd foryourotakulife
   ```
2. **`install.cmd`를 두 번 클릭합니다.** 필요한 환경을 준비하고 브라우저를 엽니다.
3. 다음부터는 **`start.cmd`**를 실행합니다. 기본 주소는 **http://127.0.0.1:4320**입니다.

설치기는 다음을 처리합니다.

| 단계 | 준비되는 항목 |
| --- | --- |
| 실행 환경 | Node.js 22.13 이상 확인, 없으면 WinGet으로 Node.js LTS 설치 |
| 수집 환경 | Python 확인, 없으면 Python 3.13 설치; 프로젝트 안 `.venv`에 패키지·yt-dlp 설치 |
| 수집 브라우저 | 프로젝트 안에 Playwright Chromium 설치 |
| 초기 자료 | 압축된 기본 DB의 체크섬 검증과 복원; 기존 자료는 유지 |
| 관리자 설정 | 이 PC만의 임의 관리자 키를 `.env.local`에 생성; 기존 설정은 유지 |

Windows 10/11과 인터넷 연결이 필요합니다. Node·Python 설치 시 Windows 권한 확인 창이 나타날 수 있습니다. WinGet이 없는 PC는 [Node.js](https://nodejs.org/en/download)와 [Python](https://www.python.org/downloads/windows/)을 직접 설치한 뒤 다시 실행하세요. 설치 중단 후 같은 설치기를 다시 실행해도 됩니다. WinGet 동작은 [Microsoft 설치 명령 문서](https://learn.microsoft.com/en-us/windows/package-manager/winget/install)를 따릅니다.

자료 조회만 먼저 사용하려면 `install.cmd -SkipCollectors`를 실행합니다. 설치 후 브라우저를 열지 않으려면 `install.cmd -NoLaunch`를 사용하세요. 특정 Python을 사용하려면 `install.cmd -PythonPath "C:\Python313\python.exe"`로 지정할 수 있습니다. 별도 `npm install`은 필요하지 않습니다.

## 자료 갱신 설정

설치 후 `.env.local`을 메모장으로 엽니다. 이 파일은 Git에서 제외되며 서버가 시작할 때 읽습니다.

```dotenv
HOST=127.0.0.1
PORT=4320
OTAKU_ADMIN_TOKEN=설치기가_생성한_개인_관리자_키
MAL_CLIENT_ID=본인이_발급받은_MyAnimeList_Client_ID
```

- **관리자 키**: `.env.local`의 `OTAKU_ADMIN_TOKEN` 값을 **사이트 안내·내 관심 → 관리자 자료 갱신**에 입력합니다. 키는 브라우저에 저장하지 않습니다. 개인 관리자 키가 들어 있는 파일을 GitHub나 다른 사람에게 공유하지 마세요.
- **애니 갱신**: [MyAnimeList API 설정](https://myanimelist.net/apiconfig)에서 본인의 Client ID를 발급받아 `MAL_CLIENT_ID`에 넣습니다. Client Secret은 입력하지 않습니다. 키가 없어도 포함된 애니 DB는 볼 수 있습니다.
- **원버튼 갱신**: 관리자 메뉴에서 전체 자료 / 라디오 전체 / 아이마스 일정·방송 / 개별 소스를 선택합니다. 최대 2개 소스가 실행되며, 중복 요청은 합치고 실패한 소스는 마지막 정상 DB를 유지합니다. 갱신은 파일 다운로드를 시작하지 않습니다.
- **과거 자료**: 관리자 메뉴의 접힌 영역에서 imas-db의 방송 소개, 지난 회차, 공연 목록, 세트리스트 원문을 선택해 가져옵니다.
- `.env.local`을 바꾼 뒤에는 서버 프로세스를 종료하고 `start.cmd`로 다시 시작해야 합니다. 실행 중인 서버가 있으면 `start.cmd`는 그 서버를 그대로 엽니다. 터미널에서 실행했다면 Ctrl+C로 종료할 수 있습니다.

자동 주기 갱신은 설정되어 있지 않습니다. 방송처별 공개 범위·인증·원본 사이트 변경에 따라 수집이 제한될 수 있습니다. 필요한 운영 환경 변수와 호스팅 방법은 [관리자 안내](ADMIN_SETUP.md)를 참고하세요.

## 볼 수 있는 것

- 오늘의 방송과 아이마스 일정, 통합 주간 캘린더와 장기 일정 구분
- 라디오 방송처·요일별 편성, 공식 프로그램 링크와 캐스트 방송
- 애니메이션 분기·요일별 편성, 캐스트·스태프·제작사 정보
- 아이마스 브랜드별 일정, 지난 행사·방송·라이브 자료
- 인물별 라디오·애니·아이마스 출연 정보
- 프로그램·작품·인물·제작사 관심과 관심 기준 필터
- 관심 JSON 내보내기·미리보기·합치기 복원, 이전 공개판 관심 파일 지원
- 전체 라이트·다크 테마, 재실행 후 페이지 필터 복원

관심·테마·필터는 **방문자의 브라우저**에 저장합니다. 서버 계정이나 로그인 기능은 없습니다. 브라우저 데이터를 지우거나 주소·포트·프로필이 바뀌면 다른 저장 공간이므로, 이전할 때 관심 파일을 먼저 내보내세요. 개인용 앱의 보관 파일, 다운로드, 후기 작성·개인 기록 기능은 공개하지 않습니다.

## 기본 DB와 데이터 보관

`seed/`에는 소유자의 인증·관심·후기·다운로드 내역을 제거한 조회용 메타데이터를 압축해 둡니다. 자료 기준과 항목 수는 [release-manifest.json](release-manifest.json), 파일 체크섬은 [seed/manifest.json](seed/manifest.json)에 있습니다. 첫 실행 시에만 복원하고 현재 DB를 덮어쓰지 않습니다.

실제 운영 DB는 `data/`, 수집 캐시는 `collectors/*/data/`에 저장합니다. `.env.local`, 가상환경, 실행 DB·캐시·로그는 Git에 올리지 않습니다. 서버를 이전할 때에는 이 운영 폴더들을 별도로 보존하세요.

방송 일정은 확인된 날짜와 참고 편성을 구분합니다. imas-db는 비공식 정보원이며 일정과 출연진은 원문에서 최종 확인해 주세요. 기본 DB에는 일부 지난 자료가 포함되어 있으며, 모든 과거 방송·라이브를 망라하지는 않습니다.

## macOS·Linux 및 서버 호스팅

Node.js 22.13 이상이 있으면 조회 화면은 다음으로 시작할 수 있습니다.

```sh
node --disable-warning=ExperimentalWarning server/public-main.mjs
```

수집 환경까지 설치하려면:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements-refresh.txt yt-dlp
PLAYWRIGHT_BROWSERS_PATH="$PWD/data/python-browsers" .venv/bin/python -m playwright install --with-deps chromium --only-shell
cp .env.example .env.local
```

운영자가 임의의 32자 이상 관리자 키와 MAL Client ID를 `.env.local` 또는 환경 변수에 설정합니다. Linux 브라우저 의존성 설치에는 관리자 권한이 필요할 수 있습니다. 외부 공개 시 `HOST=0.0.0.0`과 서비스 포트를 지정하고 HTTPS 프록시를 연결하세요. **GitHub Pages 같은 정적 호스팅으로는 실행할 수 없으며 Node 서버가 필요합니다.**

Dockerfile과 compose.yaml도 제공합니다. Windows 직접 실행과 앱 검사를 우선 검증했으며 Docker·macOS·Linux 전체 설치를 모두 실기 검증한 것은 아닙니다.

## 개발·점검

```sh
node scripts/prepare.mjs
node --disable-warning=ExperimentalWarning --test tests/*.test.mjs
node scripts/check-public.mjs
```

GitHub Actions에서 기본 DB 복원, 공개 API 차단, 관심 복원·필터 저장, 공개 파일 구성을 검사합니다. 수집기가 외부 사이트를 실제로 갱신하는 작업은 CI에서 실행하지 않습니다.

문제가 생기면 [Issues](https://github.com/augustcrasci/foryourotakulife/issues)에 발생한 화면·소스·오류 문구를 남겨 주세요. 관리자 키·쿠키·`.env.local` 내용은 첨부하지 마세요.
