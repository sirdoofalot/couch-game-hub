const test = require('node:test');
const assert = require('node:assert/strict');
const { io: Client } = require('socket.io-client');
const { GameManager, MAX_PLAYERS } = require('../game/gameManager');
const { createTriviaServer } = require('../server');

function emitAck(socket, event, ...args) {
  return new Promise((resolve) => {
    socket.emit(event, ...args, (res) => resolve(res));
  });
}

function waitForEvent(socket, event, predicate = () => true, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for event "${event}"`));
    }, timeoutMs);
    function handler(payload) {
      if (predicate(payload)) {
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(payload);
      }
    }
    socket.on(event, handler);
  });
}

test('GameManager enforces max 10 players and unique names', () => {
  const gm = new GameManager();
  const room = gm.createRoom('host-1', { dailyDoubles: false });

  for (let i = 1; i <= MAX_PLAYERS; i++) {
    const res = gm.joinPlayer(room.code, `Player ${i}`, `sock-${i}`);
    assert.ok(!res.error, `Player ${i} should join cleanly`);
  }
  assert.equal(room.players.length, 10);

  const eleventh = gm.joinPlayer(room.code, 'Player 11', 'sock-11');
  assert.match(eleventh.error, /full/i);

  const room2 = gm.createRoom('host-2');
  gm.joinPlayer(room2.code, 'Alice', 'a1');
  const dup = gm.joinPlayer(room2.code, 'alice', 'a2');
  assert.match(dup.error, /already taken/i);
});

test('GameManager atomic buzz lockout, rebound on miss, and live score updates', () => {
  const gm = new GameManager();
  const room = gm.createRoom('host-1', { autoUnlock: true, dailyDoubles: false });
  const { player: p1 } = gm.joinPlayer(room.code, 'Alice', 's1');
  const { player: p2 } = gm.joinPlayer(room.code, 'Bob', 's2');
  const { player: p3 } = gm.joinPlayer(room.code, 'Carol', 's3');

  gm.startGame(room.code);
  gm.selectClue(room.code, 0, 1); // $400 clue

  const b1 = gm.buzzIn(room.code, p2.id);
  const b2 = gm.buzzIn(room.code, p1.id);
  const b3 = gm.buzzIn(room.code, p3.id);

  assert.equal(b1.accepted, true);
  assert.equal(b2.accepted, false);
  assert.equal(b3.accepted, false);

  const p1State = gm.getPlayerState(room, p1.id);
  assert.equal(p1State.activeClue.buzzState, 'buzzed');
  assert.equal(p1State.activeClue.buzzedPlayerName, 'Bob');
  assert.equal(p1State.board, undefined);
  assert.equal(p1State.activeClue.answer, undefined);

  const miss = gm.judgeAnswer(room.code, false);
  assert.equal(miss.outcome, 'incorrect_reopen');
  assert.equal(p2.score, -400);
  assert.equal(room.activeClue.buzzState, 'open');

  assert.equal(gm.buzzIn(room.code, p2.id).accepted, false);
  assert.equal(gm.buzzIn(room.code, p1.id).accepted, true);
  assert.equal(gm.judgeAnswer(room.code, true).outcome, 'correct');
  assert.equal(p1.score, 400);

  const carolState = gm.getPlayerState(room, p3.id);
  const scoreMap = Object.fromEntries(carolState.players.map((p) => [p.name, p.score]));
  assert.deepEqual(scoreMap, { Alice: 400, Bob: -400, Carol: 0 });
});

test('Question bank has 68 topics (20 Christmas + 48 General = 1,020 clues) and deals fresh unseen Christmas & preset clues', () => {
  const { CHRISTMAS_CATEGORIES, CATEGORY_BANK } = require('../data/boards');
  assert.equal(CHRISTMAS_CATEGORIES.length, 20);
  assert.equal(
    CHRISTMAS_CATEGORIES.reduce((sum, c) => sum + c.clues.length, 0),
    300
  );
  assert.equal(CATEGORY_BANK.length, 68);
  assert.equal(
    CATEGORY_BANK.reduce((sum, c) => sum + c.clues.length, 0),
    1020
  );

  // Validate every single category has 15 unique, well-formed clues (3 per $200-$1000 tier)
  const categoryNames = new Set();
  for (const cat of CATEGORY_BANK) {
    assert.ok(!categoryNames.has(cat.name), `Duplicate category name: ${cat.name}`);
    categoryNames.add(cat.name);
    assert.equal(cat.clues.length, 15, `${cat.name} should have 15 clues`);
    const seenTexts = new Set();
    for (const val of [200, 400, 600, 800, 1000]) {
      const tier = cat.clues.filter((c) => c.value === val);
      assert.equal(tier.length, 3, `${cat.name} $${val} tier should have 3 clues`);
      for (const item of tier) {
        assert.ok(item.clue.trim().length > 5);
        assert.ok(item.answer.trim().length > 2);
        assert.ok(!seenTexts.has(item.clue), `Duplicate clue in ${cat.name}: ${item.clue}`);
        seenTexts.add(item.clue);
      }
    }
  }

  // Default new room uses Christmas Shuffle and deals 6 unseen Christmas categories across rounds!
  const gm = new GameManager();
  const christmasNames = new Set(CHRISTMAS_CATEGORIES.map((c) => c.name));
  const room = gm.createRoom('host-xmas', { dailyDoubles: false });
  assert.equal(room.settings.boardId, 'christmas-shuffle');
  gm.joinPlayer(room.code, 'Alice', 's1');
  gm.startGame(room.code);
  const game1Cats = new Set(room.board.categories.map((c) => c.name));
  assert.equal(game1Cats.size, 6);
  for (const catName of game1Cats) {
    assert.ok(christmasNames.has(catName), `"${catName}" should be a Christmas category`);
  }

  gm.resetToLobby(room.code);
  const game2Cats = room.board.categories.map((c) => c.name);
  assert.equal(game2Cats.length, 6);
  for (const catName of game2Cats) {
    assert.ok(christmasNames.has(catName), `"${catName}" should be a Christmas category`);
    assert.ok(!game1Cats.has(catName), `Category "${catName}" should not repeat in back-to-back Christmas Shuffle`);
  }

  // Playing the SAME preset pack twice deals brand-new unseen clues for every single slot!
  const presetRoom = gm.createRoom('host-preset', { boardId: 'christmas-family-classic', dailyDoubles: false });
  gm.joinPlayer(presetRoom.code, 'Bob', 's2');
  gm.startGame(presetRoom.code);
  const round1Clues = new Set(
    presetRoom.board.categories.flatMap((cat) => cat.clues.map((c) => c.clue))
  );
  assert.equal(round1Clues.size, 30);

  gm.resetToLobby(presetRoom.code);
  const round2Clues = presetRoom.board.categories.flatMap((cat) => cat.clues.map((c) => c.clue));
  assert.equal(round2Clues.length, 30);
  for (const text of round2Clues) {
    assert.ok(!round1Clues.has(text), `Clue repeated on round 2 of christmas-family-classic: ${text}`);
  }
});

test('3-role Socket.IO flow: Host (private answers), Board Display (board+questions+scores), and 10 Players (buzzers+scores)', async (t) => {
  const { httpServer, io } = createTriviaServer();
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const sockets = [];
  t.after(async () => {
    sockets.forEach((s) => s.close());
    await new Promise((resolve) => io.close(resolve));
  });

  const htmlRes = await fetch(baseUrl);
  assert.equal(htmlRes.status, 200);
  const boardsRes = await fetch(`${baseUrl}/api/boards`);
  const boardsJson = await boardsRes.json();
  assert.equal(boardsJson.categoryCount, 68);
  assert.equal(boardsJson.totalClues, 1020);

  const connectClient = () =>
    new Promise((resolve) => {
      const s = Client(baseUrl, { transports: ['websocket'] });
      sockets.push(s);
      s.on('connect', () => resolve(s));
    });

  // 1. Host creates room
  const host = await connectClient();
  const created = await emitAck(host, 'host:create', {
    boardId: 'classic-night',
    autoUnlock: true,
    dailyDoubles: false
  });
  assert.equal(created.ok, true);
  const roomCode = created.code;

  // 2. Shared phone joins as Public Board Display
  const display = await connectClient();
  const hostSeesDisplay = waitForEvent(host, 'state:update', (s) => s.displayCount === 1);
  const dispJoined = await emitAck(display, 'display:join', { code: roomCode });
  assert.equal(dispJoined.ok, true);
  assert.equal(dispJoined.state.role, 'display');
  await hostSeesDisplay;

  // 3. 10 players join with names
  const players = [];
  for (let i = 1; i <= 10; i++) {
    const ps = await connectClient();
    const joined = await emitAck(ps, 'player:join', { code: roomCode, name: `P${i}` });
    assert.equal(joined.ok, true, `P${i} failed to join`);
    players.push({ socket: ps, id: joined.playerId, name: `P${i}` });
  }

  // 11th player rejected
  const extra = await connectClient();
  const rejected = await emitAck(extra, 'player:join', { code: roomCode, name: 'P11' });
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /full/i);

  // 4. Host starts game & opens $200 clue
  await emitAck(host, 'host:startGame');

  const hostClueStateP = waitForEvent(host, 'state:update', (s) => Boolean(s.activeClue));
  const dispClueStateP = waitForEvent(display, 'state:update', (s) => Boolean(s.activeClue));
  const p1ClueStateP = waitForEvent(players[0].socket, 'state:update', (s) => Boolean(s.activeClue));

  await emitAck(host, 'host:selectClue', { catIdx: 0, clueIdx: 0 });
  const [hostClue, dispClue, p1Clue] = await Promise.all([
    hostClueStateP,
    dispClueStateP,
    p1ClueStateP
  ]);

  // Host has the answer privately right away
  assert.ok(hostClue.activeClue.answer && hostClue.activeClue.answer.length > 0);
  // Board Display shows the question, but hides the answer until revealed/resolved
  assert.ok(dispClue.activeClue.clue && dispClue.activeClue.clue.length > 0);
  assert.equal(dispClue.activeClue.answer, null);
  assert.equal(dispClue.activeClue.answerRevealed, false);
  // Player sees neither board nor clue text nor answer
  assert.equal(p1Clue.board, undefined);
  assert.equal(p1Clue.activeClue.clue, undefined);
  assert.equal(p1Clue.activeClue.answer, undefined);

  // 5. All 10 players buzz simultaneously -> exactly 1 wins
  const buzzResults = await Promise.all(
    players.map((p) => emitAck(p.socket, 'player:buzz').then((r) => ({ ...r, player: p })))
  );
  const winners = buzzResults.filter((r) => r.accepted);
  const lockedOut = buzzResults.filter((r) => !r.accepted);
  assert.equal(winners.length, 1);
  assert.equal(lockedOut.length, 9);
  const winner = winners[0].player;

  // 6. Host judges Correct (+$200) -> Board Display reveals answer & updates score, all players see score!
  const dispAfterJudgeP = waitForEvent(
    display,
    'state:update',
    (s) => s.activeClue?.resolved === true && s.activeClue?.answerRevealed === true
  );
  const p10AfterJudgeP = waitForEvent(
    players[9].socket,
    'state:update',
    (s) => s.players.some((p) => p.id === winner.id && p.score === 200)
  );

  await emitAck(host, 'host:judgeAnswer', { isCorrect: true });
  const [dispAfter, p10After] = await Promise.all([dispAfterJudgeP, p10AfterJudgeP]);

  assert.ok(dispAfter.activeClue.answer && dispAfter.activeClue.answer.length > 0);
  assert.equal(dispAfter.players.find((p) => p.id === winner.id).score, 200);
  assert.equal(p10After.players.find((p) => p.id === winner.id).score, 200);
});
