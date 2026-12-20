const http = require('http');
const os = require('os');
const path = require('path');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { CATEGORY_BANK, BOARDS, getBoardSummaries } = require('./data/boards');
const { GameManager } = require('./game/gameManager');

function getLanAddresses() {
  const interfaces = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(interfaces)) {
    for (const iface of interfaces[name] || []) {
      if (iface.family === 'IPv4' && !iface.internal) {
        ips.push(iface.address);
      }
    }
  }
  return ips;
}

function mountJeopardy(app, ioNs, { basePath = '', getPort = () => 3000 } = {}) {
  const prefix = basePath.replace(/\/+$/, '');
  const router = express.Router();

  const gameManager = new GameManager();

  router.use(express.static(path.join(__dirname, 'public')));

  router.get('/api/boards', (req, res) => {
    res.json({
      summaries: getBoardSummaries(),
      boards: BOARDS,
      categoryCount: CATEGORY_BANK.length,
      totalClues: CATEGORY_BANK.reduce((sum, c) => sum + c.clues.length, 0)
    });
  });

  router.get('/api/rooms/active', (req, res) => {
    res.json({ rooms: gameManager.listActiveRooms() });
  });

  router.get('/api/network-info', (req, res) => {
    const lanIps = getLanAddresses();
    res.json({
      port: getPort(),
      lanIps,
      primaryLanIp: lanIps[0] || null
    });
  });

  router.get('/api/qr', async (req, res) => {
    const text = typeof req.query.text === 'string' ? req.query.text.trim() : '';
    if (!text || text.length > 512) {
      return res.status(400).json({ error: 'Invalid QR text' });
    }
    try {
      const dataUrl = await QRCode.toDataURL(text, {
        width: 240,
        margin: 1,
        color: {
          dark: '#070c30',
          light: '#ffffff'
        }
      });
      res.json({ dataUrl });
    } catch (err) {
      res.status(500).json({ error: 'Could not generate QR code' });
    }
  });

  if (prefix) {
    app.use(prefix, (req, res, next) => {
      const pathOnly = req.originalUrl.split('?')[0];
      if (pathOnly === prefix) {
        const qs = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
        return res.redirect(301, `${prefix}/${qs}`);
      }
      return next();
    });
    app.use(prefix, router);
  } else {
    app.use('/', router);
  }

  function broadcastRoomState(room, cueEvent = null) {
    if (!room) return;

    // 1. Emit Host state (includes private answers + full controls)
    if (room.hostSocketId) {
      const hostState = gameManager.getHostState(room);
      ioNs.to(room.hostSocketId).emit('state:update', hostState);
      if (cueEvent) {
        ioNs.to(room.hostSocketId).emit('game:event', cueEvent);
      }
    }

    // 2. Emit public Board Display state (board + questions + scores, NO leaked answers)
    if (room.displaySocketIds.size > 0) {
      const displayState = gameManager.getDisplayState(room);
      for (const displaySocketId of room.displaySocketIds) {
        ioNs.to(displaySocketId).emit('state:update', displayState);
        if (cueEvent) {
          ioNs.to(displaySocketId).emit('game:event', cueEvent);
        }
      }
    }

    // 3. Emit Player state (buzzer + live scores)
    for (const player of room.players) {
      if (player.socketId) {
        const playerState = gameManager.getPlayerState(room, player.id);
        ioNs.to(player.socketId).emit('state:update', playerState);
        if (cueEvent) {
          ioNs.to(player.socketId).emit('game:event', cueEvent);
        }
      }
    }
  }

  function requireHost(socket) {
    const { role, roomCode } = socket.data || {};
    if (role !== 'host' || !roomCode) return null;
    const room = gameManager.getRoom(roomCode);
    if (!room || room.hostSocketId !== socket.id) return null;
    return room;
  }

  function requirePlayer(socket) {
    const { role, roomCode, playerId } = socket.data || {};
    if (role !== 'player' || !roomCode || !playerId) return null;
    const room = gameManager.getRoom(roomCode);
    if (!room) return null;
    const player = room.players.find((p) => p.id === playerId);
    if (!player) return null;
    return { room, player };
  }

  ioNs.on('connection', (socket) => {
    // ---- HOST EVENTS ----

    socket.on('host:create', (options, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = gameManager.createRoom(socket.id, options || {});
      socket.data = { role: 'host', roomCode: room.code };
      socket.join(room.code);
      const state = gameManager.getHostState(room);
      cb({ ok: true, code: room.code, hostToken: room.hostToken, state });
    });

    socket.on('host:reconnect', ({ code, hostToken } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const result = gameManager.reconnectHost(code, hostToken, socket.id);
      if (result.error) return cb({ ok: false, error: result.error });
      socket.data = { role: 'host', roomCode: result.room.code };
      socket.join(result.room.code);
      const state = gameManager.getHostState(result.room);
      cb({ ok: true, code: result.room.code, state });
    });

    socket.on('host:updateSettings', (updates, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireHost(socket);
      if (!room) return cb({ ok: false, error: 'Not authorized as host.' });
      const result = gameManager.updateSettings(room.code, updates);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room);
      cb({ ok: true });
    });

    socket.on('host:setCustomBoard', ({ board } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireHost(socket);
      if (!room) return cb({ ok: false, error: 'Not authorized as host.' });
      const result = gameManager.setCustomBoard(room.code, board);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room);
      cb({ ok: true });
    });

    socket.on('host:shuffleBoard', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireHost(socket);
      if (!room) return cb({ ok: false, error: 'Not authorized as host.' });
      const result = gameManager.shuffleBoard(room.code);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room);
      cb({ ok: true });
    });

    socket.on('host:kickPlayer', ({ playerId } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireHost(socket);
      if (!room) return cb({ ok: false, error: 'Not authorized as host.' });
      const result = gameManager.removePlayer(room.code, playerId);
      if (result.error) return cb({ ok: false, error: result.error });
      if (result.removed.socketId) {
        ioNs.to(result.removed.socketId).emit('player:kicked', {
          reason: 'Removed from the game by the host.'
        });
      }
      broadcastRoomState(result.room);
      cb({ ok: true });
    });

    socket.on('host:startGame', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireHost(socket);
      if (!room) return cb({ ok: false, error: 'Not authorized as host.' });
      const result = gameManager.startGame(room.code);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room, { type: 'game_started' });
      cb({ ok: true });
    });

    socket.on('host:selectClue', ({ catIdx, clueIdx } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireHost(socket);
      if (!room) return cb({ ok: false, error: 'Not authorized as host.' });
      const result = gameManager.selectClue(room.code, catIdx, clueIdx);
      if (result.error) return cb({ ok: false, error: result.error });
      const cueType = result.room.activeClue.isDailyDouble
        ? 'daily_double'
        : result.room.activeClue.buzzState === 'open'
          ? 'buzz_open'
          : 'clue_open';
      broadcastRoomState(result.room, { type: cueType });
      cb({ ok: true });
    });

    socket.on('host:submitDailyDoubleWager', ({ playerId, wager } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireHost(socket);
      if (!room) return cb({ ok: false, error: 'Not authorized as host.' });
      const result = gameManager.submitDailyDoubleWager(room.code, playerId, wager);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room, { type: 'clue_open' });
      cb({ ok: true });
    });

    socket.on('host:setBuzzState', ({ state } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireHost(socket);
      if (!room) return cb({ ok: false, error: 'Not authorized as host.' });
      const result = gameManager.setBuzzState(room.code, state);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room, state === 'open' ? { type: 'buzz_open' } : null);
      cb({ ok: true });
    });

    socket.on('host:toggleRevealAnswer', ({ reveal } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireHost(socket);
      if (!room) return cb({ ok: false, error: 'Not authorized as host.' });
      const result = gameManager.toggleRevealAnswer(room.code, reveal);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room);
      cb({ ok: true });
    });

    socket.on('host:judgeAnswer', ({ isCorrect } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireHost(socket);
      if (!room) return cb({ ok: false, error: 'Not authorized as host.' });
      const result = gameManager.judgeAnswer(room.code, Boolean(isCorrect));
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room, {
        type: isCorrect ? 'correct' : 'incorrect',
        playerId: result.player.id,
        playerName: result.player.name,
        delta: result.delta
      });
      cb({ ok: true, outcome: result.outcome });
    });

    socket.on('host:skipClue', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireHost(socket);
      if (!room) return cb({ ok: false, error: 'Not authorized as host.' });
      const result = gameManager.skipClue(room.code);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room, { type: 'skip' });
      cb({ ok: true });
    });

    socket.on('host:closeClue', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireHost(socket);
      if (!room) return cb({ ok: false, error: 'Not authorized as host.' });
      const result = gameManager.closeClue(room.code);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room, result.finished ? { type: 'game_finished' } : null);
      cb({ ok: true, finished: result.finished });
    });

    socket.on('host:adjustScore', ({ playerId, delta } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireHost(socket);
      if (!room) return cb({ ok: false, error: 'Not authorized as host.' });
      const result = gameManager.adjustScore(room.code, playerId, delta);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room);
      cb({ ok: true });
    });

    socket.on('host:finishGame', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireHost(socket);
      if (!room) return cb({ ok: false, error: 'Not authorized as host.' });
      const result = gameManager.finishGame(room.code);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room, { type: 'game_finished' });
      cb({ ok: true });
    });

    socket.on('host:resetToLobby', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireHost(socket);
      if (!room) return cb({ ok: false, error: 'Not authorized as host.' });
      const result = gameManager.resetToLobby(room.code);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room);
      cb({ ok: true });
    });

    // ---- PUBLIC BOARD DISPLAY EVENTS ----

    socket.on('display:join', ({ code } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const result = gameManager.joinDisplay(code, socket.id);
      if (result.error) return cb({ ok: false, error: result.error });
      socket.data = { role: 'display', roomCode: result.room.code };
      socket.join(result.room.code);
      const state = gameManager.getDisplayState(result.room);
      cb({ ok: true, code: result.room.code, state });
      broadcastRoomState(result.room, { type: 'display_joined' });
    });

    socket.on('display:leave', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const { role, roomCode } = socket.data || {};
      if (role === 'display' && roomCode) {
        const room = gameManager.leaveDisplay(roomCode, socket.id);
        socket.leave(roomCode);
        socket.data = {};
        if (room) broadcastRoomState(room);
      }
      cb({ ok: true });
    });

    // ---- PLAYER EVENTS ----

    socket.on('player:join', ({ code, name } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const result = gameManager.joinPlayer(code, name, socket.id);
      if (result.error) return cb({ ok: false, error: result.error });
      socket.data = {
        role: 'player',
        roomCode: result.room.code,
        playerId: result.player.id
      };
      socket.join(result.room.code);
      const state = gameManager.getPlayerState(result.room, result.player.id);
      cb({
        ok: true,
        code: result.room.code,
        playerId: result.player.id,
        playerToken: result.player.token,
        state
      });
      broadcastRoomState(result.room, {
        type: 'player_joined',
        playerName: result.player.name
      });
    });

    socket.on('player:reconnect', ({ code, playerToken } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const result = gameManager.reconnectPlayer(code, playerToken, socket.id);
      if (result.error) return cb({ ok: false, error: result.error });
      socket.data = {
        role: 'player',
        roomCode: result.room.code,
        playerId: result.player.id
      };
      socket.join(result.room.code);
      const state = gameManager.getPlayerState(result.room, result.player.id);
      cb({ ok: true, code: result.room.code, playerId: result.player.id, state });
      broadcastRoomState(result.room);
    });

    socket.on('player:rename', ({ name } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const ctx = requirePlayer(socket);
      if (!ctx) return cb({ ok: false, error: 'Not joined in a game.' });
      const result = gameManager.renamePlayer(ctx.room.code, ctx.player.id, name);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room);
      cb({ ok: true, name: result.player.name });
    });

    socket.on('player:leave', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const ctx = requirePlayer(socket);
      if (!ctx) return cb({ ok: true });
      const result = gameManager.removePlayer(ctx.room.code, ctx.player.id);
      socket.leave(ctx.room.code);
      socket.data = {};
      if (!result.error) broadcastRoomState(result.room);
      cb({ ok: true });
    });

    socket.on('player:buzz', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const ctx = requirePlayer(socket);
      if (!ctx) return cb({ ok: false, accepted: false, reason: 'Not in a game.' });

      const result = gameManager.buzzIn(ctx.room.code, ctx.player.id);
      if (!result.accepted) {
        return cb({ ok: true, accepted: false, reason: result.reason });
      }

      broadcastRoomState(result.room, {
        type: 'buzz',
        playerId: result.player.id,
        playerName: result.player.name
      });
      cb({ ok: true, accepted: true });
    });

    socket.on('disconnect', () => {
      const affected = gameManager.handleDisconnect(socket.id);
      affected.forEach((room) => broadcastRoomState(room));
    });
  });

  return { gameManager };
}

function createTriviaServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const io = new Server(httpServer, {
    cors: { origin: '*' },
    pingInterval: 10000,
    pingTimeout: 20000
  });

  app.use(express.json({ limit: '1mb' }));
  const { gameManager } = mountJeopardy(app, io, {
    basePath: '',
    getPort: () => {
      const addr = httpServer.address();
      return typeof addr === 'object' && addr ? addr.port : Number(process.env.PORT) || 3000;
    }
  });

  return { app, httpServer, io, gameManager };
}

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 3000;
  const { httpServer } = createTriviaServer();
  httpServer.listen(PORT, '0.0.0.0', () => {
    const lanIps = getLanAddresses();
    console.log('\n=================================================');
    console.log('  JEOPARDY LIVE TRIVIA SERVER RUNNING');
    console.log('=================================================');
    console.log(`  Local:   http://localhost:${PORT}`);
    if (lanIps.length > 0) {
      lanIps.forEach((ip) => {
        console.log(`  Wi-Fi:   http://${ip}:${PORT}`);
      });
    }
    console.log('=================================================\n');
  });
}

module.exports = { createTriviaServer, mountJeopardy, getLanAddresses };
