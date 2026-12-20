const http = require('http');
const os = require('os');
const path = require('path');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');

const { mountJeopardy } = require('./games/jeopardy-trivia/server');
const { mountBlankSlate } = require('./games/blank-slate/server');
const { mountPictionary } = require('./games/pictionary/server');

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

const GAME_CATALOG = [
  {
    id: 'jeopardy',
    title: 'Jingle Jeopardy',
    tagline: 'Buzzer Trivia Showdown',
    description:
      'Classic trivia board with a private Host screen, shared TV Board, and instant phone buzzers. Includes Christmas + general packs!',
    path: '/jeopardy/',
    players: '2–10 Players + Host',
    vibe: 'Trivia & Buzzers',
    accent: 'gold',
    icon: '🎄'
  },
  {
    id: 'blank-slate',
    title: 'Blank Slate',
    tagline: 'Mind-Meld Word Matching',
    description:
      'Secretly complete the phrase on your phone. Match exactly ONE other player for +3 pts — not too obvious, not too obscure!',
    path: '/blank-slate/',
    players: '2–10 Players (No Host)',
    vibe: 'Word Bluff & Mind-Reading',
    accent: 'cyan',
    icon: '✍️'
  },
  {
    id: 'pictionary',
    title: 'Quick Draw',
    tagline: 'Live Pictionary Sketching',
    description:
      'One player gets a secret word and sketches live on their phone while it beams onto the TV. Everyone else races to guess it first!',
    path: '/pictionary/',
    players: '2–10 Players (No Host)',
    vibe: 'Drawing & Speed Guessing',
    accent: 'pink',
    icon: '🎨'
  }
];

function createGameHubServer() {
  const app = express();
  app.set('trust proxy', 1);
  const httpServer = http.createServer(app);
  const io = new Server(httpServer, {
    cors: { origin: '*' },
    pingInterval: 10000,
    pingTimeout: 25000
  });

  app.use(express.json({ limit: '1mb' }));

  app.get('/healthz', (req, res) => {
    res.json({ ok: true, uptime: Math.round(process.uptime()) });
  });

  const getPort = () => {
    const addr = httpServer.address();
    return typeof addr === 'object' && addr ? addr.port : Number(process.env.PORT) || 3000;
  };

  // Mount all three games under one unified server + Socket.io namespaces
  const jeopardy = mountJeopardy(app, io.of('/jeopardy'), {
    basePath: '/jeopardy',
    getPort
  });
  const blankSlate = mountBlankSlate(app, io.of('/blank-slate'), {
    basePath: '/blank-slate',
    getPort
  });
  const pictionary = mountPictionary(app, io.of('/pictionary'), {
    basePath: '/pictionary',
    getPort
  });

  const managers = {
    jeopardy: jeopardy.gameManager,
    'blank-slate': blankSlate.gameManager,
    pictionary: pictionary.gameManager
  };

  // Hub APIs
  app.get('/api/network-info', (req, res) => {
    const lanIps = getLanAddresses();
    res.json({
      port: getPort(),
      lanIps,
      primaryLanIp: lanIps[0] || null
    });
  });

  app.get('/api/qr', async (req, res) => {
    const text = typeof req.query.text === 'string' ? req.query.text.trim() : '';
    if (!text || text.length > 512) {
      return res.status(400).json({ error: 'Invalid QR text' });
    }
    try {
      const dataUrl = await QRCode.toDataURL(text, {
        width: 240,
        margin: 1,
        color: { dark: '#0b1120', light: '#ffffff' }
      });
      res.json({ dataUrl });
    } catch (_) {
      res.status(500).json({ error: 'Could not generate QR code' });
    }
  });

  app.get('/api/hub/status', (req, res) => {
    const games = GAME_CATALOG.map((g) => {
      const rooms = managers[g.id].listActiveRooms();
      return {
        ...g,
        activeRooms: rooms.map((r) => ({
          code: r.code,
          phase: r.phase,
          playerCount: r.playerCount,
          maxPlayers: r.maxPlayers || 10,
          joinUrl:
            g.id === 'jeopardy'
              ? `${g.path}?room=${encodeURIComponent(r.code)}`
              : `${g.path}?code=${encodeURIComponent(r.code)}`
        }))
      };
    });
    res.json({ games });
  });

  // Serve Hub Main Menu static files
  app.use('/', express.static(path.join(__dirname, 'public')));

  return { app, httpServer, io, managers };
}

if (require.main === module) {
  const PORT = Number(process.env.PORT) || 3000;
  const { httpServer } = createGameHubServer();
  httpServer.listen(PORT, '0.0.0.0', () => {
    const lanIps = getLanAddresses();
    console.log('\n=====================================================');
    console.log('  COUCH GAME NIGHT HUB RUNNING (3 GAMES LOADED)');
    console.log('=====================================================');
    console.log(`  Hub Local:   http://localhost:${PORT}`);
    lanIps.forEach((ip) => {
      console.log(`  Hub Wi-Fi:   http://${ip}:${PORT}`);
    });
    console.log('  -------------------------------------------------');
    console.log(`  Jeopardy:    /jeopardy/`);
    console.log(`  Blank Slate: /blank-slate/`);
    console.log(`  Quick Draw:  /pictionary/`);
    console.log('=====================================================\n');
  });
}

module.exports = { createGameHubServer, getLanAddresses, GAME_CATALOG };
