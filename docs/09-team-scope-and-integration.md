# 09. 팀 역할과 통합: B(Connectivity) 범위, 팀원 코드 비교

> 기준: 팀장(나영진) 1차 아키텍처 초안(2026-11-26), 팀원 공유 코드 `signaling-poc.zip`(안아름, 11-23), `src.zip`(김대현, 11-24).
> 팀원 코드는 공개 저장소에 올리지 않는다. 여기에는 비교 결과만 적는다.

## 1. 팀 구성

| 파트 | 담당 | 범위 |
|---|---|---|
| L | 나영진 (팀장) | Integration / Review |
| **B** | **박기찬** | **Connectivity** |
| D | 박주희 | QoS / Reliability |
| A | 안아름 | Signaling / Session |
| C | 김대현 | Media / Data |

팀장 초안은 TypeScript + Vite(:5173) 화면과 Python aiohttp 시그널링 서버(:3000)였다. **2026-11-30, 이 저장소에서 팀원 코드를 통합해 팀장에게 전달하기로 했다(#77).** 이 저장소는 화면·서버·미디어·연결 시험 도구를 이미 갖추고 있고, 실제 폰과 다른 네트워크에서 끝까지 시험해 왔기 때문이다.

## 2. B(Connectivity)가 맡는 범위

한 줄로: **두 브라우저가 어떤 네트워크에 있든 연결되게 하고, 경로가 끊기면 다시 잇는다.**

팀장 초안 그림의 맨 아래 상자 "NAT 통과 - ICE"(1차: 같은 기기라 host 후보로 연결, STUN은 설정만)가 B 자리다. 1차 목표(노트북 한 대, 브라우저 두 개)에서는 할 일이 거의 없지만, 폰이 LTE로 들어오는 순간 B의 일이 된다.

### B가 직접 하는 일

| 일 | 내용 | 이 저장소의 결과 |
|---|---|---|
| ICE 서버 설정 | STUN, TURN 주소 목록. 시험용으로 TURN 빼기(`?turn=0`), TURN만 쓰기(`?relay=1`) | `server/ice.py`, `client/js/app.js` |
| TURN 운영 | 호스팅 TURN 선택, 접속 정보 보관·발급(`GET /api/ice`), 사용량 관리 | Metered Open Relay (TD-07) |
| NAT 통과 분석 | 후보 종류(host, srflx, relay, prflx), 실제 선택된 경로, 실패 원인 판정 | 후보 표, 선택 경로 표시, 실험 README |
| 연결 시험 | 같은 Wi-Fi, 다른 네트워크(LTE와 학교망), STUN만 대 TURN. 성공률, 연결 시간, 왕복 지연 | `experiments/` T1, T2 |
| 외부 접속 | 폰 카메라는 https에서만 켜지므로 시그널링 서버를 https로 공개 | ngrok |
| 경로 복구 | 네트워크가 바뀌면(Wi-Fi와 LTE 전환) ICE 재시작으로 새 경로를 찾음 | #34, T5 |

### 다른 파트와 겹치는 곳 (함께 정할 것)

| 상대 | 겹치는 곳 | 나누는 기준 |
|---|---|---|
| A 시그널링 | ICE 후보 전달, ICE 재시작 offer 전달, 서버 재접속 | 메시지 규격과 서버는 A. B는 "무엇을 날라야 하는지"(후보 종류, `restart` 표시)를 요구사항으로 준다 |
| D 품질·신뢰성 | 끊김 감지와 복구, 연결 지표 | 경로를 다시 잡는 것(ICE 재시작)은 B. 화질을 낮추는 대응과 품질 통계 화면은 D. 연결 시간, 경로 종류, ICE 왕복 지연은 B가 재서 D에 넘긴다 |
| L 통합 | `PeerConnectionManager (통합)` | B는 `iceServers`를 받아 오는 함수와 ICE 재시작 함수를 넘기고, 통합은 L이 한다 |

### B가 하지 않는 일

카메라·마이크·채팅(C), Room 입장과 정원 관리(A), 화질 조절·품질 통계 화면(D), 화면 통합(L).

## 3. 팀원 코드 비교

### 3.1 안아름 (A) `signaling-poc`: `server.py` 329줄, `public/index.html` 631줄

| 항목 | 팀원 서버 | 이 저장소 (`server/signaling.py`) |
|---|---|---|
| 기술 | Python + aiohttp | 같음 |
| Room | 1:1, 역할 `worker`/`expert`, 같은 역할 중복 거부 | 1:1, 역할 `field`/`expert`, 같은 역할 중복 거부 |
| Offer 충돌 | **현장 작업자만 offer** (서버도 거부) | 먼저 들어와 있던 쪽이 offer |
| 후보 메시지 | `candidate` | `ice` |
| 갑작스러운 이탈 | 10초 ping, 다음 주기까지 pong 없으면 끊음 | 30초 > **10초로 줄임** (이 비교 후) |
| 서버 기록 | 후보 종류(host/srflx, 프로토콜)를 기록 | 종류 없음 > **가져옴** (이 비교 후) |
| 재접속 | 없음. 끊기면 퇴장 처리 | 같은 탭이 다시 붙으면 자리를 이어받음, `restart` 표시를 중계 |
| TURN | 없음 (STUN 한 줄) | `/api/ice`로 STUN+TURN 발급 |
| 자동 시험 | 가짜 WebSocket으로 서버 로직 시험 | 단위 시험 13개, Chrome 두 창 E2E 41항목 |

### 3.2 김대현 (C) `src`: `MediaController.ts` 322줄, `DataChannelController.ts` 83줄, `main.ts` 507줄, `style.css` 129줄

| 항목 | 팀원 코드 | 이 저장소 |
|---|---|---|
| 언어 | TypeScript (Vite) | JavaScript (빌드 없음) |
| 카메라 | 후면 기본, 전면·후면 전환(실패하면 이전 카메라 되살림), **확대·축소(zoom)** | 후면 기본, 전환. 확대·축소 없음 |
| 전문가 | 마이크만 (카메라 요청 안 함) | 마이크 + 화면 공유 |
| 데이터 통로 | `chat` 하나 | 대화, 작업 지시(도착 확인·재전송), 장비 상태, 포인터(순서 무시 통로) |
| 실행 | `main.ts`가 `PeerConnectionManager`, `SignalingClient`를 불러오지만 **압축 파일에 없다**. 혼자서는 빌드되지 않는다 | 그대로 실행 |
| 시그널링 규격 | `signal`(signalType, payload), `peerId`, `roomId` | A 서버와도 다르다. 팀장도 "규격이 서로 다르다"고 했다 |

## 4. 통합 판단 (무엇을 가져오고 무엇을 두었나)

| 대상 | 판단 | 이유 |
|---|---|---|
| A: heartbeat 10초 | **가져옴** | 폰이 끊긴 것을 서버가 더 빨리 안다. 한 줄 바꿈. T5 시험에서 서버가 끊김을 늦게 안 문제와 직접 관련 |
| A: 후보 종류 서버 기록 | **가져옴** | 서버 기록만 봐도 host/srflx/relay 중 무엇이 오갔는지 보인다. B의 연결 진단에 바로 쓴다 |
| A: 현장만 offer | 가져오지 않음 | 지금 방식(먼저 있던 쪽이 offer)도 충돌이 없고, 재접속·ICE 재시작이 이 방식 위에 만들어져 있다. 팀 통합본에서는 A 규칙을 따르면 된다(아래 5절) |
| A: 테스트 화면 `index.html` | 가져오지 않음 | 후보 표, 상태 표, 기록 내보내기가 이미 있다 |
| C: 데이터 통로 | 가져오지 않음 | 이 저장소가 기능이 더 많다(작업 지시 도착 확인, 포인터) |
| C: 카메라 전환 실패 복구 | **가져옴** | `facingMode`를 정확히 요청하고, 무시되면 다른 카메라를 장치 번호로 연다. 실패하면 이전 카메라를 다시 열어 영상이 끊기지 않는다 (`media.js flipCamera`) |
| C: 카메라 확대·축소 | **가져옴** | 지원하는 기기(주로 Android Chrome)에서만 슬라이더가 보인다. iOS Safari는 지원하지 않는다 (`media.js zoomInfo, setZoom`) |
| C: 상대 소리 끄기 | **가져옴** | 같은 방에서 시험할 때 하울링을 막는다. 현장·전문가 모두 |
| C: `main.ts`, `style.css` | 가져오지 않음 | TypeScript·Vite 구조라 이 저장소(빌드 없음)와 맞지 않고, 빠진 파일 때문에 혼자 돌지 않는다 |

결론: 코드를 통째로 옮기지 않고, **이 저장소 구조(JavaScript, 빌드 없음)에 팀원 기능을 옮겨 심었다.** A에서 2개, C에서 3개. 기능이 겹치는 부분(데이터 통로, 시험 화면)은 이 저장소 쪽이 더 많아서 그대로 두었다. 메시지 이름(`candidate`와 `ice`, `worker`와 `field`)은 이 저장소 규격(docs/03)을 따른다. 자동 시험(E2E) 43항목 통과.

## 5. 팀장이 TypeScript 통합본을 따로 만들 경우 넘길 B 결과물

A 서버가 같은 aiohttp라서 옮기기 쉽다.

| 보낼 것 | 통합본에서 할 일 | 크기 |
|---|---|---|
| `server/ice.py` (TURN 접속 정보 발급) | A 서버에 `app.router.add_get('/api/ice', …)` 한 줄과 함께 붙인다. 비밀값은 `.env` | 파일 1개 + 2줄 |
| `iceServers` 받아 오기 | `PeerConnectionManager`가 `new RTCPeerConnection` 전에 `/api/ice`를 부른다. 실패하면 STUN만 | 10줄 정도 |
| ICE 재시작 | 경로가 끊기면(disconnected 3초, failed 즉시) offer를 보낸 쪽이 `restartIce()`. A 서버 `handle_relay`가 `restart` 표시를 그대로 넘겨야 한다. A 규칙상 offer는 현장만 보내므로 재시작도 현장이 한다 | 클라이언트 40줄 + 서버 1줄 |
| 서버 연결 살아 있는지 확인 | 브라우저가 10초마다 ping. A 서버에 `ping`>`pong` 한 줄 | 클라이언트 30줄 + 서버 2줄 |
| 연결 진단 표시 | 선택된 경로(직접/중계), 후보 종류, 연결 시간 | D의 `StatsMonitor`와 함께 |
| 시험 방법과 결과 | 다른 네트워크 시험 절차, STUN 실패·TURN 성공 기록 | `experiments/` |

메시지 이름이 다르다(`candidate`와 `ice`, `worker`와 `field`). 통합본에서는 A 규격을 기준으로 맞춘다.
