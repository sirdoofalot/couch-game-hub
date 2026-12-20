import { DurableObject } from 'cloudflare:workers';
import QRCode from 'qrcode';
import { VirtualIoServer } from './virtualIo.js';
import { attachJeopardySockets } from '../games/jeopardy-trivia/sockets.js';
import { attachBlankSlateSockets } from '../games/blank-slate/sockets.js';
import { attachPictionarySockets } from '../games/pictionary/sockets.js';
import { CATEGORY_BANK, BOARDS, getBoardSummaries } from '../games/jeopardy-trivia/data/boards.js';
import { getDeckSummaries as getBlankSlateDecks } from '../games/blank-slate/data/prompts.js';
import { getDeckSummaries as getPictionaryDecks } from '../games/pictionary/data/words.js';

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

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    }
  });
}

async function handleQrRequest(url, darkColor = '#0b1120') {
  const text = (url.searchParams.get('text') || '').trim();
  if (!text || text.length > 512) {
    return jsonResponse({ error: 'Invalid QR text' }, 400);
  }
  try {
    const svg = await QRCode.toString(text, {
      type: 'svg',
      margin: 1,
      color: { dark: darkColor, light: '#ffffff' }
    });
    const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    return jsonResponse({ dataUrl });
  } catch (_) {
    return jsonResponse({ error: 'Could not generate QR code' }, 500);
  }
}

export class GameHubDO extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.io = new VirtualIoServer();
    this.jeopardy = attachJeopardySockets(this.io.of('/jeopardy'));
    this.blankSlate = attachBlankSlateSockets(this.io.of('/blank-slate'));
    this.pictionary = attachPictionarySockets(this.io.of('/pictionary'));
    this.managers = {
      jeopardy: this.jeopardy.gameManager,
      'blank-slate': this.blankSlate.gameManager,
      pictionary: this.pictionary.gameManager
    };
  }

  async fetch(request) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    // WebSocket upgrades for game namespaces
    if (request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const nsMatch = pathname.match(/^\/ws(\/jeopardy|\/blank-slate|\/pictionary)\/?$/);
      if (!nsMatch) {
        return new Response('Unknown WebSocket namespace', { status: 404 });
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      server.accept();
      this.io.of(nsMatch[1]).attachWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }

    // Hub APIs
    if (pathname === '/api/hub/status') {
      const games = GAME_CATALOG.map((g) => {
        const rooms = this.managers[g.id].listActiveRooms();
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
      return jsonResponse({ games });
    }

    // Per-game room listing APIs
    if (pathname === '/jeopardy/api/rooms/active') {
      return jsonResponse({ rooms: this.managers.jeopardy.listActiveRooms() });
    }
    if (pathname === '/blank-slate/api/rooms/active') {
      return jsonResponse({ rooms: this.managers['blank-slate'].listActiveRooms() });
    }
    if (pathname === '/pictionary/api/rooms/active') {
      return jsonResponse({ rooms: this.managers.pictionary.listActiveRooms() });
    }

    return jsonResponse({ error: 'Not found' }, 404);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname, search } = url;

    // Trailing-slash redirects preserving query parameters
    if (pathname === '/jeopardy' || pathname === '/blank-slate' || pathname === '/pictionary') {
      return Response.redirect(`${url.origin}${pathname}/${search}`, 301);
    }

    // Lightweight edge endpoints (no Durable Object hit needed)
    if (pathname === '/healthz') {
      return jsonResponse({ ok: true, edge: 'cloudflare-workers' });
    }

    if (
      pathname === '/api/network-info' ||
      pathname === '/jeopardy/api/network-info' ||
      pathname === '/blank-slate/api/network-info' ||
      pathname === '/pictionary/api/network-info'
    ) {
      return jsonResponse({ port: 443, lanIps: [], primaryLanIp: null });
    }

    if (pathname === '/api/qr') {
      return handleQrRequest(url, '#0b1120');
    }
    if (pathname === '/jeopardy/api/qr') {
      return handleQrRequest(url, '#070c30');
    }
    if (pathname === '/blank-slate/api/qr' || pathname === '/pictionary/api/qr') {
      return handleQrRequest(url, '#0f172a');
    }

    if (pathname === '/jeopardy/api/boards') {
      return jsonResponse({
        summaries: getBoardSummaries(),
        boards: BOARDS,
        categoryCount: CATEGORY_BANK.length,
        totalClues: CATEGORY_BANK.reduce((sum, c) => sum + c.clues.length, 0)
      });
    }
    if (pathname === '/blank-slate/api/decks') {
      return jsonResponse({ decks: getBlankSlateDecks() });
    }
    if (pathname === '/pictionary/api/decks') {
      return jsonResponse({ decks: getPictionaryDecks() });
    }

    // Stateful routes & WebSockets -> global GameHubDO Durable Object
    if (
      pathname.startsWith('/ws/') ||
      pathname === '/api/hub/status' ||
      pathname === '/jeopardy/api/rooms/active' ||
      pathname === '/blank-slate/api/rooms/active' ||
      pathname === '/pictionary/api/rooms/active'
    ) {
      const id = env.GAME_HUB.idFromName('global-hub-v1');
      const stub = env.GAME_HUB.get(id);
      return stub.fetch(request);
    }

    // Static assets (Hub + all 3 games + /socket.io/socket.io.js shim)
    return env.ASSETS.fetch(request);
  }
};
