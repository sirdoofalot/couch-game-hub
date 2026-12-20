const test = require('node:test');
const assert = require('node:assert/strict');
const { io: ioClient } = require('socket.io-client');
const { GameManager, cleanSubmission } = require('../game/gameManager');
const { createBlankSlateServer } = require('../server');
const { getDeckSummaries } = require('../data/prompts');

test('prompt decks are populated and valid', () => {
  const decks = getDeckSummaries();
  assert.equal(decks.length, 4);
  const allDeck = decks.find((d) => d.id === 'all');
  assert.ok(allDeck.count >= 300, `Expected 300+ prompts, got ${allDeck.count}`);
});

test('cleanSubmission normalizes words and strips accidental cue word', () => {
  const beforeCue = { word: 'BALL', blankPosition: 'before' };
  const afterCue = { word: 'SPACE', blankPosition: 'after' };

  assert.deepEqual(cleanSubmission('  snow  ', beforeCue), {
    display: 'SNOW',
    normalized: 'SNOW'
  });

  // Strips accidental cue word in matching position
  assert.deepEqual(cleanSubmission('snow ball', beforeCue), {
    display: 'SNOW',
    normalized: 'SNOW'
  });
  assert.deepEqual(cleanSubmission('space ship', afterCue), {
    display: 'SHIP',
    normalized: 'SHIP'
  });

  // Normalizes hyphens/apostrophes so T-shirt matches tshirt
  const hyphen = cleanSubmission('t-shirt', beforeCue);
  const plain = cleanSubmission('tshirt', beforeCue);
  assert.equal(hyphen.normalized, plain.normalized);

  // Rejects multi-word unrelated phrases & empty inputs
  assert.ok(cleanSubmission('ice cream', beforeCue).error);
  assert.ok(cleanSubmission('   ', beforeCue).error);
});

test('Blank Slate scoring: exact pair (+3), crowd 3+ (+1), unique (0)', () => {
  const gm = new GameManager();
  const room = gm.createRoom('tv-1', { targetScore: 25, timerSeconds: 0 });

  const p1 = gm.joinPlayer(room.code, 'Alice', 's1').player;
  const p2 = gm.joinPlayer(room.code, 'Bob', 's2').player;
  const p3 = gm.joinPlayer(room.code, 'Cara', 's3').player;
  const p4 = gm.joinPlayer(room.code, 'Dan', 's4').player;
  const p5 = gm.joinPlayer(room.code, 'Eli', 's5').player;
  const p6 = gm.joinPlayer(room.code, 'Fay', 's6').player;

  gm.startGame(room.code);
  assert.equal(room.phase, 'writing');

  // Pair of 2: Alice & Bob -> +3 each
  gm.submitWord(room.code, p1.id, 'snow');
  gm.submitWord(room.code, p2.id, 'SNOW!');
  // Crowd of 3: Cara, Dan, Eli -> +1 each
  gm.submitWord(room.code, p3.id, 'base');
  gm.submitWord(room.code, p4.id, 'Base');
  gm.submitWord(room.code, p5.id, 'BASE');
  // Unique: Fay -> 0 (also last player triggers auto-reveal)
  const lastRes = gm.submitWord(room.code, p6.id, 'crystal');
  assert.equal(lastRes.allLockedIn, true);
  assert.equal(room.phase, 'reveal');

  const tvState = gm.getTvState(room);
  const byName = Object.fromEntries(tvState.players.map((p) => [p.name, p]));
  assert.equal(byName.Alice.score, 3);
  assert.equal(byName.Bob.score, 3);
  assert.equal(byName.Cara.score, 1);
  assert.equal(byName.Dan.score, 1);
  assert.equal(byName.Eli.score, 1);
  assert.equal(byName.Fay.score, 0);

  // Advance round and verify committed scores match exactly (no double count)
  gm.commitRoundAndAdvance(room.code);
  assert.equal(room.phase, 'writing');
  assert.equal(room.roundNumber, 2);
  assert.equal(p1.score, 3);
  assert.equal(p3.score, 1);
  assert.equal(p6.score, 0);
});

test('mergeGroups and unmergeGroup recalculate cleanly without double-counting', () => {
  const gm = new GameManager();
  const room = gm.createRoom('tv-1', { targetScore: 15, timerSeconds: 0 });
  const p1 = gm.joinPlayer(room.code, 'Alice', 's1').player;
  const p2 = gm.joinPlayer(room.code, 'Bob', 's2').player;
  const p3 = gm.joinPlayer(room.code, 'Cara', 's3').player;

  gm.startGame(room.code);
  gm.submitWord(room.code, p1.id, 'snowman');
  gm.submitWord(room.code, p2.id, 'snowmen');
  gm.submitWord(room.code, p3.id, 'house');
  assert.equal(room.phase, 'reveal');

  // Initially all 3 are unique -> 0 pts each
  let state = gm.getTvState(room);
  assert.equal(state.players.every((p) => p.score === 0), true);

  // Merge SNOWMAN + SNOWMEN -> Alice & Bob become a +3 Mind Meld!
  gm.mergeGroups(room.code, 'SNOWMAN', 'SNOWMEN');
  state = gm.getTvState(room);
  const byName = Object.fromEntries(state.players.map((p) => [p.name, p]));
  assert.equal(byName.Alice.score, 3);
  assert.equal(byName.Bob.score, 3);
  assert.equal(byName.Cara.score, 0);

  // Unmerge -> back to 0 each
  gm.unmergeGroup(room.code, 'SNOWMAN');
  state = gm.getTvState(room);
  assert.equal(state.players.every((p) => p.score === 0), true);

  // Re-merge and commit -> exactly +3 committed
  gm.mergeGroups(room.code, 'SNOWMAN', 'SNOWMEN');
  gm.commitRoundAndAdvance(room.code);
  assert.equal(p1.score, 3);
  assert.equal(p2.score, 3);
  assert.equal(p3.score, 0);
});

test('win condition triggers sudden death on tie at target score, then crowns sole winner', () => {
  const gm = new GameManager();
  const room = gm.createRoom('tv-1', { targetScore: 15, timerSeconds: 0 });
  const p1 = gm.joinPlayer(room.code, 'Alice', 's1').player;
  const p2 = gm.joinPlayer(room.code, 'Bob', 's2').player;
  const p3 = gm.joinPlayer(room.code, 'Cara', 's3').player;

  gm.startGame(room.code);
  // Seed Alice & Bob at 12 pts, Cara at 10
  p1.score = 12;
  p2.score = 12;
  p3.score = 10;

  // Alice & Bob meld -> both hit 15 -> Sudden Death!
  gm.submitWord(room.code, p1.id, 'star');
  gm.submitWord(room.code, p2.id, 'star');
  gm.submitWord(room.code, p3.id, 'moon');

  const adv1 = gm.commitRoundAndAdvance(room.code);
  assert.equal(adv1.finished, false);
  assert.equal(adv1.suddenDeath, true);
  assert.equal(room.isSuddenDeath, true);
  assert.equal(room.phase, 'writing');

  // Next round: Alice & Cara meld (+3 -> Alice 18, Cara 13), Bob unique (15)
  gm.submitWord(room.code, p1.id, 'gold');
  gm.submitWord(room.code, p3.id, 'gold');
  gm.submitWord(room.code, p2.id, 'silver');

  const adv2 = gm.commitRoundAndAdvance(room.code);
  assert.equal(adv2.finished, true);
  assert.equal(room.phase, 'finished');

  const finalState = gm.getTvState(room);
  assert.equal(finalState.leaderboard[0].name, 'Alice');
  assert.equal(finalState.leaderboard[0].score, 18);
  assert.ok(finalState.awards.length > 0);
});

test('End-to-end Socket.io & HTTP API flow (TV + VIP + Players + QR)', async () => {
  const { httpServer } = createBlankSlateServer();
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const connectClient = () =>
    new Promise((resolve, reject) => {
      const s = ioClient(baseUrl, { transports: ['websocket'] });
      s.on('connect', () => resolve(s));
      s.on('connect_error', reject);
    });

  const emitAck = (sock, event, payload) =>
    new Promise((resolve) => {
      if (payload === undefined) sock.emit(event, resolve);
      else sock.emit(event, payload, resolve);
    });

  const tv = await connectClient();
  const p1 = await connectClient();
  const p2 = await connectClient();
  const p3 = await connectClient();

  try {
    // Check QR and decks HTTP endpoints
    const decksRes = await fetch(`${baseUrl}/api/decks`).then((r) => r.json());
    assert.equal(decksRes.decks.length, 4);

    const qrRes = await fetch(`${baseUrl}/api/qr?text=${encodeURIComponent(baseUrl)}`).then((r) =>
      r.json()
    );
    assert.ok(qrRes.dataUrl.startsWith('data:image/png;base64,'));

    // TV creates room
    const created = await emitAck(tv, 'tv:create', { targetScore: 15, timerSeconds: 0 });
    assert.equal(created.ok, true);
    const code = created.code;

    // 3 Players join (p1 becomes VIP)
    const j1 = await emitAck(p1, 'player:join', { code, name: 'Alex' });
    const j2 = await emitAck(p2, 'player:join', { code, name: 'Sam' });
    const j3 = await emitAck(p3, 'player:join', { code, name: 'Taylor' });
    assert.equal(j1.state.me.isVip, true);
    assert.equal(j2.state.me.isVip, false);
    assert.equal(j3.state.me.isVip, false);

    // Non-VIP cannot start game
    const badStart = await emitAck(p2, 'control:startGame');
    assert.equal(badStart.ok, false);

    // VIP starts game
    const goodStart = await emitAck(p1, 'control:startGame');
    assert.equal(goodStart.ok, true);

    // Players submit words
    const s1 = await emitAck(p1, 'player:submitWord', { word: 'winter' });
    assert.equal(s1.ok, true);
    assert.equal(s1.allLockedIn, false);

    const s2 = await emitAck(p2, 'player:submitWord', { word: 'WINTER' });
    assert.equal(s2.ok, true);
    assert.equal(s2.allLockedIn, false);

    const s3 = await emitAck(p3, 'player:submitWord', { word: 'summer' });
    assert.equal(s3.ok, true);
    assert.equal(s3.allLockedIn, true);

    // VIP advances to round 2
    const next = await emitAck(p1, 'control:nextRound');
    assert.equal(next.ok, true);
    assert.equal(next.finished, false);
  } finally {
    tv.disconnect();
    p1.disconnect();
    p2.disconnect();
    p3.disconnect();
    await new Promise((resolve) => httpServer.close(resolve));
  }
});
