const http = require('http');
const os = require('os');
const path = require('path');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { getDeckSummaries } = require('./data/prompts');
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

function mountBlankSlate(app, ioNs, { basePath = '', getPort = () => 3001 } = {}) {
  const prefix = basePath.replace(/\/+$/, '');
  const router = express.Router();

  let gameManager;

  function broadcastRoomState(room, cueEvent = null) {
    if (!room) return;

    // 1. Emit to all TV displays attached to the room
    if (room.tvSocketIds.size > 0) {
      const tvState = gameManager.getTvState(room);
      for (const tvSocketId of room.tvSocketIds) {
        ioNs.to(tvSocketId).emit('state:update', tvState);
        if (cueEvent) {
          ioNs.to(tvSocketId).emit('game:event', cueEvent);
        }
      }
    }

    // 2. Emit personalized state to each connected player phone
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

  gameManager = new GameManager({
    onTimerExpired: (room) => {
      const results = gameManager.computeRoundResults(room);
      const hasMeld = results.groups.some((g) => g.tier === 'meld');
      broadcastRoomState(room, {
        type: 'round_revealed',
        reason: 'timer',
        hasMeld
      });
    }
  });

  router.use(express.static(path.join(__dirname, 'public')));

  router.get('/api/decks', (req, res) => {
    res.json({ decks: getDeckSummaries() });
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
        width: 260,
        margin: 1,
        color: {
          dark: '#0f172a',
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

  function requireController(socket) {
    const { role, roomCode, playerId } = socket.data || {};
    if (!roomCode) return null;
    const room = gameManager.getRoom(roomCode);
    if (!room) return null;
    if (role === 'tv' && room.tvSocketIds.has(socket.id)) {
      return room;
    }
    if (role === 'player' && playerId && room.vipPlayerId === playerId) {
      return room;
    }
    return null;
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
    // ---- TV / ROOM CREATION EVENTS ----

    socket.on('tv:create', (options, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = gameManager.createRoom(socket.id, options || {});
      socket.data = { role: 'tv', roomCode: room.code };
      socket.join(room.code);
      const state = gameManager.getTvState(room);
      cb({ ok: true, code: room.code, tvToken: room.tvToken, state });
    });

    socket.on('tv:join', ({ code } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const result = gameManager.joinTv(code, socket.id);
      if (result.error) return cb({ ok: false, error: result.error });
      socket.data = { role: 'tv', roomCode: result.room.code };
      socket.join(result.room.code);
      const state = gameManager.getTvState(result.room);
      cb({ ok: true, code: result.room.code, tvToken: result.room.tvToken, state });
      broadcastRoomState(result.room);
    });

    socket.on('tv:reconnect', ({ code, tvToken } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const result = gameManager.reconnectTv(code, tvToken, socket.id);
      if (result.error) return cb({ ok: false, error: result.error });
      socket.data = { role: 'tv', roomCode: result.room.code };
      socket.join(result.room.code);
      const state = gameManager.getTvState(result.room);
      cb({ ok: true, code: result.room.code, state });
      broadcastRoomState(result.room);
    });

    socket.on('tv:leave', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const { role, roomCode } = socket.data || {};
      if (role === 'tv' && roomCode) {
        const room = gameManager.leaveTv(roomCode, socket.id);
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

    socket.on('player:leave', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const ctx = requirePlayer(socket);
      if (!ctx) return cb({ ok: true });
      const result = gameManager.removePlayer(ctx.room.code, ctx.player.id);
      socket.leave(ctx.room.code);
      socket.data = {};
      if (!result.error) {
        const cue = result.autoRevealed
          ? {
              type: 'round_revealed',
              reason: 'all_submitted',
              hasMeld: gameManager.computeRoundResults(result.room).groups.some((g) => g.tier === 'meld')
            }
          : null;
        broadcastRoomState(result.room, cue);
      }
      cb({ ok: true });
    });

    socket.on('player:submitWord', ({ word } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const ctx = requirePlayer(socket);
      if (!ctx) return cb({ ok: false, error: 'Not in an active game.' });

      const result = gameManager.submitWord(ctx.room.code, ctx.player.id, word);
      if (result.error) return cb({ ok: false, error: result.error });

      if (result.allLockedIn) {
        const revealData = gameManager.computeRoundResults(result.room);
        const hasMeld = revealData.groups.some((g) => g.tier === 'meld');
        broadcastRoomState(result.room, {
          type: 'round_revealed',
          reason: 'all_submitted',
          hasMeld
        });
      } else {
        broadcastRoomState(result.room, {
          type: 'player_locked',
          playerId: result.player.id,
          playerName: result.player.name
        });
      }

      cb({ ok: true, submission: result.submission, allLockedIn: result.allLockedIn });
    });

    socket.on('player:unlockWord', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const ctx = requirePlayer(socket);
      if (!ctx) return cb({ ok: false, error: 'Not in an active game.' });

      const result = gameManager.unlockWord(ctx.room.code, ctx.player.id);
      if (result.error) return cb({ ok: false, error: result.error });

      broadcastRoomState(result.room);
      cb({ ok: true });
    });

    // ---- GAME CONTROLLER EVENTS (TV OR VIP PLAYER) ----

    socket.on('control:updateSettings', (updates, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireController(socket);
      if (!room) return cb({ ok: false, error: 'Only the TV or VIP player can change settings.' });
      const result = gameManager.updateSettings(room.code, updates);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room);
      cb({ ok: true });
    });

    socket.on('control:kickPlayer', ({ playerId } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireController(socket);
      if (!room) return cb({ ok: false, error: 'Not authorized.' });
      const result = gameManager.removePlayer(room.code, playerId);
      if (result.error) return cb({ ok: false, error: result.error });
      if (result.removed.socketId) {
        ioNs.to(result.removed.socketId).emit('player:kicked', {
          reason: 'You were removed from the room.'
        });
      }
      broadcastRoomState(result.room);
      cb({ ok: true });
    });

    socket.on('control:startGame', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireController(socket);
      if (!room) return cb({ ok: false, error: 'Only the TV or VIP can start the game.' });
      const result = gameManager.startGame(room.code);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room, { type: 'round_started', roundNumber: result.room.roundNumber });
      cb({ ok: true });
    });

    socket.on('control:skipPrompt', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireController(socket);
      if (!room) return cb({ ok: false, error: 'Only the TV or VIP can swap the cue card.' });
      const result = gameManager.skipPrompt(room.code);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room, { type: 'prompt_swapped' });
      cb({ ok: true });
    });

    socket.on('control:revealNow', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireController(socket);
      if (!room) return cb({ ok: false, error: 'Only the TV or VIP can reveal early.' });
      const result = gameManager.revealRound(room.code);
      if (result.error) return cb({ ok: false, error: result.error });
      const revealData = gameManager.computeRoundResults(result.room);
      const hasMeld = revealData.groups.some((g) => g.tier === 'meld');
      broadcastRoomState(result.room, { type: 'round_revealed', reason: 'manual', hasMeld });
      cb({ ok: true });
    });

    socket.on('control:mergeGroups', ({ keyA, keyB } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireController(socket);
      if (!room) return cb({ ok: false, error: 'Only the TV or VIP can merge answers.' });
      const result = gameManager.mergeGroups(room.code, keyA, keyB);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room, { type: 'groups_merged' });
      cb({ ok: true });
    });

    socket.on('control:unmergeGroup', ({ groupKey } = {}, ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireController(socket);
      if (!room) return cb({ ok: false, error: 'Only the TV or VIP can unmerge answers.' });
      const result = gameManager.unmergeGroup(room.code, groupKey);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room);
      cb({ ok: true });
    });

    socket.on('control:nextRound', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireController(socket);
      if (!room) return cb({ ok: false, error: 'Only the TV or VIP can advance.' });
      const result = gameManager.commitRoundAndAdvance(room.code);
      if (result.error) return cb({ ok: false, error: result.error });

      const cue = result.finished
        ? { type: 'game_finished' }
        : result.suddenDeath
          ? { type: 'sudden_death', roundNumber: result.room.roundNumber }
          : { type: 'round_started', roundNumber: result.room.roundNumber };

      broadcastRoomState(result.room, cue);
      cb({ ok: true, finished: result.finished, suddenDeath: result.suddenDeath });
    });

    socket.on('control:finishGame', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireController(socket);
      if (!room) return cb({ ok: false, error: 'Only the TV or VIP can end the game.' });
      const result = gameManager.finishGameEarly(room.code);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room, { type: 'game_finished' });
      cb({ ok: true });
    });

    socket.on('control:resetToLobby', (ack) => {
      const cb = typeof ack === 'function' ? ack : () => {};
      const room = requireController(socket);
      if (!room) return cb({ ok: false, error: 'Only the TV or VIP can reset.' });
      const result = gameManager.resetToLobby(room.code);
      if (result.error) return cb({ ok: false, error: result.error });
      broadcastRoomState(result.room, { type: 'back_to_lobby' });
      cb({ ok: true });
    });

    socket.on('disconnect', () => {
      const affected = gameManager.handleDisconnect(socket.id);
      affected.forEach((room) => broadcastRoomState(room));
    });
  });

  return { gameManager };
}

function createBlankSlateServer() {
  const app = express();
  const httpServer = http.createServer(app);
  const io = new Server(httpServer, {
    cors: { origin: '*' },
    pingInterval: 10000,
    pingTimeout: 20000
  });

  app.use(express.json({ limit: '512kb' }));
  const { gameManager } = mountBlankSlate(app, io, {
    basePath: '',
    getPort: () => {
      const addr = httpServer.address();
      return typeof addr === 'object' && addr ? addr.port : Number(process.env.PORT) || 3001;
    }
  });

  return { app, httpServer, io, gameManager };
}

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 3001;
  const { httpServer } = createBlankSlateServer();
  httpServer.listen(PORT, '0.0.0.0', () => {
    const lanIps = getLanAddresses();
    console.log('\n=================================================');
    console.log('  BLANK SLATE LIVE SERVER RUNNING');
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

module.exports = { createBlankSlateServer, mountBlankSlate, getLanAddresses };
