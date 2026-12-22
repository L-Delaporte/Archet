import {describe, expect, it} from 'vitest';
import {assembleScore, looksLikeStaff, type ReadStaffLine, settleTime, violinStaves} from './assemble';
import {type BarKind, type ReadNote, type StaffSymbol, unitsOf} from './decode';

/**
 * Portée écrite en abrégé : « K2 4/4 » armure et chiffrage, « a5/4 » La 5 noire, « f#5/8 » avec
 * dièse écrit, « n » bécarre, « *a5/8 » petite note, « r/4 » silence, « ~ » note tenue, « ( ) » liaison, « | |. || » barres.
 */
let cursor = 0;
function line(text: string, page = 1): ReadStaffLine {
  cursor = 0;
  const symbols = text.split(/\s+/).map((w): StaffSymbol => {
    const x = (cursor += 40);
    const at = {x, p: 0.99};
    if (w === '|' || w === '||' || w === '|.') {
      return {kind: 'bar', ...at, bar: ({'|': 'single', '||': 'double', '|.': 'final'} as Record<string, BarKind>)[w]};
    }
    if (/^K-?\d$/.test(w)) return {kind: 'key', ...at, costs: Array.from({length: 15}, (_, i) => (i === Number(w.slice(1)) + 7 ? 0.05 : 7))};
    if (/^\d+\/\d+$/.test(w)) return {kind: 'time', ...at, time: w.split('/').map(Number) as [number, number]};
    if (/^M\d+$/.test(w)) return {kind: 'wholeRest', ...at, measures: Number(w.slice(1))};
    if (w.startsWith('*')) return {kind: 'small', ...at, note: symbolOf(w.slice(1), at) as ReadNote};
    return symbolOf(w, at);
  });
  return {page, symbols};
}
function symbolOf(w: string, at: {x: number; p: number}): StaffSymbol {
  const m = /^(\()?([a-gr])([#bn])?(\d)?\/(\d+)(\.)?(\))?(~)?$/.exec(w);
  if (!m) throw new Error(w);
  const log = Math.log2(Number(m[5]));
  const dots = m[6] ? 1 : 0;
  const options = [{log, dots, tuplet: 0, units: unitsOf(log, dots, 0), cost: 0.05}];
  if (m[2] === 'r') return {kind: 'rest', ...at, options};
  const step = Number(m[4]) * 7 + 'cdefgab'.indexOf(m[2]) - 34;
  return {
    kind: 'note', ...at, step, chordSteps: [], chordWritten: [], options, finger: null, bow: null, staccato: false, accent: false,
    written: m[3] ? {'#': 1, b: -1, n: 0}[m[3]]! : null,
    slurStart: Boolean(m[1]), slurEnd: Boolean(m[7]), tie: Boolean(m[8]),
  };
}
const midis = (s: {notes: Array<{midi: number}>}) => s.notes.map((n) => n.midi);

describe('assembleScore', () => {
  it('applique l’armure et tient les altérations jusqu’à la barre', () => {
    const [s] = assembleScore([line('K1 4/4 f5/4 fn5/4 f5/4 f4/4 | f5/1 |.')]);
    expect(s.sharpsOrFlats).toBe(1);
    expect(s.time).toEqual([4, 4]);
    expect(midis(s)).toEqual([78, 77, 77, 66, 78]);
    expect(s.notes.map((n) => n.measure)).toEqual([1, 1, 1, 1, 2]);
    expect(s.notes.map((n) => n.beatInMeasure)).toEqual([1, 2, 3, 4, 1]);
    expect(s.measures.every((m) => m.ok)).toBe(true);
  });

  it('garde les autres notes d’un accord, avec leurs altérations', () => {
    const staff = line('K1 2/4 a5/4 a5/4 |.');
    const [first, second] = staff.symbols.filter((s): s is ReadNote => s.kind === 'note');
    // Fa 4 (dièse à la clé) et Do 4 dièse écrit, qui reste dièse jusqu'à la barre.
    Object.assign(first, {chordSteps: [first.step - 2, first.step - 5], chordWritten: [null, 1]});
    Object.assign(second, {chordSteps: [second.step - 5], chordWritten: [null]});
    const [s] = assembleScore([staff]);
    expect(midis(s)).toEqual([81, 81]);
    expect(s.notes[0].chord?.map((n) => n.midi)).toEqual([78, 73]);
    expect(s.notes[1].chord?.map((n) => n.midi)).toEqual([73]);
  });

  it('garde l’altération d’une note tenue par-dessus la barre', () => {
    const [s] = assembleScore([line('K0 2/4 c#5/2~ | c5/4 c5/4 |.')]);
    expect(midis(s)).toEqual([73, 73, 72]);
    expect(s.notes[0].slurStart).toBe(true);
    expect(s.notes[1].slurEnd).toBe(true);
  });

  it('continue une mesure coupée par la fin de la ligne', () => {
    const [s] = assembleScore([line('K0 4/4 c5/1 | d5/2'), line('K0 e5/2 | f5/1 |.')]);
    expect(s.notes.map((n) => n.measure)).toEqual([1, 2, 2, 3]);
    expect(s.measures.every((m) => m.ok)).toBe(true);
  });

  it('déduit le chiffrage quand la page n’en montre pas', () => {
    const [s] = assembleScore([line('K0 c5/4 d5/4 e5/4 | c5/2. | d5/2 e5/4 | f5/2. |')]);
    expect(s.time).toEqual([3, 4]);
    expect(s.timeFound).toBe(false);
  });

  it('corrige un chiffrage mal lu que toutes les mesures contredisent', () => {
    const bar = 'c5/4 d5/4 e5/4 f5/4 |';
    const [s] = assembleScore([line(`K0 3/8 ${bar} ${bar} ${bar} ${bar} ${bar}`)]);
    expect(s.time).toEqual([4, 4]);
  });

  it('rétablit une barre qui manque', () => {
    const [s] = assembleScore([line('K0 2/4 c5/4 d5/4 | e5/4 f5/4 g5/4 a5/4 | c5/2 |.')]);
    expect(s.notes.map((n) => n.measure)).toEqual([1, 1, 2, 2, 3, 3, 4]);
  });

  it('retire une barre de trop, sans toucher à une levée', () => {
    const [s] = assembleScore([line('K0 4/4 c5/4 | c5/1 | d5/4 e5/4 f5/4 | g5/4 | c5/1 | c5/1 |.')]);
    expect(s.notes.map((n) => n.measure)).toEqual([1, 2, 3, 3, 3, 3, 4, 5]);
    expect(s.measures.every((m) => m.ok)).toBe(true);
  });

  it('distingue 6/8 de 3/4 quand aucun chiffrage n’est écrit', () => {
    const six = 'd5/4 c5/8 b4/4 a4/8 |';
    const three = 'd5/4 c5/8 b4/8 a4/4 |';
    expect(assembleScore([line(`K0 ${six} ${six} ${six} ${six}`)])[0].time).toEqual([6, 8]);
    expect(assembleScore([line(`K0 ${three} ${three} ${three} ${three}`)])[0].time).toEqual([3, 4]);
  });

  it('prévient quand la plupart des notes sont devinées', () => {
    const page = line('K0 4/4 c5/4 d5/4 e5/4 f5/4 | c5/1 |.');
    expect(assembleScore([page])[0].unreliable).toBe(false);
    const guessed = {...page, symbols: page.symbols.map((s) => (s.kind === 'note' ? {...s, p: 0.6} : s))};
    expect(assembleScore([guessed])[0].unreliable).toBe(true);
  });

  it('se tait pendant que l’orchestre joue, en une seule mesure', () => {
    const [s] = assembleScore([line('K0 4/4 c5/1 | d5/4 e5/8 M1 f5/4 g5/4 | *a5/4 M1 *b5/2 | *a5/4 M1 *b5/2 | c5/1 |.')]);
    expect(s.notes.map((n) => [n.measure, n.isRest ? 'silence' : n.midi, n.durationBeats])).toEqual([[1, 72, 4], [2, 'silence', 4], [3, 72, 4]]);
    expect(s.shortenedRests).toBe(1);
  });

  it('garde les notes quand une tache isolée ressemble à une pause', () => {
    const [s] = assembleScore([line('K0 4/4 c5/1 | *d5/4 e5/4 M1 *f5/4 g5/4 | c5/1 |.')]);
    expect(midis(s)).toEqual([72, 74, 76, 77, 79, 72]);
    expect(s.measures.every((m) => m.ok)).toBe(true);
  });

  it('joue les petites notes d’une cadence, pas celles d’un ornement', () => {
    const [s] = assembleScore([line('K0 4/4 *b4/8 c5/1 | c5/4 *d5/8 *e5/8 *f5/8 *g5/8 *a5/8 *b5/8 | c5/1 |.')]);
    expect(midis(s)).toEqual([72, 72, 74, 76, 77, 79, 81, 83, 72]);
  });

  it('accepte une levée et signale une mesure fausse', () => {
    const [s] = assembleScore([line('K0 4/4 g4/4 | c5/1 | c5/2 d5/4 | e5/1 | f5/1 |.')]);
    expect(s.measures.map((m) => m.ok)).toEqual([true, true, false, true, true]);
    expect(s.measures[2]).toMatchObject({number: 3, beats: 3, expected: 4});
  });

  it('commence un nouveau morceau après une fin suivie d’un chiffrage', () => {
    const page = [line('K0 4/4 c5/1 | c5/1 |.'), line('K2 3/4 f5/2. | d5/2. |.', 2)];
    const two = assembleScore(page);
    expect(two).toHaveLength(2);
    expect(two[1]).toMatchObject({sharpsOrFlats: 2, time: [3, 4], firstPage: 2});
    expect(two[1].notes[0].measure).toBe(1);
    expect(assembleScore(page, {split: false})).toHaveLength(1);
  });

  it('commence aussi un morceau quand la barre finale a été manquée', () => {
    expect(assembleScore([line('K0 4/4 c5/1 | c5/1 |'), line('K0 2/4 f5/2 | d5/2 |')])).toHaveLength(2);
    // Annoncé en bout de ligne : c'est le même morceau qui change de chiffrage.
    expect(assembleScore([line('K0 4/4 c5/1 | c5/1 | 2/4'), line('K0 2/4 f5/2 | d5/2 |')])).toHaveLength(1);
  });

  it('ignore ce qui est lu à gauche de la clé', () => {
    const l = line('6/8 c4/4 K0 2/4 c5/4 d5/4 | e5/2 |.');
    l.symbols.splice(2, 0, {kind: 'clef', x: 100, p: 0.99, clef: 'treble'});
    const [s] = assembleScore([l]);
    expect(s.time).toEqual([2, 4]);
    expect(midis(s)).toEqual([72, 74, 76]);
  });

  it('réduit un long silence à une mesure', () => {
    const [s] = assembleScore([line('K0 4/4 M12 | c5/1 |.')]);
    expect(s.notes[0]).toMatchObject({isRest: true, durationBeats: 4, measure: 1});
    expect(s.shortenedRests).toBe(1);
  });

  it('ne laisse aucune liaison ouverte', () => {
    const [s] = assembleScore([line('K0 4/4 (c5/4 d5/4 e5/4) (f5/4 | g5/2) (a5/2 |.')]);
    expect(s.notes.map((n) => Boolean(n.slurStart))).toEqual([true, false, false, true, false, false]);
    expect(s.notes.map((n) => Boolean(n.slurEnd))).toEqual([false, false, true, false, true, false]);
    expect(s.notes[1].articulation).toBe('legato');
  });

  it('reconnaît un morceau mineur à sa dernière note', () => {
    expect(assembleScore([line('K0 4/4 e5/1 | a4/1 |.')])[0].minor).toBe(true);
    expect(assembleScore([line('K0 4/4 e5/1 | c5/1 |.')])[0].minor).toBe(false);
  });

  it('suit l’armure et le chiffrage imposés', () => {
    const [s] = assembleScore([line('K0 4/4 f5/2. | c5/2. |')], {sharpsOrFlats: 2, time: [3, 4]});
    expect(midis(s)).toEqual([78, 73]);
    expect(s.time).toEqual([3, 4]);
  });
});

describe('violinStaves', () => {
  const staff = (clef: 'treble' | 'bass'): StaffSymbol[] => [{kind: 'clef', x: 10, p: 0.99, clef}, ...line('c5/4').symbols];
  const G = staff('treble');
  const F = staff('bass');
  it('garde tout dans une partie de violon', () => {
    expect(violinStaves([G, G, G])).toEqual([true, true, true]);
  });
  it('écarte les deux mains du piano', () => {
    expect(violinStaves([G, G, F, G, G, F])).toEqual([true, false, false, true, false, false]);
  });
  it('garde la main droite s’il n’y a que du piano', () => {
    expect(violinStaves([G, F, G, F])).toEqual([true, false, true, false]);
  });
  it('écarte une portée sans note', () => {
    expect(violinStaves([G, []])).toEqual([true, false]);
  });
});

describe('looksLikeStaff', () => {
  const clef: StaffSymbol = {kind: 'clef', x: 10, p: 0.9, clef: 'treble'};
  it('refuse des lignes de texte et garde une ligne nette sans clé', () => {
    expect(looksLikeStaff(line('c5/4').symbols, 0.45)).toBe(false);
    expect(looksLikeStaff(line('c5/4').symbols, 0.8)).toBe(true);
    expect(looksLikeStaff([clef], 0.41)).toBe(true);
  });
});

describe('settleTime', () => {
  const measures = (text: string, n: number) => Array.from({length: n}, () => line(text).symbols.filter((s) => s.kind === 'note' || s.kind === 'rest'));
  const nine = 'c5/8 d5/8 e5/8 c5/8 d5/8 e5/8 c5/8 d5/8 e5/8';

  it('garde le 3/4 écrit devant des triolets sans chiffre', () => {
    expect(settleTime(measures(nine, 6), [3, 4])).toEqual([3, 4]);
  });
  it('choisit 9/8 quand rien n’est écrit et qu’aucun triolet n’est marqué', () => {
    expect(settleTime(measures(nine, 6), null)).toEqual([9, 8]);
  });
  it('corrige un chiffrage que presque aucune mesure ne respecte', () => {
    expect(settleTime(measures(nine, 6), [3, 8])).toEqual([9, 8]);
    expect(settleTime(measures('c5/4 d5/4', 6), [4, 4])).toEqual([2, 4]);
  });
  it('ne corrige pas sur trois mesures', () => {
    expect(settleTime(measures('c5/4 d5/4', 3), [4, 4])).toEqual([4, 4]);
  });
});
