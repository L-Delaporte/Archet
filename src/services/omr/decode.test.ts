import {describe, expect, it} from 'vitest';
import {chordHeads, durationOptions,
  fitMeasure,
  GRID_CHANNELS,
  LANE_CHANNELS,
  QUARTER,
  readStaff,
  type ReadNote,
  type ReadRest,
  settleKeys,
  unitsOf,} from './decode';

/** Note lue avec une durée sûre, et au besoin une deuxième lecture possible. */
function note(log: number, dots = 0, other?: {log: number; dots: number; tuplet?: number; cost: number}): ReadNote {
  const options = [{log, dots, tuplet: 0, units: unitsOf(log, dots, 0), cost: 0.05}];
  if (other) options.push({...other, tuplet: other.tuplet ?? 0, units: unitsOf(other.log, other.dots, other.tuplet ?? 0)});
  return {
    kind: 'note', x: 0, p: 0.99, step: 0, chordSteps: [], written: null, chordWritten: [], options, finger: null, bow: null,
    staccato: false, accent: false, slurStart: false, slurEnd: false, tie: false,
  };
}
const beats = (items: Array<{duration: {units: number}}>) => items.map((i) => i.duration.units / QUARTER);

describe('durées', () => {
  it('compte noires, points et triolets en unités entières', () => {
    expect(unitsOf(2, 0, 0)).toBe(480);
    expect(unitsOf(1, 1, 0)).toBe(1440);
    expect(unitsOf(3, 0, 1)).toBe(160);
    expect(unitsOf(5, 0, 1)).toBe(40);
  });

  it('classe les durées possibles de la plus à la moins vraisemblable', () => {
    const options = durationOptions([-9, -9, 4, 2, -9, -9, -9], [4, 1, -9], [6, -9, -9, -9]);
    expect(options[0]).toMatchObject({log: 2, dots: 0, tuplet: 0});
    expect(options.map((o) => o.units)).toContain(720);
    for (let i = 1; i < options.length; i++) expect(options[i].cost).toBeGreaterThanOrEqual(options[i - 1].cost);
  });
});

describe('fitMeasure', () => {
  it('garde la lecture quand la mesure tombe juste', () => {
    const m = fitMeasure([note(2), note(2), note(1)], 4 * QUARTER);
    expect(m.complete).toBe(true);
    expect(beats(m.items)).toEqual([1, 1, 2]);
  });

  it('retrouve un point oublié', () => {
    const m = fitMeasure([note(2, 0, {log: 2, dots: 1, cost: 2}), note(3), note(1, 0, {log: 1, dots: 1, cost: 6})], 4 * QUARTER);
    expect(m.complete).toBe(true);
    expect(beats(m.items)).toEqual([1.5, 0.5, 2]);
  });

  it('comprend des triolets dont le 3 n’est plus écrit', () => {
    const m = fitMeasure([...Array(6)].map(() => note(3)), 2 * QUARTER);
    expect(m.complete).toBe(true);
    expect(m.items.every((i) => i.duration.tuplet === 1)).toBe(true);
  });

  it('ne place les triolets que sur les temps', () => {
    // Croche, croche, trois croches, noire : seul le groupe de trois peut être un triolet.
    const m = fitMeasure([note(3), note(3), note(3), note(3), note(3), note(2)], 3 * QUARTER);
    expect(m.complete).toBe(true);
    const units = m.items.map((i) => i.duration.units);
    expect(units.reduce((a, b) => a + b, 0)).toBe(3 * QUARTER);
    expect(units.filter((u) => u === 160)).toHaveLength(3);
  });

  it('ne voit pas de triolets de croches à 6/8', () => {
    // Lues à tort comme des triolets, avec la croche simple en second choix.
    const eighths = [...Array(6)].map(() => {
      const n = note(3, 0, {log: 3, dots: 0, tuplet: 1, cost: 0});
      return {...n, options: [n.options[1], n.options[0]]};
    });
    const m = fitMeasure(eighths, 3 * QUARTER, true);
    expect(beats(m.items)).toEqual([0.5, 0.5, 0.5, 0.5, 0.5, 0.5]);
    expect(m.items[0].symbol).toBe(eighths[0]);
  });

  it('comprend des barres trop épaisses, lues comme des triples croches', () => {
    const m = fitMeasure([...Array(8)].map(() => note(5)), 2 * QUARTER);
    expect(m.complete).toBe(true);
    expect(beats(m.items)).toEqual(Array(8).fill(0.25));
  });

  it('retire un symbole douteux plutôt que de fausser les autres', () => {
    const speck: ReadRest = {kind: 'rest', x: 0, p: 0.55, options: note(3).options};
    const m = fitMeasure([note(2), speck, note(2), note(1)], 4 * QUARTER);
    expect(m.complete).toBe(true);
    expect(beats(m.items)).toEqual([1, 1, 2]);
  });

  it('laisse la mesure telle quelle quand il faudrait trop inventer', () => {
    const m = fitMeasure([note(2), note(2)], 4 * QUARTER);
    expect(m.complete).toBe(false);
    expect(m.units).toBe(2 * QUARTER);
  });
});

describe('settleKeys', () => {
  const sure = (k: number) => Array.from({length: 15}, (_, i) => (i === k + 7 ? 0.05 : 6));
  it('ignore une armure mal lue sur une seule ligne', () => {
    expect(settleKeys([sure(3), sure(3), sure(1).map((c) => c * 0.4), sure(3), null, sure(3)])).toEqual([3, 3, 3, 3, 3, 3]);
  });
  it('suit un vrai changement d’armure', () => {
    expect(settleKeys([sure(2), sure(2), sure(-1), sure(-1), sure(-1)])).toEqual([2, 2, -1, -1, -1]);
  });
});

describe('readStaff', () => {
  const cols = 40;
  const lanes = ['event', 'log', 'dots', 'tuplet', 'finger', 'bow', 'restCount', 'bar', 'clef', 'key', 'time', 'flags'] as const;
  const sizes = [8, 7, 3, 4, 6, 3, 21, 6, 3, 15, 13, 8];

  function blank() {
    const grid = new Float32Array(GRID_CHANNELS * 36 * cols);
    const lane = new Float32Array(LANE_CHANNELS * cols).fill(-4);
    for (let i = 0; i < 36 * cols; i++) grid[i] = 8; // partout : « pas de tête »
    for (let c = 0; c < cols; c++) lane[c] = 6; // partout : « rien ici »
    return {
      head: (row: number, c: number, type: number, alteration = 0) => {
        grid[row * cols + c] = 0;
        grid[(type * 36 + row) * cols + c] = 8;
        grid[((5 + alteration) * 36 + row) * cols + c] = 8;
      },
      set: (name: (typeof lanes)[number], value: number, c: number) => {
        const k = lanes.indexOf(name);
        const start = sizes.slice(0, k).reduce((a, b) => a + b, 0);
        lane[(start + value) * cols + c] = 8;
        if (name === 'event') lane[c] = 0;
      },
      read: () => readStaff({grid, lanes: lane, cols}),
    };
  }

  it('lit une clé, une note altérée avec son doigté, une barre', () => {
    const s = blank();
    s.set('event', 5, 3);
    s.set('clef', 0, 3);
    s.set('event', 1, 12);
    s.head(17, 12, 1, 1); // 3 degrés au-dessus du Si 4 : Mi 5, dièse
    s.set('log', 3, 12);
    s.set('dots', 0, 12);
    s.set('tuplet', 0, 12);
    s.set('finger', 3, 12);
    s.set('event', 4, 30);
    s.set('bar', 2, 30);
    const [clef, first, bar] = s.read();
    expect(clef).toMatchObject({kind: 'clef', clef: 'treble'});
    expect(first).toMatchObject({kind: 'note', step: 3, written: 1, finger: 2});
    expect(first.kind === 'note' && first.options[0].units).toBe(240);
    expect(bar).toMatchObject({kind: 'bar', bar: 'final'});
  });

  it('garde la note du haut d’un accord comme mélodie', () => {
    const s = blank();
    s.set('event', 1, 10);
    s.set('log', 2, 10);
    s.head(24, 10, 1);
    s.head(20, 11, 1);
    const [n] = s.read();
    expect(n).toMatchObject({kind: 'note', step: 0, chordSteps: [-4]});
  });

  it('garde une seconde gravée côte à côte, pas une tête vue à deux hauteurs', () => {
    const at = (row: number, col: number, p: number) => ({row, col, p});
    const rows = (...heads: Array<{row: number; col: number; p: number}>) => chordHeads(heads).map((h) => h.row);
    expect(rows(at(17, 93, 0.98), at(18, 90, 0.95), at(22, 91, 0.97))).toEqual([17, 18, 22]);
    expect(rows(at(12, 62, 0.58), at(13, 62, 0.66))).toEqual([13]);
    expect(rows(at(14, 199, 0.69), at(15, 201, 0.7))).toEqual([15]);
  });

  it('ignore une seconde tête dont le modèle doute, mais garde toujours la plus sûre', () => {
    expect(chordHeads([{row: 19, col: 148, p: 0.74}, {row: 23, col: 147, p: 0.93}]).map((h) => h.row)).toEqual([23]);
    expect(chordHeads([{row: 19, col: 148, p: 0.3}]).map((h) => h.row)).toEqual([19]);
    expect(chordHeads([])).toEqual([]);
  });

  it('met à part les petites notes', () => {
    const s = blank();
    s.head(20, 8, 4);
    expect(s.read()).toMatchObject([{kind: 'small', note: {step: 0}}]);
  });
});

describe('durationOptions', () => {
  it('donne à un sextolet la durée d’un triolet, même lu sans hésitation', () => {
    const sure = (i: number, n: number) => Array.from({length: n}, (_, k) => (k === i ? 20 : 0));
    expect(durationOptions(sure(4, 7), sure(0, 3), sure(2, 4))[0]).toMatchObject({log: 4, tuplet: 1, units: 80});
  });
});
