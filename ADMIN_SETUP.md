# 관리자·호스팅 안내

이 안내는 여러 사람이 접속하는 웹 서버용입니다. Windows의 install.cmd와 start.cmd는 이 PC 전용으로 실행합니다. 이때는 관리자 키 없이 설정 → 서비스 연결과 자료 갱신을 사용하세요. 웹 서버는 npm start로 실행하세요.

Windows에서 웹 서버를 처음 설치할 때는 `install.cmd -NoLaunch`를 실행한 뒤 `npm start`를 사용합니다. 1인용 설치판과 같은 포트에서 동시에 실행할 수 없습니다.

## 설정

| 변수 | 기본값 / 용도 |
| --- | --- |
| `HOST` | `127.0.0.1`. 외부 연결을 받을 서버만 `0.0.0.0` 지정 |
| `PORT` | `4320` |
| `OTAKU_ADMIN_TOKEN` | 32자 이상 비밀키. Windows 설치기가 생성. 관리자 갱신 인증용 |
| `MAL_CLIENT_ID` | 운영자 자신의 MyAnimeList Client ID. 애니 갱신에 필요 |
| `PYTHON_PATH` | 다른 Python을 사용할 때 실행 파일 절대 경로. 기본은 앱 `.venv` |
| `YTDLP_PATH` | 다른 yt-dlp를 사용할 때 실행 파일 절대 경로. 기본은 앱 `.venv` |
| `PLAYWRIGHT_BROWSERS_PATH` | 다른 수집 브라우저 경로. 기본은 `data/python-browsers` |

`.env.local`을 서버 시작 시 읽고, 이미 지정된 프로세스 환경 변수가 우선합니다. 인증을 바꾼 뒤 서버를 재시작하세요. Git에 비밀키를 커밋하지 않습니다. 공개 자료 수집에 불필요한 개인 로그인 쿠키를 운영 서버로 옮기지 마세요.

## 서버 실행과 종료

`start.cmd`는 Windows 서버를 숨겨 실행하고 같은 폴더·포트의 서버가 있으면 재사용합니다. 완전히 종료하거나 `.env.local`을 바꾼 뒤 재시작하려면 작업 관리자에서 이 폴더의 `server/public-main.mjs`를 실행 중인 Node 프로세스를 종료하세요. 다른 Node 앱을 종료하지 않도록 명령줄을 확인합니다.

터미널에서 직접 실행하면 종료를 관리하기 쉽습니다.

```sh
node --disable-warning=ExperimentalWarning server/public-main.mjs
```

종료는 Ctrl+C입니다. 갱신 중 서버를 종료하면 작업이 중단되므로 완료 후 종료하세요. 로그는 `data/logs/`에 있습니다.

## Docker

`.env.example`을 `.env.local`로 복사하고 관리자 키·MAL 키를 채운 뒤:

```sh
docker compose up --build -d
docker compose logs -f
docker compose down
```

접속 주소는 `http://127.0.0.1:4320`입니다. 운영 DB와 수집 캐시를 named volume에 보관합니다. `docker compose down -v`는 자료를 삭제하므로 보존할 때 사용하지 마세요. `.env.local`은 이미지에 복사하지 않습니다. 외부 공개 시 TLS 프록시와 방화벽을 운영 환경에 맞게 설정하세요.

## 운영 범위

모든 변경 API는 웹 서버 모드에서 차단하고, 관리자 자료 갱신만 인증 후 허용합니다. 관리자도 라디오 파일 다운로드·개인 보관함·개인 기록 API를 사용할 수 없습니다. 방문자 관심은 방문자 브라우저에만 저장됩니다.

DB 교체와 자료 수집은 별도입니다. `git pull`은 코드를 갱신하고, 관리자 메뉴는 원본 자료를 갱신합니다. 새 seed 파일을 받아도 기존 운영 DB를 자동으로 덮어쓰지 않습니다.
