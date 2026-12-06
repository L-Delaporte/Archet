import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import {fileURLToPath} from 'url';
import {WebSocketServer, WebSocket} from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

export interface StartServerOptions {
  port?: number;
  host?: string;
  /** Sert le frontend (Vite en dev, dist/ en prod). Désactivé dans les tests. */
  serveFrontend?: boolean;
}

export async function startServer(options: StartServerOptions = {}): Promise<http.Server> {
  const {port = PORT, host = '0.0.0.0', serveFrontend = true} = options;
  const app = express();

  app.get('/api/health', (_req, res) => {
    res.json({status: 'ok'});
  });

  // Les appels Gemini partent désormais directement du navigateur avec la clé de
  // l’utilisateur (src/services/geminiTeacher.ts) : plus aucune route IA ici.

  const httpServer = http.createServer(app);

  if (!serveFrontend) {
    // API et WebSocket uniquement
  } else if (process.env.NODE_ENV !== 'production') {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: {
          server: httpServer,
          path: '/__vite_ws',
        },
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Real-time WebSocket Pupitre Sync (Phone Host <-> iPad/Android Tablet Stand)
  interface PupitreClientMeta {
    id: string;
    role: 'host' | 'tablet';
    deviceLabel: string;
  }

  interface PupitreRoom {
    code: string;
    state: Record<string, unknown> | null;
    clients: Map<WebSocket, PupitreClientMeta>;
    lastActivityAt: number;
  }

  const pupitreRooms = new Map<string, PupitreRoom>();

  function generateRoomCode(): string {
    for (let attempt = 0; attempt < 30; attempt++) {
      const code = String(Math.floor(100000 + Math.random() * 900000));
      if (!pupitreRooms.has(code)) return code;
    }
    return String(Date.now()).slice(-6);
  }

  function getPresenceCounts(room: PupitreRoom) {
    let hostCount = 0;
    let tabletCount = 0;
    room.clients.forEach((meta) => {
      if (meta.role === 'host') hostCount++;
      else tabletCount++;
    });
    return {hostCount, tabletCount};
  }

  function sendJson(ws: WebSocket, type: string, payload: unknown) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({type, payload}));
    }
  }

  function broadcastPresence(room: PupitreRoom) {
    const counts = getPresenceCounts(room);
    room.clients.forEach((_meta, clientWs) => {
      sendJson(clientWs, 'presence:update', {code: room.code, ...counts});
    });
  }

  const wss = new WebSocketServer({noServer: true});

  httpServer.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname === '/ws/pupitre') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    }
  });

  wss.on('connection', (ws) => {
    let activeRoom: PupitreRoom | null = null;
    const clientId = `c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const detachFromCurrentRoom = () => {
      if (!activeRoom) return;
      activeRoom.clients.delete(ws);
      activeRoom.lastActivityAt = Date.now();
      broadcastPresence(activeRoom);
      activeRoom = null;
    };

    ws.on('message', (raw) => {
      try {
        const parsed = JSON.parse(String(raw)) as {
          type?: string;
          payload?: Record<string, unknown>;
        };
        const msgType = parsed?.type;
        const payload = parsed?.payload ?? {};

        if (msgType === 'ping') {
          sendJson(ws, 'pong', {ts: Date.now()});
          return;
        }

        if (msgType === 'room:create') {
          detachFromCurrentRoom();
          const preferred =
            typeof payload.preferredCode === 'string' && /^\d{6}$/.test(payload.preferredCode)
              ? payload.preferredCode
              : null;
          let room: PupitreRoom | undefined = preferred ? pupitreRooms.get(preferred) : undefined;
          if (!room) {
            const code = preferred ?? generateRoomCode();
            room = {
              code,
              state:
                payload.state && typeof payload.state === 'object'
                  ? (payload.state as Record<string, unknown>)
                  : null,
              clients: new Map(),
              lastActivityAt: Date.now(),
            };
            pupitreRooms.set(code, room);
          } else if (payload.state && typeof payload.state === 'object') {
            room.state = payload.state as Record<string, unknown>;
            room.lastActivityAt = Date.now();
          }

          const deviceLabel =
            typeof payload.deviceLabel === 'string' ? payload.deviceLabel.slice(0, 60) : 'Téléphone';
          room.clients.set(ws, {id: clientId, role: 'host', deviceLabel});
          activeRoom = room;

          const counts = getPresenceCounts(room);
          sendJson(ws, 'room:created', {code: room.code, ...counts});
          broadcastPresence(room);

          // Push latest host state to any already-waiting tablets
          if (room.state) {
            room.clients.forEach((meta, peerWs) => {
              if (peerWs !== ws && meta.role === 'tablet') {
                sendJson(peerWs, 'state:sync', {state: room.state});
              }
            });
          }
          return;
        }

        if (msgType === 'room:join') {
          detachFromCurrentRoom();
          const code = typeof payload.code === 'string' ? payload.code.replace(/\D/g, '') : '';
          const role = payload.role === 'host' ? 'host' : 'tablet';
          const deviceLabel =
            typeof payload.deviceLabel === 'string'
              ? payload.deviceLabel.slice(0, 60)
              : role === 'tablet'
                ? 'Tablette Pupitre'
                : 'Téléphone';

          const room = pupitreRooms.get(code);
          if (!room) {
            sendJson(ws, 'room:error', {
              message:
                'Code pupitre introuvable ou expiré. Activez « Partager vers tablette » sur votre téléphone pour obtenir un code actif.',
            });
            return;
          }

          room.clients.set(ws, {id: clientId, role, deviceLabel});
          room.lastActivityAt = Date.now();
          activeRoom = room;

          const counts = getPresenceCounts(room);
          sendJson(ws, 'room:joined', {
            code: room.code,
            role,
            state: room.state,
            ...counts,
          });
          broadcastPresence(room);
          return;
        }

        if (msgType === 'state:update') {
          if (!activeRoom) return;
          const meta = activeRoom.clients.get(ws);
          if (!meta || meta.role !== 'host') return;
          if (!payload.state || typeof payload.state !== 'object') return;

          activeRoom.state = payload.state as Record<string, unknown>;
          activeRoom.lastActivityAt = Date.now();

          activeRoom.clients.forEach((_peerMeta, peerWs) => {
            if (peerWs !== ws) {
              sendJson(peerWs, 'state:sync', {state: activeRoom!.state});
            }
          });
          return;
        }

        if (msgType === 'remote:command') {
          if (!activeRoom) return;
          const sender = activeRoom.clients.get(ws);
          if (!sender) return;
          const command = typeof payload.command === 'string' ? payload.command.slice(0, 40) : '';
          if (!command) return;

          activeRoom.lastActivityAt = Date.now();
          activeRoom.clients.forEach((peerMeta, peerWs) => {
            if (peerWs !== ws && peerMeta.role === 'host') {
              sendJson(peerWs, 'remote:command', {
                command,
                value: payload.value ?? null,
                fromDevice: sender.deviceLabel,
              });
            }
          });
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    ws.on('close', detachFromCurrentRoom);
    ws.on('error', detachFromCurrentRoom);
  });

  // Clean up idle rooms older than 2 hours
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    pupitreRooms.forEach((room, code) => {
      const idleMs = now - room.lastActivityAt;
      if ((room.clients.size === 0 && idleMs > 15 * 60 * 1000) || idleMs > 2 * 60 * 60 * 1000) {
        pupitreRooms.delete(code);
      }
    });
  }, 5 * 60 * 1000);
  cleanupTimer.unref();

  httpServer.on('close', () => clearInterval(cleanupTimer));

  await new Promise<void>((resolve) => {
    httpServer.listen(port, host, () => {
      if (serveFrontend) {
        console.log(`L'Archet server listening on http://${host}:${port} (WS /ws/pupitre ready)`);
      }
      resolve();
    });
  });
  return httpServer;
}

// Démarre le serveur uniquement quand ce fichier est le point d'entrée (pas lors d'un import en test)
const isEntryPoint =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isEntryPoint) {
  startServer();
}
