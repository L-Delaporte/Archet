import type http from 'http';
import type {AddressInfo} from 'net';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';
import {startServer} from '../server';

describe('serveur HTTP', () => {
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = await startServer({port: 0, host: '127.0.0.1', serveFrontend: false});
    const {port} = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  describe('GET /api/health', () => {
    it('répond ok', async () => {
      const res = await fetch(`${baseUrl}/api/health`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({status: 'ok'});
    });

    it('n’expose plus de route Gemini (appels faits depuis le navigateur)', async () => {
      for (const path of ['/api/evaluate-phrase', '/api/analyze-lesson']) {
        const res = await fetch(`${baseUrl}${path}`, {method: 'POST'});
        expect(res.status).toBe(404);
      }
    });
  });
});
