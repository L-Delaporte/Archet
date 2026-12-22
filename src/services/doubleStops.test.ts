import {describe, expect, it} from 'vitest';
import type {DoubleStopTarget} from '../types';
import {
  DOUBLE_STOP_WINDOW,
  DoubleStopListener,
  analyzeDoubleStop,
  describeDoubleStop,
  doubleStopVerdict,
  isMeasurable,
  justIntervalCents,
  referenceFrequencies,
  uniqueHarmonics,
} from './doubleStops';
import {TECHNICAL_EXERCISES} from '../data/techniquePath';

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/** Son « de violon » : 8 harmoniques en 1/k, fondamentale un peu faible, bruit léger. */
function violin(freqs: Array<{hz: number; gainDb?: number}>, sr: number, n = DOUBLE_STOP_WINDOW, noise = 0.002): Float32Array {
  const out = new Float32Array(n);
  let seed = 12345;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648) * 2 - 1;
  for (const {hz: f, gainDb = 0} of freqs) {
    const g = 10 ** (gainDb / 20);
    for (let k = 1; k <= 8 && k * f < sr / 2; k++) {
      const amp = (g * (k === 1 ? 0.5 : 1)) / k;
      const phase = k * 0.7;
      for (let i = 0; i < n; i++) out[i] += amp * Math.sin((2 * Math.PI * k * f * i) / sr + phase);
    }
  }
  for (let i = 0; i < n; i++) out[i] = out[i] * 0.1 + noise * rand();
  return out;
}

const detune = (f: number, c: number) => f * 2 ** (c / 1200);

function measure(target: DoubleStopTarget, lowHz: number, highHz: number, sr = 48000) {
  const f = analyzeDoubleStop(violin([{hz: lowHz}, {hz: highHz}], sr), sr, target);
  expect(f.low.hz).not.toBeNull();
  expect(f.high.hz).not.toBeNull();
  return 1200 * Math.log2(f.high.hz! / f.low.hz!);
}

describe('doubles cordes', () => {
  it('connaît les intervalles purs', () => {
    expect(justIntervalCents(7)).toBeCloseTo(702, 0);
    expect(justIntervalCents(4)).toBeCloseTo(386.3, 1);
    expect(justIntervalCents(9)).toBeCloseTo(884.4, 1);
    expect(justIntervalCents(12)).toBeNull();
  });

  it('écarte les harmoniques partagées (quinte Ré + La)', () => {
    const d = hz(62);
    const a = d * 1.5;
    expect(uniqueHarmonics(d, a, 24000)).not.toContain(3);
    expect(uniqueHarmonics(a, d, 24000)).not.toContain(2);
    expect(uniqueHarmonics(a, d, 24000)).toContain(1);
  });

  it('à l’octave, la note aiguë n’a aucune harmonique propre : pas mesurable', () => {
    expect(uniqueHarmonics(hz(69), hz(57), 24000)).toEqual([]);
    expect(isMeasurable({low: 57, high: 69, adjust: 'high', finger: '4'})).toBe(false);
  });

  const cases: Array<{name: string; t: DoubleStopTarget; off: number}> = [
    {name: 'quinte Ré + La', t: {low: 62, high: 69, adjust: 'low'}, off: -9},
    {name: 'quarte Mi + La', t: {low: 64, high: 69, adjust: 'low', finger: '1'}, off: 12},
    {name: 'tierce majeure Sol + Si', t: {low: 67, high: 71, adjust: 'high', finger: '1'}, off: 15},
    {name: 'sixte majeure Mi + Do#', t: {low: 64, high: 73, adjust: 'high', finger: '2'}, off: -14},
    {name: 'seconde Sol + La', t: {low: 67, high: 69, adjust: 'low', finger: '3'}, off: 10},
  ];
  for (const sr of [48000, 44100]) {
    for (const {name, t, off} of cases) {
      it(`mesure une ${name} désaccordée de ${off} cents (${sr} Hz)`, () => {
        const just = justIntervalCents(t.high - t.low)!;
        const low = hz(t.low);
        const high = low * 2 ** ((just + off) / 1200);
        expect(Math.abs(measure(t, low, high, sr) - just - off)).toBeLessThan(3);
      });
    }
  }

  it('trouve encore une tierce fausse de 30 cents (elle n’est pas annoncée absente)', () => {
    const t: DoubleStopTarget = {low: 67, high: 71, adjust: 'high', finger: '1'};
    for (const off of [-30, 30]) {
      const low = hz(67);
      expect(Math.abs(measure(t, low, low * 1.25 * 2 ** (off / 1200)) - 386.3 - off)).toBeLessThan(3);
    }
  });

  it('mesure encore quand une corde sonne 12 dB moins fort', () => {
    const t: DoubleStopTarget = {low: 67, high: 71, adjust: 'high', finger: '1'};
    const low = hz(67);
    const high = detune(low * 1.25, 6);
    const sr = 48000;
    const f = analyzeDoubleStop(violin([{hz: low}, {hz: high, gainDb: -12}], sr), sr, t);
    expect(f.high.hz).not.toBeNull();
    expect(Math.abs(1200 * Math.log2(f.high.hz! / f.low.hz!) - 386.3 - 6)).toBeLessThan(3);
  });

  it('dit quelle note manque quand une seule corde sonne', () => {
    const t: DoubleStopTarget = {low: 64, high: 69, adjust: 'low', finger: '1'};
    const sr = 48000;
    const l = new DoubleStopListener(t);
    let r = null;
    for (let i = 0; i < 20 && !r; i++) r = l.feed(analyzeDoubleStop(violin([{hz: hz(69)}], sr), sr, t));
    expect(r).toEqual({kind: 'manque', missing: 'low'});
    expect(describeDoubleStop(r!, t, (m) => (m === 64 ? 'Mi' : 'La')).text).toContain('pas le Mi');
  });

  it('rend un résultat après une tenue, et signale un déséquilibre fort', () => {
    const t: DoubleStopTarget = {low: 64, high: 73, adjust: 'high', finger: '2'};
    const sr = 48000;
    const low = hz(64);
    const buf = violin([{hz: low}, {hz: low * (5 / 3) * 2 ** (4 / 1200), gainDb: -22}], sr);
    const l = new DoubleStopListener(t);
    let r = null;
    let n = 0;
    while (!r && n < 30) {
      r = l.feed(analyzeDoubleStop(buf, sr, t));
      n++;
    }
    expect(n).toBe(10);
    expect(r).toMatchObject({kind: 'mesure', quieter: 'high'});
    if (r?.kind === 'mesure') expect(Math.abs(r.intervalError - 4)).toBeLessThanOrEqual(3);
  });

  it('conseille le bon geste', () => {
    const label = (m: number) => ({64: 'Mi', 67: 'Sol', 69: 'La', 71: 'Si', 62: 'Ré'})[m] ?? '?';
    const base = {lowCents: 0, highCents: 0, quieter: null} as const;
    const third: DoubleStopTarget = {low: 67, high: 71, adjust: 'high', finger: '1'};
    expect(describeDoubleStop({kind: 'mesure', intervalError: 3, ...base}, third, label)).toEqual({
      ok: true,
      text: 'Tierce majeure juste : le son est calme.',
    });
    expect(describeDoubleStop({kind: 'mesure', intervalError: 14, ...base}, third, label).text).toBe(
      'Le Si est un peu haut : reculez légèrement le 1er doigt, vers la volute.',
    );
    // Note du bas ajustée : intervalle trop large = note du bas trop basse.
    const fourth: DoubleStopTarget = {low: 64, high: 69, adjust: 'low', finger: '1'};
    expect(describeDoubleStop({kind: 'mesure', intervalError: 30, ...base}, fourth, label).text).toBe(
      'Le Mi est nettement bas : avancez le 1er doigt, vers le chevalet.',
    );
    // Deux cordes à vide : on accorde.
    const fifth: DoubleStopTarget = {low: 62, high: 69, adjust: 'low'};
    expect(describeDoubleStop({kind: 'mesure', intervalError: -12, ...base}, fifth, label).text).toContain(
      'détendez un peu la corde de Ré',
    );
    // Corde à vide de référence désaccordée : l'accorder d'abord.
    expect(
      describeDoubleStop({kind: 'mesure', intervalError: 2, lowCents: 0, highCents: 35, quieter: null}, fourth, label).text,
    ).toContain('La corde de La semble désaccordée');
  });

  /** Écoute la même suite de sons, une analyse par son, jusqu'au premier résultat. */
  function listen(t: DoubleStopTarget, sounds: Array<Array<{hz: number}>>, repeat = 30) {
    const sr = 48000;
    const cache = new Map<string, ReturnType<typeof analyzeDoubleStop>>();
    const l = new DoubleStopListener(t);
    for (let i = 0; i < repeat; i++) {
      const freqs = sounds[i % sounds.length];
      const key = freqs.map((f) => f.hz.toFixed(3)).join(' ');
      if (!cache.has(key)) cache.set(key, analyzeDoubleStop(violin(freqs, sr), sr, t));
      const r = l.feed(cache.get(key)!);
      if (r) return r;
    }
    return null;
  }
  const names = (m: number, flat?: boolean) =>
    ({62: 'Ré', 64: 'Mi', 65: 'Fa', 66: 'Fa#', 67: 'Sol', 69: 'La', 70: flat ? 'Sib' : 'La#', 71: 'Si', 74: 'Ré'})[m] ?? '?';

  it('nomme la note jouée quand le doigt est un demi-ton à côté', () => {
    const t: DoubleStopTarget = {low: 66, high: 69, adjust: 'low', finger: '2'};
    const low = listen(t, [[{hz: hz(65)}, {hz: hz(69)}]]);
    expect(low?.kind).toBe('autre');
    expect(describeDoubleStop(low!, t, names).text).toBe(
      'J’entends un Fa au lieu du Fa# : avancez le 2ème doigt d’un demi-ton, vers le chevalet.',
    );
    const high = listen(t, [[{hz: hz(67)}, {hz: hz(69)}]]);
    expect(describeDoubleStop(high!, t, names).text).toContain('J’entends un Sol au lieu du Fa# : reculez');
  });

  it('ne prend pas l’harmonique isolée d’une fausse note pour la bonne (Do + La au lieu de Ré + La)', () => {
    const t: DoubleStopTarget = {low: 62, high: 69, adjust: 'low'};
    const r = listen(t, [[{hz: hz(60)}, {hz: hz(69)}]]);
    expect(r?.kind).toBe('autre');
    expect(describeDoubleStop(r!, t, names).text).toBe(
      'La corde de Ré est beaucoup trop basse : accordez-la d’abord avec l’accordeur.',
    );
  });

  it('ne fait pas désaccorder une corde quand un doigt est posé dessus', () => {
    const t: DoubleStopTarget = {low: 62, high: 69, adjust: 'low'};
    for (const [played, name] of [[64, 'Mi'], [63, '?']] as const) {
      const r = listen(t, [[{hz: hz(played)}, {hz: hz(69)}]]);
      expect(describeDoubleStop(r!, t, names).text).toBe(
        `J’entends un ${name} au lieu du Ré à vide : levez le doigt, ou choisissez la double corde que vous jouez.`,
      );
    }
  });

  it('pardonne un trou d’un instant dans le son', () => {
    const t: DoubleStopTarget = {low: 64, high: 69, adjust: 'low', finger: '1'};
    const good = [{hz: hz(69) * 0.75}, {hz: hz(69)}];
    expect(listen(t, [good, good, good, good, [{hz: hz(69)}]])).toMatchObject({kind: 'mesure', intervalError: 0});
  });

  it('demande un doigt immobile quand l’intervalle bouge trop', () => {
    const t: DoubleStopTarget = {low: 64, high: 69, adjust: 'low', finger: '1'};
    const at = (c: number) => [{hz: detune(hz(69) * 0.75, c)}, {hz: hz(69)}];
    const r = listen(t, [at(-20), at(0), at(20), at(0)]);
    expect(r).toEqual({kind: 'instable'});
    expect(describeDoubleStop(r!, t, names).text).toContain('sans vibrato');
  });

  it('attend que le doigt se pose, puis juge là où il s’arrête', () => {
    const t: DoubleStopTarget = {low: 64, high: 69, adjust: 'low', finger: '1'};
    const at = (c: number) => [{hz: detune(hz(69) * 0.75, c)}, {hz: hz(69)}];
    const slide = [-40, -36, -32, -28, -24, -20, -16, -12, -8, -4].map(at);
    const r = listen(t, [...slide, ...Array.from({length: 10}, () => at(0))]);
    expect(r?.kind).toBe('mesure');
    if (r?.kind === 'mesure') expect(Math.abs(r.intervalError)).toBeLessThanOrEqual(8);
  });

  it('ne fait pas chercher un son calme à une seconde, qui frotte toujours', () => {
    const t: DoubleStopTarget = {low: 67, high: 69, adjust: 'low', finger: '3'};
    const r = {kind: 'mesure', intervalError: 1, lowCents: 0, highCents: 0, quieter: null} as const;
    expect(describeDoubleStop(r, t, names).text).toBe('Seconde juste : elle frotte, c’est normal.');
  });

  it('un La joué avec un doigt n’est pas une corde désaccordée', () => {
    const t: DoubleStopTarget = {low: 66, high: 69, adjust: 'low', finger: '3', otherFinger: '1'};
    const r = {kind: 'mesure', intervalError: 0, lowCents: 40, highCents: 40, quieter: null} as const;
    expect(describeDoubleStop(r, t, names).text).toBe(
      'Le La est trop haut : reculez d’abord le 1er doigt, puis réglez l’autre note sur lui.',
    );
  });

  it('classe l’écart', () => {
    expect(doubleStopVerdict(6)).toBe('juste');
    expect(doubleStopVerdict(-15)).toBe('proche');
    expect(doubleStopVerdict(30)).toBe('loin');
  });

  it('joue la paire de référence en intervalle pur', () => {
    const [a, b] = referenceFrequencies({low: 67, high: 71, adjust: 'high', finger: '1'}, 440);
    expect(a).toBeCloseTo(hz(67), 6);
    expect(b / a).toBeCloseTo(1.25, 6);
    const [c, d] = referenceFrequencies({low: 64, high: 69, adjust: 'low', finger: '1'}, 440);
    expect(d).toBeCloseTo(440, 6);
    expect(d / c).toBeCloseTo(4 / 3, 6);
  });

  it('pour chaque paire du parcours, une seule note jouée est signalée (pas confondue avec la paire)', () => {
    const sr = 48000;
    for (const ex of TECHNICAL_EXERCISES.filter((e) => e.doubleStops?.length)) {
      for (const t of ex.doubleStops!) {
        for (const [played, missing] of [
          [t.low, 'high'],
          [t.high, 'low'],
        ] as const) {
          const buf = violin([{hz: hz(played)}], sr);
          const l = new DoubleStopListener(t);
          let r = null;
          for (let i = 0; i < 20 && !r; i++) r = l.feed(analyzeDoubleStop(buf, sr, t));
          expect({pair: `${t.low}+${t.high}`, r}).toEqual({pair: `${t.low}+${t.high}`, r: {kind: 'manque', missing}});
        }
      }
    }
  });

  it('les doubles cordes du parcours sont toutes mesurables, à part les octaves', () => {
    const withPairs = TECHNICAL_EXERCISES.filter((e) => e.doubleStops?.length);
    expect(withPairs.map((e) => e.id)).toEqual(['path-3-doubles-vide', 'path-4-tierces-sixtes', 'path-7-dixiemes']);
    for (const ex of withPairs) for (const t of ex.doubleStops!) expect(isMeasurable(t)).toBe(true);
  });
});
