# 개발 문서

Online Timer의 구조, 로컬 실행, 테스트, 배포 방법을 정리했습니다. 서비스 소개는 [README](../README.md)를 보세요.

## 기술 스택

| 영역 | 사용 기술 |
| --- | --- |
| 화면 | 바닐라 JavaScript(ES 모듈), CSS, [Vite](https://vite.dev) |
| 실시간 상태 | [Convex](https://www.convex.dev) (쿼리 구독 + 뮤테이션) |
| 호스팅 | Vercel (정적 사이트 + 서버리스 함수) |
| 링크 미리보기 이미지 | [satori](https://github.com/vercel/satori) + [@resvg/resvg-js](https://github.com/yisibl/resvg-js) |
| 글꼴 | Archivo Variable(숫자), IBM Plex Sans KR(한글), 직접 호스팅 |
| 테스트 | `node --test`(단위), Playwright(브라우저) |

프레임워크 없이 DOM을 직접 다룹니다. 런타임 의존성은 Convex 클라이언트와 글꼴뿐입니다.

## 폴더 구조

```
index.html          화면 마크업 전체(홈, 타이머 화면, 대화상자, 아이콘 스프라이트)
main.js             화면 상태, 라우팅, 공유, 조작 암호, 저장 목록, 테마
timer-model.js      타이머 상태 계산과 상태 전이(화면과 서버가 함께 씀), 입력 형식 정규식
live.js             Convex 클라이언트 연결과 구독, 뮤테이션 호출
legacy.js           예전 스냅샷 링크(#*…) 해석
reels.js            슬롯머신 숫자 롤링
tilt.js             마우스 위치·자이로센서를 읽어 화면 기울기 값(--tilt-x, --tilt-y)으로 기록
glass.js            버튼 위 포인터·손가락 위치를 기록(--gx, --gy)해 유리 버튼의 빛이 따라가게 함
time-input.js       시·분·초 입력(휠, 드래그, 방향키, 오전/오후)
calendar.js         날짜 입력용 달력 팝오버
guide-hint.js       홈 화면 스크롤 힌트
guide.js            ? 도움말 슬라이드
fonts.js            한글 글꼴 지연 로딩
style.css           디자인 토큰, 공통 컴포넌트, 테마 전환
create-view.css     홈(만들기) 화면
timer-view.css      타이머 화면, 숫자 릴
convex/             백엔드 스키마와 함수
api/                Vercel 함수(링크 미리보기)
public/             기본 미리보기 이미지
tests/              단위·브라우저 테스트
```

## 입체 표현(3D)

라이브러리 없이 CSS만으로 그립니다. `tilt.js`가 "화면을 어디서 보고 있는가"를 −1~1 두 값으로 `<html>`의 `--tilt-x`, `--tilt-y`에 적고, 나머지는 스타일시트가 처리합니다.

- **입력**: 컴퓨터에서는 창 안의 마우스 위치, 휴대폰·태블릿에서는 자이로센서(`deviceorientation`)입니다. 자이로는 기기를 쥔 평소 자세를 기준으로 삼고, 그 기준이 몇 초에 걸쳐 따라오므로 자세를 바꿔도 곧 다시 정면이 됩니다. iOS는 첫 탭에서 동작 센서 권한을 묻습니다(거절하면 평면 그대로).
- **숫자**: 타이머 화면의 시계(`.timer-clock`)와 홈의 다이얼(`.dial`)이 `perspective` + `rotateX/rotateY`(`--turn-*`)로 기울기를 향해 원근감 있게 돕니다. 숫자 자체에는 그림자나 옆면을 넣지 않습니다(겹쳐 보여 읽기 나빠짐).
- **나머지 요소**: 제목·버튼 등은 깊이(`--float`)에 따라 몇 픽셀씩만 이동합니다. 작은 글자는 회전시키지 않아 흐려지지 않습니다. 배경의 은은한 빛(`body::before`)은 반대로 움직입니다.
- **모션 줄이기**: `prefers-reduced-motion`에서는 기울기가 항상 0이라 화면이 평면 그대로입니다.
- 기울어진 숫자가 창 밖으로 나가 가로 스크롤이 생기지 않도록, 시계의 원근 거리는 표시 영역 너비에 비례합니다(`140cqi`).

## 유리 버튼(Liquid Glass)

버튼과 스위치는 유리판처럼 반응합니다. 재질과 움직임은 모두 `style.css`에 있고, `glass.js`는 빛이 맺힐 위치만 알려 줍니다.

- **재질**: 보조 버튼과 알약형 스위치는 반투명 판(`--pane`) + `backdrop-filter` + 테두리 빛(`--rim`)입니다. 뒤로 지나가는 것(예: 롤링 중인 숫자)이 흐리게 비칩니다. `--rim`은 기울기(`--tilt-*`)를 따라 움직입니다.
- **빛**: 각 버튼의 `::before`가 `--gx`, `--gy` 위치에 방사형 빛(`--glow`)을 그립니다. 마우스를 올리면 켜지고 포인터를 따라갑니다.
- **부풂**: 올리면 조금(`--swell-near`), 누르면 더(`--swell`) 커졌다가 `--ease-bounce`로 돌아옵니다. 넓은 버튼은 배율을 낮춰 가장자리 이동량을 비슷하게 맞춥니다.
- **터치**: 호버가 없으므로 `glass.js`가 누른 버튼에 `data-touch`를 붙이고, 손을 떼도 0.3초쯤 유지해 짧은 탭에서도 반응이 보이게 합니다.
- **모션 줄이기**: 빛은 그대로, 크기 변화는 없습니다.

## 라우팅

한 페이지 앱이며 주소로 화면을 고릅니다.

| 주소 | 화면 |
| --- | --- |
| `/` | 홈(타이머 만들기, 내 타이머 목록) |
| `/s/CODE` | 공유 링크. Vercel이 `api/share`로 보내 미리보기 태그를 붙이고, 앱은 `#s/CODE`로 해석합니다. |
| `#s/CODE` | 공유 코드로 여는 타이머 |
| `#/live/…` | 만든 사람의 접근 키가 담긴 비공개 주소(이 기기의 목록에서만 사용) |
| `#*…` | 서버 없이 상태를 주소에 담은 예전 스냅샷 링크 |

서버 타이머를 열면 `history.replaceState`로 주소창을 짧은 보기 링크(`/s/CODE`)로 바꿉니다. 주소를 그대로 복사해도 조작 키가 새지 않게 하기 위해서입니다. 조작 권한은 이 기기의 저장 목록에서 다시 찾습니다(`savedAccess`).

## 권한 모델

- **접근 키**: 타이머를 만들면 브라우저가 무작위 키를 만들고, 서버는 SHA-256 해시(`accessHash`)만 저장합니다. 키를 가진 사람(만든 사람)이 모든 조작과 삭제, 암호 설정을 할 수 있습니다.
- **공유 코드**: `shareLinks` 테이블에 코드의 해시와 대상(`view` / `control` / `manage` / `snapshot`)을 저장합니다. 공유하기 버튼은 항상 `view` 코드를 줍니다.
- **조작 암호**: `pinHash`에 `pin:roomId:암호`의 해시를 저장합니다. `unlock`에 맞는 암호를 보내면 그때의 `pinVersion`이 묶인 `control`(종료 시점 타이머는 `manage`) 코드를 받습니다.
  - 5번 틀리면 잠금(`pinFailures`, `pinLockedUntil`). 첫 잠금은 10분, 연속 잠금마다 두 배로 늘어 최대 24시간(`pinLocks`)이며, 맞는 암호를 넣거나 암호를 다시 설정하면 초기화됩니다. 잠금은 오류를 던지지 않고 결과 값으로 돌려줘, 실패 횟수 기록이 롤백되지 않게 합니다.
  - 암호를 바꾸거나 지우면 `pinVersion`이 올라가 이전에 발급한 코드가 모두 무효가 됩니다.
- **삭제**: `remove`는 접근 키를 가진 사람만 호출할 수 있고, 타이머와 그 타이머의 공유 코드(`by_room` 인덱스)를 함께 지웁니다.

## 백엔드(Convex)

`convex/schema.js`
- `timers`: 이름, 모드(`duration`, `deadline`, `immediate`, `scheduled`), 단계(`ready`, `running`, `paused`), 값과 기준 시각, 해시된 키와 암호.
- `shareLinks`: 공유 코드 해시와 대상.
- `rateLimits`: 요청 속도 제한용 토큰 버킷(`convex/rateLimit.js`).

`convex/timers.js`의 주요 함수

| 함수 | 역할 |
| --- | --- |
| `create` | 타이머 생성(선택적으로 조작 암호 포함) |
| `get`, `clock` | 타이머 상태 구독, 서버 시각 동기화 |
| `apply` | 시작·일시정지·재개·초기화·다시 시작·이름·종료 시점 수정 |
| `share`, `resolveShare` | 공유 코드 발급과 해석 |
| `authorize` | 키나 코드가 조작 권한을 주는지 확인 |
| `setPin`, `unlock` | 조작 암호 설정, 암호로 권한 얻기 |
| `remove` | 서버에서 타이머 삭제 |

상태 전이는 `timer-model.js`의 `transitionTimer`를 화면과 서버가 함께 씁니다. 화면에 보이는 시간은 `revision`, `anchorAt`, `valueMs`와 서버 시각 차이로 각 기기에서 계산하므로 매초 서버에 쓰지 않습니다.

시간 설정 타이머의 상한은 9,999,999시간(`MAX_HOURS`)입니다.

### 남용 방지

로그인이 없으므로 누구나 함수를 호출할 수 있습니다. 가장 큰 위험은 타이머를 무작위로 계속 만들어 Convex 무료 한도(저장 용량, 쓰기)를 채우는 것입니다.

**모든 쓰기는 Vercel 함수를 거칩니다.** 보기(실시간 구독, 공유 코드 해석, 권한 확인, 시각 맞추기)만 화면이 Convex에 직접 연결합니다.
- `/api/gate`: 행을 새로 만드는 호출(새 타이머·스톱워치, 스냅숏 공유 링크).
- `/api/write`: 나머지 쓰기(시작·정지 등 조작, 암호 설정·해제, 삭제, 실시간 타이머 공유 링크). 새 타이머 시간당 한도에 들어가지 않고, Convex의 타이머별 한도만 받습니다.
- 두 함수는 `WRITE_GATE_SECRET`을 붙여 Convex를 호출합니다. Convex의 모든 mutation은 이 비밀값이 없으면 데이터를 읽기도 전에 `forbidden`으로 거절합니다(`checkGate`). Convex 주소로 직접 호출해서는 아무것도 바꿀 수 없습니다.
- 비밀값은 Vercel 환경 변수(Production)에 한 번만 넣습니다. 빌드 명령이 `convex deploy` 뒤에 같은 값을 Convex 환경 변수로 넣습니다. 값이 없으면(로컬 개발, Preview) 검사는 꺼집니다.
- `npm run dev`에는 `/api` 함수가 없으므로 개발 모드 화면은 Convex를 직접 호출합니다.
- Convex 함수를 `internal`로 만들지 않은 이유: 그러려면 Vercel 함수가 Convex 관리자 키로 호출해야 하는데, Preview와 로컬 개발에는 쓸 수 있는 관리자 키가 없습니다. 대신 비밀값 검사를 첫 줄에 둡니다. 차이는 거절된 호출이 Convex 호출 수에 들어가느냐 정도입니다.

**새 행 요청은 이 순서로 검사합니다.**
1. Vercel 방화벽: IP당 시간당 60회. 넘으면 그 시간 창이 끝날 때까지 함수 실행 전에 429.
2. `/api/gate`: 같은 사이트의 JSON 요청만. 캡차 답이 있으면 Cloudflare에 확인합니다(한 번만 쓸 수 있고 5분이 지나면 무효, 실제 키에서는 용도(`action`)와 호스트도 확인).
3. Convex `admit`: 호출자(IPv4 주소 하나, 또는 IPv6 /64 네트워크 하나)당 시간당 60개. 공격이 의심되면 사람 확인(캡차)을 먼저 요구하고, 확인 전 요청은 세지 않습니다. 호출자는 비밀값을 섞은 해시로만 `rateLimits`(`caller:…`)에 저장합니다.
4. Convex `create`·`share`: 사이트 전체 한도(분당 30, 하루 500) 뒤에 저장.

**사람 확인(Cloudflare Turnstile)을 요구하는 경우** (`needsHumanCheck`, 하나만 해당해도):
- 이 호출자가 이번 시간에 이미 10개를 만들었을 때
- 사이트 전체에서 이번 분 또는 오늘 한도의 절반 이상이 쓰였을 때: 여러 IP·VPN·프록시로 나눠 오는 공격의 모습이라 모두에게 확인을 받습니다
- 요청이 이 사이트의 브라우저에서 온 것 같지 않을 때(`Origin`, `Sec-Fetch-Site`, `Accept-Language`, 브라우저 `User-Agent`가 없음)

확인 창은 `captcha.js`가 그때만 Cloudflare 스크립트를 불러와 띄웁니다. CSP는 `challenges.cloudflare.com`의 스크립트와 iframe만 추가로 허용합니다. `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY` 중 하나라도 없으면 사람 확인은 꺼지고 한도만 적용됩니다.

**우회 시도별 대응**

| 시도 | 막는 것 |
| --- | --- |
| Convex 주소로 직접 쓰기 | 비밀값 검사로 거절 |
| `X-Forwarded-For` 등 IP 헤더 위조 | Vercel이 덮어쓰는 `x-real-ip`만 사용 |
| IPv6 주소 바꾸기 | /64 단위로 묶어 셈 |
| VPN·프록시·여러 IP로 분산 | 사이트 전체 사용량이 늘면 모두에게 캡차, 그래도 분당 30·하루 500 상한 |
| 스크립트·헤드리스 브라우저 | 브라우저 헤더 검사로 캡차, Cloudflare가 자동화·데이터센터 IP를 더 엄격히 검사 |
| 캡차 답 재사용 | Cloudflare가 한 번 쓴 답을 거절 |
| 사람이 캡차를 대신 풀어 주는 서비스 | 막을 수 없음. 비용이 들게 만들 뿐이며 하루 500 상한이 최종 한계 |
| 읽기(구독·조회) 대량 호출 | 막을 수 없음. 데이터는 바뀌지 않지만 Convex 호출 수에 들어감 |

Convex 쪽 한도(`convex/rateLimit.js`의 `LIMITS`)는 전역 또는 타이머 단위입니다.

| 대상 | 버킷 | 한도 |
| --- | --- | --- |
| `create` (새 타이머) | 전역 | 분당 30, 하루 500 |
| `share` 스냅숏 링크 | 전역 | 분당 30, 하루 500 |
| `share` 타이머 링크 | 타이머별 | 분당 30 |
| `apply` | 타이머별 | 초당 5, 순간 20 |
| `setPin`, `remove` | 타이머별 | 분당 10 |
| `unlock` | 타이머별 | 분당 10 (틀린 암호 잠금과 별도) |

- 하루 한도로 하루에 늘어나는 데이터는 1MB를 넘지 않습니다. IP 여러 개로 방화벽을 피해도 이 상한은 그대로입니다.
- 한도를 넘으면 `ConvexError('rateLimited')`를 던지고 아무것도 쓰지 않습니다. 화면은 "요청이 너무 많습니다"를 보여 줍니다. 전역 한도에 닿으면 정상 사용자의 생성도 잠시 막힙니다.
- 타이머별 버킷은 타이머가 존재하고 권한 확인을 통과한 뒤에만 만들어지므로, 없는 방 이름으로 행을 늘릴 수 없습니다. `remove`가 함께 지웁니다.
- 문자열 인자는 해시·조회 전에 길이를 확인합니다(`capped`, 이름 30자·스냅숏 2048자). 이름에는 제어 문자를 받지 않습니다.
- 데이터는 자동으로 지우지 않습니다.
- 막을 수 없는 것: 거절된 호출도 Convex 함수 호출 수에는 들어갑니다. Convex 주소는 공개되어 있고 앞에 방화벽을 둘 수 없으므로, 아주 많은 요청을 보내면 호출 수 한도는 소모될 수 있습니다. 저장 용량과 쓰기는 위 한도로 막힙니다. 사용량 알림으로 감시합니다.

## 링크 미리보기

- `vercel.json`이 `/s/:code`를 `api/share.js`로 보냅니다. 이 함수는 빌드된 `index.html`에 해당 타이머의 제목·설명·이미지 메타 태그를 넣어 돌려줍니다. 사람에게는 그대로 앱이 열립니다.
- `api/og.js`는 1200×630 PNG를 만듭니다. 앱과 같은 흰 바탕에 큰 숫자 구성이며 satori로 SVG를 그리고 resvg로 PNG로 바꿉니다.
  - 한글 글꼴은 unicode-range로 나뉜 Plex KR 조각 중 카드 글자에 필요한 것만 읽습니다.
  - satori는 글꼴을 이름으로 캐시하므로 조각마다 고정된 이름을 씁니다.
- 이미지 주소에는 분 단위 값(`v`)을 붙여, 주소로 캐시하는 메신저도 진행 중인 타이머 이미지를 갱신하게 합니다.
- 함수는 빌드 때 `vite.config.js`가 내보내는 `dist/convex.json`에서 Convex 주소를 읽습니다.
- 비용 방어:
  - 이미지는 정해진 주소에서만 그립니다. `/api/og`(기본 카드, CDN 1일 캐시)와 `/api/og?code=CODE&v=분`(현재 분 ±2)만 렌더하고, 다른 쿼리나 형식이 틀린 코드, 없는 코드는 이 주소로 리다이렉트합니다. 임의의 쿼리로 CDN 캐시를 우회해 렌더를 반복시킬 수 없습니다.
  - `/s/CODE`는 형식이 틀린 코드면 하루, 없는 코드면 1분 동안 CDN에 캐시합니다. `index.html`은 함수 인스턴스 메모리에 1분 동안 둡니다.
  - Convex 조회는 2.5초, 함수 전체는 10초(`maxDuration`)를 넘기지 않습니다.

## 화면 구현 메모

- **숫자 릴**(`reels.js`): 각 숫자는 실제 글자(투명)를 그대로 두고, `::after`에 이전·현재·다음 숫자 세 줄만 그려 `--f` 값으로 움직입니다. 긴 0~9 띠를 쓰면 고해상도 화면에서 GPU 텍스처 한도를 넘어 끝에서 튀었기 때문입니다.
  - 띠의 줄 간격은 1em이라 숫자가 0.29em 간격으로 바로 뒤따라옵니다. 창(마스크)은 숫자보다 위아래로 `--reel-reach`만큼 더 크고, 그 구간에서 완만하게 사라집니다(가장자리 쪽이 가장 완만).
  - 각 숫자는 줄에서 떨어진 거리에 따라 옅어집니다(`presence`, CSS의 `--upper`·`--lower`). 0.45줄까지는 온전하고, 정확히 한 줄 떨어지면 0이 됩니다. 그래서 롤이 끝날 때 밀려난 숫자는 이미 사라져 있고, 보이는 상태에서 갑자기 지워지는 일이 없습니다.
  - 스프링이 목표를 살짝 지나칠 때 그 너머 숫자가 비치지 않도록, 이번 롤이 실제로 지나가는 줄(`reelSpan`)만 그리고 나머지는 비워 둡니다. 멈춘 상태에서는 현재 숫자 한 줄만 있습니다.
  - 여러 숫자가 함께 바뀔 때는 모두 동시에 돌기 시작하고, 멈추는 순서만 왼쪽부터 차례입니다.
  - 하나의 `requestAnimationFrame` 루프가 모든 릴을 움직입니다.
  - 움직임은 초기 속도가 있는 감쇠 스프링입니다. 감쇠비는 이분 탐색으로 정해, 한 칸이든 여러 칸이든 넘침 정도가 같습니다.
  - 스프링의 남은 오차는 마지막 40% 구간에서 부드럽게 없애(`land`) 끝에서 끊기지 않습니다.
  - 움직이는 중에 새 값이 오면 경로를 이어서 휘게 합니다(`retarget`).
  - 위아래 가장자리는 실제 글리프 높이에 맞춘 마스크로 흐리게 처리합니다.
- **모션**: 스프링 이징은 CSS `linear()` 토큰(`--ease-spring`, `--ease-bounce`)으로, 시간은 `--motion-*` 토큰으로 관리합니다. 일부 테스트가 이 토큰 값을 읽습니다.
  - **픽셀과 퍼센트가 섞인 값 사이를 애니메이션하지 않습니다.** Safari는 페이지 확대 배율이 100%가 아닐 때 이런 전환(`translateX(calc(100% + 간격))`, `left: 4px → calc(50% + 2px)`, `width: 100px → 50%` 등)에서 퍼센트에 배율을 한 번 더 곱해, 목표를 지나쳤다가 끝에서 튑니다. 퍼센트끼리, 픽셀끼리는 괜찮습니다. 세그먼트 표시기는 그래서 등록한 숫자 속성(`@property --segment-index`)을 전환하고, 위치는 매 프레임 그 숫자로 계산합니다. Playwright의 WebKit은 확대 배율을 바꿀 수 없어 이 문제를 자동 테스트로 잡지 못하므로, 실제 Safari에서 ⌘+로 확대해 확인합니다.
- **테마**: 처음에는 기기 설정을 따릅니다. 버튼으로 고른 값은 기기 설정과 다를 때만 `sessionStorage`에 저장하고, 기기 설정이 바뀌면 지웁니다. `index.html`의 인라인 스크립트가 첫 화면을 그리기 전에 클래스를 붙여 깜빡임을 막습니다.
  - 전환은 View Transitions API와 `@property --reveal` 원형 마스크를 씁니다. 애니메이션은 `fill: forwards`로 두고, 전환이 끝나면 취소해 마지막 프레임 깜빡임을 없앱니다.
- **메뉴와 대화상자**: Popover API와 `<dialog>`를 씁니다.
- **브라우저 저장소**

  | 저장소 | 키 | 내용 |
  | --- | --- | --- |
  | `localStorage` | `liveTimers` | 서버 타이머 목록(접근 키나 조작 코드 포함) |
  | `localStorage` | `timerList` | 이 기기에만 있는 타이머 목록 |
  | `localStorage` | `guide.dial` | 힌트 표시 횟수와 학습 여부 |
  | `localStorage` | `createBlockedUntil` | 새 타이머를 다시 만들 수 있는 시각 |
  | `sessionStorage` | `theme` | 탭 단위 테마 선택 |

  저장소를 쓸 수 없는 환경에서도 동작하도록 모든 접근을 `try`로 감쌉니다.

## 로컬 실행

Node.js 24를 사용합니다.

```bash
npm ci
```

로컬 Convex 백엔드를 켭니다. 처음 실행하면 Convex가 실행 파일을 내려받고 `.env.local`에 개발용 주소를 적습니다.

```bash
CONVEX_AGENT_MODE=anonymous npm run dev:backend
```

다른 터미널에서 화면을 띄웁니다(`http://127.0.0.1:5173`).

```bash
npm run dev
```

`npm run dev`에는 `api/` 함수가 포함되지 않아 `/s/CODE` 주소의 미리보기 태그와 `/api/og` 이미지는 로컬에서 나오지 않습니다. 앱은 `#s/CODE` 주소로 같은 타이머를 엽니다. 함수까지 확인하려면 `vercel dev`를 쓰거나 Preview 배포에서 확인합니다.

## 테스트

단위 테스트(`tests/timer.test.js`): 타이머 계산, 입력 형식, 시간 상한.

```bash
npm test
```

브라우저 테스트(`tests/*.spec.js`): 여러 화면 크기, 실시간 동기화, 조작 암호와 잠금, 삭제, 힌트와 도움말, 마우스·자이로 기울기, 유리 버튼 반응. 로컬 백엔드와 화면이 켜져 있어야 합니다.

```bash
npx playwright install chromium
```

```bash
npm run test:e2e
```

이미 Chrome이 설치되어 있으면 Chrome으로 실행할 수 있습니다.

```bash
PLAYWRIGHT_CHANNEL=chrome npm run test:e2e
```

- 기본 대상은 화면 `http://127.0.0.1:5173`, Convex `http://127.0.0.1:3210`입니다.
- 다른 환경에서 돌리려면 `E2E_BASE_URL`과 `E2E_CONVEX_URL`을 지정합니다. 테스트는 그 백엔드에 테스트용 타이머를 만듭니다.

빌드:

```bash
npm run build
```

## 배포(Vercel + Convex)

`main`에 병합하면 Vercel이 운영 환경에 배포합니다. 빌드 명령(`vercel.json`)은 `convex deploy`로 백엔드를 먼저 배포하고, 그 주소를 `VITE_CONVEX_URL`로 넣어 Vite 빌드를 실행합니다.

처음 설정할 때:

1. Vercel 프로젝트에 Convex를 연결합니다. Vercel Marketplace에서 Preview와 Production을 선택하고 변수 접두사는 비워 둡니다.
2. 각 환경에 맞는 `CONVEX_DEPLOY_KEY`가 있는지 확인합니다. Preview에는 Preview 배포 키, Production에는 Production 배포 키를 씁니다. 배포 키는 서버 빌드 환경에만 둡니다.
3. Preview 배포에서 두 브라우저로 같은 링크를 열어 동기화, 조작 암호, 링크 미리보기를 확인한 뒤 운영에 반영합니다.

### 운영 보호 설정 체크리스트

코드 밖에서 대시보드로 거는 설정입니다.

- **Vercel Firewall**: `/api/gate`에 IP당 시간당 60회를 넘으면 그 시간 창이 끝날 때까지 429를 돌려주는 rate limit 규칙이 하나 있습니다. 현재 요금제는 rate limit 규칙을 하나만 허용해서(추가 규칙은 402로 거절됨) 링크 미리보기 경로(`/api/og`, `/api/share`, `/s/*`)에는 IP 제한이 없고, 코드의 캐시 방어만 있습니다. 여러 사람이 함께 쓰는 메신저 미리보기 서버 IP가 막히는 일을 피하려고 이렇게 골랐습니다.
- **`WRITE_GATE_SECRET`**: Vercel 프로젝트의 Production 환경 변수에 무작위 값(예: `openssl rand -hex 32`)이 있어야 합니다. 바꾸면 다음 배포에서 Convex에도 반영됩니다.
- **Cloudflare Turnstile**: Cloudflare 대시보드 → Turnstile에서 위젯을 만들고(모드: Managed, 호스트 이름: 운영 도메인), 사이트 키를 `TURNSTILE_SITE_KEY`, 비밀 키를 `TURNSTILE_SECRET_KEY`로 Vercel Production 환경 변수에 넣습니다. 넣은 뒤 다시 배포해야 적용됩니다. 공격이 의심되면 Firewall에서 **Attack Challenge Mode**를 켭니다(사람은 브라우저 확인 후 통과, 봇은 차단).
- **Vercel Spend Management**: 팀 설정 → Billing에서 지출 상한과 알림을 켭니다. 상한에 닿으면 프로젝트를 일시 중지하도록 할 수 있습니다.
- **Convex 사용량**: 대시보드의 Usage에서 함수 호출·DB 대역폭·저장 용량을 확인하고, 플랜 한도 알림을 켭니다. 갑자기 `rateLimited` 오류가 늘면 공격 신호입니다.
- Convex 주소(`*.convex.cloud`)는 공개되어 있고 Vercel 방화벽을 거치지 않으므로, Convex 쪽 방어는 위 함수 단위 한도가 전부입니다.

참고: [Convex Vercel 배포 문서](https://docs.convex.dev/production/hosting/vercel)
