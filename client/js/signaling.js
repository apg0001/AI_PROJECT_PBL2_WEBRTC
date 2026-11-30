// Signaling 서버(WebSocket) 클라이언트 — 메시지 스펙: docs/03-connection-sequence.md §3
// 서버 메시지를 type 이름의 이벤트로 내보낸다. (예: 'joined', 'offer', 'peer-left')
//
// 자동 재접속 (#34): 서버 연결이 끊기면(네트워크 전환, 서버 재시작) 1, 2, 4, 5, 5…초 간격으로 다시 붙는다.
// 다시 붙으면 'reopen'을 내보내고, 앱이 같은 clientId로 다시 join한다.
//
// 살아 있는지 확인 (#34, T5 실기기 시험에서 추가): 폰이 Wi-Fi를 켜면 iOS가 5G 쪽 소켓을 버리는데,
// 브라우저는 이를 1분 넘게 모른다(close 이벤트가 오지 않음). 그래서 10초마다 ping을 보내고
// 4초 안에 아무 메시지도 오지 않으면 그 연결을 버리고 바로 새로 붙는다. 영상 연결이 끊겼을 때도 바로 확인한다.

const RETRY_MS = [1000, 2000, 4000, 5000];
const PING_EVERY_MS = 10_000;
const PONG_WAIT_MS = 4000;

export class SignalingClient extends EventTarget {
  constructor(url = defaultUrl()) {
    super();
    this.url = url;
    this.ws = null;
    this.stopped = false; // 나가기를 누르면 다시 붙지 않는다
    this.retries = 0;
    this.timer = 0;
    this.connectedOnce = false;
    this.lastIn = 0; // 마지막으로 서버 메시지를 받은 시각
    this.pingTimer = 0;
    this.pongTimer = 0;
  }

  get open() {
    return this.ws?.readyState === WebSocket.OPEN;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      let opened = false;
      ws.onopen = () => {
        opened = true;
        this.connectedOnce = true;
        this.lastIn = performance.now();
        const again = this.retries > 0;
        this.retries = 0;
        this.#startPing();
        resolve();
        if (again) this.#emit('reopen', {});
      };
      ws.onerror = () => !opened && reject(new Error(`WebSocket 연결 실패: ${this.url}`));
      ws.onclose = (e) => {
        if (this.ws !== ws) return; // 이미 새 연결로 바뀜
        this.#stopPing();
        if (opened) this.#emit('close', { code: e.code, reason: e.reason });
        this.#retry();
      };
      ws.onmessage = (e) => {
        if (this.ws !== ws) return;
        this.lastIn = performance.now();
        clearTimeout(this.pongTimer);
        this.pongTimer = 0;
        const msg = JSON.parse(e.data);
        if (msg.type === 'pong') return; // 살아 있다는 표시일 뿐. 기록에 남기지 않는다
        this.#emit('message', { direction: 'in', msg });
        this.#emit(msg.type, msg);
      };
    });
  }

  // 서버 연결이 정말 살아 있는지 확인한다. 응답이 없으면 버리고 새로 붙는다
  check(why = 'check') {
    if (!this.open || this.pongTimer) return;
    this.ws.send(JSON.stringify({ type: 'ping' }));
    this.pongTimer = setTimeout(() => {
      this.pongTimer = 0;
      this.#drop(`${PONG_WAIT_MS / 1000}초 동안 응답 없음 (${why})`);
    }, PONG_WAIT_MS);
  }

  #startPing() {
    this.#stopPing();
    this.pingTimer = setInterval(() => {
      if (performance.now() - this.lastIn >= PING_EVERY_MS) this.check('주기 확인');
    }, PING_EVERY_MS / 2);
  }

  #stopPing() {
    clearInterval(this.pingTimer);
    clearTimeout(this.pongTimer);
    this.pingTimer = this.pongTimer = 0;
  }

  // 죽은 연결을 버린다. close 이벤트를 기다리지 않고 바로 새로 붙는다
  #drop(reason) {
    const old = this.ws;
    this.ws = null;
    this.#stopPing();
    try {
      old?.close(4001, 'stale');
    } catch {}
    this.#emit('close', { code: 4001, reason });
    this.#retry(0);
  }

  #retry(delayOverride) {
    // 첫 접속 실패는 호출한 쪽이 처리한다. 한 번이라도 붙었던 연결만 다시 붙는다
    if (this.stopped || this.timer || !this.connectedOnce) return;
    const delay = delayOverride ?? RETRY_MS[Math.min(this.retries, RETRY_MS.length - 1)];
    this.retries++;
    this.#emit('reconnecting', { attempt: this.retries, delay });
    this.timer = setTimeout(() => {
      this.timer = 0;
      this.connect().catch(() => this.#retry());
    }, delay);
  }

  send(msg) {
    if (!this.open) return false;
    this.ws.send(JSON.stringify(msg));
    this.#emit('message', { direction: 'out', msg });
    return true;
  }

  on(type, handler) {
    this.addEventListener(type, (e) => handler(e.detail));
  }

  close() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.#stopPing();
    this.ws?.close();
  }

  #emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }
}

function defaultUrl() {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${location.host}/ws`;
}
