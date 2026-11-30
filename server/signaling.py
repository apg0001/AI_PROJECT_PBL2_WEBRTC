# WebSocket Signaling — 메시지 스펙: docs/03-connection-sequence.md §3
# 서버는 Room 관리와 중계만 한다. SDP·ICE Candidate 내용은 해석하지 않는다.

import asyncio
import json
import re
import uuid
import weakref

from aiohttp import WSMsgType, web

MAX_PEERS = 2
ROLES = {'field', 'expert'}
ROOM_RE = re.compile(r'[A-Za-z0-9_-]{1,64}')
RELAY_TYPES = {'offer', 'answer', 'ice'}
MAX_PAYLOAD = 64 * 1024


TYP_RE = re.compile(r' typ (\w+)')


def candidate_kind(msg: dict) -> str:
    """서버 기록에 후보 종류를 붙인다 (host/srflx/relay, 프로토콜). 연결 경로 진단용. 팀원(안아름) 서버에서 가져온 아이디어"""
    if msg.get('type') != 'ice':
        return ''
    c = msg.get('candidate')
    text = c.get('candidate', '') if isinstance(c, dict) else ''
    m = TYP_RE.search(text or '')
    if not m:
        return ' (end)'
    parts = text.split(' ')
    return f' ({m.group(1)}/{parts[2].lower() if len(parts) > 2 else "-"})'


class Peer:
    """WebSocket 하나 = 참가자 한 명"""

    def __init__(self, ws: web.WebSocketResponse):
        self.ws = ws
        self.id = uuid.uuid4().hex[:8]
        self.room = None
        self.role = None
        self.name = ''
        self.client = ''  # 브라우저 탭이 정한 번호. 같은 탭이 다시 붙으면 자리를 이어받는다 (#34)
        self.replaced = False

    def info(self):
        return {'id': self.id, 'role': self.role, 'name': self.name, 'clientId': self.client}


class Signaling:
    def __init__(self, log=lambda *a: None, heartbeat=10.0):
        self.log = log
        self.heartbeat = heartbeat
        self.rooms: dict[str, dict[str, Peer]] = {}
        self.sockets = weakref.WeakSet()  # 서버 종료 시 닫을 연결
        self.closing = set()  # 자리를 넘겨 닫는 중인 옛 연결

    async def send(self, peer: Peer, msg: dict):
        if peer.ws.closed:
            return
        try:
            await peer.ws.send_str(json.dumps(msg, ensure_ascii=False, separators=(',', ':')))
        except ConnectionResetError:
            pass  # 막 끊기는 중인 연결

    async def error(self, peer: Peer, code: str, message: str):
        self.log(f'[{peer.room or "-"}] error {code} → {peer.id}')
        await self.send(peer, {'type': 'error', 'code': code, 'message': message})

    async def join(self, peer: Peer, msg: dict):
        room, role = msg.get('room'), msg.get('role')
        name = msg['name'][:40] if isinstance(msg.get('name'), str) else ''
        client = msg.get('clientId') if isinstance(msg.get('clientId'), str) and ROOM_RE.fullmatch(msg['clientId']) else ''
        if peer.room:
            return await self.error(peer, 'ALREADY_JOINED', '이미 Room에 들어와 있습니다')
        if not isinstance(room, str) or not ROOM_RE.fullmatch(room) or role not in ROLES:
            return await self.error(peer, 'BAD_MESSAGE', 'room 또는 role이 올바르지 않습니다')
        members = self.rooms.get(room, {})
        # 재접속 (#34): 같은 탭(clientId)이 같은 역할로 다시 들어오면, 서버가 아직 옛 연결을 끊었다고 모르더라도
        # 옛 연결을 닫고 자리를 넘긴다. 상대에게 peer-left를 보내지 않으므로 P2P 영상은 그대로 이어진다
        old = next((m for m in members.values() if client and m.client == client and m.role == role), None)
        if old:
            members.pop(old.id, None)
            old.room, old.replaced = None, True
            # 옛 연결이 이미 죽었으면 닫기 인사를 기다리느라 몇 초 걸리므로 기다리지 않는다
            task = asyncio.ensure_future(old.ws.close(code=4000, message=b'replaced'))
            self.closing.add(task)
            task.add_done_callback(self.closing.discard)
        if len(members) >= MAX_PEERS:
            return await self.error(peer, 'ROOM_FULL', 'Room 정원(2명)이 찼습니다')
        if any(m.role == role for m in members.values()):
            return await self.error(peer, 'ROLE_TAKEN', f'이미 {role} 참가자가 있습니다')

        peers = [m.info() for m in members.values()]
        peer.room, peer.role, peer.name, peer.client = room, role, name, client
        members[peer.id] = peer
        self.rooms[room] = members

        resumed = old is not None
        await self.send(peer, {'type': 'joined', 'selfId': peer.id, 'room': room, 'peers': peers, 'resumed': resumed})
        # 기존 참가자에게만 알린다 → 받은 쪽이 Offerer (glare 방지)
        for other in list(members.values()):
            if other is not peer:
                await self.send(other, {'type': 'peer-joined', 'peer': peer.info(), 'resumed': resumed})
        self.log(f'[{room}] {"rejoin" if resumed else "join"} {role} {peer.id} tab {client[:8] or "-"} ({len(members)}/{MAX_PEERS})')

    async def relay(self, peer: Peer, msg: dict):
        if not peer.room:
            return await self.error(peer, 'NOT_IN_ROOM', 'join 전에는 보낼 수 없습니다')
        others = [m for m in self.rooms[peer.room].values() if m is not peer]
        if not others:
            return await self.error(peer, 'NO_PEER', '상대가 없습니다')
        out = {'type': msg['type'], 'from': peer.id}
        if msg['type'] == 'ice':
            out['candidate'] = msg.get('candidate')
        elif 'sdp' in msg:
            out['sdp'] = msg['sdp']
            if msg.get('restart') is True:  # ICE 재시작 offer (#34): 받는 쪽이 기존 연결에 적용한다
                out['restart'] = True
        for other in others:
            await self.send(other, out)
        self.log(f'[{peer.room}] {msg["type"]}{candidate_kind(msg)} {peer.role} → {",".join(o.role for o in others)}')

    async def leave(self, peer: Peer, reason: str):
        members = self.rooms.get(peer.room) if peer.room else None
        if members is None:
            return
        room = peer.room
        peer.room = None
        members.pop(peer.id, None)
        if not members:
            del self.rooms[room]
        # reason: leave = 스스로 나감, close = 연결이 끊김(다시 돌아올 수 있음)
        for other in list(members.values()):
            await self.send(other, {'type': 'peer-left', 'peerId': peer.id, 'reason': reason})
        self.log(f'[{room}] leave {peer.role} {peer.id} ({reason})')

    async def dispatch(self, peer: Peer, data: str):
        try:
            msg = json.loads(data)
        except ValueError:
            return await self.error(peer, 'BAD_MESSAGE', 'JSON이 아닙니다')
        kind = msg.get('type') if isinstance(msg, dict) else None
        if kind == 'join':
            await self.join(peer, msg)
        elif kind in RELAY_TYPES:
            await self.relay(peer, msg)
        elif kind == 'leave':
            await self.leave(peer, 'leave')
        elif kind == 'ping':  # 클라이언트가 연결이 살아 있는지 확인한다 (#34). 기록하지 않는다
            await self.send(peer, {'type': 'pong'})
        else:
            await self.error(peer, 'BAD_MESSAGE', f'알 수 없는 type: {kind}')

    async def handle(self, request: web.Request):
        # heartbeat: 10초마다 ping, 5초 안에 pong이 없으면 끊는다 (화면 꺼짐, 네트워크 전환 감지). 30초에서 줄임 (팀원 서버 기준)
        ws = web.WebSocketResponse(heartbeat=self.heartbeat, max_msg_size=MAX_PAYLOAD)
        await ws.prepare(request)
        peer = Peer(ws)
        self.sockets.add(ws)
        # 실험 기록용: 어떤 기기·브라우저가 접속했는지 남긴다
        ua = request.headers.get('User-Agent', '')[:160]
        self.log(f'ws open {peer.id} from {request.remote} ua="{ua}"')
        try:
            async for m in ws:
                if m.type == WSMsgType.TEXT:
                    await self.dispatch(peer, m.data)
                elif m.type == WSMsgType.BINARY:
                    await self.error(peer, 'BAD_MESSAGE', 'JSON이 아닙니다')
        finally:
            if not peer.replaced:
                await self.leave(peer, 'close')
        return ws

    async def close_all(self, app=None):
        for ws in list(self.sockets):
            await ws.close(code=1001, message=b'server shutdown')


def attach_signaling(app: web.Application, log=lambda *a: None, heartbeat=10.0) -> Signaling:
    sig = Signaling(log, heartbeat)
    app.router.add_get('/ws', sig.handle)
    app.on_shutdown.append(sig.close_all)
    app[SIGNALING] = sig
    return sig


SIGNALING = web.AppKey('signaling', Signaling)
