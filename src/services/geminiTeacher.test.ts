import {describe, expect, it, vi} from 'vitest';
import type {NotePerformanceMetric, PhraseTelemetry} from '../types';
import {
  analyzeLessonWithGemini,
  createGeminiClients,
  describeGeminiFailure,
  evaluatePhraseWithGemini,
  extractScoreRubric,
  GeminiError,
  type GeminiClients,
  INLINE_AUDIO_MAX_BYTES,
  getExerciseIdForPillar,
  parseWorkPointMeasure,
} from './geminiTeacher';

describe('fonctions utilitaires du professeur Gemini', () => {
  describe('parseWorkPointMeasure', () => {
    it('extrait le numéro de mesure d’un libellé', () => {
      expect(parseWorkPointMeasure('Mesure 12')).toBe(12);
      expect(parseWorkPointMeasure('M.3')).toBe(3);
      expect(parseWorkPointMeasure('mes. 7 à 9')).toBe(7);
    });

    it('rejette les valeurs absentes ou hors bornes', () => {
      expect(parseWorkPointMeasure()).toBeUndefined();
      expect(parseWorkPointMeasure('début')).toBeUndefined();
      expect(parseWorkPointMeasure('Mesure 0')).toBeUndefined();
      expect(parseWorkPointMeasure('Mesure 201')).toBeUndefined();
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

});

function note(overrides: Partial<NotePerformanceMetric> = {}): NotePerformanceMetric {
  return {
    noteId: 'n1',
    measure: 1,
    expectedMidi: 69,
    expectedNoteLabel: 'La 4',
    measuredCentsError: 0,
    pitchStabilityCents: 4,
    vibratoRateHz: 0,
    vibratoWidthCents: 0,
    expectedDynamic: 'mf',
    measuredRelativeDb: 0,
    expectedArticulation: 'detache',
    attackSlopeScore: 0.5,
    interNoteSilenceRatio: 0.1,
    detectedSamples: 20,
    status: 'juste',
    ...overrides,
  } as NotePerformanceMetric;
}

function telemetry(overrides: Partial<PhraseTelemetry> = {}): PhraseTelemetry {
  return {
    pieceId: 'p1',
    pieceTitle: 'Menuet',
    pillar: 'justesse',
    level: 'debutant',
    profile: 'bienveillant',
    referenceA4Hz: 442,
    targetBpm: 80,
    playedBpm: 80,
    isLoopAttempt: false,
    noteMetrics: [
      note({noteId: 'n1'}),
      note({noteId: 'n2', measure: 2, measuredCentsError: -28, status: 'faux', expectedNoteLabel: 'Do#'}),
    ],
    aggregate: {
      meanAbsCents: 14,
      maxAbsCents: 28,
      inTuneRatio: 0.5,
      dynamicContrastDb: 10,
      dynamicMatchRatio: 0.9,
      articulationMatchRatio: 0.9,
      vibratoPresentRatio: 0,
      weakestMeasure: 2,
      weakestMeasureAvgCents: 28,
    },
    ...overrides,
  } as PhraseTelemetry;
}

const score = (s: number) => ({type: 'score', score: s, confidence: 0.8, probabilities: {}, legend: {}});
const noul = (p: number) => ({type: 'noul', noul: p, confidence: 0.9});
const choice = (c: string) => ({type: 'choice', choice: c, confidence: 0.7});

/** Faux clients Gemini : chaque test fournit les réponses attendues. */
function fakeClients(opts: {
  decisions?: Array<Record<string, unknown> | undefined>;
  generate?: string[];
}) {
  const decisionsQueue = [...(opts.decisions ?? [])];
  const generateQueue = [...(opts.generate ?? [])];
  const decisionsCreate = vi.fn(async () => ({answers: decisionsQueue.shift()}));
  const generateContent = vi.fn(async () => ({text: generateQueue.shift()}));
  const clients = {
    ai: {models: {generateContent}},
    decisionsAi: {decisions: {create: decisionsCreate}},
  } as unknown as GeminiClients;
  return {clients, decisionsCreate, generateContent};
}

describe('createGeminiClients', () => {
  it('refuse une clé vide', () => {
    expect(() => createGeminiClients('   ')).toThrow(GeminiError);
  });

  it('crée les deux clients avec une clé', () => {
    const c = createGeminiClients('AIza-fausse-cle');
    expect(c.ai.models).toBeDefined();
    expect(c.decisionsAi.decisions).toBeDefined();
  });
});

describe('describeGeminiFailure', () => {
  it('traduit les erreurs courantes', () => {
    expect(describeGeminiFailure(new Error('API key not valid. Please pass a valid API key.'))).toContain('refusé la clé');
    expect(describeGeminiFailure(new Error('429 RESOURCE_EXHAUSTED'))).toContain('Quota');
    expect(describeGeminiFailure(new TypeError('Failed to fetch'))).toContain('réseau');
    expect(describeGeminiFailure(new GeminiError('Message clair'))).toBe('Message clair');
  });
});

describe('evaluatePhraseWithGemini', () => {
  it.each([
    ['aucune note', telemetry({noteMetrics: []})],
    ['plus de 200 notes', telemetry({noteMetrics: Array.from({length: 201}, () => note())})],
  ])('rejette une télémétrie invalide (%s) sans appeler Gemini', async (_label, t) => {
    const {clients, decisionsCreate} = fakeClients({});
    await expect(evaluatePhraseWithGemini(clients, t)).rejects.toThrow(GeminiError);
    expect(decisionsCreate).not.toHaveBeenCalled();
  });

  it('assemble l’évaluation à partir des réponses de gemini-decision-1', async () => {
    const {clients, decisionsCreate} = fakeClients({
      decisions: [
        {
          intonation_score: score(2),
          dynamics_score: score(3),
          articulation_score: score(4),
          stability_score: score(3),
          should_loop_measure: noul(0.8),
          dynamics_respected: noul(0.7),
          articulation_respected: noul(0.9),
          recommended_action: choice('slow_loop_with_reference'),
        },
      ],
    });
    const result = await evaluatePhraseWithGemini(clients, telemetry());
    expect(decisionsCreate).toHaveBeenCalledWith(expect.objectContaining({model: 'gemini-decision-1'}));
    expect(result.intonation.normalized).toBe(50);
    expect(result.articulation.normalized).toBe(100);
    expect(result.shouldLoopMeasure.decision).toBe(true);
    expect(result.recommendedAction.choice).toBe('slow_loop_with_reference');
    expect(result.weakestMeasure).toBe(2);
    expect(result.weakestNoteIds).toEqual(['n2']);
    expect(result.specificTips[0]).toContain('trop bas');
  });

  it('lève une erreur si la décision est incomplète', async () => {
    const {clients} = fakeClients({decisions: [{intonation_score: score(2)}]});
    await expect(evaluatePhraseWithGemini(clients, telemetry())).rejects.toThrow();
  });
});

describe('analyzeLessonWithGemini', () => {
  it('exige un audio ou des notes', async () => {
    const {clients, generateContent} = fakeClients({});
    await expect(analyzeLessonWithGemini(clients, {title: 'Cours'})).rejects.toThrow(GeminiError);
    expect(generateContent).not.toHaveBeenCalled();
  });

  it('transcrit l’audio, résume puis classe les points à retravailler', async () => {
    const summary = {
      summary: 'Travail sur le Menuet.',
      piecesWorked: ['Menuet en Sol'],
      strengths: ['Beau son'],
      workPoints: [
        {title: 'Do# trop bas', detail: 'Avancer le 2e doigt', measureRef: 'Mesure 12'},
        {title: 'Staccato', detail: 'Milieu de l’archet', measureRef: ''},
      ],
    };
    const {clients, generateContent} = fakeClients({
      generate: ['Transcription du cours', JSON.stringify(summary)],
      decisions: [
        {
          wp_0_pillar: choice('justesse'),
          wp_0_priority: score(3),
          wp_0_pin: noul(0.9),
          wp_1_pillar: choice('inconnu'),
          wp_1_priority: score(1),
          wp_1_pin: noul(0.1),
        },
      ],
    });
    const report = await analyzeLessonWithGemini(clients, {
      audioBase64: 'AAAA',
      audioMimeType: 'audio/webm;codecs=opus',
      rawNotes: 'Penser au pouce',
      repertoireSummary: [{id: 'rep-menuet', title: 'Menuet en Sol'}],
      nextStageByPillar: {justesse: 'tech-justesse-3'},
    });

    const calls = generateContent.mock.calls as unknown as Array<[{model: string; contents: any}]>;
    expect(calls[0][0].model).toBe('gemini-3.5-transcribe');
    expect(calls[0][0].contents.parts[0].inlineData.mimeType).toBe('audio/webm');
    expect(calls[1][0].model).toBe('gemini-4-hydrogen');
    expect(report.transcript).toContain('Transcription du cours');
    expect(report.transcript).toContain('Penser au pouce');
    expect(report.workPoints).toHaveLength(2);
    const [first, second] = report.workPoints;
    expect(first.title).toBe('Do# trop bas');
    expect(first.pillar).toBe('justesse');
    expect(first.targetMeasure).toBe(12);
    expect(first.targetPieceId).toBe('rep-menuet');
    expect(first.recommendedExerciseId).toBe('tech-justesse-3');
    expect(first.pinnedToDesk).toBe(true);
    // Pilier inconnu renvoyé par le modèle : repli sur « justesse »
    expect(second.pillar).toBe('justesse');
    expect(second.pinnedToDesk).toBe(false);
  });

  it('accepte des notes seules, sans appel de transcription', async () => {
    const {clients, generateContent} = fakeClients({
      generate: [JSON.stringify({summary: 'Ok', piecesWorked: [], strengths: [], workPoints: []})],
    });
    const report = await analyzeLessonWithGemini(clients, {rawNotes: 'Gammes en Ré'});
    expect(generateContent).toHaveBeenCalledTimes(1);
    expect(report.summary).toBe('Ok');
    expect(report.workPoints).toEqual([]);
  });
  const EMPTY_SUMMARY = JSON.stringify({summary: 'Ok', piecesWorked: [], strengths: [], workPoints: []});

  it('un cours court part dans la requête, encodé en base64', async () => {
    const {clients, generateContent} = fakeClients({generate: ['Bonjour', EMPTY_SUMMARY]});
    const blob = new Blob([new Uint8Array([1, 2, 3])], {type: 'audio/webm;codecs=opus'});
    await analyzeLessonWithGemini(clients, {audioBlob: blob});
    const calls = generateContent.mock.calls as unknown as Array<[{contents: any}]>;
    expect(calls[0][0].contents.parts[0].inlineData).toEqual({mimeType: 'audio/webm', data: 'AQID'});
  });

  it('un long cours est téléversé, attendu, transcrit puis effacé chez Google', async () => {
    const {clients, generateContent} = fakeClients({generate: ['Bonjour', EMPTY_SUMMARY]});
    const upload = vi.fn(async () => ({name: 'files/abc', state: 'PROCESSING'}));
    const get = vi.fn(async () => ({name: 'files/abc', state: 'ACTIVE', uri: 'https://g/files/abc', mimeType: 'audio/mp4'}));
    const del = vi.fn(async () => ({}));
    (clients.ai as any).files = {upload, get, delete: del};
    const blob = new Blob([new Uint8Array(INLINE_AUDIO_MAX_BYTES + 1)], {type: 'audio/mp4'});
    await analyzeLessonWithGemini(clients, {audioBlob: blob}, async () => {});
    expect(upload).toHaveBeenCalledWith({file: blob, config: {mimeType: 'audio/mp4'}});
    expect(get).toHaveBeenCalledWith({name: 'files/abc'});
    const calls = generateContent.mock.calls as unknown as Array<[{contents: any}]>;
    expect(calls[0][0].contents.parts[0].fileData).toEqual({mimeType: 'audio/mp4', fileUri: 'https://g/files/abc'});
    expect(del).toHaveBeenCalledWith({name: 'files/abc'});
  });

  it('un téléversement que Google ne peut pas préparer donne un message clair', async () => {
    const {clients, generateContent} = fakeClients({});
    const del = vi.fn(async () => ({}));
    (clients.ai as any).files = {
      upload: vi.fn(async () => ({name: 'files/x', state: 'FAILED'})),
      get: vi.fn(),
      delete: del,
    };
    const blob = new Blob([new Uint8Array(INLINE_AUDIO_MAX_BYTES + 1)], {type: 'audio/webm'});
    await expect(analyzeLessonWithGemini(clients, {audioBlob: blob}, async () => {})).rejects.toThrow(/préparer/);
    expect(generateContent).not.toHaveBeenCalled();
    expect(del).toHaveBeenCalled();
  });
  it('une coupure réseau pendant la préparation efface quand même le fichier', async () => {
    const {clients} = fakeClients({});
    const del = vi.fn(async () => ({}));
    (clients.ai as any).files = {
      upload: vi.fn(async () => ({name: 'files/y', state: 'PROCESSING'})),
      get: vi.fn(async () => {
        throw new Error('Failed to fetch');
      }),
      delete: del,
    };
    const blob = new Blob([new Uint8Array(INLINE_AUDIO_MAX_BYTES + 1)], {type: 'audio/webm'});
    await expect(analyzeLessonWithGemini(clients, {audioBlob: blob}, async () => {})).rejects.toThrow(/fetch/);
    expect(del).toHaveBeenCalledWith({name: 'files/y'});
  });
});
