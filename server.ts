import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import {fileURLToPath} from 'url';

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
    // API uniquement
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

  await new Promise<void>((resolve) => {
    httpServer.listen(port, host, () => {
      if (serveFrontend) {
        console.log(`L'Archet server listening on http://${host}:${port}`);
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
