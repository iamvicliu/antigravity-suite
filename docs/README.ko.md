# Antigravity Suite

[简体中文](../README.md) · [English](README.en.md) · [日本語](README.ja.md) · **한국어** · [Español](README.es.md)

> **macOS / Windows용 Google Antigravity를 더 편하게: 한국어 사용자도 바로 쓸 수 있는 중국어/영어 즉시 전환 UI, 자리 비움 중 Dock 알림, 초고속 모바일 원격 제어 및 질문·권한 카드 터치 응답, 긴 대화 멈춤 방지.**
> **메모리 상에서만 실행되며 공식 앱 바이너리나 Apple 서명을 절대 변경하지 않습니다. 공식 업데이트에 영향이 없고 언제든 끌 수 있습니다.**

<p align="center">
  <img src="../assets/mac-preview.png" alt="Antigravity Suite macOS 데스크톱 전체 화면 미리보기" width="100%">
</p>
<p align="center"><sub>화면 구성: 대화 빠른 전환, 상단 컨텍스트·할당량 표시, 입력창 빠른 명령 및 우측 하단 내비게이션</sub></p>

바로가기: [핵심 기능](#핵심-기능) · [1분 설치](#1분-설치-macos) · [일상 명령 및 제거](#일상-명령-및-제거) · [보안 원칙](#보안-원칙) · [고급 및 개발자 안내](#고급-및-개발자-안내)

---

## 핵심 기능

### 1. 🇨🇳 간체 중국어 / 영어 UI 즉시 전환 (토큰 소모 없음)

- 메뉴와 설정 창뿐만 아니라 AI의 영어 Thinking 과정과 시스템 생성 영어 대화 제목도 로컬 캐시로 번역하여 **모델 할당량을 소모하지 않습니다**.
- 중국어 모드에서는 **영어 대화 제목 자동 중국어 저장** 설정이 기본으로 켜져 있어(**`⚙️` → `🌐 Language & Appearance`** 에서 전환 가능), 시스템이 만든 영어 요약 제목을 공식 대화 제목에 저장해 데스크톱·검색·모바일에서 일관되게 표시하며 수동으로 바꾼 제목(영문 포함)은 절대 덮어쓰거나 자동 번역하지 않습니다.
- 펼쳐서 읽는 중인 사고 과정은 새 메시지 수신 시 접히지 않습니다.
- **`⚙️` → `🌐 Language & Appearance`** 에서 재시작 없이 언제든 원래 영어 UI로 전환할 수 있습니다.

### 2. 🔔 macOS Dock 미확인 및 상태 알림

> **웹 서핑이나 메신저 확인 중에도 화면을 오가지 않고 Dock 아이콘만 봐도 진행 상태와 승인 대기를 바로 파악할 수 있습니다.**

<p align="center">
  <img src="../assets/dock-preview.jpg" alt="macOS Dock 미확인 배지 및 상태 캡슐 실제 화면" width="86%">
</p>

| 현재 상태 | 우측 상단 배지 | 하단 캡슐(실제 UI 표기) | 설명 |
| :--- | :--- | :--- | :--- |
| 답변 생성 중(미확인 없음) | — | 🔵 `Working` / `生成中` | 백그라운드에서 작업 진행 중 |
| 완료된 새 답변 있음 | 🔵 파란 숫자 | 🔵 `Unread` / `新回复` | 여러 창 중복 제거 후 개수 합산 표시 |
| 작업 또는 카드 승인 대기 | 🔴 빨간 숫자 | 🔴 `Approve` / `待审批` | 사용자 확인 필요 |
| 고위험 명령 경고 대기 | 🔴 빨간 경고 | 🚨 `High Risk` / `高危待批` | 처리할 때까지 최우선 상주 |

- **창으로 돌아오면 자동 해제, 승인 알림은 유지**: 창으로 복귀하면 파란 미확인 배지는 자동 해제되며 빨간 승인 배지는 처리 전까지 유지됩니다(**`⚙️` → `🌐 Language & Appearance`** 에서 숫자 배지만 표시 모드로 전환 가능).
- **독립 서명 헬퍼(`macOS 13.0+`)**: 전용 서명 앱인 **`AntigravityDockOverlay.app`** 을 통해 재시작이나 공식 앱 업데이트 후에도 손쉬운 사용 권한이 풀리지 않습니다. 최초 사용 시 **`⚙️` → `🌐 Language & Appearance`** 에서 **Grant Access** 를 눌러 손쉬운 사용 목록의 **`AntigravityDockOverlay`** 를 허용하세요(목록에 보이지 않으면 아래 **Reveal in Finder** 로 찾아 바로 끌어다 놓거나 **Copy App Path** 로 복사해 `⌘⇧G` 로 지정, 기존 항목이 작동하지 않으면 `-` 로 삭제 후 다시 추가하면 몇 초 안에 자동 활성화됩니다). **Test Alert** 로 바로 미리 볼 수 있습니다.
- **원클릭 Dock 확장 런처(무패치)**: **`⚙️` → `🌐 Language & Appearance`** 의 **macOS Dock Enhanced Launcher** 카드에서 보라색 번개 배지 아이콘(`Antigravity 增强启动器.app`)의 Dock 고정·갱신·Finder 위치 확인·제거(`~/Applications` 앱 번들 함께 삭제)를 한 번에 처리할 수 있습니다(`ag-context-meter install-launcher` CLI도 지원).

### 3. 📱 모바일 / PC 초고속 원격 제어 (공식보다 훨씬 빠름)

> **PC 앞을 떠나 있어도 진행 상황 확인, 메시지 전송, 선택 카드 응답까지 모두 가능하며 같은 Wi-Fi에서는 즉시 연결, 외출 시에는 암호화 터널로 자동 전환됩니다.**

<p align="center">
  <img src="../assets/mobile-preview.jpg" alt="모바일 PWA 원격 제어 화면 미리보기" width="88%">
</p>

- **QR 스캔 후 네이티브 앱처럼 사용**: 우측 상단 **`📱 Remote`** 에서 QR을 스캔해 홈 화면에 추가하면 전체 화면으로 동작하며, 좌우 스와이프 대화 전환, 이미지/파일 첨부, 웹 푸시 알림 및 홈 아이콘 배지(내용 숨김 옵션 포함)를 지원합니다.
- **수백 턴 대화도 끊김 없이 즉시 전환**: LAN 직접 연결과 고성능 캐싱으로 여러 대화를 오가도 지연 없이 열리며 데스크톱의 백그라운드 작업을 방해하지 않습니다.
- **모바일에서 질문·권한 카드 직접 터치**: 단일/다중 선택, 직접 입력 질문 카드와 권한 확인 카드를 폰에서 바로 눌러 제출할 수 있습니다. 일반 카드는 본문을 가리지 않도록 기본 접힘 상태로 표시되며(접고 펼 때도 초안과 진행 상태 유지), 고위험 승인은 기본 펼침과 수동 접기를 모두 지원합니다. **데스크톱이 다른 대화에 머물러 있어도 백그라운드 대기 중인 대화의 카드를 불러와 안전하게 처리합니다.**
- **워크스페이스·프로젝트 및 독립 대화 관리**: 프로젝트 그룹 정렬(빈 프로젝트와 48시간 비활성 프로젝트 자동 접기), 다중 폴더 프로젝트 생성/수정, 독립 대화에서 바로 새 대화 생성, 예약 자동화 작업의 친화적 이름 표시 및 클라우드 대화 호환을 지원하며, 재시작 후에도 데스크톱 포커스로 돌아가지 않고 마지막 대화를 복원합니다.
- **파일·오디오/비디오 미리보기 및 메시지 수정·철회**: 문서·코드·웹 페이지와 함께 **오디오 및 비디오 스트리밍 재생**(탐색 지원)을 바로 제공하며, 모델·추론 깊이 변경, **이미 보낸 메시지 제자리 수정 재전송 및 철회**(기본적으로 로컬 코드 변경 보존, 파일 롤백 시 2단계 확인), 사고 과정은 기본 접힘 상태를 유지하고「译文」버튼 클릭 시에만 수동 중국어 번역(데스크톱 로컬 캐시 공유 및 원문/번역문 전환, 본문 없는 순수 사고 턴은 접힌 카드로 노출하며 완료 턴 이상 시 원클릭 복구 배너 제공), 대기열 메시지 관리를 지원합니다(태블릿/데스크톱 와이드 화면 및 좌우 사이드바 고정/서랍 전환 지원, `Enter` 줄바꿈, `Cmd/Ctrl + Enter` 전송).
- **인용 추가 질문·전체 검색 및 작업 추적**: 각 대화의 `⋯` 메뉴(모바일 길게 누르기)로 이름 변경, 고정, 읽음/안 읽음 전환, 대화 ID 복사, 보관/복원, 확인 후 영구 삭제를 지원하며 프로젝트 필터링 교차 검색(`Cmd/Ctrl + K`), `/`·`@` 자동 완성, **Quote 인용 추가 질문**, **BTW 보조 질문**(`/btw`, 사이드바에 대기/실행 중/오류/새 업데이트 배지를 실시간 표시하고 클릭 시 패널로 바로 이동), **서브에이전트 및 백그라운드 작업 실시간 카운트다운** 패널을 제공합니다.
- **컴팩트 모바일 상단 바 및 원격 통합 설정**: 모바일 상단 바에 컨텍스트와 **할당량 / 사용량 / 프로젝트** 통합 드로어를 배치해 소스·기간별 내역과 보관 대화를 포함한 프로젝트별 누적 사용량을 확인할 수 있으며, 좌측 사이드바 우측 하단의 **원격 통합 설정**에서 외관, 프롬프트 동기화, 전송 키·기기별 표시 설정 및 자동 압축/안전 자동 승인 연동을 한곳에서 관리합니다.

### 4. ⚡ 빠른 프롬프트 및 원클릭 문구 다듬기

<p align="center">
  <img src="../assets/composer-preview.png" alt="빠른 프롬프트 및 원클릭 다듬기 화면" width="96%">
</p>

- **기본 명령 14종 + 인기 템플릿 10종** 내장, **`⚙️` → `⚡ Chat & Efficiency`** 에서 자유롭게 추가·편집할 수 있습니다.
- **입력 vs ⚡즉시 전송 구분**: 입력창에 작성 중인 초안이 있을 때는 자동으로 입력 전용으로 바뀌어 실수 전송을 막습니다(`⌘/Ctrl + 클릭`으로 반전).
- **문장 다듬기 & 다음 문장 추천**: 가벼운 모델로 구어체 요청을 명확하게 정리하고(`↩` 되돌리기 지원), 응답 완료 후 **`Tab` / `→`** 키로 상황에 맞는 후속 지시를 바로 채울 수 있습니다.

### 5. 📊 대화 멈춤 방지 압축, 할당량 대시보드 및 고위험 차단

<p align="center">
  <img src="../assets/quota-preview.png" alt="상단 컨텍스트 링, 할당량 배지 및 하단 상태 바" width="84%">
</p>

- **대화가 멈추기 전에 미리 슬림화**: 문맥이 가득 차 수 분간 멈추기 전에 하단 바가 미리 경고하고 원클릭 **`⚡ /compact`** 및 유휴 시 자동 압축을 실행합니다(**`⚙️` → `⚡ Chat & Efficiency`** 에서 설정 가능).
- **할당량과 속도 한눈에 보기**: 상단 원형 게이지, **Gemini 4 및 Claude / GPT** 5시간·주간 한도와 초기화 카운트다운(5시간 한도가 비활성화된 경우 주간 한도로 자동 폴백하며 신규 모델도 공유 풀에 자동 귀속), 실시간 속도와 참고 비용을 기본 표시하며 사용량 패널에서 **Token 통계 / 프로젝트별 / API 참고 비용** 전환을 지원합니다(보관 및 과거 대화를 포함한 프로젝트별 누적과 대화별 상세 내역 확인 가능; 미니멀 모드는 **`⚙️` → `🌐 Language & Appearance`**, 요금제 설정은 **`⚙️` → `📊 Plan & Subscription`**).
- **엄격한 고위험 차단**: 파괴적인 명령(재귀 삭제, 강제 git 초기화, sudo, 암호 저장소 항목 수정/삭제 등)은 빨간 경고 테두리로 차단합니다. **안전 작업 자동 승인을 켜두더라도 고위험 명령, 질문 선택 카드, 권한 확인 창은 절대 자동으로 클릭하지 않습니다.**

### 6. 🧰 데스크톱 편의 도구 및 원클릭 업데이트

<p align="center">
  <img src="../assets/shortcuts-preview.png" alt="Cmd+1..9 빠른 대화 전환 및 플로팅 내비게이션" width="58%">
</p>

| 도구 | 단축키 / 위치 | 편리한 점 |
| :--- | :--- | :--- |
| **대화 빠른 전환** | `⌘1`–`⌘9` / `⌘⇧[` / `⌘⇧]` / `⌃Tab` | `⌘` 를 길게 눌러 번호 배지를 보고 상위 9개 대화로 바로 이동 |
| **긴 메시지·코드 블록 접기** | **`⚙️` → `⚡ Chat & Efficiency`** | 긴 코드 블록과 이전 답변을 자동 접기(최신 답변은 펼침 유지), 모바일 동기화 |
| **플로팅 탐색 바** | 대화 영역 우측 | 맨 위, 맨 아래, 이전/다음 턴으로 한 번에 이동 |
| **미리보기 즉시 편집** | 미리보기 창 `Edit` + `⌘S` | Markdown 문서나 코드를 바로 수정·저장 |
| **파일 링크 우클릭 메뉴** | 대화창 파일·폴더 링크 우클릭 | 디코딩된 전체 경로를 표시하고 「Finder에서 보기 / 기본 앱으로 열기」와 「파일 복사(메신저에 바로 붙여넣기) / 파일 경로 복사(줄 번호 자동 포함)」를 그룹으로 제공 |
| **프로젝트 그룹 및 대화 폴더(독립 토글)** | 데스크톱 사이드바 / 모바일 드로어 / **`⚙️` → `🌐 Language & Appearance` → `Desktop Feature Toggles`** | 두 기능 모두 기본 비활성화(기존 폴더 사용자는 업그레이드 시 자동 유지)이며 양단 실시간 동기화: 프로젝트별 접기·정리를 지원하는 **프로젝트 그룹**과 프로젝트 간 핵심 대화를 모으는 **대화 폴더**(모바일 전용 탭 지원)를 단독 또는 동시 사용 가능, 오작동 초기화 방지 및 로컬 이중 백업 내장 |
| **통합 설정 및 5종 테마** | 우측 상단 **`⚙️`** | 모든 기능을 한곳에서 관리하며 다크/라이트 및 색상을 모바일과 연동 |

- **재시작 없는 즉시 업데이트**: GitHub에 새 버전이 올라오면 **`⚙️`** 에 빨간 점이 켜지며 클릭 한 번(또는 `ag-context-meter update`)으로 바로 적용됩니다(`git clone` 설치 시 지원).

---

## 1분 설치 (macOS)

**macOS / Windows** + **Google Antigravity (`2.32.x–2.41+` 지원)** + **Node.js `22.4.0+`** 환경에서 동작합니다(Dock 알림은 macOS 전용).

```bash
git clone https://github.com/iamvicliu/antigravity-suite.git ~/.local/share/antigravity-suite
cd ~/.local/share/antigravity-suite
./scripts/setup-macos-cdp.sh
```

필요 시 `~/.local/bin` 을 `PATH` 에 추가하고 상태를 확인하세요:

```bash
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
source ~/.zshrc
ag-context-meter status
```

> 설치 직후 **`📱 Remote`** 와 **`⚙️`** 가 보이지 않으면 **`⌘Q` 로 Antigravity를 완전히 종료한 뒤 다시 실행**하거나 `ag-context-meter restart` 를 실행하세요.

---

## 일상 명령 및 제거

> **구분 안내**: `stop` 은 **이번 실행에만 일시 해제**, `auto-off` 는 **이후 실행 시 자동 로드 끄기**입니다.

| 명령어 | 설명 |
| :--- | :--- |
| `ag-context-meter status` | 활성 기능 및 공식 앱 무변조 확인 |
| `ag-context-meter remote` | 터미널에서 QR 코드, 연결 URL 및 터널 상태 확인 |
| `ag-context-meter update` | 최신 업데이트를 받아 재시작 없이 바로 반영 |
| `ag-context-meter stop` | 이번 세션 동안만 확장 기능을 일시 해제 |
| `ag-context-meter auto-off` / `auto-on` | 실행 시 자동 적용 비활성화 또는 재활성화 |
| `ag-context-meter restart` | 확장 기능을 포함해 Antigravity 안전 재시작 |

**완전 제거 방법 (2단계, 공식 앱은 그대로 유지)**:

```bash
# 1단계: 자동 실행 해제 및 스위트 파일 삭제
~/.local/bin/ag-context-meter auto-off 2>/dev/null || true
rm -f ~/Library/LaunchAgents/com.$(id -un).ag-live-helper.plist ~/Library/Logs/antigravity-hans.log
rm -rf ~/Applications/"Antigravity 增强启动器.app" ~/.local/bin/ag-context-meter ~/.local/share/antigravity-suite ~/.local/share/antigravity-context-viewer
```
*(독립 런처를 생성한 경우 실제 생성된 중국어 앱 이름 `Antigravity 增强启动器.app` 을 정확히 삭제하기 위해 파일명을 유지했습니다.)*

```bash
# 2단계(선택): 로컬 캐시, 설정 및 AntigravityDockOverlay.app 삭제
rm -rf ~/Library/Application\ Support/AntigravityContextMeter ~/.config/antigravity-context-meter
```

---

## 보안 원칙

- **공식 앱 무변조**: 앱 바이너리나 Apple 서명 변경 없이 실행 시 메모리 상에서만 동작하며 자동 컴플라이언스 검증을 거칩니다.
- **채널 제어 및 48자리 랜덤 암호**: 비활성화된 채널 접근은 차단되며 모든 요청에 재설정 가능한 48자리 랜덤 암호를 검증합니다(**`⚙️` → `📱 Remote`** 에서 즉시 재발급). 고정 터널 토큰은 로컬에만 저장됩니다.
- **로컬 설정 및 엄격한 디렉터리 경계**: 개인 설정과 번역 캐시는 로컬에 저장됩니다(자동 번역을 켜면 번역 대상 영어 문구만 Google 번역 API로 전송되며, 끄면 외부 전송 없음). 원격 접근은 읽기 전용 미리보기만 허용되며(등록된 워크스페이스 및 세션 산출물 폴더로 제한, 새 프로젝트 탐색은 `$HOME` 내부로 제한), 인라인 편집은 데스크톱 사이드바에서만 동작하며 시스템 폴더와 인증 저장소(`.ssh`, `.gnupg`, `1Password`, `Antigravity.app`)는 항상 차단됩니다.

---

## 고급 및 개발자 안내

<details>
<summary>⚙️ 설치 옵션, 전체 CLI 명령 및 개발자 도구</summary>

- **설치 옵션**: `--no-auto` (자동 실행 등록 건너뛰기, `ag-context-meter install-launcher` 로 `~/Applications` 런처 생성 가능), `--no-remote` (원격 서버 비활성화).
- **추가 명령어**: `live [--no-remote]`, `open` / `launch [--force]`, `check`, `status --json`, `remote --tunnel on|off --reset-token --json`, `install-launcher`, `upstreams`.
- **개발자 도구**: **`>_ CLI`** (`agy`) 실행기 및 **`⚙️` → `🧰 Terminal & Network`** 프록시 설정.
- **Windows / Linux**: Windows에서는 `powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.local\share\antigravity-suite\scripts\setup-windows-cdp.ps1"` 로 콘솔 창 없는 원클릭 실행(`--remote-debugging-port=0`) 및 자동 감시를 설정할 수 있습니다(`-NoAuto` 감시 제외, `-Uninstall` 복원). Linux는 `--remote-debugging-port=0` 옵션으로 실행한 뒤 `node cli.js live` 로 연결하고 `node cli.js dispose` 로 해제합니다.

</details>

<details>
<summary>🔧 동작 원리, 고위험 차단 규칙 및 사용자 지정 도메인 문제 해결</summary>

- **압축 기준**: `512K` 한도를 기준으로 계산하며 `240K / 328K` 도달 또는 캐시 저하 시 경고 및 `/compact` 를 실행합니다.
- **원격 및 터널**: 안전한 GFM Markdown 미리보기(`#L109` 라인 이동, 미리보기/소스/새로고침), 클릭 시 격리된 HTML/SVG 샌드박스 패널에서 열리는 `<agent-embed>` 아티팩트 링크(테마 동기화 및 모바일 네트워크용 호스트 Tailwind 인라인 지원), HTTP Range 오디오·비디오 스트리밍 재생, 3단계 `Orchestrator` 모델 선택, 데스크톱과 동일한 우측 5버튼 플로팅 내비게이션(맨 위·이전/다음 턴·맨 아래·생각 일괄 펼치기/접기), 보관 대화를 제외한 빈 프로젝트 하단 자동 접기, 다중 폴더 프로젝트 관리를 지원합니다. 자체 리버스 프록시 또는 외부 호스트 도메인 사용 시 토큰 없는 외부 호스트 모드(내장 `cloudflared`·터널 토큰 불필요)를 사용하거나 Cloudflare Zero Trust **Public Hostname** 을 `http://127.0.0.1:18765` 로 지정하세요(`*.cloudflareaccess.com` 또는 `/#/NoAuth` 에서 멈추면 무로그인 임시 터널로 전환하세요).
- **고위험 차단 명령 예시**: `rm -rf`, `git reset --hard`, `git clean -f`, `git push`, `sudo`, `kill -9`, `DROP/DELETE`, `op item delete/edit/create` 등.
- **외부 잠금 대기열 및 자동 재개(선택)**: 미설정 시 기본 비활성화되며, `lockWaitQueue`(또는 `AG_LOCK_WAITQ_ENABLED=1`, `AG_LOCKS_DIR`, `AG_WAITQ_DIR`)를 구성하면 원격 호스트가 `.lock` 해제를 감시하고 전역 FIFO 및 유휴 세션 게이트를 검증한 뒤 대기 대화를 자동 재개하며 상단 대기열 패널과 푸시 알림을 제공합니다.
- **테스트**: `npm run test:suite` 로 전체 단위 테스트와 개인정보·규정 준수 검사를 실행합니다.

</details>

### 기여자 및 라이선스

본 프로젝트는 독립적인 오픈소스 커뮤니티 확장 스위트이며 Google 및 공식 Antigravity 팀과 무관합니다. QR 페어링, 원격 제어 및 성능 개선에 기여한 [@hubo1989](https://github.com/hubo1989), [@Shens](https://github.com/Shens) 님께 감사드립니다. 자세한 안내와 업스트림 목록은 **[중국어(간체) README](../README.md)** 와 **[English README](README.en.md)** 를 참고하세요. [MIT License](../LICENSE) 를 따릅니다.
