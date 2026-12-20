const crypto = require('crypto');

function safeSend(ws, obj) {
  try {
    ws.send(JSON.stringify(obj));
  } catch (_) {}
}

class VirtualSocket {
  constructor(namespace, ws) {
    this.id = crypto.randomUUID();
    this.ns = namespace;
    this.ws = ws;
    this.data = {};
    this._rooms = new Set();
    this._handlers = new Map();
    this._disconnected = false;
  }

  on(event, fn) {
    if (!this._handlers.has(event)) {
      this._handlers.set(event, []);
    }
    this._handlers.get(event).push(fn);
    return this;
  }

  emit(event, ...args) {
    if (this._disconnected) return this;
    safeSend(this.ws, { t: 'e', ev: event, args });
    return this;
  }

  join(room) {
    if (!room) return;
    this._rooms.add(room);
    this.ns._joinRoom(room, this.id);
  }

  leave(room) {
    if (!room) return;
    this._rooms.delete(room);
    this.ns._leaveRoom(room, this.id);
  }

  to(room) {
    return {
      emit: (event, ...args) => {
        this.ns._emitToRoom(room, event, args, this.id);
      }
    };
  }

  _dispatchIncoming(raw) {
    let msg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch (_) {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.t === 'ping') {
      safeSend(this.ws, { t: 'pong' });
      return;
    }

    if (msg.t === 'e' && typeof msg.ev === 'string') {
      const listeners = this._handlers.get(msg.ev);
      if (!listeners || listeners.length === 0) return;

      const args = Array.isArray(msg.args) ? [...msg.args] : [];
      if (msg.ack !== undefined && msg.ack !== null) {
        let acked = false;
        const ackFn = (...resArgs) => {
          if (acked || this._disconnected) return;
          acked = true;
          safeSend(this.ws, { t: 'a', id: msg.ack, args: resArgs });
        };
        args.push(ackFn);
      }

      for (const fn of listeners) {
        try {
          fn(...args);
        } catch (err) {
          console.error(`[VirtualIo] handler error for ${msg.ev}:`, err);
        }
      }
    }
  }

  _handleClose() {
    if (this._disconnected) return;
    this._disconnected = true;

    for (const room of this._rooms) {
      this.ns._leaveRoom(room, this.id);
    }
    this._rooms.clear();
    this.ns._removeSocket(this.id);

    const listeners = this._handlers.get('disconnect');
    if (listeners) {
      for (const fn of listeners) {
        try {
          fn('transport close');
        } catch (err) {
          console.error('[VirtualIo] disconnect handler error:', err);
        }
      }
    }
  }
}

class VirtualNamespace {
  constructor(name) {
    this.name = name;
    this._sockets = new Map();
    this._rooms = new Map();
    this._connectionHandlers = [];
  }

  on(event, fn) {
    if (event === 'connection') {
      this._connectionHandlers.push(fn);
    }
    return this;
  }

  to(target) {
    return {
      emit: (event, ...args) => {
        const direct = this._sockets.get(target);
        if (direct) {
          direct.emit(event, ...args);
          return;
        }
        this._emitToRoom(target, event, args, null);
      }
    };
  }

  _joinRoom(room, socketId) {
    if (!this._rooms.has(room)) {
      this._rooms.set(room, new Set());
    }
    this._rooms.get(room).add(socketId);
  }

  _leaveRoom(room, socketId) {
    const set = this._rooms.get(room);
    if (!set) return;
    set.delete(socketId);
    if (set.size === 0) this._rooms.delete(room);
  }

  _removeSocket(socketId) {
    this._sockets.delete(socketId);
  }

  _emitToRoom(room, event, args, excludeSocketId) {
    const set = this._rooms.get(room);
    if (!set) return;
    for (const sid of set) {
      if (sid === excludeSocketId) continue;
      const sock = this._sockets.get(sid);
      if (sock) sock.emit(event, ...args);
    }
  }

  attachWebSocket(ws) {
    const socket = new VirtualSocket(this, ws);
    this._sockets.set(socket.id, socket);

    ws.addEventListener('message', (evt) => {
      socket._dispatchIncoming(evt.data);
    });
    ws.addEventListener('close', () => {
      socket._handleClose();
    });
    ws.addEventListener('error', () => {
      socket._handleClose();
    });

    for (const fn of this._connectionHandlers) {
      try {
        fn(socket);
      } catch (err) {
        console.error('[VirtualIo] connection handler error:', err);
      }
    }

    return socket;
  }
}

class VirtualIoServer {
  constructor() {
    this._namespaces = new Map();
  }

  of(name) {
    const key = name && name.startsWith('/') ? name : `/${name || ''}`;
    if (!this._namespaces.has(key)) {
      this._namespaces.set(key, new VirtualNamespace(key));
    }
    return this._namespaces.get(key);
  }
}

module.exports = { VirtualIoServer, VirtualNamespace, VirtualSocket };
