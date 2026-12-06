import type http from 'http';
import type {AddressInfo} from 'net';
import {afterAll, afterEach, beforeAll, describe, expect, it} from 'vitest';
import {WebSocket} from 'ws';
import {startServer} from '../server';

describe('serveur HTTP et WebSocket', () => {
  let server: http.Server;
  let baseUrl: string;
  let wsUrl: string;
  const openSockets: WebSocket[] = [];

  beforeAll(async () => {
    server = await startServer({port: 0, host: '127.0.0.1', serveFrontend: false});
    const {port} = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/ws/pupitre`;
  });

  afterEach(() => {
    openSockets.splice(0).forEach((ws) => ws.terminate());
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

  describe('WebSocket /ws/pupitre', () => {
    type Msg = {type: string; payload: Record<string, unknown>};

    /** Ouvre une connexion et met en file tous les messages reçus. */
    async function connect() {
      const ws = new WebSocket(wsUrl);
      openSockets.push(ws);
      const queue: Msg[] = [];
      const waiters: Array<{type: string; resolve: (m: Msg) => void}> = [];
      ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw)) as Msg;
        const idx = waiters.findIndex((w) => w.type === msg.type);
        if (idx >= 0) waiters.splice(idx, 1)[0].resolve(msg);
        else queue.push(msg);
      });
      await new Promise((resolve, reject) => {
        ws.once('open', resolve);
        ws.once('error', reject);
      });
      return {
        send: (type: string, payload: unknown = {}) => ws.send(JSON.stringify({type, payload})),
        next: (type: string) => {
          const idx = queue.findIndex((m) => m.type === type);
          if (idx >= 0) return Promise.resolve(queue.splice(idx, 1)[0]);
          return new Promise<Msg>((resolve) => waiters.push({type, resolve}));
        },
        received: (type: string) => queue.some((m) => m.type === type),
      };
    }

    it('répond pong à ping', async () => {
      const c = await connect();
      c.send('ping');
      const msg = await c.next('pong');
      expect(typeof msg.payload.ts).toBe('number');
    });

    it('crée une salle avec un code à 6 chiffres', async () => {
      const host = await connect();
      host.send('room:create', {deviceLabel: 'Téléphone de test'});
      const created = await host.next('room:created');
      expect(created.payload.code).toMatch(/^\d{6}$/);
      expect(created.payload).toMatchObject({hostCount: 1, tabletCount: 0});
    });

    it('signale un code inconnu', async () => {
      const tablet = await connect();
      tablet.send('room:join', {code: '000000'});
      const err = await tablet.next('room:error');
      expect(err.payload.message).toContain('introuvable');
    });

    it('synchronise l’état du téléphone vers la tablette', async () => {
      const host = await connect();
      host.send('room:create', {preferredCode: '123456', state: {page: 1}});
      expect((await host.next('room:created')).payload.code).toBe('123456');

      const tablet = await connect();
      tablet.send('room:join', {code: '123-456'});
      const joined = await tablet.next('room:joined');
      expect(joined.payload).toMatchObject({code: '123456', role: 'tablet', state: {page: 1}, hostCount: 1, tabletCount: 1});

      host.send('state:update', {state: {page: 2}});
      const sync = await tablet.next('state:sync');
      expect(sync.payload.state).toEqual({page: 2});
    });

    it('n’accepte pas de mise à jour d’état venant de la tablette', async () => {
      const host = await connect();
      host.send('room:create', {preferredCode: '234567', state: {page: 1}});
      await host.next('room:created');
      const tablet = await connect();
      tablet.send('room:join', {code: '234567'});
      await tablet.next('room:joined');

      tablet.send('state:update', {state: {page: 99}});
      // Un ping ensuite sert de barrière : le serveur traite les messages dans l’ordre
      tablet.send('ping');
      await tablet.next('pong');
      expect(host.received('state:sync')).toBe(false);

      const late = await connect();
      late.send('room:join', {code: '234567'});
      expect((await late.next('room:joined')).payload.state).toEqual({page: 1});
    });

    it('relaie les commandes de la tablette vers le téléphone', async () => {
      const host = await connect();
      host.send('room:create', {preferredCode: '345678', deviceLabel: 'Téléphone'});
      await host.next('room:created');
      const tablet = await connect();
      tablet.send('room:join', {code: '345678', deviceLabel: 'iPad'});
      await tablet.next('room:joined');

      tablet.send('remote:command', {command: 'next-page', value: 3});
      const cmd = await host.next('remote:command');
      expect(cmd.payload).toEqual({command: 'next-page', value: 3, fromDevice: 'iPad'});
    });

    it('met à jour la présence quand la tablette se déconnecte', async () => {
      const host = await connect();
      host.send('room:create', {preferredCode: '456789'});
      await host.next('room:created');
      await host.next('presence:update');

      const tabletWs = await connect();
      tabletWs.send('room:join', {code: '456789'});
      await tabletWs.next('room:joined');
      expect((await host.next('presence:update')).payload).toMatchObject({tabletCount: 1});

      openSockets[openSockets.length - 1].close();
      expect((await host.next('presence:update')).payload).toMatchObject({tabletCount: 0});
    });

    it('ignore les messages mal formés sans couper la connexion', async () => {
      const c = await connect();
      openSockets[openSockets.length - 1].send('pas du json');
      c.send('ping');
      await expect(c.next('pong')).resolves.toBeDefined();
    });
  });
});
