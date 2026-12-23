/**
 * Réunit les portées lues en morceaux jouables : armure, chiffrage, altérations, mesures.
 * Sans navigateur ni modèle, pour être testable.
 */
import type {ChordNote, ScoreNote} from '../../types';
import {
  fitMeasure,
  naturalUnits,
  QUARTER,
  settleKeys,
  type BarKind,
  type FittedMeasure,
  type ReadKey,
  type ReadNote,
  type ReadRest,
  type StaffSymbol,
} from './decode';

export interface ReadStaffLine {
  page: number;
  symbols: StaffSymbol[];
  /** Position sur la page d'un point de la portée redressée, en fraction de la page (0 à 1). */
  toPage?: (x: number, step: number) => {x: number; y: number};
}

/** Où se trouve une note sur la page d'origine (fractions de la largeur et de la hauteur). */
export interface NotePlace {
  page: number;
  x: number;
  y: number;
}

/**
 * En dessous, le modèle hésite. Mesuré sur de vraies pages : moins d'une note sur dix pour une
 * partition imprimée, même en photo ; une sur deux pour un manuscrit, qu'il ne sait pas lire. Les
 * durées n'alertent pas : ajustées à la mesure, elles tombent juste même quand tout est faux.
 */
const SURE = 0.8;
const TOO_MANY_DOUBTS = 0.25;

export interface MeasureCheck {
  number: number;
  /** Durée lue et durée attendue, en noires. */
  beats: number;
  expected: number;
  ok: boolean;
}

export interface ReadSection {
  notes: ScoreNote[];
  places: Map<string, NotePlace>;
  measures: MeasureCheck[];
  sharpsOrFlats: number;
  minor: boolean;
  time: [number, number];
  /** Le chiffrage est écrit sur la page (sinon il est déduit des mesures). */
  timeFound: boolean;
  firstPage: number;
  /** Trop de notes devinées : manuscrit ou image illisible. */
  unreliable: boolean;
  /** Long silence d'orchestre ou de piano, réduit à une mesure. */
  shortenedRests: number;
}

export interface AssembleOptions {
  /** Chiffrage imposé ; sinon lu sur la page, sinon déduit. */
  time?: [number, number] | null;
  /** Armure imposée ; sinon lue. */
  sharpsOrFlats?: number | null;
  /** Commencer un nouveau morceau après une double barre suivie d'un chiffrage (études d'un recueil). */
  split?: boolean;
}

const C_MAJOR = [0, 2, 4, 5, 7, 9, 11];
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6];
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3];
/** Si 4 : octave × 7 + degré. */
const MIDDLE = 34;

function keyAlteration(key: number, degree: number): number {
  if (key > 0 && SHARP_ORDER.slice(0, key).includes(degree)) return 1;
  if (key < 0 && FLAT_ORDER.slice(0, -key).includes(degree)) return -1;
  return 0;
}

const barUnits = (time: [number, number]) => (time[0] * 4 * QUARTER) / time[1];

interface RawMeasure {
  symbols: Array<{s: ReadNote | ReadRest; line: number}>;
  rest: number;
  /** Probabilité que la pause lue n'en soit pas une. */
  restDoubt: number;
  key: number;
  time: [number, number] | null;
  /** Petites notes, et notes imprimées autour d'une pause : ornements, orchestre ou cadence. */
  aside: Array<{s: ReadNote | ReadRest; line: number}>;
  /** Fermée par une barre (et non par la fin d'une ligne). */
  closed: boolean;
  bar: BarKind | null;
  /** Barres trop pâles pour être sûres : nombre de symboles lus avant chacune. */
  faintBars: number[];
  line: number;
}

interface RawSection {
  measures: RawMeasure[];
  time: [number, number] | null;
}

/** Une armure ou un chiffrage lu dans les premiers interlignes appartient au début de la portée. */
const HEADER_PX = 16 * 16;

export const hasClef = (symbols: StaffSymbol[]): boolean => symbols.some((s) => s.kind === 'clef' && s.p > 0.5);

/**
 * Des lignes de texte serrées passent parfois pour une portée peu nette ; elles n'ont jamais de
 * clé. Une portée bien nette sans clé reste possible : le milieu d'une ligne photographié de près.
 */
export const looksLikeStaff = (symbols: StaffSymbol[], score: number): boolean => hasClef(symbols) || score >= 0.6;

/**
 * Parmi les portées lues d'une page, lesquelles sont pour le violon ? Celles en clé de fa sont la
 * main gauche du piano ; juste au-dessus, sa main droite, si une autre portée reste pour le violon.
 */
export function violinStaves(page: StaffSymbol[][]): boolean[] {
  const bass = page.map((symbols) => {
    const clefs = symbols.filter((s) => s.kind === 'clef' && s.p > 0.6);
    return clefs.length > 0 && clefs.every((s) => s.kind === 'clef' && s.clef === 'bass');
  });
  const rightHand = page.map((_, i) => !bass[i] && bass[i + 1] === true);
  const count = (v: boolean[]) => v.filter(Boolean).length;
  const others = page.length - count(bass) - count(rightHand);
  const withPiano = count(bass) > 0 && others >= count(bass) * 0.6;
  return page.map((symbols, i) => !bass[i] && !(withPiano && rightHand[i]) && symbols.some((s) => s.kind === 'note' || s.kind === 'small'));
}

/** Clé de la portée : tout ce qui est lu à sa gauche (numéro d'étude, accolade, texte) est faux. */
function afterClef(l: ReadStaffLine): ReadStaffLine {
  let clef: StaffSymbol | null = null;
  for (const s of l.symbols) if (s.kind === 'clef' && s.x < HEADER_PX && s.p > (clef?.p ?? 0.5) - 0.02) clef = s;
  const from = clef?.x ?? 0;
  return from ? {...l, symbols: l.symbols.filter((s) => s.x >= from)} : l;
}

export function assembleScore(input: ReadStaffLine[], options: AssembleOptions = {}): ReadSection[] {
  const lines = input.map(afterClef);
  const kept = lines.filter((l) => l.symbols.some((s) => s.kind === 'note' || s.kind === 'small'));
  const isHeader = (l: ReadStaffLine, s: StaffSymbol) => {
    const firstNote = l.symbols.find((q) => q.kind === 'note' || q.kind === 'rest' || q.kind === 'wholeRest');
    return s.x < HEADER_PX + (l.symbols[0]?.x ?? 0) && (!firstNote || s.x < firstNote.x);
  };
  const headerKeys = kept.map((l) => (l.symbols.find((s) => s.kind === 'key' && isHeader(l, s)) as ReadKey | undefined)?.costs ?? null);
  const settled = settleKeys(headerKeys);

  // 1. Découpage en morceaux et en mesures.
  const sections: RawSection[] = [];
  let section: RawSection | null = null;
  let measure: RawMeasure | null = null;
  let ended = false;
  kept.forEach((line, i) => {
    let key = options.sharpsOrFlats ?? settled[i];
    // Un chiffrage en tête de ligne ouvre un autre morceau, après une barre finale ou quand la
    // ligne d'avant ne l'annonçait pas (un changement en cours de morceau est toujours annoncé).
    const headTime = line.symbols.find((s) => s.kind === 'time' && s.p > 0.5 && isHeader(line, s));
    const previousLine = kept[i - 1]?.symbols ?? [];
    const announced = previousLine.slice(-3).some((s) => s.kind === 'time' && s.p > 0.3);
    const starts = headTime !== undefined && (ended || (headTime.p > 0.85 && !announced));
    if (!section || (options.split !== false && starts)) {
      section = {measures: [], time: null};
      sections.push(section);
      measure = null;
    }
    ended = false;
    const current = section;
    let time: [number, number] | null = null;
    const open = (): RawMeasure => {
      measure = {symbols: [], aside: [], rest: 0, restDoubt: 1, key, time, closed: false, bar: null, faintBars: [], line: i};
      time = null;
      current.measures.push(measure);
      return measure;
    };
    // Une mesure peut être coupée en deux par la fin d'une ligne : elle reste alors ouverte.
    for (const s of line.symbols) {
      if (s.p < 0.5 && s.kind !== 'note' && s.kind !== 'rest') {
        if (s.kind === 'bar' && measure && !measure.closed) measure.faintBars.push(measure.symbols.length);
        continue;
      }
      switch (s.kind) {
        case 'note':
        case 'rest': {
          if (measure && !measure.closed && measure.rest === 1 && measure.aside.length > 0) {
            measure.aside.push({s, line: i});
            break;
          }
          const m: RawMeasure = measure && !measure.closed && measure.rest === 0 ? measure : open();
          m.symbols.push({s, line: i});
          break;
        }
        case 'small':
          (measure && !measure.bar ? measure : open()).aside.push({s: s.note, line: i});
          break;
        case 'wholeRest': {
          const m: RawMeasure = measure && !measure.closed ? measure : open();
          m.rest = s.measures;
          m.restDoubt = Math.min(m.restDoubt, 1 - s.p);
          // Une pause au milieu de notes : la suite dira si c'est l'orchestre qui joue.
          m.aside.push(...m.symbols);
          m.symbols = [];
          m.faintBars = [];
          m.closed = s.measures > 1;
          break;
        }
        case 'bar':
          if (measure) {
            measure.closed = true;
            measure.bar = s.bar;
          }
          ended = s.bar === 'final' || s.bar === 'repeatEnd' || s.bar === 'double';
          continue;
        case 'key': {
          if (isHeader(line, s) || options.sharpsOrFlats != null) break;
          const best = s.costs.indexOf(Math.min(...s.costs)) - 7;
          // Armure de rappel en bout de ligne : elle annonce la ligne suivante.
          if (line.symbols.some((q) => (q.kind === 'note' || q.kind === 'rest') && q.x > s.x)) key = best;
          break;
        }
        case 'time':
          if (options.time) break;
          time = s.time;
          if (current.measures.length === 0 && current.time === null) current.time = s.time;
          break;
        case 'clef':
          break;
      }
      ended = false;
    }
  });

  let seq = 0;
  const stamp = Date.now();
  return sections
    .map((raw) => buildSection(raw, kept, options, () => `omr-${stamp}-${++seq}`))
    .filter((s) => s.notes.some((n) => !n.isRest));
}

const CANDIDATE_TIMES: Array<[number, number]> = [[4, 4], [3, 4], [2, 4], [6, 8], [3, 8], [9, 8], [12, 8], [5, 4]];

const isCompound = (time: [number, number]) => time[1] === 8 && time[0] % 3 === 0 && time[0] > 3;

/**
 * Part des mesures dont ce chiffrage explique la durée. Dans une mesure simple, les triolets ne
 * portent souvent leur « 3 » qu'au début : lus comme des croches, ils durent moitié trop.
 */
function explained(measures: Array<Array<ReadNote | ReadRest>>, time: [number, number]): number {
  const target = barUnits(time);
  let exact = 0;
  let triplets = 0;
  let marked = false;
  for (const m of measures) {
    const sum = naturalUnits(m);
    if (sum === target) {
      exact++;
      marked ||= m.some((s) => s.options[0].tuplet === 1);
    } else if (time[1] === 4 && sum * 2 === target * 3) {
      const eighths = m.filter((s) => s.options[0].log === 3 && s.options[0].tuplet === 0).length;
      if (eighths >= 3 && eighths % 3 === 0) triplets++;
    }
  }
  return measures.length ? (exact + triplets * (marked ? 1 : 0.8)) / measures.length : 0;
}

/** Instants où commence un symbole, en unités depuis le début de la mesure. */
function onsets(m: Array<ReadNote | ReadRest>): Set<number> {
  const starts = new Set<number>();
  let at = 0;
  for (const s of m) {
    starts.add(at);
    at += s.options[0].units;
  }
  return starts;
}

/** Chiffrage le plus plausible quand la page n'en montre pas (suite d'un morceau). */
export function guessTime(all: Array<Array<ReadNote | ReadRest>>): [number, number] {
  const measures = all.filter((m) => m.length > 0);
  let best: [number, number] = [4, 4];
  for (const t of CANDIDATE_TIMES) if (explained(measures, t) > explained(measures, best)) best = t;
  if (best[0] === 3 && best[1] === 4) {
    // Même durée à 3/4 et 6/8 : à 6/8 une note part du milieu de la mesure et aucune du troisième
    // temps, à 3/4 c'est l'inverse. À défaut, les noires pointées disent 6/8.
    let halves = 0;
    let thirds = 0;
    for (const m of measures) {
      if (naturalUnits(m) !== barUnits(best)) continue;
      const starts = onsets(m);
      const half = starts.has(1.5 * QUARTER);
      const third = starts.has(2 * QUARTER);
      if (half && !third) halves++;
      if (third && !half) thirds++;
    }
    if (halves !== thirds) return halves > thirds ? [6, 8] : best;
    let compound = 0;
    let simple = 0;
    for (const m of measures) {
      for (const s of m) {
        const o = s.options[0];
        if (o.log === 2 && o.dots === 1) compound += 2;
        if (o.log === 2 && o.dots === 0) simple += 1;
        if (o.log === 1) simple += 2;
      }
    }
    if (compound > simple * 1.5) return [6, 8];
  }
  return best;
}

/**
 * Chiffrage d'un passage. Celui qui est écrit l'emporte, sauf si presque aucune mesure ne lui
 * obéit alors qu'un autre les explique bien : un 9/8 mal imprimé se lit facilement 3/8.
 */
export function settleTime(all: Array<Array<ReadNote | ReadRest>>, written: [number, number] | null): [number, number] {
  const guess = guessTime(all);
  if (!written) return guess;
  const measures = all.filter((m) => m.length > 0);
  if (measures.length < 4) return written;
  return explained(measures, written) < 0.25 && explained(measures, guess) > 0.5 ? guess : written;
}

const musicOf = (m: RawMeasure) => m.symbols.map((q) => q.s);

/** Rétablit les barres manquantes : une mesure deux fois trop longue en cache deux. */
function restoreBars(m: RawMeasure, target: number): RawMeasure[] {
  const total = naturalUnits(musicOf(m));
  if (m.rest > 0 || total <= target) return [m];
  let sum = 0;
  for (let i = 0; i < m.symbols.length - 1; i++) {
    const s = m.symbols[i].s;
    if (s.p >= 0.5) sum += s.options[0].units;
    const faint = m.faintBars.includes(i + 1);
    if ((sum === target && (faint || total % target === 0)) || (faint && (total - sum) % target === 0)) {
      const left: RawMeasure = {...m, symbols: m.symbols.slice(0, i + 1), closed: true, bar: 'single', faintBars: []};
      const right: RawMeasure = {
        ...m,
        symbols: m.symbols.slice(i + 1),
        time: null,
        faintBars: m.faintBars.filter((f) => f > i + 1).map((f) => f - i - 1),
      };
      return [left, ...restoreBars(right, target)];
    }
  }
  return [m];
}

/**
 * Doute maximal pour faire taire le violon. L'orchestre joue plusieurs mesures de suite, avec une
 * pause nette dans chacune (doute total de 10⁻⁵ ou moins) ; une barre de croches floue prise pour
 * une pause n'en trompe qu'une ou deux (10⁻³ ou plus). Dans le doute, on garde les notes.
 */
const ORCHESTRA_DOUBT = 1e-4;

/**
 * Que faire des notes mises de côté ? Celles de l'orchestre se taisent, celles qui entourent une
 * tache prise pour une pause comptent. Les petites notes d'une cadence aussi ; celles d'un
 * ornement, non.
 */
function settleAside(all: RawMeasure[], from: number, to: number, target: number): RawMeasure[] {
  return all.slice(from, to).map((m, k) => {
    if (m.aside.length === 0) return m;
    const i = from + k;
    const together = [...m.symbols, ...m.aside].sort((a, b) => a.line - b.line || a.s.x - b.s.x);
    const played: RawMeasure = {...m, symbols: together, aside: [], rest: 0, faintBars: []};
    if (m.rest > 0) {
      let doubt = m.restDoubt;
      for (let j = i - 1; j >= 0 && all[j].rest > 0; j--) doubt *= all[j].restDoubt;
      for (let j = i + 1; j < all.length && all[j].rest > 0; j++) doubt *= all[j].restDoubt;
      return doubt < ORCHESTRA_DOUBT ? m : played;
    }
    if (m.symbols.length > 0 && naturalUnits(musicOf(m)) === target) return m;
    const cadenza = m.aside.length >= 4 && m.aside.length > m.symbols.length;
    return cadenza || naturalUnits(musicOf(played)) === target ? played : m;
  });
}

/** Plusieurs mesures d'orchestre à la suite : une seule suffit pour reprendre son souffle. */
const isOrchestra = (m: RawMeasure | undefined) => m !== undefined && m.rest > 0 && m.aside.length > 0;

/**
 * Retire les fausses barres (trait de crayon, tache) : deux mesures trop courtes à la suite qui, à
 * elles deux, en font exactement une.
 */
function dropFalseBars(part: RawMeasure[], target: number, startsPiece: boolean): RawMeasure[] {
  const out: RawMeasure[] = [];
  part.forEach((m, i) => {
    const before = out[out.length - 1];
    if (
      before &&
      i > (startsPiece ? 1 : 0) &&
      before.bar === 'single' &&
      before.rest === 0 &&
      m.rest === 0 &&
      before.symbols.length > 0 &&
      m.symbols.length > 0 &&
      before.symbols[before.symbols.length - 1].line === m.symbols[0].line &&
      naturalUnits(musicOf(before)) + naturalUnits(musicOf(m)) === target
    ) {
      out[out.length - 1] = {...before, symbols: [...before.symbols, ...m.symbols], bar: m.bar, closed: m.closed, faintBars: []};
    } else out.push(m);
  });
  return out;
}

function buildSection(raw: RawSection, lines: ReadStaffLine[], options: AssembleOptions, nextId: () => string): ReadSection {
  const found = raw.time !== null || raw.measures.some((m) => m.time);
  // Chaque changement de chiffrage ouvre un passage ; on vérifie que les mesures lui donnent raison.
  const measures: Array<{m: RawMeasure; time: [number, number]}> = [];
  const timeVotes = new Map<string, number>();
  for (let from = 0; from < raw.measures.length; ) {
    let to = from + 1;
    while (to < raw.measures.length && !raw.measures[to].time) to++;
    const part = raw.measures.slice(from, to);
    const time = options.time ?? settleTime(part.map(musicOf), part[0].time ?? (from === 0 ? raw.time : null));
    timeVotes.set(time.join('/'), (timeVotes.get(time.join('/')) ?? 0) + part.length);
    const settled = settleAside(raw.measures, from, to, barUnits(time));
    for (const m of dropFalseBars(settled, barUnits(time), from === 0)) for (const one of restoreBars(m, barUnits(time))) measures.push({m: one, time});
    from = to;
  }
  // L'app n'a qu'un chiffrage par morceau : celui de la plupart des mesures.
  const [commonTime] = [...timeVotes].sort((a, b) => b[1] - a[1])[0] ?? ['4/4'];
  const mainTime = commonTime.split('/').map(Number) as [number, number];
  const keyVotes = new Map<number, number>();
  for (const {m} of measures) keyVotes.set(m.key, (keyVotes.get(m.key) ?? 0) + m.symbols.length);
  const key = [...keyVotes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;

  const notes: ScoreNote[] = [];
  const places = new Map<string, NotePlace>();
  const checks: MeasureCheck[] = [];
  let shortened = 0;
  let number = 0;
  /** `alters` : altération de chaque degré joué, pour les notes tenues. */
  let previous: {note: ScoreNote; tie: boolean; read: ReadNote; alters: Map<number, number>} | null = null;
  let slurFrom: ScoreNote | null = null;

  for (let mi = 0; mi < measures.length; mi++) {
    const {m, time} = measures[mi];
    const target = barUnits(time);
    if (m.rest > 0) {
      if (isOrchestra(m) && isOrchestra(measures[mi - 1]?.m)) continue;
      number++;
      if (m.rest > 1 || (isOrchestra(m) && isOrchestra(measures[mi + 1]?.m))) shortened++;
      notes.push({id: nextId(), midi: 0, isRest: true, durationBeats: target / QUARTER, measure: number, beatInMeasure: 1, dynamic: 'mf', articulation: 'detache'});
      checks.push({number, beats: target / QUARTER, expected: target / QUARTER, ok: true});
      previous = null;
      continue;
    }
    if (m.symbols.length === 0) continue;
    const fitted: FittedMeasure = fitMeasure(musicOf(m), target, isCompound(time));
    if (fitted.items.length === 0) continue;
    number++;
    // Levée au début, mesure partagée par une double barre ou une reprise : courtes sans être fausses.
    const before = measures[mi - 1]?.m;
    const after = measures[mi + 1]?.m;
    const short = fitted.units < target;
    const upbeat = short && (mi === 0 || mi === measures.length - 1);
    const shared =
      short &&
      ((after && m.bar !== null && m.bar !== 'single' && fitted.units + naturalUnits(musicOf(after)) === target) ||
        (before && before.bar !== null && before.bar !== 'single' && fitted.units + naturalUnits(musicOf(before)) === target));
    checks.push({number, beats: fitted.units / QUARTER, expected: target / QUARTER, ok: fitted.complete || upbeat || Boolean(shared)});

    const written = new Map<number, number>();
    let beat = 1;
    for (const {symbol, duration} of fitted.items) {
      const id = nextId();
      const durationBeats = Math.round((duration.units / QUARTER) * 1e4) / 1e4;
      const base = {id, durationBeats, dotted: duration.dots > 0 || undefined, measure: number, beatInMeasure: Math.round(beat * 1e4) / 1e4, dynamic: 'mf' as const};
      beat += duration.units / QUARTER;
      const line = lines[m.symbols.find((q) => q.s === symbol)!.line];
      if (symbol.kind === 'rest') {
        notes.push({...base, midi: 0, isRest: true, articulation: 'detache'});
        if (line.toPage) places.set(id, {page: line.page, ...line.toPage(symbol.x, 0)});
        previous = null;
        continue;
      }
      // Note tenue par-dessus la barre : elle garde l'altération de la note d'avant.
      const held = previous?.tie ? previous : null;
      const tied: ScoreNote | null =
        held && held.read.step === symbol.step && symbol.written === null ? held.note : null;
      const pitchAt = (step: number, sign: number | null): ChordNote => {
        const d = MIDDLE + step;
        const degree = ((d % 7) + 7) % 7;
        let alter = written.get(d) ?? keyAlteration(m.key, degree);
        if (sign !== null) {
          alter = sign;
          written.set(d, alter);
        } else if (held?.alters.has(step)) {
          alter = held.alters.get(step)!;
        }
        alters.set(step, alter);
        const natural = (Math.floor(d / 7) + 1) * 12 + C_MAJOR[degree];
        return {midi: natural + alter, accidental: alter > 0 ? 'sharp' : alter < 0 ? 'flat' : undefined};
      };
      const alters = new Map<number, number>();
      const {midi, accidental} = pitchAt(symbol.step, symbol.written);
      if (midi < 55 || midi > 105) continue;
      const chord = symbol.chordSteps
        .map((step, i) => pitchAt(step, symbol.chordWritten[i]))
        .filter((v) => v.midi >= 55 && v.midi < midi)
        .slice(0, 3);
      const note: ScoreNote = {
        ...base,
        midi,
        accidental,
        ...(chord.length > 0 ? {chord} : {}),
        articulation: symbol.staccato ? 'staccato' : symbol.accent ? 'martele' : 'detache',
        finger: symbol.finger === null ? undefined : String(symbol.finger),
        bowing: symbol.bow ?? undefined,
      };
      // Liaisons : une seule à la fois ; une tenue est une liaison entre deux mêmes notes.
      if (tied && previous) {
        if (slurFrom && slurFrom !== previous.note) {
          // La liaison en cours s'arrête à la note tenue et reprend après elle.
          if (previous.note !== slurFrom) previous.note.slurEnd = true;
          slurFrom = null;
        }
        previous.note.slurStart = true;
        note.slurEnd = true;
        slurFrom = null;
        if (symbol.slurStart) {
          note.slurStart = true;
          slurFrom = note;
        }
      } else {
        if (symbol.slurEnd && slurFrom) {
          note.slurEnd = true;
          slurFrom = null;
        }
        if (symbol.slurStart) {
          if (slurFrom && previous && previous.note !== slurFrom) previous.note.slurEnd = true;
          else if (slurFrom) slurFrom.slurStart = undefined;
          note.slurStart = true;
          slurFrom = note;
        }
      }
      if (note.articulation === 'detache' && (slurFrom || note.slurEnd)) note.articulation = 'legato';
      notes.push(note);
      if (line.toPage) places.set(id, {page: line.page, ...line.toPage(symbol.x, symbol.step)});
      previous = {note, tie: symbol.tie, read: symbol, alters};
    }
  }
  if (slurFrom) (slurFrom as ScoreNote).slurStart = undefined;
  const lastBar = raw.measures[raw.measures.length - 1]?.bar;
  const ended = lastBar === 'final' || lastBar === 'double' || lastBar === 'repeatEnd';
  const firstLine = raw.measures.length ? lines[raw.measures[0].line] : lines[0];
  const read = raw.measures.flatMap(musicOf);
  const unreliable = read.filter((q) => q.p < SURE).length > read.length * TOO_MANY_DOUBTS;
  return {notes, places, unreliable, measures: checks, sharpsOrFlats: key, minor: ended && endsInMinor(notes, key), time: mainTime, timeFound: found || Boolean(options.time), firstPage: firstLine?.page ?? 1, shortenedRests: shortened};
}

/** Un morceau finit presque toujours sur sa tonique : La à la fin sans rien à la clé, c'est La mineur. */
function endsInMinor(notes: ScoreNote[], key: number): boolean {
  const last = [...notes].reverse().find((n) => !n.isRest);
  if (!last) return false;
  const major = (((key * 7) % 12) + 12) % 12;
  return last.midi % 12 === (major + 9) % 12;
}
