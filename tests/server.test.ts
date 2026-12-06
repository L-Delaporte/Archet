import type http from 'http';
import type {AddressInfo} from 'net';
import {afterAll, afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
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

describe('serveur HTTP', () => {
  let server: http.Server;
  let baseUrl: string;
  const originalKey = process.env.GEMINI_API_KEY;

  beforeAll(async () => {
    server = await startServer({port: 0, host: '127.0.0.1', serveFrontend: false});
    const {port} = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterEach(() => {
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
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
});
