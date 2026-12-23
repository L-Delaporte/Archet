/**
 * De la sortie du modèle à la musique.
 *
 * Le modèle regarde une portée redressée et dit, colonne par colonne, ce qu'il croit voir : têtes
 * de notes (avec leur hauteur), silences, barres de mesure, armure… avec une probabilité pour
 * chaque réponse. Une mesure doit durer exactement ce qu'annonce le chiffrage : quand la lecture
 * la plus probable ne tombe pas juste, on cherche la correction la plus vraisemblable.
 *
 * Fichier sans navigateur ni modèle : tout est testable.
 */

/** Sorties brutes du modèle pour une portée. */
export interface StaffLogits {
  /** [11, 36, cols] : 5 classes de tête puis 6 classes d'altération. */
  grid: Float32Array;
  /** [97, cols] : attributs par colonne, dans l'ordre de LANES. */
  lanes: Float32Array;
  cols: number;
}

const ROWS = 36;
/** Rangée de la ligne du milieu (Si 4) ; une rangée = un degré. */
const MIDDLE_ROW = 20;
const HEAD_CLASSES = 5;
/** Classe des petites têtes (1 pleine, 2 blanche, 3 ronde). */
const SMALL_HEAD = 4;
export const COLUMN_PX = 8;

const LANES = [
  ['event', 8],
  ['log', 7],
  ['dots', 3],
  ['tuplet', 4],
  ['finger', 6],
  ['bow', 3],
  ['restCount', 21],
  ['bar', 6],
  ['clef', 3],
  ['key', 15],
  ['time', 13],
  ['flags', 8],
] as const;
type Lane = (typeof LANES)[number][0];
export const GRID_CHANNELS = 11;
export const LANE_CHANNELS = LANES.reduce((n, [, c]) => n + c, 0);

const EVENT_KINDS = ['none', 'note', 'rest', 'wholeRest', 'bar', 'clef', 'key', 'time'] as const;
export type BarKind = 'single' | 'double' | 'final' | 'repeatEnd' | 'repeatStart' | 'repeatBoth';
const BARS: BarKind[] = ['single', 'double', 'final', 'repeatEnd', 'repeatStart', 'repeatBoth'];
export type ClefKind = 'treble' | 'bass' | 'alto';
const CLEFS: ClefKind[] = ['treble', 'bass', 'alto'];
const TIMES: Array<[number, number]> = [
  [4, 4], [4, 4], [3, 4], [2, 4], [6, 8], [2, 2], [3, 8], [9, 8], [12, 8], [2, 2], [3, 2], [5, 4], [6, 4],
];

/** Une noire vaut 480 unités : triolets, quintolets et doubles points tombent sur des entiers. */
export const QUARTER = 480;

export interface DurationOption {
  /** 0 ronde, 1 blanche, 2 noire, 3 croche, 4 double… */
  log: number;
  dots: number;
  tuplet: number;
  units: number;
  /** Invraisemblance (−log de la probabilité) : 0 = certain. */
  cost: number;
}

interface Placed {
  /** Abscisse dans la portée redressée, en pixels. */
  x: number;
  /** Probabilité que ce symbole existe. */
  p: number;
}
export interface ReadNote extends Placed {
  kind: 'note';
  /** Degré par rapport à la ligne du milieu (0 = Si 4, −9 = Sol 3). */
  step: number;
  /** Autres notes de l'accord, plus graves. */
  chordSteps: number[];
  /** Altération écrite devant la note ; null = rien d'écrit. */
  written: number | null;
  /** De même pour chaque note de `chordSteps`. */
  chordWritten: Array<number | null>;
  options: DurationOption[];
  finger: number | null;
  bow: 'down' | 'up' | null;
  staccato: boolean;
  accent: boolean;
  slurStart: boolean;
  slurEnd: boolean;
  tie: boolean;
}
export interface ReadRest extends Placed {
  kind: 'rest';
  options: DurationOption[];
}
export interface ReadWholeRest extends Placed {
  kind: 'wholeRest';
  measures: number;
}
export interface ReadBar extends Placed {
  kind: 'bar';
  bar: BarKind;
}
export interface ReadClef extends Placed {
  kind: 'clef';
  clef: ClefKind;
}
export interface ReadKey extends Placed {
  kind: 'key';
  /** −log de la probabilité de chaque armure, de −7 à +7. */
  costs: number[];
}
export interface ReadTime extends Placed {
  kind: 'time';
  time: [number, number];
}
/**
 * Petite note : ornement, réplique d'orchestre ou trait de cadence. Sa durée est moins sûre que
 * celle des autres ; la suite décide s'il faut la jouer.
 */
export interface ReadSmallNote extends Placed {
  kind: 'small';
  note: ReadNote;
}
export type StaffSymbol = ReadNote | ReadSmallNote | ReadRest | ReadWholeRest | ReadBar | ReadClef | ReadKey | ReadTime;

function softmax(values: number[]): number[] {
  const max = Math.max(...values);
  const e = values.map((v) => Math.exp(v - max));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / s);
}
const cost = (p: number) => -Math.log(Math.max(1e-6, p));
const argmax = (v: number[]) => v.reduce((b, x, i) => (x > v[b] ? i : b), 0);

export function unitsOf(log: number, dots: number, tuplet: number): number {
  const base = (QUARTER * 4) / 2 ** log;
  const dotted = base * (2 - 1 / 2 ** dots);
  return Math.round(tuplet === 0 ? dotted : tuplet === 3 ? (dotted * 4) / 5 : (dotted * 2) / 3);
}

/** Lit les symboles d'une portée, de gauche à droite. */
export function readStaff({grid, lanes, cols}: StaffLogits): StaffSymbol[] {
  const laneStart = {} as Record<Lane, number>;
  let at = 0;
  for (const [name, n] of LANES) {
    laneStart[name] = at;
    at += n;
  }
  const lane = (name: Lane, c: number) => {
    const n = LANES.find((l) => l[0] === name)![1];
    const v: number[] = [];
    for (let i = 0; i < n; i++) v.push(lanes[(laneStart[name] + i) * cols + c]);
    return v;
  };

  // Têtes de notes : maximum local le long de chaque rangée.
  const headP = new Float32Array(ROWS * cols);
  const headType = new Uint8Array(ROWS * cols);
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < cols; c++) {
      const v: number[] = [];
      for (let k = 0; k < HEAD_CLASSES; k++) v.push(grid[(k * ROWS + r) * cols + c]);
      const p = softmax(v);
      let best = 1;
      for (let k = 2; k < HEAD_CLASSES; k++) if (p[k] > p[best]) best = k;
      headP[r * cols + c] = p[best];
      headType[r * cols + c] = best;
    }
  }
  interface Head {
    row: number;
    col: number;
    p: number;
    /** 1 pleine, 2 blanche, 3 ronde. */
    type: number;
  }
  const heads: Head[] = [];
  const small: Head[] = [];
  const lowest = MIDDLE_ROW + 10; // Fa 3 : rien de plus grave sur un violon
  for (let r = 0; r <= lowest; r++) {
    for (let c = 0; c < cols; c++) {
      const p = headP[r * cols + c];
      const type = headType[r * cols + c];
      if (p < 0.2) continue;
      if ((c > 0 && headP[r * cols + c - 1] > p) || (c + 1 < cols && headP[r * cols + c + 1] >= p)) continue;
      if (type < SMALL_HEAD) heads.push({row: r, col: c, p, type});
      else if (p >= 0.5) small.push({row: r, col: c, p, type: 1});
    }
  }
  const alterationAt = (h: Head) => {
    const v: number[] = [];
    for (let k = 0; k < 6; k++) v.push(grid[((HEAD_CLASSES + k) * ROWS + h.row) * cols + h.col]);
    return [null, 1, -1, 0, 2, -2][argmax(v)];
  };

  // Événements : maximum local de « il y a quelque chose ici ».
  const present = new Float32Array(cols);
  const kinds = new Uint8Array(cols);
  for (let c = 0; c < cols; c++) {
    const p = softmax(lane('event', c));
    let best = 1;
    for (let k = 2; k < p.length; k++) if (p[k] > p[best]) best = k;
    present[c] = 1 - p[0];
    kinds[c] = best;
  }
  const events: Array<{col: number; p: number; kind: (typeof EVENT_KINDS)[number]}> = [];
  for (let c = 0; c < cols; c++) {
    const p = present[c];
    if (p < 0.2) continue;
    if ((c > 0 && present[c - 1] > p) || (c + 1 < cols && present[c + 1] >= p)) continue;
    events.push({col: c, p, kind: EVENT_KINDS[kinds[c]]});
  }

  // Chaque tête revient à l'événement « note » le plus proche.
  const noteCols = events.filter((e) => e.kind === 'note').map((e) => e.col);
  const headsOf = new Map<number, Head[]>();
  for (const h of heads) {
    let near = -1;
    for (const c of noteCols) if (near < 0 || Math.abs(c - h.col) < Math.abs(near - h.col)) near = c;
    if (near < 0 || Math.abs(near - h.col) > 3) continue;
    const list = headsOf.get(near) ?? [];
    list.push(h);
    headsOf.set(near, list);
  }

  /** Note faite de ces têtes (de haut en bas), à la colonne `col`. */
  const noteAt = (col: number, p: number, used: Head[], openness?: number[]): ReadNote => {
    const flags = lane('flags', col).map((v) => v > 0);
    const finger = argmax(lane('finger', col));
    const bow = argmax(lane('bow', col));
    return {
      kind: 'note',
      x: (col + 0.5) * COLUMN_PX,
      p,
      step: MIDDLE_ROW - used[0].row,
      chordSteps: used.slice(1).map((h) => MIDDLE_ROW - h.row),
      written: alterationAt(used[0]),
      chordWritten: used.slice(1).map(alterationAt),
      options: durationOptions(lane('log', col), lane('dots', col), lane('tuplet', col), openness),
      finger: finger === 0 ? null : finger - 1,
      bow: bow === 1 ? 'down' : bow === 2 ? 'up' : null,
      staccato: flags[0],
      accent: flags[1],
      slurStart: flags[3],
      slurEnd: flags[4],
      tie: flags[5],
    };
  };

  const out: StaffSymbol[] = [];
  for (const e of events) {
    const place = {x: (e.col + 0.5) * COLUMN_PX, p: e.p};
    if (e.kind === 'note') {
      const all = (headsOf.get(e.col) ?? []).sort((a, b) => a.row - b.row);
      const used = chordHeads(all);
      if (used.length === 0) continue;
      // Le type de la tête confirme ou contredit la durée lue sur la hampe.
      const openness = new Array(3).fill(0.02) as number[];
      for (const h of used) openness[h.type - 1] = Math.max(openness[h.type - 1], h.p);
      out.push(noteAt(e.col, e.p, used, openness));
    } else if (e.kind === 'rest') {
      out.push({kind: 'rest', ...place, options: durationOptions(lane('log', e.col), lane('dots', e.col), lane('tuplet', e.col))});
    } else if (e.kind === 'wholeRest') {
      out.push({kind: 'wholeRest', ...place, measures: Math.max(1, argmax(lane('restCount', e.col)))});
    } else if (e.kind === 'bar') {
      out.push({kind: 'bar', ...place, bar: BARS[argmax(lane('bar', e.col))]});
    } else if (e.kind === 'clef') {
      out.push({kind: 'clef', ...place, clef: CLEFS[argmax(lane('clef', e.col))]});
    } else if (e.kind === 'key') {
      // Une armure à peine entrevue ne doit pas peser autant qu'une armure nette.
      const keys = softmax(lane('key', e.col));
      out.push({kind: 'key', ...place, costs: keys.map((p) => cost(e.p * p + (1 - e.p) / keys.length))});
    } else if (e.kind === 'time') {
      out.push({kind: 'time', ...place, time: TIMES[argmax(lane('time', e.col))]});
    }
  }
  // Petites notes : une par colonne, en regroupant les têtes d'un même accord.
  small.sort((a, b) => a.col - b.col);
  for (let i = 0; i < small.length; ) {
    let to = i + 1;
    while (to < small.length && small[to].col - small[i].col <= 1) to++;
    const chord = small.slice(i, to).sort((a, b) => a.row - b.row);
    const note = noteAt(chord[0].col, Math.max(...chord.map((h) => h.p)), chord);
    out.push({kind: 'small', x: note.x, p: note.p, note});
    i = to;
  }
  return out.sort((a, b) => a.x - b.x);
}

/** Tête en plus de la principale : le modèle doit en être presque sûr. */
const CHORD_HEAD = 0.78;
/** Les deux têtes d'une seconde sont côte à côte, donc plus difficiles à lire. */
const SECOND_HEAD = 0.7;

/**
 * Têtes réellement jouées ensemble, parmi celles vues au même endroit (de haut en bas). Une tête
 * gravée entre deux hauteurs en donne souvent deux voisines : on ne garde alors que la plus sûre.
 * Une vraie seconde se reconnaît à sa note du haut, gravée à droite de l'autre.
 */
export function chordHeads<T extends {row: number; col: number; p: number}>(heads: T[]): T[] {
  const kept: T[] = [];
  for (const h of [...heads].sort((a, b) => b.p - a.p)) {
    const next = kept.find((k) => Math.abs(k.row - h.row) === 1);
    const [upper, lower] = next && next.row < h.row ? [next, h] : [h, next];
    const isSecond = Boolean(lower && upper && upper.col - lower.col >= 2);
    if (kept.length === 0 || (next ? isSecond && h.p >= SECOND_HEAD : h.p >= CHORD_HEAD)) kept.push(h);
  }
  return kept.sort((a, b) => a.row - b.row);
}

/** Durées plausibles d'une note ou d'un silence, de la plus à la moins vraisemblable. */
export function durationOptions(
  logLogits: number[],
  dotLogits: number[],
  tupletLogits: number[],
  openness?: number[],
): DurationOption[] {
  const pl = softmax(logLogits);
  const pd = softmax(dotLogits);
  const pt = softmax(tupletLogits);
  const list: DurationOption[] = [];
  for (let log = 0; log < pl.length; log++) {
    if (pl[log] < 0.0008) continue;
    const head = openness ? cost(openness[log === 0 ? 2 : log === 1 ? 1 : 0]) * 0.5 : 0;
    for (let dots = 0; dots < pd.length; dots++) {
      if (pd[dots] < 0.0015) continue;
      for (let tuplet = 0; tuplet < pt.length; tuplet++) {
        if (tuplet === 2) continue; // sextolet : même durée qu'un triolet, compté avec lui
        const p3 = tuplet === 1 ? pt[1] + pt[2] : pt[tuplet];
        if (p3 < 0.0015) continue;
        list.push({log, dots, tuplet, units: unitsOf(log, dots, tuplet), cost: cost(pl[log]) + cost(pd[dots]) + cost(p3) + head});
      }
    }
  }
  if (list.length === 0) list.push({log: 2, dots: 0, tuplet: 0, units: QUARTER, cost: 0});
  list.sort((a, b) => a.cost - b.cost);
  const base = list[0].cost;
  return list.filter((o) => o.cost - base < 8).slice(0, 8);
}

export interface TimedSymbol {
  symbol: ReadNote | ReadRest;
  duration: DurationOption;
}
export interface FittedMeasure {
  items: TimedSymbol[];
  units: number;
  /** La mesure dure exactement ce qu'annonce le chiffrage. */
  complete: boolean;
}

/** Au-delà, la « correction » est moins crédible que la lecture telle quelle. */
const MAX_REPAIR_COST = 9;

/**
 * Choisit la durée de chaque symbole pour que la mesure tombe juste, au moindre coût. Un symbole
 * douteux peut être retiré ; s'il faudrait trop forcer, on garde la lecture telle quelle.
 * En mesure ternaire (6/8…), trois croches font déjà un temps : pas de triolets de croches.
 */
export function fitMeasure(read: Array<ReadNote | ReadRest>, target: number, compound = false): FittedMeasure {
  const symbols = compound ? read.map(withoutEighthTriplets) : read;
  const first = fit(read, symbols, target, compound);
  // Deux grosses barres qui se touchent se lisent comme trois, et dans toute la mesure à la fois.
  const doubtful = read.filter((s) => s.options[0].log === 5).length;
  if (first.complete || doubtful < read.length * 0.6) return first;
  const thinner = fit(read, symbols.map(asSixteenth), target, compound);
  return thinner.complete ? thinner : first;
}

function asSixteenth<T extends ReadNote | ReadRest>(s: T): T {
  if (s.options[0].log !== 5) return s;
  const [{dots, tuplet, cost: c}] = s.options;
  const sixteenth = {log: 4, dots, tuplet, units: unitsOf(4, dots, tuplet), cost: c};
  return {...s, options: [sixteenth, ...s.options.filter((o) => o.log !== 4).map((o) => ({...o, cost: o.cost + 1}))]};
}

function fit(read: Array<ReadNote | ReadRest>, symbols: Array<ReadNote | ReadRest>, target: number, compound: boolean): FittedMeasure {
  const natural: TimedSymbol[] = read.flatMap((symbol, i) => (symbol.p >= 0.5 ? [{symbol, duration: symbols[i].options[0]}] : []));
  const naturalUnits = natural.reduce((n, i) => n + i.duration.units, 0);
  if (naturalUnits === target) return {items: natural, units: naturalUnits, complete: true};

  interface Cell {
    cost: number;
    prev: Cell | null;
    pick: DurationOption | null;
  }
  // Le « 3 » d'un triolet n'est souvent écrit qu'au début : on peut supposer un passage en
  // triolets, à condition d'y entrer et d'en sortir sur un temps. Clé d'état : durée × 2 + triolets.
  let states = new Map<number, Cell>([[0, {cost: 0, prev: null, pick: null}]]);
  let naturalCost = 0;
  for (const s of symbols) {
    const here = cost(s.p);
    const gone = cost(1 - s.p) + 0.5;
    naturalCost += s.p >= 0.5 ? here + s.options[0].cost : gone - 0.5;
    const implied = s.options
      .filter((o) => o.tuplet === 0 && o.dots === 0 && o.log >= (compound ? 4 : 2))
      .map((o) => ({...o, tuplet: 1, units: unitsOf(o.log, 0, 1), cost: o.cost + (o.log === 2 ? 1.2 : 0.15)}));
    const next = new Map<number, Cell>();
    const put = (key: number, c: number, prev: Cell, pick: DurationOption | null) => {
      if (key >> 1 > target) return;
      const old = next.get(key);
      if (!old || c < old.cost) next.set(key, {cost: c, prev, pick});
    };
    for (const [key, cell] of states) {
      const units = key >> 1;
      const inside = key & 1;
      const onBeat = units % QUARTER === 0;
      put(key, cell.cost + gone, cell, null);
      if (!inside || onBeat) for (const o of s.options) put((units + o.units) * 2, cell.cost + here + o.cost, cell, o);
      if (inside || onBeat) {
        for (const o of implied) put((units + o.units) * 2 + 1, cell.cost + here + o.cost + (inside ? 0 : 1.2), cell, o);
      }
    }
    states = next;
  }
  const ends = [states.get(target * 2), states.get(target * 2 + 1)].filter((c): c is Cell => c !== undefined);
  const end = ends.sort((x, y) => x.cost - y.cost)[0];
  if (!end || end.cost - naturalCost > MAX_REPAIR_COST) return {items: natural, units: naturalUnits, complete: false};
  const items: TimedSymbol[] = [];
  let cell: Cell | null = end;
  for (let i = symbols.length - 1; i >= 0 && cell; i--) {
    if (cell.pick) items.unshift({symbol: read[i], duration: cell.pick});
    cell = cell.prev;
  }
  return {items, units: target, complete: true};
}

function withoutEighthTriplets<T extends ReadNote | ReadRest>(s: T): T {
  if (!s.options.some((o) => o.tuplet === 1 && o.log <= 3)) return s;
  const options: DurationOption[] = [];
  for (const o of s.options) {
    const plain = o.tuplet === 1 && o.log <= 3 ? {...o, tuplet: 0, units: unitsOf(o.log, o.dots, 0)} : o;
    if (!options.some((q) => q.units === plain.units && q.tuplet === plain.tuplet)) options.push(plain);
  }
  return {...s, options};
}

/** Durée d'une mesure telle qu'elle est lue, sans correction. */
export function naturalUnits(symbols: Array<ReadNote | ReadRest>): number {
  return symbols.reduce((n, s) => (s.p >= 0.5 ? n + s.options[0].units : n), 0);
}

/**
 * Armure en tête de chaque portée. Elle est répétée à chaque ligne : une lecture isolée qui
 * contredit ses voisines est une erreur, pas une modulation.
 */
export function settleKeys(staffKeyCosts: Array<number[] | null>): number[] {
  const n = 15;
  const change = 5;
  if (staffKeyCosts.length === 0) return [];
  // Rien de lu : plutôt aucune altération à la clé, sans certitude.
  const costs = staffKeyCosts.map((c) => c ?? Array.from({length: n}, (_, k) => (k === 7 ? 0.3 : 1.8)));
  let best = costs[0].slice();
  const back: number[][] = [];
  for (let i = 1; i < costs.length; i++) {
    const from = argmax(best.map((v) => -v));
    const prev: number[] = [];
    best = best.map((v, k) => {
      const jump = best[from] + change;
      prev.push(v <= jump ? k : from);
      return Math.min(v, jump) + costs[i][k];
    });
    back.push(prev);
  }
  const out = [argmax(best.map((v) => -v))];
  for (let i = back.length - 1; i >= 0; i--) out.unshift(back[i][out[0]]);
  return out.map((k) => k - 7);
}
