const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'dist-assets');

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

// Hub static files at /
copyDir(path.join(ROOT, 'public'), OUT);

// Game static files under their paths
copyDir(path.join(ROOT, 'games', 'jeopardy-trivia', 'public'), path.join(OUT, 'jeopardy'));
copyDir(path.join(ROOT, 'games', 'blank-slate', 'public'), path.join(OUT, 'blank-slate'));
copyDir(path.join(ROOT, 'games', 'pictionary', 'public'), path.join(OUT, 'pictionary'));

// Socket.io-compatible WebSocket shim at /socket.io/socket.io.js
const sioDir = path.join(OUT, 'socket.io');
fs.mkdirSync(sioDir, { recursive: true });
fs.copyFileSync(
  path.join(ROOT, 'cf', 'client-socket-shim.js'),
  path.join(sioDir, 'socket.io.js')
);

console.log('Built Cloudflare Workers static assets in', OUT);
