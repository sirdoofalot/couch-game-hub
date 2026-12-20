const test = require('node:test');
const assert = require('node:assert/strict');
const { io: ioClient } = require('socket.io-client');
const { createGameHubServer } = require('../server');

test('Game Hub serves all 3 games, APIs, and isolated Socket.io namespaces', async () => {
  const { httpServer } = createGameHubServer();
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const connectNs = (ns) =>
    new Promise((resolve, reject) => {
      const s = ioClient(`${baseUrl}${ns}`, { transports: ['websocket'] });
      s.on('connect', () => resolve(s));
      s.on('connect_error', reject);
    });

  const emitAck = (sock, ev, payload) =>
    new Promise((resolve) =>
      payload === undefined ? sock.emit(ev, resolve) : sock.emit(ev, payload, resolve)
    );

  const sJeop = await connectNs('/jeopardy');
  const sBlank = await connectNs('/blank-slate');
  const sPic = await connectNs('/pictionary');

  try {
    // Verify health endpoint
    const health = await fetch(`${baseUrl}/healthz`).then((r) => r.json());
    assert.equal(health.ok, true);

    // Verify HTML routes & redirects
    for (const p of ['/', '/jeopardy/', '/blank-slate/', '/pictionary/']) {
      const res = await fetch(`${baseUrl}${p}`);
      assert.equal(res.status, 200, `Expected 200 for ${p}`);
    }

    // Verify per-game APIs
    const boards = await fetch(`${baseUrl}/jeopardy/api/boards`).then((r) => r.json());
    assert.ok(boards.categoryCount > 0);
    const bsDecks = await fetch(`${baseUrl}/blank-slate/api/decks`).then((r) => r.json());
    assert.equal(bsDecks.decks.length, 4);
    const picDecks = await fetch(`${baseUrl}/pictionary/api/decks`).then((r) => r.json());
    assert.equal(picDecks.decks.length, 4);

    // Create one room in each namespace simultaneously
    const rJeop = await emitAck(sJeop, 'host:create', {});
    const rBlank = await emitAck(sBlank, 'tv:create', {});
    const rPic = await emitAck(sPic, 'tv:create', {});

    assert.equal(rJeop.ok, true);
    assert.equal(rBlank.ok, true);
    assert.equal(rPic.ok, true);

    // Verify /api/hub/status surfaces all 3 active rooms with proper join URLs
    const status = await fetch(`${baseUrl}/api/hub/status`).then((r) => r.json());
    assert.equal(status.games.length, 3);
    for (const g of status.games) {
      assert.equal(g.activeRooms.length, 1, `Expected 1 active room for ${g.id}`);
    }
    const jeopGame = status.games.find((g) => g.id === 'jeopardy');
    assert.ok(jeopGame.activeRooms[0].joinUrl.includes(`/jeopardy/?room=${rJeop.code}`));
    const picGame = status.games.find((g) => g.id === 'pictionary');
    assert.ok(picGame.activeRooms[0].joinUrl.includes(`/pictionary/?code=${rPic.code}`));
  } finally {
    sJeop.disconnect();
    sBlank.disconnect();
    sPic.disconnect();
    await new Promise((resolve) => httpServer.close(resolve));
  }
});
