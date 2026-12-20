(function (global) {
  function createSocket(namespace) {
    const ns = !namespace || namespace === '/' ? '/' : namespace.startsWith('/') ? namespace : '/' + namespace;
    const handlers = new Map();
    const pendingAcks = new Map();
    const sendQueue = [];

    let ws = null;
    let nextAckId = 1;
    let reconnectDelay = 600;
    let reconnectTimer = null;
    let pingTimer = null;
    let closedByClient = false;

    const socket = {
      connected: false,
      on(event, fn) {
        if (!handlers.has(event)) handlers.set(event, []);
        handlers.get(event).push(fn);
        return socket;
      },
      off(event, fn) {
        if (!handlers.has(event)) return socket;
        if (!fn) {
          handlers.delete(event);
        } else {
          handlers.set(
            event,
            handlers.get(event).filter((h) => h !== fn)
          );
        }
        return socket;
      },
      emit(event, ...args) {
        let ackId;
        if (args.length > 0 && typeof args[args.length - 1] === 'function') {
          const cb = args.pop();
          ackId = nextAckId++;
          pendingAcks.set(ackId, cb);
        }
        const payload = JSON.stringify(
          ackId !== undefined ? { t: 'e', ev: event, args, ack: ackId } : { t: 'e', ev: event, args }
        );
        if (ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(payload);
          } catch (_) {
            sendQueue.push(payload);
          }
        } else {
          sendQueue.push(payload);
        }
        return socket;
      },
      disconnect() {
        closedByClient = true;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        if (pingTimer) clearInterval(pingTimer);
        if (ws) {
          try {
            ws.close();
          } catch (_) {}
        }
        return socket;
      }
    };

    function fire(event, ...args) {
      const list = handlers.get(event);
      if (!list) return;
      for (const fn of list) {
        try {
          fn(...args);
        } catch (err) {
          console.error('[io-shim] listener error:', err);
        }
      }
    }

    function flushQueue() {
      while (sendQueue.length > 0 && ws && ws.readyState === WebSocket.OPEN) {
        const msg = sendQueue.shift();
        try {
          ws.send(msg);
        } catch (_) {
          sendQueue.unshift(msg);
          break;
        }
      }
    }

    function connect() {
      if (closedByClient) return;
      const proto = global.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const path = ns === '/' ? '/ws/' : '/ws' + ns;
      const url = `${proto}//${global.location.host}${path}`;

      try {
        ws = new WebSocket(url);
      } catch (_) {
        scheduleReconnect();
        return;
      }

      ws.addEventListener('open', () => {
        socket.connected = true;
        reconnectDelay = 600;
        flushQueue();
        if (pingTimer) clearInterval(pingTimer);
        pingTimer = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            try {
              ws.send('{"t":"ping"}');
            } catch (_) {}
          }
        }, 20000);
        fire('connect');
      });

      ws.addEventListener('message', (evt) => {
        let msg;
        try {
          msg = JSON.parse(evt.data);
        } catch (_) {
          return;
        }
        if (!msg || typeof msg !== 'object') return;
        if (msg.t === 'e' && typeof msg.ev === 'string') {
          fire(msg.ev, ...(Array.isArray(msg.args) ? msg.args : []));
        } else if (msg.t === 'a' && pendingAcks.has(msg.id)) {
          const cb = pendingAcks.get(msg.id);
          pendingAcks.delete(msg.id);
          try {
            cb(...(Array.isArray(msg.args) ? msg.args : []));
          } catch (err) {
            console.error('[io-shim] ack error:', err);
          }
        }
      });

      ws.addEventListener('close', () => {
        const wasConnected = socket.connected;
        socket.connected = false;
        if (pingTimer) {
          clearInterval(pingTimer);
          pingTimer = null;
        }
        // Reject/clear any orphaned pending acks gracefully on drop
        pendingAcks.clear();
        if (wasConnected) {
          fire('disconnect');
        }
        scheduleReconnect();
      });

      ws.addEventListener('error', () => {
        // close event will follow and trigger reconnect
      });
    }

    function scheduleReconnect() {
      if (closedByClient || reconnectTimer) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        reconnectDelay = Math.min(reconnectDelay * 1.5, 4000);
        connect();
      }, reconnectDelay);
    }

    connect();
    return socket;
  }

  global.io = createSocket;
})(window);
