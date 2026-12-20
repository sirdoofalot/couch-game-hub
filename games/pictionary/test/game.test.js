const test = require('node:test');
const assert = require('node:assert/strict');
const { io: ioClient } = require('socket.io-client');
const { PictionaryGameManager, evaluateGuess } = require('../game/gameManager');
const { createPictionaryServer } = require('../server');
const { getDeckSummaries } = require('../data/words');

test('Pictionary word decks are populated', () => {
  const decks = getDeckSummaries();
  assert.equal(decks.length, 4);
  const all = decks.find((d) => d.id === 'all');
  assert.ok(all.count >= 220, `Expected 220+ words, got ${all.count}`);
});

test('evaluateGuess handles exact, plural, spaces, and close typos', () => {
  assert.equal(evaluateGuess('snowman', 'SNOWMAN').exact, true);
  assert.equal(evaluateGuess('snowmen', 'SNOWMAN').close, true);
  assert.equal(evaluateGuess('snowmans', 'SNOWMAN').exact, true);
  assert.equal(evaluateGuess('icecream', 'ICE CREAM').exact, true);
  assert.equal(evaluateGuess('snoman', 'SNOWMAN').close, true);
  assert.equal(evaluateGuess('banana', 'SNOWMAN').exact, false);
  assert.equal(evaluateGuess('banana', 'SNOWMAN').close, false);
});

test('Pictionary turn flow: secret word privacy, strokes, guessing, scoring, and completion', () => {
  const gm = new PictionaryGameManager();
  const room = gm.createRoom('tv-1', { drawSeconds: 60, roundsPerPlayer: 1 });
  const p1 = gm.joinPlayer(room.code, 'Alex', 's1').player;
  const p2 = gm.joinPlayer(room.code, 'Sam', 's2').player;
  const p3 = gm.joinPlayer(room.code, 'Riley', 's3').player;

  gm.startGame(room.code);
  assert.equal(room.phase, 'choosing');
  assert.equal(room.totalTurns, 3);

  const drawerId = room.turn.drawerId;
  const guessers = [p1, p2, p3].filter((p) => p.id !== drawerId);

  // TV & guessers must NOT see choices
  assert.equal(gm.getTvState(room).turn.choices, null);
  assert.equal(gm.getPlayerState(room, guessers[0].id).turn.choices, null);
  // Drawer DOES see 3 choices
  const drawerChoices = gm.getPlayerState(room, drawerId).turn.choices;
  assert.equal(drawerChoices.length, 3);

  // Drawer picks choice 0
  gm.selectWord(room.code, drawerId, drawerChoices[0].id);
  assert.equal(room.phase, 'drawing');
  const secretWord = drawerChoices[0].word;

  // TV & guessers must NOT see secretWord during drawing
  assert.equal(gm.getTvState(room).turn.secretWord, null);
  assert.equal(gm.getPlayerState(room, guessers[0].id).turn.secretWord, null);
  // Drawer sees secretWord
  assert.equal(gm.getPlayerState(room, drawerId).turn.secretWord, secretWord);

  // Strokes & undo
  gm.addStrokeStart(room.code, drawerId, { id: 'st1', color: '#000', width: 8, points: [[0.1, 0.1]] });
  gm.appendStrokePoints(room.code, drawerId, 'st1', [[0.2, 0.2], [0.3, 0.3]]);
  assert.equal(room.turn.strokes.length, 1);
  assert.equal(room.turn.strokes[0].points.length, 3);
  gm.undoStroke(room.code, drawerId);
  assert.equal(room.turn.strokes.length, 0);

  // Wrong guess doesn't solve
  const wrong = gm.submitGuess(room.code, guessers[0].id, 'zzzzzzzz');
  assert.equal(wrong.correct, false);

  // First guesser solves
  const g1 = gm.submitGuess(room.code, guessers[0].id, secretWord);
  assert.equal(g1.correct, true);
  assert.ok(g1.points >= 100);
  assert.equal(g1.turnEnded, false);

  // Second guesser solves -> all guessers solved -> turn ends!
  const g2 = gm.submitGuess(room.code, guessers[1].id, secretWord.toLowerCase());
  assert.equal(g2.correct, true);
  assert.equal(g2.turnEnded, true);
  assert.equal(room.phase, 'turn_end');

  // Secret word IS revealed on turn_end
  assert.equal(gm.getTvState(room).turn.secretWord, secretWord);

  // Drawer got 50 + 50 + 25 all-guessed bonus = 125
  const drawerPlayer = [p1, p2, p3].find((p) => p.id === drawerId);
  assert.equal(drawerPlayer.score, 125);

  gm.clearTimers(room);
});

test('End-to-end Socket.io Pictionary flow', async () => {
  const { httpServer } = createPictionaryServer();
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const connect = () =>
    new Promise((resolve, reject) => {
      const s = ioClient(baseUrl, { transports: ['websocket'] });
      s.on('connect', () => resolve(s));
      s.on('connect_error', reject);
    });
  const emitAck = (s, ev, payload) =>
    new Promise((resolve) => (payload === undefined ? s.emit(ev, resolve) : s.emit(ev, payload, resolve)));

  const tv = await connect();
  const p1 = await connect();
  const p2 = await connect();

  try {
    const created = await emitAck(tv, 'tv:create', { roundsPerPlayer: 1, drawSeconds: 60 });
    assert.equal(created.ok, true);
    const code = created.code;

    const j1 = await emitAck(p1, 'player:join', { code, name: 'Alex' });
    const j2 = await emitAck(p2, 'player:join', { code, name: 'Sam' });
    assert.equal(j1.ok, true);
    assert.equal(j2.ok, true);

    const started = await emitAck(p1, 'control:startGame');
    assert.equal(started.ok, true);

    const qrRes = await fetch(`${baseUrl}/api/qr?text=${encodeURIComponent(baseUrl)}`).then((r) =>
      r.json()
    );
    assert.ok(qrRes.dataUrl.startsWith('data:image/png;base64,'));
  } finally {
    tv.disconnect();
    p1.disconnect();
    p2.disconnect();
    await new Promise((resolve) => httpServer.close(resolve));
  }
});
