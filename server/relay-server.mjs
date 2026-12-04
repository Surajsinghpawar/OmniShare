import { createServer } from 'node:http';
import { randomInt } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { WsFrameParser, computeWebSocketAccept, encodeWsFrame } from './ws-codec.mjs';

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';
const STATIC_DIR = resolve(process.cwd(), 'dist/omnishare/browser');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/**
 * Ephemeral 6-digit rooms stored strictly in memory.
 * Key: 6-digit code, Value: { sender: PeerSocket | null, receiver: PeerSocket | null }
 */
const rooms = new Map();

function generateRoomCode() {
  for (let i = 0; i < 25; i++) {
    const code = String(randomInt(100000, 1000000));
    if (!rooms.has(code)) {
      return code;
    }
  }
  throw new Error('Unable to allocate a free room code.');
}

function sendJson(socket, obj) {
  if (!socket.destroyed) {
    socket.write(encodeWsFrame(0x1, Buffer.from(JSON.stringify(obj))));
  }
}

function sendBinary(socket, buf) {
  if (!socket.destroyed) {
    socket.write(encodeWsFrame(0x2, buf));
  }
}

function getPeer(client) {
  if (!client.roomCode) return null;
  const room = rooms.get(client.roomCode);
  if (!room) return null;
  return client.role === 'sender' ? room.receiver : room.sender;
}

function cleanupClient(client) {
  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  if (!room) {
    client.roomCode = null;
    return;
  }
  const peer = getPeer(client);
  if (client.role === 'sender' && room.sender === client) {
    room.sender = null;
  } else if (client.role === 'receiver' && room.receiver === client) {
    room.receiver = null;
  }
  if (peer && !peer.socket.destroyed) {
    sendJson(peer.socket, { type: 'peer-left', role: client.role });
  }
  if (!room.sender && !room.receiver) {
    rooms.delete(client.roomCode);
  }
  client.roomCode = null;
}

function handleTextMessage(client, rawText) {
  let msg;
  try {
    msg = JSON.parse(rawText);
  } catch {
    sendJson(client.socket, { type: 'error', message: 'Invalid JSON signaling message.' });
    return;
  }

  if (msg.type === 'create-room') {
    cleanupClient(client);
    const code = generateRoomCode();
    client.roomCode = code;
    client.role = 'sender';
    rooms.set(code, { sender: client, receiver: null });
    sendJson(client.socket, { type: 'room-created', code });
    return;
  }

  if (msg.type === 'join-room') {
    const code = String(msg.code || '').replace(/\D+/g, '');
    const room = rooms.get(code);
    if (!room || !room.sender) {
      sendJson(client.socket, { type: 'error', message: `Room ${code || '(empty)'} not found or sender disconnected.` });
      return;
    }
    if (room.receiver) {
      sendJson(client.socket, { type: 'error', message: `Room ${code} already has an active receiver.` });
      return;
    }
    cleanupClient(client);
    client.roomCode = code;
    client.role = 'receiver';
    room.receiver = client;
    sendJson(client.socket, { type: 'room-joined', code });
    sendJson(room.sender.socket, { type: 'peer-joined', code });
    return;
  }

  // Forward signaling & encrypted relay control metadata directly to peer in memory
  const peer = getPeer(client);
  if (!peer) {
    sendJson(client.socket, { type: 'error', message: 'Waiting for peer to join the room.' });
    return;
  }
  sendJson(peer.socket, msg);
}

const server = createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  const urlPath = (req.url || '/').split('?')[0];

  if (urlPath === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, activeRooms: rooms.size }));
    return;
  }

  if (existsSync(STATIC_DIR)) {
    const rel = normalize(urlPath === '/' ? '/index.html' : urlPath).replace(/^(\.\.(\/|\\|$))+/, '');
    let filePath = join(STATIC_DIR, rel);
    if (!existsSync(filePath) || statSync(filePath).isDirectory()) {
      filePath = join(STATIC_DIR, 'index.html');
    }
    if (existsSync(filePath)) {
      const ext = extname(filePath);
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      res.end(readFileSync(filePath));
      return;
    }
  }

  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('OmniShare Signaling & Memory-Only Relay Server is running.\nConnect via WebSocket at /ws\n');
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key || (req.headers.upgrade || '').toLowerCase() !== 'websocket') {
    socket.destroy();
    return;
  }

  const accept = computeWebSocketAccept(String(key));
  socket.write(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      '\r\n',
    ].join('\r\n'),
  );

  const client = { socket, roomCode: null, role: null };
  const parser = new WsFrameParser();
  const keepalive = setInterval(() => {
    if (!socket.destroyed) {
      socket.write(encodeWsFrame(0x9));
    }
  }, 25_000);
  keepalive.unref();

  const teardown = () => {
    clearInterval(keepalive);
    cleanupClient(client);
  };

  socket.on('data', chunk => {
    let frames;
    try {
      frames = parser.push(chunk);
    } catch {
      socket.destroy();
      return;
    }
    for (const frame of frames) {
      if (frame.opcode === 0x8) {
        socket.end(encodeWsFrame(0x8));
        teardown();
        return;
      }
      if (frame.opcode === 0x9) {
        socket.write(encodeWsFrame(0xA, frame.payload));
        continue;
      }
      if (frame.opcode === 0x1) {
        handleTextMessage(client, frame.payload.toString('utf8'));
      } else if (frame.opcode === 0x2) {
        const peer = getPeer(client);
        if (peer) {
          sendBinary(peer.socket, frame.payload);
        }
      }
    }
  });

  socket.on('close', teardown);
  socket.on('error', teardown);
});

server.on('error', err => {
  if (err && err.code === 'EADDRINUSE') {
    console.log(`Relay port ${PORT} is already in use; reusing existing relay instance.`);
    process.exit(0);
  }
  throw err;
});

server.listen(PORT, HOST, () => {
  console.log(`OmniShare Signaling & Memory Relay listening on http://${HOST}:${PORT} (WebSocket /ws)`);
});
