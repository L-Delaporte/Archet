/**
 * Répertoire progressif : des airs libres de droits, classés selon les niveaux du parcours
 * technique (0 à 7). Chaque air n'utilise que ce que le niveau correspondant a fait travailler.
 *
 * Les mélodies sont écrites en notation compacte : « D4/q » = Ré 4 noire, « F#5/e » = Fa# 5
 * croche, « r/q » = soupir. Durées : w ronde, h blanche, q noire, e croche, s double croche,
 * t triple croche, suivies d'un point pour une valeur pointée (« h. »). Les « | » marquent les
 * barres de mesure et sont vérifiés.
 *
 * On peut préciser : « (D4/q E4/q) » une liaison (deux fois la même note liée = une note tenue),
 * « A4/q:4 » un doigté, « A4/e* » une note piquée, « @3 » un changement de position avant la note
 * suivante, « !p » « !f » « !cresc »… une nuance valable jusqu'à la suivante.
 */
import type {ArticulationType, DynamicMarking, ScoreNote, ScorePiece} from '../types';

const STEP: Record<string, number> = {C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11};
const DUR: Record<string, number> = {w: 4, h: 2, q: 1, e: 0.5, s: 0.25, t: 0.125};
const OPEN_STRINGS = [55, 62, 69, 76];

const DYNAMICS: DynamicMarking[] = ['p', 'mf', 'f', 'cresc', 'decresc'];

export function noteToMidi(name: string): number {
  const m = /^([A-G])(#|b)?(\d)$/.exec(name);
  if (!m) throw new Error(`Note inconnue : ${name}`);
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return 12 * (Number(m[3]) + 1) + STEP[m[1]] + acc;
}

/** Doigté en 1re position : corde à vide quand c'est possible, sinon 1 à 4. */
export function firstPositionFinger(midi: number): string | undefined {
  if (OPEN_STRINGS.includes(midi)) return '0';
  const open = [...OPEN_STRINGS].reverse().find((o) => midi > o && midi - o <= 7);
  if (open === undefined) return undefined;
  const semis = midi - open;
  return String(semis <= 2 ? 1 : semis <= 4 ? 2 : semis <= 6 ? 3 : 4);
}

export interface MelodyOptions {
  timeSignature: [number, number];
  /** Doigtés : « first » = 1re position calculée, ou une position fixe sans doigté. */
  fingering?: 'first' | 'none';
  position?: string;
  dynamic?: DynamicMarking;
  articulation?: ArticulationType;
  /** Nuance par mesure (sinon `dynamic`). */
  dynamicsByMeasure?: Record<number, DynamicMarking>;
  /** Notes longues (≥ 2 temps) à vibrer. */
  vibratoOnLong?: boolean;
}

export function melody(prefix: string, text: string, opts: MelodyOptions): ScoreNote[] {
  const beatsPerMeasure = opts.timeSignature[0] * (4 / opts.timeSignature[1]);
  const notes: ScoreNote[] = [];
  let position = 0; // temps écoulés depuis le début
  let measureStart = 0;
  let inSlur = false;
  let dynamicNow: DynamicMarking | undefined;
  let newPosition: string | undefined;
  const tokens = text.trim().split(/\s+/);
  tokens.forEach((tok) => {
    if (tok === '|') {
      if (Math.abs(position - measureStart - beatsPerMeasure) > 1e-6) {
        throw new Error(`${prefix} : mesure incomplète avant la barre n° ${Math.round(measureStart / beatsPerMeasure) + 1}`);
      }
      measureStart = position;
      return;
    }
    if (tok.startsWith('!')) {
      const d = tok.slice(1);
      if (!DYNAMICS.includes(d as DynamicMarking)) throw new Error(`${prefix} : nuance inconnue ${tok}`);
      dynamicNow = d as DynamicMarking;
      return;
    }
    if (tok.startsWith('@')) {
      newPosition = tok === '@1' ? '1ère' : `${tok.slice(1)}ème`;
      return;
    }
    const parsed = /^(\()?([A-Gr][#b]?\d?)\/([a-z]\.?)(?::([0-4]))?(\*)?(\))?$/.exec(tok);
    if (!parsed) throw new Error(`${prefix} : note illisible ${tok}`);
    const [, opens, name, durTok, finger, short, closes] = parsed;
    if ((opens && inSlur) || (closes && !inSlur)) throw new Error(`${prefix} : liaison mal fermée ${tok}`);
    if (opens) inSlur = true;
    const dotted = durTok.endsWith('.');
    const base = DUR[durTok.replace('.', '')];
    if (base === undefined) throw new Error(`${prefix} : durée inconnue ${tok}`);
    const dur = dotted ? base * 1.5 : base;
    const measure = Math.floor(position / beatsPerMeasure + 1e-9) + 1;
    const beat = position - (measure - 1) * beatsPerMeasure + 1;
    const isRest = name === 'r';
    const midi = isRest ? 0 : noteToMidi(name);
    const n: ScoreNote = {
      id: `${prefix}-n${notes.length + 1}`,
      midi,
      durationBeats: dur,
      measure,
      beatInMeasure: Number(beat.toFixed(3)),
      dynamic: dynamicNow ?? opts.dynamicsByMeasure?.[measure] ?? opts.dynamic ?? 'mf',
      articulation: short ? 'staccato' : inSlur ? 'legato' : (opts.articulation ?? 'detache'),
    };
    if (/[#b]/.test(name)) n.accidental = name.includes('b') ? 'flat' : 'sharp';
    if (opens) n.slurStart = true;
    if (closes) {
      n.slurEnd = true;
      inSlur = false;
    }
    if (isRest) n.isRest = true;
    if (dotted) n.dotted = true;
    if (!isRest && opts.fingering !== 'none') n.finger = firstPositionFinger(midi);
    if (finger) n.finger = finger;
    if (!isRest && opts.position) n.position = opts.position;
    if (!isRest && newPosition) {
      n.position = newPosition;
      if (notes.length > 0) n.shiftCue = true;
      newPosition = undefined;
    }
    if (!isRest && opts.vibratoOnLong && dur >= 2) n.vibratoTarget = true;
    notes.push(n);
    position += dur;
  });
  if (Math.abs(position - measureStart - beatsPerMeasure) > 1e-6) {
    throw new Error(`${prefix} : dernière mesure incomplète`);
  }
  if (inSlur) throw new Error(`${prefix} : liaison jamais fermée`);
  return notes;
}

type PieceBase = Omit<ScorePiece, 'notes' | 'source' | 'pillar' | 'composer'> & {composer?: string};

function piece(base: PieceBase, notes: ScoreNote[]): ScorePiece {
  return {composer: 'Air traditionnel', ...base, pillar: 'repertoire', source: 'repertoire', notes};
}

/**
 * Tous ces airs sont dans le domaine public. Les mélodies populaires ont été relevées sur les
 * partitions de Wikipédia (souvent transposées pour le violon), les œuvres de Rieding, Vivaldi,
 * Bach et Paganini sur les éditions du projet Mutopia. Ornements et doubles cordes sont omis.
 */
export const REPERTOIRE_PATH: ScorePiece[] = [
  piece(
    {
      id: 'rep-n0-promenade',
      title: 'Promenade sur les cordes à vide',
      composer: 'L’Archet',
      level: 'debutant',
      pathLevel: 0,
      keySignature: 'Ré majeur',
      sharpsOrFlats: 2,
      timeSignature: [4, 4],
      targetBpm: 72,
      droneMidi: 62,
      pedagogicalGoal:
        'Un premier air sans doigts : passer d’une corde à l’autre en gardant un son plein et régulier.',
    },
    melody(
      'rn0',
      'D4/h D4/h | A4/h A4/h | E5/q E5/q A4/h | D4/w | G3/h D4/h | A4/q A4/q D4/h | A4/q E5/q A4/q D4/q | D4/w',
      {timeSignature: [4, 4]},
    ),
  ),
  piece(
    {
      id: 'rep-n0-petit-train',
      title: 'Le petit train',
      composer: 'L’Archet',
      level: 'debutant',
      pathLevel: 0,
      keySignature: 'Ré majeur',
      sharpsOrFlats: 2,
      timeSignature: [4, 4],
      targetBpm: 72,
      droneMidi: 62,
      pedagogicalGoal: 'Un rythme de train sur les cordes à vide : « ta ta ti-ti ta », régulier comme une locomotive.',
    },
    melody(
      'r-n0-petit-train',
      'D4/q D4/q D4/e D4/e D4/q | A4/q A4/q A4/e A4/e A4/q | E5/q E5/q A4/e A4/e A4/q | D4/h D4/h | G3/q G3/q G3/e G3/e G3/q | D4/q D4/q D4/e D4/e D4/q | A4/e A4/e E5/q A4/e A4/e A4/q | D4/w',
      {timeSignature: [4, 4]},
    ),
  ),
  piece(
    {
      id: 'rep-n0-valse',
      title: 'Valse des quatre cordes',
      composer: 'L’Archet',
      level: 'debutant',
      pathLevel: 0,
      keySignature: 'Ré majeur',
      sharpsOrFlats: 2,
      timeSignature: [3, 4],
      targetBpm: 84,
      droneMidi: 62,
      pedagogicalGoal: 'Un, deux, trois : le bras balance d’une corde à l’autre, et le premier temps respire.',
    },
    melody(
      'r-n0-valse',
      'D4/h D4/q | A4/h A4/q | E5/h A4/q | D4/h. | G3/h D4/q | A4/h E5/q | A4/q D4/q A4/q | D4/h.',
      {timeSignature: [3, 4]},
    ),
  ),
  piece(
    {
      id: 'rep-n1-clair-lune',
      title: 'Au clair de la lune',
      level: 'debutant',
      pathLevel: 1,
      keySignature: 'Ré majeur',
      sharpsOrFlats: 2,
      timeSignature: [4, 4],
      targetBpm: 80,
      droneMidi: 62,
      pedagogicalGoal: 'Placer les doigts 1 et 2 sur la corde de Ré, en écoutant chaque note revenir juste.',
    },
    melody(
      'rn1a',
      'D4/q D4/q D4/q E4/q | F#4/h E4/h | D4/q F#4/q E4/q E4/q | D4/w | D4/q D4/q D4/q E4/q | F#4/h E4/h | D4/q F#4/q E4/q E4/q | D4/w',
      {timeSignature: [4, 4]},
    ),
  ),
  piece(
    {
      id: 'rep-n1-frere-jacques',
      title: 'Frère Jacques',
      level: 'debutant',
      pathLevel: 1,
      keySignature: 'Ré majeur',
      sharpsOrFlats: 2,
      timeSignature: [4, 4],
      targetBpm: 88,
      droneMidi: 62,
      pedagogicalGoal: 'Enchaîner les doigts 1, 2 et 3 et passer sur la corde de La sans casser le son.',
    },
    melody(
      'rn1b',
      'D4/q E4/q F#4/q D4/q | D4/q E4/q F#4/q D4/q | F#4/q G4/q A4/h | F#4/q G4/q A4/h | A4/e B4/e A4/e G4/e F#4/q D4/q | A4/e B4/e A4/e G4/e F#4/q D4/q | D4/q A3/q D4/h | D4/q A3/q D4/h',
      {timeSignature: [4, 4]},
    ),
  ),
  piece(
    {
      id: 'rep-n1-ah-vous-dirai-je',
      title: 'Ah ! vous dirai-je, maman',
      level: 'debutant',
      pathLevel: 1,
      keySignature: 'La majeur',
      sharpsOrFlats: 3,
      timeSignature: [4, 4],
      targetBpm: 88,
      droneMidi: 69,
      pedagogicalGoal: 'Sur les cordes de La et de Mi : doigts bien placés et deux notes égales par archet.',
    },
    melody(
      'rn1c',
      'A4/q A4/q E5/q E5/q | F#5/q F#5/q E5/h | D5/q D5/q C#5/q C#5/q | B4/q B4/q A4/h | E5/q E5/q D5/q D5/q | C#5/q C#5/q B4/h | E5/q E5/q D5/q D5/q | C#5/q C#5/q B4/h',
      {timeSignature: [4, 4]},
    ),
  ),
  piece(
    {
      id: 'rep-n1-avignon',
      title: 'Sur le pont d’Avignon',
      level: 'debutant',
      pathLevel: 1,
      keySignature: 'Ré majeur',
      sharpsOrFlats: 2,
      timeSignature: [2, 4],
      targetBpm: 72,
      droneMidi: 62,
      pedagogicalGoal: 'Croches et noires bien nettes, et le Do# de la corde de Sol, 3ème doigt haut.',
    },
    melody(
      'r-n1-avignon',
      'r/q D4/e D4/e | D4/q E4/e E4/e | E4/q F#4/e G4/e | A4/e D4/e C#4/e D4/e | E4/e A3/e D4/e D4/e | D4/q E4/e E4/e | E4/q F#4/e G4/e | A4/e D4/e E4/e C#4/e | D4/q r/q',
      {timeSignature: [2, 4]},
    ),
  ),
  piece(
    {
      id: 'rep-n1-saints',
      title: 'When the Saints Go Marching In',
      composer: 'Negro spiritual',
      level: 'debutant',
      pathLevel: 1,
      keySignature: 'Ré majeur',
      sharpsOrFlats: 2,
      timeSignature: [2, 4],
      targetBpm: 80,
      droneMidi: 62,
      pedagogicalGoal: 'Partir après un silence : comptez « un », puis entrez, léger, sur la croche.',
    },
    melody(
      'r-n1-saints',
      'r/e D4/e F#4/e G4/e | A4/h | r/e D4/e F#4/e G4/e | A4/h | r/e D4/e F#4/e G4/e | A4/q F#4/q | D4/q F#4/q | E4/h | r/e F#4/e F#4/e E4/e | D4/h | F#4/q A4/q | A4/e G4/q. | r/q F#4/e G4/e | A4/q F#4/q | D4/q E4/q | D4/h',
      {timeSignature: [2, 4]},
    ),
  ),
  piece(
    {
      id: 'rep-n2-ode-joie',
      title: 'Ode à la joie',
      composer: 'Ludwig van Beethoven',
      level: 'debutant',
      pathLevel: 2,
      keySignature: 'Sol majeur',
      sharpsOrFlats: 1,
      timeSignature: [4, 4],
      targetBpm: 88,
      droneMidi: 55,
      pedagogicalGoal: 'Le 2e doigt « bas » (Do) sur la corde de La, collé au 3e doigt : écoutez le demi-ton.',
    },
    melody(
      'rn2a',
      'B4/q B4/q C5/q D5/q | D5/q C5/q B4/q A4/q | G4/q G4/q A4/q B4/q | B4/q. A4/e A4/h | B4/q B4/q C5/q D5/q | D5/q C5/q B4/q A4/q | G4/q G4/q A4/q B4/q | A4/q. G4/e G4/h',
      {timeSignature: [4, 4]},
    ),
  ),
  piece(
    {
      id: 'rep-n2-jingle-bells',
      title: 'Jingle Bells',
      composer: 'James Lord Pierpont',
      level: 'debutant',
      pathLevel: 2,
      keySignature: 'Sol majeur',
      sharpsOrFlats: 1,
      timeSignature: [4, 4],
      targetBpm: 100,
      droneMidi: 55,
      pedagogicalGoal: 'Notes répétées bien égales, et le passage Si–Ré–Sol–La entre les cordes.',
    },
    melody(
      'rn2b',
      'B4/q B4/q B4/h | B4/q B4/q B4/h | B4/q D5/q G4/q. A4/e | B4/w | C5/q C5/q C5/q. C5/e | C5/q B4/q B4/q B4/e B4/e | B4/q A4/q A4/q B4/q | A4/h D5/h',
      {timeSignature: [4, 4]},
    ),
  ),
  piece(
    {
      id: 'rep-n2-divin-enfant',
      title: 'Il est né, le divin enfant',
      level: 'debutant',
      pathLevel: 2,
      keySignature: 'Sol majeur',
      sharpsOrFlats: 1,
      timeSignature: [4, 4],
      targetBpm: 92,
      droneMidi: 55,
      pedagogicalGoal: 'Un air dansant sur trois cordes : Do bas au 2ème doigt, et des croches légères.',
    },
    melody(
      'r-n2-divin-enfant',
      'D4/q G4/q G4/q B4/e G4/e | D4/q G4/q G4/h | G4/q G4/e A4/e B4/q C5/e B4/e | A4/q G4/q A4/q A4/q | D4/q G4/q G4/q B4/e G4/e | D4/q G4/q G4/h | G4/q A4/q B4/q C5/e B4/e | A4/q D5/q G4/h | B4/q C5/q D5/q C5/e B4/e | C5/q E5/q D5/h | B4/q C5/q D5/q E5/e D5/e | C5/q B4/q B4/q A4/q | B4/q C5/q D5/q C5/e B4/e | C5/q E5/q D5/h | B4/q C5/q D5/q E5/e D5/e | C5/q B4/q A4/h',
      {timeSignature: [4, 4]},
    ),
  ),
  piece(
    {
      id: 'rep-n2-auld-lang-syne',
      title: 'Ce n’est qu’un au revoir (Auld Lang Syne)',
      composer: 'Air écossais',
      level: 'debutant',
      pathLevel: 2,
      keySignature: 'Sol majeur',
      sharpsOrFlats: 1,
      timeSignature: [4, 4],
      targetBpm: 80,
      droneMidi: 55,
      pedagogicalGoal: 'Noire pointée et croche tout du long : tenez la longue jusqu’au bout, la courte reste légère.',
    },
    melody(
      'r-n2-auld-lang-syne',
      'r/h. D4/q | G4/q. G4/e G4/q B4/q | A4/q. G4/e A4/q B4/q | G4/q. G4/e B4/q D5/q | E5/h. E5/q | D5/q. B4/e B4/q G4/q | A4/q. G4/e A4/q B4/q | G4/q. E4/e E4/q D4/q | G4/h. E5/q | D5/q. B4/e B4/q G4/q | A4/q. G4/e A4/q E5/q | D5/q. B4/e B4/q D5/q | E5/h. E5/q | D5/q. B4/e B4/q G4/q | A4/q. G4/e A4/q B4/q | G4/q. E4/e E4/q D4/q | G4/h. r/q',
      {timeSignature: [4, 4]},
    ),
  ),
  piece(
    {
      id: 'rep-n2-amazing-grace',
      title: 'Amazing Grace',
      composer: 'Hymne américain',
      level: 'debutant',
      pathLevel: 2,
      keySignature: 'Sol majeur',
      sharpsOrFlats: 1,
      timeSignature: [3, 4],
      targetBpm: 69,
      droneMidi: 55,
      pedagogicalGoal: 'Un chant à trois temps : liez les croches par deux et laissez chanter les blanches.',
    },
    melody(
      'r-n2-amazing-grace',
      'r/h D4/q | G4/h (B4/e G4/e) | B4/h A4/q | G4/h E4/q | D4/h D4/q | G4/h (B4/e G4/e) | B4/h A4/q | D5/h B4/q | (D5/q. B4/e) (D5/e B4/e) | G4/h D4/q | (E4/q. G4/e) (G4/e E4/e) | D4/h D4/q | G4/h (B4/e G4/e) | B4/h A4/q | G4/h.',
      {timeSignature: [3, 4]},
    ),
  ),
  piece(
    {
      id: 'rep-n3-canon',
      title: 'Canon (thème)',
      composer: 'Johann Pachelbel',
      level: 'debutant',
      pathLevel: 3,
      keySignature: 'Ré majeur',
      sharpsOrFlats: 2,
      timeSignature: [4, 4],
      targetBpm: 72,
      droneMidi: 62,
      pedagogicalGoal:
        'De longues notes tenues : archet régulier du talon à la pointe, et un piano au milieu.',
    },
    melody(
      'rn3a',
      'F#5/h E5/h | D5/h C#5/h | B4/h A4/h | B4/h C#5/h | D5/h C#5/h | B4/h A4/h | G4/h F#4/h | G4/h E4/h',
      {timeSignature: [4, 4], articulation: 'legato', dynamicsByMeasure: {1: 'mf', 2: 'mf', 3: 'p', 4: 'p', 5: 'mf', 6: 'mf', 7: 'f', 8: 'f'}},
    ),
  ),
  piece(
    {
      id: 'rep-n3-menuet-sol',
      title: 'Menuet en Sol (début)',
      composer: 'Christian Petzold (longtemps attribué à J.-S. Bach)',
      level: 'debutant',
      pathLevel: 3,
      keySignature: 'Sol majeur',
      sharpsOrFlats: 1,
      timeSignature: [3, 4],
      targetBpm: 88,
      droneMidi: 55,
      pedagogicalGoal:
        'Un vrai menuet à trois temps : croches égales sur les cordes de La et de Mi, et un premier temps bien posé.',
    },
    melody(
      'rn3b',
      'D5/q G4/e A4/e B4/e C5/e | D5/q G4/q G4/q | E5/q C5/e D5/e E5/e F#5/e | G5/q G4/q G4/q | C5/q D5/e C5/e B4/e A4/e | B4/q C5/e B4/e A4/e G4/e | F#4/q G4/e A4/e B4/e G4/e | A4/h.',
      {timeSignature: [3, 4]},
    ),
  ),
  piece(
    {
      id: 'rep-n3-douce-nuit',
      title: 'Douce nuit',
      composer: 'Franz Xaver Gruber',
      level: 'debutant',
      pathLevel: 3,
      keySignature: 'Ré majeur',
      sharpsOrFlats: 2,
      timeSignature: [6, 8],
      targetBpm: 60,
      droneMidi: 62,
      pedagogicalGoal: 'Un balancement à 6/8, en croches pointées : comptez deux grands temps par mesure, son doux.',
    },
    melody(
      'r-n3-douce-nuit',
      '(A4/e. B4/s) A4/e F#4/q r/e | (A4/e. B4/s) A4/e F#4/q r/e | E5/q E5/e C#5/q. | D5/q D5/e A4/q. | B4/q B4/e (D5/e. C#5/s) B4/e | (A4/e. B4/s) A4/e F#4/q r/e | B4/q B4/e (D5/e. C#5/s) B4/e | (A4/e. B4/s) A4/e F#4/q r/e | E5/q E5/e (G5/e. E5/s) C#5/e | (D5/q. F#5/q) r/e | (D5/e. A4/s) F#4/e (A4/e. G4/s) E4/e | (D4/q. D4/q) r/e',
      {timeSignature: [6, 8], dynamic: 'p'},
    ),
  ),
  piece(
    {
      id: 'rep-n3-haendel',
      title: 'Chœur de Judas Maccabée',
      composer: 'Georg Friedrich Haendel',
      level: 'debutant',
      pathLevel: 3,
      keySignature: 'Sol majeur',
      sharpsOrFlats: 1,
      timeSignature: [4, 4],
      targetBpm: 88,
      droneMidi: 55,
      pedagogicalGoal: 'Un air de victoire : blanches larges, croches liées par quatre, et une partie centrale plus douce.',
    },
    melody(
      'r-n3-haendel',
      '!f D5/h (B4/q. C5/e) | D5/h G4/h | (A4/e B4/e C5/e D5/e) C5/q B4/q | A4/w | (D5/e C5/e D5/e E5/e) D5/q D5/q | G5/h D5/h | (C5/q B4/q) A4/q A4/q | G4/w | !p (B4/e A4/e B4/e C5/e) B4/q B4/q | A4/h G4/h | (C5/q B4/q) A4/q G4/q | F#4/w | (G4/e F#4/e G4/e A4/e) G4/q G4/q | E5/h C#5/h | (D5/q E5/e D5/e) C#5/q. D5/e | D5/w',
      {timeSignature: [4, 4]},
    ),
  ),
  piece(
    {
      id: 'rep-n3-berceuse-brahms',
      title: 'Berceuse',
      composer: 'Johannes Brahms, op. 49 n° 4',
      level: 'debutant',
      pathLevel: 3,
      keySignature: 'Ré majeur',
      sharpsOrFlats: 2,
      timeSignature: [3, 4],
      targetBpm: 72,
      droneMidi: 62,
      pedagogicalGoal: 'Un chant tendre à trois temps : peu d’archet, notes répétées sans accent.',
    },
    melody(
      'r-n3-berceuse-brahms',
      'r/h F#4/e F#4/e | A4/q. F#4/e F#4/q | A4/q r/q (F#4/e A4/e) | D5/q C#5/q. B4/e | (B4/q A4/q) (E4/e F#4/e) | G4/q E4/q (E4/e F#4/e) | G4/q r/q (E4/e G4/e) | (C#5/e B4/e) A4/q C#5/q | D5/q r/q D4/e D4/e | D5/h B4/e G4/e | A4/h F#4/e D4/e | G4/q A4/q B4/q | A4/h D4/e D4/e | D5/h B4/e G4/e | A4/h F#4/e D4/e | G4/q F#4/q E4/q | D4/h r/q',
      {timeSignature: [3, 4], dynamic: 'p'},
    ),
  ),
  piece(
    {
      id: 'rep-n3-drunken-sailor',
      title: 'Drunken Sailor',
      composer: 'Chant de marins',
      level: 'debutant',
      pathLevel: 3,
      keySignature: 'Ré dorien',
      sharpsOrFlats: 0,
      timeSignature: [2, 4],
      targetBpm: 80,
      droneMidi: 62,
      pedagogicalGoal: 'Croches et doubles croches au milieu de l’archet, avec l’entrain d’un chant de marins.',
    },
    melody(
      'r-n3-drunken-sailor',
      'A4/e A4/s A4/s A4/e A4/s A4/s | A4/e D4/e F4/e A4/e | G4/e G4/s G4/s G4/e G4/s G4/s | G4/e C4/e E4/e G4/e | A4/e A4/s A4/s A4/e A4/s A4/s | A4/e B4/e C5/e D5/e | C5/e A4/e G4/e E4/e | D4/q D4/q | !f A4/q A4/e. A4/s | A4/e D4/e F4/e A4/e | G4/q G4/e. G4/s | G4/e C4/e E4/e G4/e | A4/q A4/e. A4/s | A4/e B4/e C5/e D5/e | C5/e A4/e G4/e E4/e | D4/q D4/q',
      {timeSignature: [2, 4]},
    ),
  ),
  piece(
    {
      id: 'rep-n4-ah-vous-dirai-je-3e',
      title: 'Ah ! vous dirai-je, maman — en 3e position',
      level: 'intermediaire',
      pathLevel: 4,
      keySignature: 'Ré majeur',
      sharpsOrFlats: 2,
      timeSignature: [4, 4],
      targetBpm: 84,
      droneMidi: 62,
      pedagogicalGoal:
        'Tout l’air sur la corde de La en 3e position (1er doigt sur Ré) : la main ne bouge pas.',
    },
    melody(
      'rn4a',
      'D5/q D5/q A5/q A5/q | B5/q B5/q A5/h | G5/q G5/q F#5/q F#5/q | E5/q E5/q D5/h | A5/q A5/q G5/q G5/q | F#5/q F#5/q E5/h | A5/q A5/q G5/q G5/q | F#5/q F#5/q E5/h',
      {timeSignature: [4, 4], fingering: 'none', position: '3ème'},
    ),
  ),
  piece(
    {
      id: 'rep-n4-greensleeves',
      title: 'Greensleeves',
      composer: 'Air anglais du XVIe siècle',
      level: 'intermediaire',
      pathLevel: 4,
      keySignature: 'La mineur',
      sharpsOrFlats: 0,
      // Écrit à 3/4, comme dans beaucoup d'éditions : le tempo de l'app se compte en noires.
      timeSignature: [3, 4],
      targetBpm: 84,
      droneMidi: 57,
      pedagogicalGoal:
        'Un air en mineur : Sol# et Fa# hauts près de La, Fa naturel bas, et le balancement long-court à trois temps.',
    },
    melody(
      'rn4b',
      'r/h r/e A4/e | C5/q D5/e E5/e. F5/s E5/e | D5/q B4/e G4/e. A4/s B4/e | C5/q A4/e A4/e. G#4/s A4/e | B4/q G#4/e E4/q A4/e | C5/q D5/e E5/e. F5/s E5/e | D5/q B4/e G4/e. A4/s B4/e | C5/e. B4/s A4/e G#4/e. F#4/s G#4/e | A4/h.',
      {timeSignature: [3, 4], articulation: 'legato'},
    ),
  ),
  piece(
    {
      id: 'rep-n4-rieding',
      title: 'Concerto en Si mineur, op. 35 (1er mouvement, thème)',
      composer: 'Oskar Rieding',
      level: 'intermediaire',
      pathLevel: 4,
      keySignature: 'Si mineur',
      sharpsOrFlats: 2,
      timeSignature: [4, 4],
      targetBpm: 96,
      droneMidi: 59,
      pedagogicalGoal: 'Le premier concerto de beaucoup de violonistes, tout en 1ère position : grandes liaisons et son généreux.',
    },
    melody(
      'r-n4-rieding',
      '!mf (F#5/q B5/q) (F#5/q E5/q:0) | (D5/q C#5/q) (B4/q F#4/q) | (G4/q F#4/e G4/e) (B4/q A4/e:0 G4/e) | (F#4/q. D4/e:0) B3/h | (A#3/q. B3/e) (C#4/e A#3/e B3/e C#4/e) | (D4/q:0 F#4/q) (B4/q D5/q) | !f (C#5/q. B4/e) (A5/q. G5/e) | (F#5/q. G5/e) F#5/h | !mf (F#5/q B5/q) (F#5/q E5/q:0) | (D5/q C#5/q) (B4/q F#4/q) | (G4/q F#4/e G4/e) (B4/q A4/e:0 G4/e) | (F#4/q. D4/e:0) B3/h | (A#3/q. B3/e) (C#4/e A#3/e B3/e C#4/e) | (D4/q F#4/q) (G4/q B4/q) | !f (F#4/e G4/e F#4/e D5/e) D5/q. C#5/e | B4/h r/h',
      {timeSignature: [4, 4]},
    ),
  ),
  piece(
    {
      id: 'rep-n5-largo',
      title: 'Largo de la Symphonie du Nouveau Monde',
      composer: 'Antonín Dvořák',
      level: 'intermediaire',
      pathLevel: 5,
      keySignature: 'Sol majeur',
      sharpsOrFlats: 1,
      timeSignature: [4, 4],
      targetBpm: 60,
      droneMidi: 55,
      pedagogicalGoal: 'Un chant lent : vibrato sur les notes longues et archet très lié.',
    },
    melody(
      'rn5a',
      'B4/q. D5/e D5/h | B4/q. A4/e G4/h | A4/q B4/q D5/q B4/q | A4/w | B4/q. D5/e D5/h | B4/q. A4/e G4/h | A4/q B4/q A4/q. G4/e | G4/w',
      {timeSignature: [4, 4], articulation: 'legato', dynamic: 'p', vibratoOnLong: true},
    ),
  ),
  piece(
    {
      id: 'rep-n5-londonderry',
      title: 'Londonderry Air',
      composer: 'Air irlandais',
      level: 'intermediaire',
      pathLevel: 5,
      keySignature: 'Ré majeur',
      sharpsOrFlats: 2,
      timeSignature: [4, 4],
      targetBpm: 66,
      droneMidi: 62,
      pedagogicalGoal: 'Une longue mélodie qui monte jusqu’à son sommet, mesure 14 : gardez de l’archet et du vibrato pour lui.',
    },
    melody(
      'r-n5-londonderry',
      '!p r/h r/e C#4/e D4/e E4/e | F#4/q. E4/e (F#4/e B4/e) (A4/e F#4/e) | (E4/e D4/e) B3/q r/e D4/e (F#4/e G4/e) | A4/q. B4/e (A4/e F#4/e D4/e F#4/e) | E4/h r/e C#4/e (D4/e E4/e) | F#4/q. E4/e (F#4/e B4/e) (A4/e F#4/e) | (E4/e D4/e B3/e A#3/e) (B3/e C#4/e D4/e E4/e) | F#4/q. G4/e (F#4/e E4/e D4/e E4/e) | D4/h !mf r/e A4/e (B4/e C#5/e) | D5/q. C#5/e (C#5/e B4/e A4/e F#4/e) | (A4/e F#4/e) D4/q r/e A4/e (B4/e C#5/e) | D5/q. C#5/e (C#5/e B4/e A4/e F#4/e) | E4/h r/e A4/e A4/e A4/e | !f F#5/q. E5/e (E5/e D5/e) (B4/e D5/e) | (A4/e F#4/e) D4/q !p r/e C#4/e (D4/e E4/e) | (F#4/e B4/e) (A4/e F#4/e) (E4/e D4/e) (B3/e C#4/e) | D4/h. r/q',
      {timeSignature: [4, 4], vibratoOnLong: true},
    ),
  ),
  piece(
    {
      id: 'rep-n5-vivaldi-la-mineur',
      title: 'Concerto en La mineur RV 356 (1er mouvement, début)',
      composer: 'Antonio Vivaldi, op. 3 n° 6',
      level: 'intermediaire',
      pathLevel: 5,
      keySignature: 'La mineur',
      sharpsOrFlats: 0,
      timeSignature: [4, 4],
      targetBpm: 88,
      droneMidi: 57,
      pedagogicalGoal: 'Croches vigoureuses et bien arrêtées, doubles croches égales : l’énergie vient de la régularité. Les passages aigus se jouent en 3ème position.',
    },
    melody(
      'r-n5-vivaldi-la-mineur',
      'r/h. r/e E5/e | A5/e A5/e A5/e A5/e A5/e C6/s B5/s A5/e C6/s B5/s | A5/e C6/s B5/s A5/e G5/s F5/s E5/e D5/s C5/s B4/e E5/e | C5/e A4/e A4/e A5/e A5/e A5/e A5/e A5/e | A5/s G5/s F5/s E5/s F5/e D5/e G5/e G5/e G5/e G5/e | G5/s F5/s E5/s D5/s E5/e C5/e F5/e F5/e F5/e F5/e | F5/s E5/s D5/s C5/s D5/e B4/e E5/e E5/e E5/e E5/e | E5/s D5/s C5/s B4/s C5/e A4/e r/s A4/s C5/s E5/s A5/e A5/e | A5/s A4/s C5/s E5/s A5/e A5/e A5/s A4/s C5/s E5/s Bb5/e Bb5/e | Bb5/e A5/s G#5/s A5/e B5/e (D5/h | D5/s) E4/s G#4/s B4/s D5/e D5/e D5/s E4/s G#4/s B4/s D5/e D5/e | D5/s E4/s G#4/s B4/s D5/e E5/e C5/e B4/s A4/s F5/e E5/s D5/s | E5/e A5/e E4/e G#5/e A5/q r/q',
      {timeSignature: [4, 4], fingering: 'none', dynamic: 'f'},
    ),
  ),
  piece(
    {
      id: 'rep-n6-canon-aigu',
      title: 'Canon (thème) dans l’aigu',
      composer: 'Johann Pachelbel',
      level: 'avance',
      pathLevel: 6,
      keySignature: 'Ré majeur',
      sharpsOrFlats: 2,
      timeSignature: [4, 4],
      targetBpm: 66,
      droneMidi: 62,
      pedagogicalGoal:
        'Le thème une octave plus haut, sur la corde de Mi : démanchés précis et justesse dans l’aigu.',
    },
    melody(
      'rn6a',
      'F#6/h E6/h | D6/h C#6/h | B5/h A5/h | B5/h C#6/h | D6/h C#6/h | B5/h A5/h | G5/h F#5/h | G5/h E5/h',
      {timeSignature: [4, 4], fingering: 'none', articulation: 'legato', vibratoOnLong: true},
    ),
  ),
  piece(
    {
      id: 'rep-n6-double-concerto',
      title: 'Double concerto en Ré mineur (entrée du 2nd violon)',
      composer: 'Johann Sebastian Bach, BWV 1043',
      level: 'avance',
      pathLevel: 6,
      keySignature: 'Ré mineur',
      sharpsOrFlats: -1,
      timeSignature: [4, 4],
      targetBpm: 80,
      droneMidi: 62,
      pedagogicalGoal: 'Une entrée de fugue : chaque note compte, croches fermes et doubles croches conduites jusqu’au bout.',
    },
    melody(
      'r-n6-double-concerto',
      'D4/s E4/s F4/s G4/s A4/e D5/e C#5/e A4/e E4/e G4/e | F#4/e D4/e C5/q. B4/s A4/s B4/e G4/e | E4/e G4/e Bb4/e D4/e C#4/e A4/e D4/e G4/e | F4/q E4/q D4/s C#4/s D4/s E4/s F#4/s G#4/s A4/s B4/s | C5/s B4/s A4/s B4/s C5/s B4/s C5/s D5/s (E5/h | E5/s) D5/s C#5/s B4/s C#5/s A4/s B4/s C#5/s (D5/h | D5/s) C5/s B4/s C5/s D5/s E5/s F5/s D5/s E5/s F5/s E5/s D5/s C5/s B4/s A4/s G#4/s | A4/e A5/q G#5/e A5/e A4/s G#4/s A4/s B4/s C5/s A4/s',
      {timeSignature: [4, 4], fingering: 'none'},
    ),
  ),
  piece(
    {
      id: 'rep-n6-gavotte-rondeau',
      title: 'Gavotte en rondeau, 3ème Partita (refrain)',
      composer: 'Johann Sebastian Bach, BWV 1006',
      level: 'avance',
      pathLevel: 6,
      keySignature: 'Mi majeur',
      sharpsOrFlats: 4,
      timeSignature: [4, 4],
      targetBpm: 100,
      droneMidi: 64,
      pedagogicalGoal: 'Le violon seul, qui danse : quatre dièses, des levées légères et des appuis sur le premier temps. Seule la voix du haut est écrite ici.',
    },
    melody(
      'r-n6-gavotte-rondeau',
      'r/h B4/q G#5/q | G#5/q F#5/e E5/e F#5/q A5/q | A5/h (B5/e G#5/e) (A5/e F#5/e) | (B4/e F#5/s G#5/s) A5/e F#5/e (G#5/e E5/e) (F#5/e D#5/e) | (E5/e B4/e G#4/e E4/e) G#4/e B4/e E5/e G#5/e | A4/e (G#5/e F#5/e E5/e) F#5/e G#5/e A5/e F#5/e | A5/h B4/q G#5/q | C#5/q F#5/q F#4/q D#5/q | E5/h r/h',
      {timeSignature: [4, 4], fingering: 'none'},
    ),
  ),
  piece(
    {
      id: 'rep-n6-air',
      title: 'Air de la 3ème Suite (1ère partie)',
      composer: 'Johann Sebastian Bach, BWV 1068',
      level: 'avance',
      pathLevel: 6,
      keySignature: 'Ré majeur',
      sharpsOrFlats: 2,
      timeSignature: [4, 4],
      targetBpm: 40,
      droneMidi: 62,
      pedagogicalGoal: 'L’art de la note tenue : la première dure plus d’une mesure. Archet très lent, vibrato calme, et tout qui avance.',
    },
    melody(
      'r-n6-air',
      '(F#5/w | F#5/e) B5/s G5/s E5/s D5/s C#5/s D5/s C#5/q A4/q | (A5/h A5/s) F#5/s (C5/s B4/s) (E5/s D#5/s) (A5/s G5/s) | (G5/h G5/s) E5/s (B4/s A4/s) (D5/s C#5/s) (G5/s F#5/s) | F#5/q. (G#5/s A5/s) D5/e D5/t E5/t (F#5/s F#5/s) E5/s (E5/s D5/s) | C#5/s B4/s B4/t C#5/t (D5/s D5/e) C#5/s B4/s A4/h',
      {timeSignature: [4, 4], fingering: 'none', articulation: 'legato', vibratoOnLong: true},
    ),
  ),
  piece(
    {
      id: 'rep-n7-presto',
      title: 'Presto de la 1ère Sonate (début)',
      composer: 'Johann Sebastian Bach, BWV 1001',
      level: 'avance',
      pathLevel: 7,
      keySignature: 'Sol mineur',
      sharpsOrFlats: -2,
      timeSignature: [3, 8],
      targetBpm: 72,
      droneMidi: 55,
      pedagogicalGoal: 'Un mouvement perpétuel : les accords brisés dessinent la basse et le chant. Lent et sonore d’abord, la vitesse viendra.',
    },
    melody(
      'r-n7-presto',
      'G5/s Bb5/s G5/s D5/s G5/s D5/s | Bb4/s D5/s Bb4/s G4/s Bb4/s G4/s | D4/s G4/s D4/s Bb3/s D4/s Bb3/s | G3/s Bb3/s D4/s G4/s Bb4/s D5/s | G5/s (D5/s C5/s Bb4/s A4/s G4/s) | F#4/s D4/s F#4/s A4/s D5/s F#5/s | A5/s (Eb5/s D5/s C5/s Bb4/s A4/s) | G4/s D4/s G4/s Bb4/s D5/s G5/s | Bb5/s G5/s Eb5/s C5/s Eb5/s G5/s | A5/s F5/s D5/s Bb4/s D5/s F5/s | G5/s Eb5/s C5/s A4/s C5/s Eb5/s | D4/s (G5/s F#5/s G5/s A5/s C5/s) | G4/s (C5/s Bb4/s C5/s D5/s F4/s) | C4/s (F5/s E5/s F5/s G5/s Bb4/s) | F4/s (Bb4/s A4/s Bb4/s C5/s Eb4/s) | Bb3/s (Eb5/s D5/s Eb5/s F5/s Ab4/s) | Eb4/s Bb3/s Eb4/s G4/s Eb4/s G4/s | C5/s G4/s C5/s Eb5/s C5/s Eb5/s | F4/s C4/s F4/s A4/s F4/s A4/s | D5/s A4/s D5/s F5/s D5/s F5/s | G4/s D4/s G4/s Bb4/s G4/s Bb4/s | Eb5/s Bb4/s Eb5/s G5/s Eb5/s G5/s | A4/s F4/s A4/s C5/s A4/s C5/s | F5/s C5/s F5/s A5/s F5/s A5/s',
      {timeSignature: [3, 8], fingering: 'none'},
    ),
  ),
  piece(
    {
      id: 'rep-n7-paganini-24',
      title: 'Caprice n° 24 (thème)',
      composer: 'Niccolò Paganini, op. 1',
      level: 'avance',
      pathLevel: 7,
      keySignature: 'La mineur',
      sharpsOrFlats: 0,
      timeSignature: [2, 4],
      targetBpm: 88,
      droneMidi: 57,
      pedagogicalGoal: 'Un thème court et brillant : silences nets, quatre doubles croches liées comme un ressort. Dans l’original, les quatre premières mesures sont reprises.',
    },
    melody(
      'r-n7-paganini-24',
      '!p A4/e* r/s A4/s* (A4/s C5/s B4/s A4/s) | E5/e r/s E4/s (E4/s G#4/s F#4/s E4/s) | A4/e r/s A4/s (A4/s C5/s B4/s A4/s) | (E5/q E4/e) r/e | A5/e r/s A5/s (A5/s Bb5/s A5/s G5/s) | F5/e r/s D5/s (D5/s F5/s E5/s D5/s) | G5/e r/s G5/s (G5/s A5/s G5/s F5/s) | E5/e r/s C5/s (C5/s E5/s D5/s C5/s) | F5/e r/s B4/s (B4/s D5/s C5/s B4/s) | E5/e r/s A4/s (A4/s C5/s B4/s A4/s) | F4/e r/s D#5/s (E4/s E5/s D5/s B4/s) | A4/q A3/e r/e',
      {timeSignature: [2, 4], fingering: 'none'},
    ),
  ),
];
