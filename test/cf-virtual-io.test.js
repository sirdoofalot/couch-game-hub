const test = require('node:test');
const assert = require('node:assert/strict');
const { VirtualIoServer } = require('../cf/virtualIo');
const { attachJeopardySockets } = require('../games/jeopardy-trivia/sockets');
const { attachBlankSlateSockets } = require('../games/blank-slate/sockets');
const { attachPictionarySockets } = require('../games/pictionary/sockets');

function createMockWebSocketPair() {
  const makeSide = () => {
    const listeners = { message: [], close: [], error: [] };
    return {
      readyState: 1,
      _peer: null,
      addEventListener(type, fn) {
        if (listeners[type]) listeners[type].push(fn);
      },
      send(data) {
        const peer = this._peer;
        if (!peer || peer.readyState !== 1) return;
        queueMicrotask(() => {
          for (const fn of peer._listeners.message) fn({ data });
        });
      },
      close() {
        if (this.readyState === 3) return;
        this.readyState = 3;
        for (const fn of listeners.close) fn({});
        if (this._peer && this._peer.readyState !== 3) {
          this._peer.close();
        }
      },
      _listeners: listeners
    };
  };
  const a = makeSide();
  const b = makeSide();
  a._peer = b;
  b._peer = a;
  return [a, b];
}

function createClientHelper(clientWs) {
  let nextAck = 1;
  const acks = new Map();
  const events = [];

  clientWs.addEventListener('message', ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.t === 'a' && acks.has(msg.id)) {
      const resolve = acks.get(msg.id);
      acks.delete(msg.id);
      resolve(msg.args[0]);
    } else if (msg.t === 'e') {
      events.push(msg);
    }
  });

  return {
    events,
    emitAck(ev, payload) {
      return new Promise((resolve) => {
        const id = nextAck++;
        acks.set(id, resolve);
        const args = payload === undefined ? [] : [payload];
        clientWs.send(JSON.stringify({ t: 'e', ev, args, ack: id }));
      });
    },
    emit(ev, payload) {
      const args = payload === undefined ? [] : [payload];
      clientWs.send(JSON.stringify({ t: 'e', ev, args }));
    },
    close() {
      clientWs.close();
    }
  };
}

test('VirtualIoServer runs Jeopardy, Blank Slate, and Pictionary end-to-end over WebSockets', async () => {
  const io = new VirtualIoServer();
  const jeop = attachJeopardySockets(io.of('/jeopardy'));
  const bs = attachBlankSlateSockets(io.of('/blank-slate'));
  const pic = attachPictionarySockets(io.of('/pictionary'));

  // 1. Jeopardy: host creates room, player joins, starts game, selects clue, buzzes
  const [jHostC, jHostS] = createMockWebSocketPair();
  const [jPlayerC, jPlayerS] = createMockWebSocketPair();
  io.of('/jeopardy').attachWebSocket(jHostS);
  io.of('/jeopardy').attachWebSocket(jPlayerS);
  const jHost = createClientHelper(jHostC);
  const jPlayer = createClientHelper(jPlayerC);

  const jRoom = await jHost.emitAck('host:create', {});
  assert.equal(jRoom.ok, true);
  assert.equal(jeop.gameManager.listActiveRooms().length, 1);

  const jJoin = await jPlayer.emitAck('player:join', { code: jRoom.code, name: 'Alice' });
  assert.equal(jJoin.ok, true);
  assert.equal((await jHost.emitAck('host:startGame')).ok, true);
  assert.equal((await jHost.emitAck('host:selectClue', { catIdx: 0, clueIdx: 0 })).ok, true);
  assert.equal((await jHost.emitAck('host:setBuzzState', { state: 'open' })).ok, true);
  const buzz = await jPlayer.emitAck('player:buzz');
  assert.equal(buzz.accepted, true);

  // 2. Blank Slate: TV creates, 2 players join, start, submit matching word
  const [bTvC, bTvS] = createMockWebSocketPair();
  const [bP1C, bP1S] = createMockWebSocketPair();
  const [bP2C, bP2S] = createMockWebSocketPair();
  io.of('/blank-slate').attachWebSocket(bTvS);
  io.of('/blank-slate').attachWebSocket(bP1S);
  io.of('/blank-slate').attachWebSocket(bP2S);
  const bTv = createClientHelper(bTvC);
  const bP1 = createClientHelper(bP1C);
  const bP2 = createClientHelper(bP2C);

  const bRoom = await bTv.emitAck('tv:create', {});
  assert.equal(bRoom.ok, true);
  assert.equal((await bP1.emitAck('player:join', { code: bRoom.code, name: 'Ben' })).ok, true);
  assert.equal((await bP2.emitAck('player:join', { code: bRoom.code, name: 'Cara' })).ok, true);
  assert.equal((await bTv.emitAck('control:startGame')).ok, true);
  const sub1 = await bP1.emitAck('player:submitWord', { word: 'Cake' });
  const sub2 = await bP2.emitAck('player:submitWord', { word: 'cake' });
  assert.equal(sub1.ok, true);
  assert.equal(sub2.allLockedIn, true);
  assert.equal(bs.gameManager.listActiveRooms().length, 1);

  // 3. Pictionary: TV creates, 2 players join, start, drawer picks word & draws, TV gets stroke
  const [pTvC, pTvS] = createMockWebSocketPair();
  const [pP1C, pP1S] = createMockWebSocketPair();
  const [pP2C, pP2S] = createMockWebSocketPair();
  io.of('/pictionary').attachWebSocket(pTvS);
  io.of('/pictionary').attachWebSocket(pP1S);
  io.of('/pictionary').attachWebSocket(pP2S);
  const pTv = createClientHelper(pTvC);
  const pP1 = createClientHelper(pP1C);
  const pP2 = createClientHelper(pP2C);

  const pRoom = await pTv.emitAck('tv:create', {});
  assert.equal(pRoom.ok, true);
  const pJoin1 = await pP1.emitAck('player:join', { code: pRoom.code, name: 'Dan' });
  const pJoin2 = await pP2.emitAck('player:join', { code: pRoom.code, name: 'Eve' });
  assert.equal(pJoin1.ok, true);
  assert.equal(pJoin2.ok, true);
  assert.equal((await pTv.emitAck('control:startGame')).ok, true);

  const roomObj = pic.gameManager.getRoom(pRoom.code);
  const drawerClient = roomObj.turn.drawerId === pJoin1.playerId ? pP1 : pP2;
  const guesserClient = roomObj.turn.drawerId === pJoin1.playerId ? pP2 : pP1;
  const wordOption = roomObj.turn.choices[0];
  assert.equal((await drawerClient.emitAck('player:selectWord', { wordId: wordOption.id })).ok, true);

  drawerClient.emit('draw:start', {
    id: 's1',
    color: '#0f172a',
    size: 6,
    points: [{ x: 0.2, y: 0.3 }]
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(
    pTv.events.some((e) => e.ev === 'draw:start'),
    'TV should receive draw:start broadcast from drawer'
  );

  const guess = await guesserClient.emitAck('player:guess', { guess: wordOption.word });
  assert.equal(guess.ok, true);
  assert.equal(guess.correct, true);

  // Clean up timers
  for (const r of bs.gameManager.rooms.values()) {
    if (r.timerHandle) clearTimeout(r.timerHandle);
  }
  for (const r of pic.gameManager.rooms.values()) {
    if (r.timerHandle) clearTimeout(r.timerHandle);
  }
});
