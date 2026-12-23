import {describe, expect, it} from 'vitest';
import type {ScoreNote} from '../types';
import type {LiveAudioFrame} from './audioEngine';
import {computeNoteMetrics, measuredBpm} from './phraseMetrics';
import {ScoreFollower} from './scoreFollower';

const BEAT_MS = 500; // 120 à la noire
const FRAME_MS = 16;

function note(id: string, midi: number, durationBeats = 1, extra: Partial<ScoreNote> = {}): ScoreNote {
  return {id, midi, durationBeats, measure: 1, beatInMeasure: 1, dynamic: 'mf', articulation: 'detache', ...extra};
}
const rest = (id: string, durationBeats: number) => note(id, 0, durationBeats, {isRest: true});

/** Hauteur (en midi, décimales comprises), silence, ou double corde que le détecteur ne reconnaît pas. */
type Sound = number | null | 'accord';

function frame(t: number, sound: Sound, onset: boolean): LiveAudioFrame {
  const pitch = sound === 'accord' ? 45.3 : sound;
  const midi = pitch === null ? null : Math.round(pitch);
  return {
    timestampMs: t,
    frequency: pitch === null ? null : 440 * 2 ** ((pitch - 69) / 12),
    midi,
    cents: pitch === null ? 0 : Math.round((pitch - midi!) * 100),
    noteLabel: '',
    rmsDb: sound === null ? -70 : -20,
    relativeDb: sound === null ? -50 : 0,
    clarity: 1,
    vibratoRateHz: 0,
    vibratoWidthCents: 0,
    spectralFlux: 0.1,
    spectralCentroidHz: 1500,
    onsetDetected: onset,
    dspEngine: 'worklet',
  };
}

/** Un élève devant le micro : chaque son commence par un coup d'archet. */
function student(mode: 'wait' | 'flexible', notes: ScoreNote[], waitToleranceCents = 18) {
  const follower = new ScoreFollower(
    {
      mode,
      notes,
      beatMs: BEAT_MS,
      centsFrom: (hz, n) => 1200 * Math.log2(hz / (440 * 2 ** ((n.midi - 69) / 12))),
      waitToleranceCents,
    },
    0,
  );
  let t = 0;
  let end = 0;
  const play = (sound: Sound, ms: number, slurred = false) => {
    let first = !slurred && sound !== null;
    for (end += ms; t < end; t += FRAME_MS, first = false) follower.push(frame(t, sound, first));
  };
  /** Vibrato de ± `cents` autour de `pitch`. Rend les écarts que l'élève a vus s'afficher. */
  const vibrate = (pitch: number, cents: number, ms: number, hz = 5.5) => {
    const start = t;
    const shown: number[] = [];
    for (end += ms; t < end; t += FRAME_MS) {
      const swing = (cents / 100) * Math.sin((2 * Math.PI * hz * (t - start)) / 1000);
      const {offByCents} = follower.push(frame(t, pitch + swing, t === start));
      if (offByCents !== null) shown.push(offByCents);
    }
    return shown;
  };
  const metrics = () =>
    computeNoteMetrics(notes, follower.samples, {
      toleranceCents: 15,
      referenceA4Hz: 440,
      intonationMode: 'equal',
      sharpsOrFlats: 2,
      calibratedMfDb: -20,
    });
  return {
    follower,
    play,
    vibrate,
    now: () => t,
    metrics,
    /** Une lettre par note : j juste, x autre note, - pas entendue, ? la bonne note, mais mal accordée. */
    verdicts: () =>
      metrics()
        .map((m) => (m.issue === 'mauvaise_note' ? 'x' : m.issue ? '-' : m.status === 'juste' ? 'j' : '?'))
        .join(''),
    drift: () => Math.max(...metrics().map((m) => m.pitchStabilityCents)),
  };
}

const SCALE = [62, 64, 66, 67, 69, 71].map((m, i) => note(`n${i}`, m));

describe('mode Attente', () => {
  it('une note tenue après l’avance du curseur ne compte pas pour la suivante', () => {
    const s = student('wait', SCALE);
    s.play(null, 200);
    SCALE.forEach((n) => s.play(n.midi, 800));
    expect(s.follower.finished).toBe(true);
    expect(s.verdicts()).toBe('jjjjjj');
    expect(s.drift()).toBeLessThan(2);
  });

  it('un trou d’un instant dans la hauteur ne coupe pas la note tenue', () => {
    const s = student('wait', SCALE.slice(0, 2));
    s.play(62, 400);
    s.play(null, 32);
    s.play(62, 900, true);
    s.play(64, 400);
    expect(s.verdicts()).toBe('jj');
  });

  it('une fausse note jouée avant la bonne reste signalée, elle seule', () => {
    const s = student('wait', SCALE);
    SCALE.forEach((n, i) => {
      if (i === 2) s.play(65, 1200);
      s.play(n.midi, 600);
    });
    expect(s.verdicts()).toBe('jjxjjj');
  });

  it('rejouer la note d’avant à la place de la bonne, après un arrêt, est une faute', () => {
    const s = student('wait', SCALE.slice(0, 2));
    s.play(62, 600);
    s.play(null, 300);
    s.play(62, 1200);
    s.play(64, 400);
    expect(s.verdicts()).toBe('jx');
  });

  it('un demi-ton joué bas est jugé, pas confondu avec la note d’avant', () => {
    const s = student('wait', [note('a', 66), note('b', 67), note('c', 69)]);
    s.play(66, 600);
    s.play(66.6, 1000);
    s.follower.skip(s.now());
    s.play(69, 400);
    expect(s.metrics()[1].measuredCentsError).toBeCloseTo(-40, 0);
    expect(s.verdicts()).toBe('j?j');
  });

  it('« Passer cette note » : la note passée est « pas entendue », ses voisines restent justes', () => {
    const s = student('wait', SCALE.slice(0, 3));
    s.play(62, 600);
    s.follower.skip(s.now());
    s.play(62, 500, true);
    s.play(66, 400);
    expect(s.verdicts()).toBe('j-j');
  });

  describe('avec un vibrato plus large que la tolérance', () => {
    // La tolérance la plus serrée, celle du niveau Avancé.
    const STRICT = 14;

    it.each([4, 5.5, 7])('avance et ne juge que le centre (%s oscillations par seconde)', (hz) => {
      // Tons et demi-tons : le bas du vibrato d'une note s'approche de la suivante.
      const notes = [note('a', 66), note('b', 67), note('c', 69), note('d', 68), note('e', 71)];
      const s = student('wait', notes, STRICT);
      notes.forEach((n) => expect(s.vibrate(n.midi, 30, 1400, hz)).toEqual([]));
      expect(s.follower.finished).toBe(true);
      expect(s.verdicts()).toBe('jjjjj');
    });

    it('la note tenue reste entière, où qu’en soit le vibrato quand la partition avance', () => {
      for (let hz = 4; hz <= 7.5; hz += 0.25) {
        const s = student('wait', SCALE, STRICT);
        SCALE.forEach((n) => s.vibrate(n.midi, 35, 1100, hz));
        expect(s.verdicts()).toBe('jjjjjj');
        // Chaque note garde toute sa durée : rien n'est passé à la suivante. (La dernière finit la prise.)
        SCALE.slice(0, -1).forEach((n) => expect(s.follower.samples.get(n.id)!.length).toBeGreaterThan(62));
      }
    });

    it('chaque note demande sa propre oscillation complète', () => {
      const s = student('wait', SCALE, STRICT);
      s.vibrate(62, 18, 500);
      expect(s.follower.note?.id).toBe('n1');
      s.vibrate(64, 18, 380);
      expect(s.follower.note?.id).toBe('n1');
      s.vibrate(64, 18, 300);
      expect(s.follower.note?.id).toBe('n2');
    });

    it('n’avance pas si le centre est faux, et dit toujours dans le même sens où corriger', () => {
      const s = student('wait', SCALE, STRICT);
      const shown = s.vibrate(62.3, 25, 3000);
      expect(s.follower.note?.id).toBe('n0');
      expect(shown.length).toBeGreaterThan(100);
      expect(Math.min(...shown)).toBeGreaterThan(STRICT);
      s.vibrate(62, 25, 600);
      expect(s.follower.note?.id).toBe('n1');
    });

    it('n’avance pas sur un trille ni sur un glissé rapide', () => {
      const trill = student('wait', SCALE, STRICT);
      for (let i = 0; i < 20; i++) trill.play(i % 2 ? 63 : 62, 80, true);
      expect(trill.follower.note?.id).toBe('n0');
      const slide = student('wait', SCALE, STRICT);
      for (let p = 61; p <= 63; p += 0.04) slide.play(p, FRAME_MS, true);
      expect(slide.follower.note?.id).toBe('n0');
    });

    it('deux instants perdus par le détecteur ne font pas tout recommencer, un vrai silence si', () => {
      const s = student('wait', SCALE, STRICT);
      s.vibrate(62, 25, 300);
      s.play(null, 2 * FRAME_MS);
      s.vibrate(62, 25, 200);
      expect(s.follower.note?.id).toBe('n1');

      const cut = student('wait', SCALE, STRICT);
      cut.vibrate(62, 25, 300);
      cut.play(null, 200);
      cut.vibrate(62, 25, 200);
      expect(cut.follower.note?.id).toBe('n0');
    });
  });

  it('une note répétée attend un nouveau coup d’archet, une note liée non', () => {
    const repeated = student('wait', [note('a', 62, 2), note('b', 62, 2), note('c', 64)]);
    repeated.play(62, 600);
    expect(repeated.follower.note?.id).toBe('b');
    expect(repeated.follower.needsReattack).toBe(true);
    repeated.play(62, 400);
    expect(repeated.follower.note?.id).toBe('c');

    const tied = student('wait', [note('a', 62, 2, {slurStart: true}), note('b', 62, 2, {slurEnd: true}), note('c', 64)]);
    tied.play(62, 600);
    expect(tied.follower.note?.id).toBe('c');
  });

  it('attendre longtemps avant de jouer ne fausse pas la nuance', () => {
    const s = student('wait', SCALE.slice(0, 2));
    s.play(62, 500);
    s.play(null, 6000);
    s.play(64, 400);
    expect(s.metrics()[1].measuredRelativeDb).toBe(0);
  });

  it('une double corde passe après son temps écrit, et sa résonance ne juge pas la suivante', () => {
    const notes = [note('a', 62), note('b', 69, 2, {chord: [{midi: 62}]}), note('c', 71), note('d', 67)];
    const s = student('wait', notes);
    s.play(62, 700);
    expect(s.follower.note?.id).toBe('b');
    s.play('accord', 600);
    expect(s.follower.note?.id).toBe('b');
    s.play('accord', 900, true);
    expect(s.follower.note?.id).toBe('c');
    s.play(71, 600);
    s.play(67, 400);
    expect(s.follower.finished).toBe(true);
    expect(s.verdicts()).toBe('jjj');
  });
});

describe('mode Souple', () => {
  const playAll = (speed: number, notes = SCALE) => {
    const s = student('flexible', notes);
    s.play(null, 100);
    notes.forEach((n) => s.play(n.isRest ? null : n.midi, n.durationBeats * BEAT_MS * speed));
    s.play(null, 3000);
    return s;
  };

  it.each([0.6, 0.8, 1, 1.3, 1.7, 2.5])('suit l’élève qui joue %s fois la durée écrite', (speed) => {
    const s = playAll(speed);
    expect(s.follower.finished).toBe(true);
    expect(s.verdicts()).toBe('jjjjjj');
    // Le début de la note suivante ne doit pas faire croire que la hauteur bouge.
    expect(s.drift()).toBeLessThan(2);
    const bpm = measuredBpm(SCALE, s.follower.samples)!;
    expect(Math.abs(bpm - 120 / speed)).toBeLessThan(120 / speed / 25);
  });

  it('attend l’élève qui hésite, ou qui compte un long silence écrit', () => {
    const s = student('flexible', SCALE);
    SCALE.forEach((n, i) => {
      if (i === 3) s.play(null, 2500);
      s.play(n.midi, BEAT_MS);
    });
    s.play(null, 1000);
    expect(s.verdicts()).toBe('jjjjjj');

    const withRest = [...SCALE.slice(0, 2), rest('r', 8), ...SCALE.slice(2)];
    expect(playAll(1, withRest).verdicts()).toBe('jjjjjj');
    expect(playAll(0.7, withRest).verdicts()).toBe('jjjjjj');
  });

  it('une fausse note est signalée sans salir ses voisines', () => {
    const s = student('flexible', SCALE);
    SCALE.forEach((n, i) => s.play(i === 3 ? 60 : n.midi, BEAT_MS));
    s.play(null, 1000);
    expect(s.verdicts()).toBe('jjjxjj');
    expect(s.metrics()[3].playedNoteLabel).toBe('Do 4');
    expect(s.drift()).toBeLessThan(2);
  });

  it('une note sautée est signalée, et la suite reste en place', () => {
    const s = student('flexible', SCALE);
    SCALE.forEach((n, i) => i !== 2 && s.play(n.midi, BEAT_MS));
    s.play(null, 1000);
    expect(s.verdicts()).toBe('jjxjjj');
  });

  it('suit les notes répétées, même jouées vite', () => {
    const notes = [note('a', 62), note('b', 64), note('c', 64), note('d', 64), note('e', 66), note('f', 67)];
    expect(playAll(1, notes).verdicts()).toBe('jjjjjj');
    expect(playAll(0.7, notes).verdicts()).toBe('jjjjjj');
  });

  it('une double corde ne salit pas la note d’avant ni celle d’après', () => {
    const notes = [note('a', 62), note('b', 66), note('c', 69, 2, {chord: [{midi: 62}]}), note('d', 71), note('e', 69)];
    const s = student('flexible', notes);
    s.play(62, 500);
    s.play(66, 500);
    s.play('accord', 1000);
    s.play(71, 500);
    s.play(69, 500);
    s.play(null, 1000);
    expect(s.verdicts()).toBe('jjjj');
    expect(s.drift()).toBeLessThan(2);
  });

  it('deux doubles cordes de suite : la seconde commence à son coup d’archet', () => {
    const chord = (id: string, midi: number) => note(id, midi, 2, {chord: [{midi: midi - 7}]});
    for (const mode of ['wait', 'flexible'] as const) {
      const s = student(mode, [note('a', 62), chord('b', 69), chord('c', 71), note('d', 67)]);
      s.play(62, 500);
      s.play('accord', 960);
      expect(s.follower.note?.id).toBe(mode === 'wait' ? 'c' : 'b');
      s.play('accord', 800);
      expect(s.follower.note?.id).toBe('c');
      s.play('accord', 300, true);
      s.play(67, 600);
      s.play(null, 1000);
      expect(s.follower.finished).toBe(true);
      expect(s.verdicts()).toBe('jj');
    }
  });

  it('l’élève qui s’arrête obtient quand même son bilan', () => {
    const s = student('flexible', SCALE);
    s.play(62, 500);
    s.play(64, 500);
    s.play(null, 8000);
    expect(s.follower.finished).toBe(true);
    expect(s.verdicts()).toBe('jj----');
  });

  it('un son qui ne cesse pas ne bloque pas la prise', () => {
    const s = student('flexible', SCALE.slice(0, 4));
    s.play(62, 20_000);
    expect(s.follower.finished).toBe(true);
    expect(s.verdicts()).toBe('j---');
  });
});
