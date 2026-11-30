# 10. 기업용으로 키울 때의 방향 (2차 목표 건의)

> 팀장 요청(2026-11-26): "2차 목표에는 코드로 구현하는 게 아니라, 기업적으로 확장해 봤을 때 어떤 기능이나 구성으로 방향을 잡으면 좋을지 건의해 달라."
> 1절은 B(Connectivity) 건의, 2절은 팀 전체에 대한 건의다. 지금 PoC에서 실제로 잰 것과 조사한 것을 구분해 적는다.

## 1. 연결(B) 쪽 건의

### 지금 PoC에서 확인한 사실 (실측)

| 확인한 것 | 결과 | 기록 |
|---|---|---|
| 같은 Wi-Fi | 직접 연결 19/19, 연결 시간 약 0.05초 | T1 |
| KT LTE·5G 폰과 학교망 PC, STUN만 | **0/10, 0/5 실패** | T2-2, T2-2b |
| 같은 조건, 호스팅 TURN 추가 | **10/10 성공**, 모두 TURN 중계, 연결 시간 중앙값 0.57초 | T2-5 |
| 폰 Wi-Fi 끄기 (Wi-Fi > 5G) | 3.5초, 1.5초, 3.3초 만에 자동 복구 | T5 (2026-11-23) |
| 폰 Wi-Fi 켜기 (5G > Wi-Fi) | 한 번은 브라우저가 죽은 서버 연결을 1분 넘게 몰라 74초 걸림 > 연결 확인(ping)을 넣어 고침 | T5 |

즉 **기업 현장(공장, 통신사 망, 회사 방화벽)에서는 TURN이 없으면 연결 자체가 안 되는 경우가 실제로 있다.** 그래서 기업용에서는 TURN이 "있으면 좋은 것"이 아니라 필수 설비다.

### 건의 1. TURN을 자체 운영하고, 짧은 유효기간 접속 정보를 쓴다

- 지금: 무료 호스팅 TURN(Metered, 매달 20 GB)의 **고정 비밀번호**를 서버가 브라우저에 내려준다. 페이지를 연 사람은 누구나 이 비밀번호를 볼 수 있고, 다른 데 써서 사용량을 써 버릴 수 있다.
- 기업용: coturn 같은 TURN 서버를 직접 운영하고, 서버와 TURN이 비밀키 하나만 공유한다. 서버는 "만료 시각:사용자" 이름과 그 서명으로 몇 시간짜리 접속 정보를 만들어 준다(coturn `use-auth-secret`, TURN REST API 방식). 정보가 새어도 곧 만료된다.
- 이 저장소의 `server/ice.py`는 이미 "서버가 접속 정보를 발급하는" 구조라서 발급 부분만 바꾸면 된다(Cloudflare 방식은 이미 유효기간 4시간으로 구현).

### 건의 2. 회사 방화벽을 넘기 위해 443번 포트 TLS TURN을 준비한다

- 회사·공장 네트워크는 UDP와 일반 포트를 막고 웹(443번, TLS)만 열어 두는 경우가 많다. 이때는 TURN을 TLS로 443번에서 받아야 통과한다(`turns:…:443?transport=tcp`).
- 지금 주소 목록에도 `turns:global.relay.metered.ca:443`이 들어 있지만, 실제로 TCP/TLS로만 붙는 시험은 아직 안 했다(`?relay=1`과 UDP 차단 환경이 필요).
- 실제 서비스들에서 직접 연결이 안 돼 TURN으로 넘어가는 비율은 대략 10~25%, 회사 망에서는 더 높다는 업계 추정이 있다(근거 연구는 확인하지 못함).

### 건의 3. 고객사 안에 둘 수 있게(사내 배치) 만든다

- 공장 설비망은 인터넷과 분리된 경우가 많다. 시그널링 서버와 TURN을 고객사 안(DMZ)에 둘 수 있어야 한다. TeamViewer Frontline도 클라우드와 고객사 내부 설치를 모두 제공한다.
- 지금 구조(작은 aiohttp 서버 + TURN)는 그대로 고객사 서버 한 대에 올릴 수 있다.

### 건의 4. TURN을 지역별로 두고 가까운 곳을 고른다

- TURN을 거치면 영상이 TURN 서버까지 갔다 온다. T2-5에서 TURN 경유 왕복 지연은 약 30 ms(국내로 보이는 서버)였다. 해외 현장이 있으면 그 지역에 TURN을 따로 둬야 지연이 커지지 않는다.

### 건의 5. 연결 지표를 모아서 본다

- 통화마다 연결 성공 여부, 연결 시간, 경로(직접/중계), 복구 횟수와 시간을 서버로 모은다. 이 저장소는 이미 통화마다 `events.json`(연결 기록)과 품질 CSV를 저장한다.
- "중계 비율이 갑자기 늘었다", "특정 고객사에서 실패가 많다"를 알아야 TURN 용량과 방화벽 문제를 미리 잡을 수 있다.

### 건의 6. 통화 전 연결 점검 화면

- 통화를 시작하기 전에 카메라 권한, STUN 응답, TURN 응답, 예상 경로를 미리 확인해 주는 화면. 현장에서 "왜 안 되지"를 줄인다. 이 저장소의 `check.html`을 키우면 된다.

### 건의 7. 네트워크가 바뀌어도 끊기지 않게

- 현장 작업자는 움직이면서 Wi-Fi와 LTE를 오간다. ICE 재시작과 서버 재접속은 이미 구현했고(#34), T5 실기기 시험으로 확인 중이다. 기업용에서는 이 복구 시간을 지표로 계속 잰다.

## 2. 팀 전체 건의 (조사)

| 방향 | 내용 | 이유 | 담당 파트에 가까운 곳 |
|---|---|---|---|
| 여러 명 참여, 녹화 | 서버가 영상을 받아 나눠 주는 중계 서버(SFU: LiveKit, mediasoup 등)를 둔다 | 1:1 직접 연결로는 3명 이상이나 녹화가 어렵다. 녹화가 필요하면 1:1에도 서버가 필요하다는 의견이 많다 | A, L |
| 녹화와 기록 보관 | 통화 녹화, 대화·지시 기록, 작업 보고서 | 품질 감사, 교육 자료, 청구 근거. TeamViewer Frontline은 녹화와 받아쓰기 기록을 감사 용도로 쓴다 | C, L |
| 로그인과 권한 | 회사 계정 로그인(SSO), 역할별 권한, Room 링크 만료 | 지금은 Room 번호만 알면 누구나 들어온다 | A |
| 암호화 유지 | 지금은 직접 연결이라 끝에서 끝까지 암호화(DTLS-SRTP). SFU를 넣으면 서버가 영상을 풀 수 있으므로, 필요하면 브라우저에서 한 번 더 암호화 | 고객사 보안 요구 | B, A |
| 손을 쓰지 않는 기기 | 스마트 글라스, 머리 착용 기기 지원 | 현장 작업자는 두 손이 바쁘다 | C |
| 화질 자동 조절 | 네트워크에 맞춰 여러 화질을 함께 보내고 고르기(simulcast) | 현장 망이 들쑥날쑥하다 | D |
| 업무 시스템 연동 | 작업 지시를 정비 관리 시스템(ERP, CMMS)과 주고받기 | 지시와 완료 확인이 실제 업무 기록이 된다 | L |

## 참고 자료

- TURN REST API 초안(짧은 유효기간 접속 정보): https://datatracker.ietf.org/doc/html/draft-uberti-rtcweb-turn-rest-00
- coturn 설명서 `use-auth-secret`, `static-auth-secret`: https://man.archlinux.org/man/coturn.1.en
- Cloudflare TURN 설명(443 TLS 포함): https://developers.cloudflare.com/realtime/turn/
- TURN 설명과 사용 비율 추정: https://www.forasoft.com/learn/video-streaming/glossary/terms-streaming/turn , https://bloggeek.me/webrtcglossary/turn/
- 회사 방화벽과 TURN 포트 안내 예: https://developers.telnyx.com/development/webrtc/js-sdk/how-to/configure-network-firewall
- SFU 설명과 비교: https://bloggeek.me/webrtcglossary/sfu/ , https://www.forasoft.com/learn/video-streaming/articles-streaming/sfu-comparison-mediasoup-janus-livekit-jitsi-pion
- TeamViewer Frontline(녹화, 고객사 내부 설치): https://www.teamviewer.com/en/solutions/use-cases/augmented-reality/
