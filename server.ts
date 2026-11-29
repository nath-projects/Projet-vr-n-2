import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import {
  generateRoomCode,
  isValidRoomCode,
  normalizeRoomCode,
  parseSignalingPayload,
} from './src/utils/signalingProtocol.ts';
import type { PeerRole } from './src/types/xr.ts';

interface PeerSocket {
  id: string;
  role: PeerRole;
  deviceLabel?: string;
  ws: WebSocket;
  lastSeenAt: number;
}

interface RoomState {
  code: string;
  createdAt: number;
  sender?: PeerSocket;
  viewer?: PeerSocket;
}

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

const MEDIAPIPE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

let cachedHandModelBuffer: Buffer | null = null;
let pendingModelFetch: Promise<Buffer> | null = null;

async function getHandLandmarkerModel(): Promise<Buffer> {
  if (cachedHandModelBuffer) return cachedHandModelBuffer;
  if (pendingModelFetch) return pendingModelFetch;

  pendingModelFetch = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(MEDIAPIPE_MODEL_URL, {
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`Model fetch failed with HTTP ${response.status}`);
      }
      const arr = await response.arrayBuffer();
      const buf = Buffer.from(arr);
      cachedHandModelBuffer = buf;
      return buf;
    } finally {
      clearTimeout(timer);
      pendingModelFetch = null;
    }
  })();

  return pendingModelFetch;
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

async function startServer() {
  const app = express();
  app.use(express.json());

  // Serve MediaPipe Tasks Vision WASM binaries from local node_modules
  const mediapipeWasmDir = path.resolve(
    process.cwd(),
    'node_modules/@mediapipe/tasks-vision/wasm'
  );
  if (fs.existsSync(mediapipeWasmDir)) {
    app.use(
      '/mediapipe/wasm',
      express.static(mediapipeWasmDir, {
        maxAge: '7d',
      })
    );
  }

  // Same-origin cached proxy for the MediaPipe hand_landmarker.task model
  app.get('/mediapipe/hand_landmarker.task', async (_req, res) => {
    try {
      const buf = await getHandLandmarkerModel();
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(buf);
    } catch (error) {
      res.status(502).json({
        error: 'Unable to fetch hand_landmarker.task model',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      uptimeSeconds: Math.floor(process.uptime()),
      activeRooms: rooms.size,
    });
  });

  app.get('/api/ice-config', (_req, res) => {
    const iceServers: RTCIceServer[] = [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
    ];
    if (process.env.TURN_URL) {
      iceServers.push({
        urls: process.env.TURN_URL,
        username: process.env.TURN_USERNAME || undefined,
        credential: process.env.TURN_CREDENTIAL || undefined,
      });
    }
    res.json({ iceServers });
  });

  const server = http.createServer(app);
  const rooms = new Map<string, RoomState>();
  const socketToRoom = new Map<WebSocket, { code: string; peer: PeerSocket }>();

  const wss = new WebSocketServer({ server, path: '/ws' });

  function allocateUniqueRoomCode(): string {
    for (let attempt = 0; attempt < 20; attempt++) {
      const code = generateRoomCode(crypto.randomBytes(6));
      if (!rooms.has(code)) return code;
    }
    return generateRoomCode(crypto.randomBytes(6));
  }

  function detachPeer(ws: WebSocket) {
    const entry = socketToRoom.get(ws);
    if (!entry) return;
    socketToRoom.delete(ws);

    const room = rooms.get(entry.code);
    if (!room) return;

    const { peer } = entry;
    let counterpart: PeerSocket | undefined;

    if (peer.role === 'sender' && room.sender?.id === peer.id) {
      room.sender = undefined;
      counterpart = room.viewer;
    } else if (peer.role === 'viewer' && room.viewer?.id === peer.id) {
      room.viewer = undefined;
      counterpart = room.sender;
    }

    if (counterpart) {
      sendJson(counterpart.ws, {
        type: 'peer:left',
        peerId: peer.id,
        role: peer.role,
      });
    }

    if (!room.sender && !room.viewer) {
      rooms.delete(entry.code);
    }
  }

  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      const text = typeof raw === 'string' ? raw : raw.toString('utf8');
      const msg = parseSignalingPayload(text);
      if (!msg) {
        sendJson(ws, {
          type: 'error',
          code: 'INVALID_PAYLOAD',
          message: 'Malformed signaling message.',
        });
        return;
      }

      const msgType = msg.type as string;

      if (msgType === 'room:create') {
        detachPeer(ws);
        const role: PeerRole = msg.role === 'viewer' ? 'viewer' : 'sender';
        const requestedCode =
          typeof msg.roomCode === 'string'
            ? normalizeRoomCode(msg.roomCode)
            : '';
        const code =
          requestedCode && isValidRoomCode(requestedCode) && !rooms.has(requestedCode)
            ? requestedCode
            : allocateUniqueRoomCode();

        const peer: PeerSocket = {
          id: crypto.randomUUID(),
          role,
          deviceLabel:
            typeof msg.deviceLabel === 'string' ? msg.deviceLabel.slice(0, 64) : undefined,
          ws,
          lastSeenAt: Date.now(),
        };

        const room: RoomState = {
          code,
          createdAt: Date.now(),
        };
        if (role === 'sender') room.sender = peer;
        else room.viewer = peer;

        rooms.set(code, room);
        socketToRoom.set(ws, { code, peer });

        sendJson(ws, {
          type: 'room:created',
          roomCode: code,
          peerId: peer.id,
        });
        return;
      }

      if (msgType === 'room:join') {
        detachPeer(ws);
        const role: PeerRole = msg.role === 'sender' ? 'sender' : 'viewer';
        const code =
          typeof msg.roomCode === 'string' ? normalizeRoomCode(msg.roomCode) : '';

        if (!isValidRoomCode(code)) {
          sendJson(ws, {
            type: 'error',
            code: 'INVALID_ROOM_CODE',
            message: 'Room code must be 6 valid alphanumeric characters.',
          });
          return;
        }

        let room = rooms.get(code);
        if (!room) {
          room = { code, createdAt: Date.now() };
          rooms.set(code, room);
        }

        const peer: PeerSocket = {
          id: crypto.randomUUID(),
          role,
          deviceLabel:
            typeof msg.deviceLabel === 'string' ? msg.deviceLabel.slice(0, 64) : undefined,
          ws,
          lastSeenAt: Date.now(),
        };

        // Replace existing peer in the same role cleanly
        const previousSameRole = role === 'sender' ? room.sender : room.viewer;
        if (previousSameRole && previousSameRole.ws !== ws) {
          socketToRoom.delete(previousSameRole.ws);
          sendJson(previousSameRole.ws, {
            type: 'error',
            code: 'REPLACED',
            message: 'Another device joined this role in the same room.',
          });
        }

        if (role === 'sender') room.sender = peer;
        else room.viewer = peer;
        socketToRoom.set(ws, { code, peer });

        const counterpart = role === 'sender' ? room.viewer : room.sender;
        sendJson(ws, {
          type: 'room:joined',
          roomCode: code,
          peerId: peer.id,
          peerPresent: Boolean(counterpart),
        });

        if (counterpart) {
          sendJson(counterpart.ws, {
            type: 'peer:joined',
            peerId: peer.id,
            role: peer.role,
            deviceLabel: peer.deviceLabel,
          });
        }
        return;
      }

      // Relay WebRTC & metadata messages to counterpart in room
      const entry = socketToRoom.get(ws);
      if (!entry) {
        sendJson(ws, {
          type: 'error',
          code: 'NOT_IN_ROOM',
          message: 'Join or create a pairing room before signaling.',
        });
        return;
      }
      entry.peer.lastSeenAt = Date.now();
      const room = rooms.get(entry.code);
      if (!room) return;

      const counterpart =
        entry.peer.role === 'sender' ? room.viewer : room.sender;

      if (
        msgType === 'webrtc:offer' ||
        msgType === 'webrtc:answer' ||
        msgType === 'webrtc:ice' ||
        msgType === 'stream:metadata'
      ) {
        if (counterpart) {
          sendJson(counterpart.ws, msg);
        }
      }
    });

    ws.on('close', () => detachPeer(ws));
    ws.on('error', () => detachPeer(ws));
  });

  // Periodic stale room cleanup (rooms older than 6 hours without active sockets)
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms.entries()) {
      const senderOpen = room.sender?.ws.readyState === WebSocket.OPEN;
      const viewerOpen = room.viewer?.ws.readyState === WebSocket.OPEN;
      if ((!senderOpen && !viewerOpen) || now - room.createdAt > 6 * 3600 * 1000) {
        rooms.delete(code);
      }
    }
  }, 60_000);
  cleanupTimer.unref();

  if (IS_PROD && fs.existsSync(path.resolve(process.cwd(), 'dist/index.html'))) {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[SpatialDeck] HTTP + WebSocket signaling server listening on http://0.0.0.0:${PORT}`
    );
  });
}

startServer().catch((err) => {
  console.error('[SpatialDeck] Fatal server startup error:', err);
  process.exit(1);
});
