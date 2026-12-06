import type http from 'http';
import type {AddressInfo} from 'net';
import {afterAll, afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import {WebSocket} from 'ws';
import {
  checkApiRateLimit,
  extractScoreRubric,
  getExerciseIdForPillar,
  parseMeasureNumberServer,
  startServer,
} from '../server';

describe('fonctions utilitaires du serveur', () => {
  describe('parseMeasureNumberServer', () => {
    it('extrait le numéro de mesure d’un libellé', () => {
      expect(parseMeasureNumberServer('Mesure 12')).toBe(12);
      expect(parseMeasureNumberServer('M.3')).toBe(3);
      expect(parseMeasureNumberServer('mes. 7 à 9')).toBe(7);
    });

    it('rejette les valeurs absentes ou hors bornes', () => {
      expect(parseMeasureNumberServer()).toBeUndefined();
      expect(parseMeasureNumberServer('début')).toBeUndefined();
      expect(parseMeasureNumberServer('Mesure 0')).toBeUndefined();
      expect(parseMeasureNumberServer('Mesure 201')).toBeUndefined();
    });
  });

  describe('getExerciseIdForPillar', () => {
    it('renvoie l’exercice par défaut de chaque pilier', () => {
      expect(getExerciseIdForPillar('justesse')).toBe('tech-justesse-1');
      expect(getExerciseIdForPillar('vibrato')).toBe('tech-vibrato-1');
      expect(getExerciseIdForPillar('inconnu')).toBe('rep-menuet-sol');
    });

    it('préfère l’étape suivante fournie par le client', () => {
      expect(getExerciseIdForPillar('justesse', {justesse: 'tech-justesse-4'})).toBe('tech-justesse-4');
    });
  });

  describe('extractScoreRubric', () => {
    it('normalise le score sur 0..100 et choisit le libellé le plus probable', () => {
      const result = extractScoreRubric(
        {
          type: 'score',
          score: 3,
          confidence: 0.91234,
          probabilities: {'0': 0.05, '3': 0.7, '4': 0.25},
          legend: {'0': 'Faux', '3': 'Maîtrisé', '4': 'Excellent'},
        },
        5,
      );
      expect(result).toEqual({score: 3, normalized: 75, confidence: 0.912, topLevelLabel: 'Maîtrisé'});
    });

    it('lève une erreur si la réponse n’est pas une note', () => {
      expect(() => extractScoreRubric({type: 'choice'}, 5)).toThrow();
      expect(() => extractScoreRubric(null, 5)).toThrow();
    });
  });

  describe('checkApiRateLimit', () => {
    afterEach(() => vi.restoreAllMocks());

    it('bloque au-delà du quota puis libère après la fenêtre', () => {
      let now = 1_000_000;
      vi.spyOn(Date, 'now').mockImplementation(() => now);
      const ip = 'test-rate-limit';
      for (let i = 0; i < 3; i++) expect(checkApiRateLimit(ip, 3, 1000)).toBe(true);
      expect(checkApiRateLimit(ip, 3, 1000)).toBe(false);
      now += 1001;
      expect(checkApiRateLimit(ip, 3, 1000)).toBe(true);
    });

    it('compte chaque adresse séparément', () => {
      expect(checkApiRateLimit('ip-a', 1, 60_000)).toBe(true);
      expect(checkApiRateLimit('ip-a', 1, 60_000)).toBe(false);
      expect(checkApiRateLimit('ip-b', 1, 60_000)).toBe(true);
    });
  });
});

describe('serveur HTTP et WebSocket', () => {
  let server: http.Server;
  let baseUrl: string;
  let wsUrl: string;
  const originalKey = process.env.GEMINI_API_KEY;
  const openSockets: WebSocket[] = [];

  beforeAll(async () => {
    server = await startServer({port: 0, host: '127.0.0.1', serveFrontend: false});
    const {port} = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
    wsUrl = `ws://127.0.0.1:${port}/ws/pupitre`;
  });

  afterEach(() => {
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
    openSockets.splice(0).forEach((ws) => ws.terminate());
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  const post = (path: string, body: unknown) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify(body),
    });

  describe('GET /api/health', () => {
    it('répond ok et indique si la clé Gemini est configurée', async () => {
      delete process.env.GEMINI_API_KEY;
      let res = await fetch(`${baseUrl}/api/health`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({status: 'ok', hasApiKey: false});

      process.env.GEMINI_API_KEY = 'fausse-cle';
      res = await fetch(`${baseUrl}/api/health`);
      expect(await res.json()).toEqual({status: 'ok', hasApiKey: true});
    });
  });

  describe('POST /api/evaluate-phrase', () => {
    it('renvoie 500 sans clé Gemini', async () => {
      delete process.env.GEMINI_API_KEY;
      const res = await post('/api/evaluate-phrase', {noteMetrics: [{}]});
      expect(res.status).toBe(500);
      expect((await res.json()).error).toContain('GEMINI_API_KEY');
    });

    it.each([
      ['corps vide', {}],
      ['aucune note', {noteMetrics: []}],
      ['plus de 200 notes', {noteMetrics: Array.from({length: 201}, () => ({}))}],
    ])('rejette une télémétrie invalide (%s) sans appeler Gemini', async (_label, body) => {
      process.env.GEMINI_API_KEY = 'fausse-cle';
      const res = await post('/api/evaluate-phrase', body);
      expect(res.status).toBe(400);
    });
  });

  describe('POST /api/analyze-lesson', () => {
    it('renvoie 500 sans clé Gemini', async () => {
      delete process.env.GEMINI_API_KEY;
      const res = await post('/api/analyze-lesson', {});
      expect(res.status).toBe(500);
    });

    it('rejette une requête sans audio ni notes', async () => {
      process.env.GEMINI_API_KEY = 'fausse-cle';
      const res = await post('/api/analyze-lesson', {title: 'Cours'});
      expect(res.status).toBe(400);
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
