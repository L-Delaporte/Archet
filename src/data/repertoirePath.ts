/**
 * Répertoire progressif : des airs libres de droits, classés selon les niveaux du parcours
 * technique (0 à 7). Chaque air n'utilise que ce que le niveau correspondant a fait travailler.
 *
 * Les mélodies sont écrites en notation compacte : « D4/q » = Ré 4 noire, « F#5/e » = Fa# 5
 * croche, « r/q » = soupir. Durées : w ronde, h blanche, q noire, e croche, s double croche,
 * suivies d'un point pour une valeur pointée (« h. »). Les « | » marquent les barres de mesure
 * et sont vérifiés.
 */
import type {ArticulationType, DynamicMarking, ScoreNote, ScorePiece} from '../types';

const STEP: Record<string, number> = {C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11};
const DUR: Record<string, number> = {w: 4, h: 2, q: 1, e: 0.5, s: 0.25};
const OPEN_STRINGS = [55, 62, 69, 76];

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

interface MelodyOptions {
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
  const tokens = text.trim().split(/\s+/);
  tokens.forEach((tok) => {
    if (tok === '|') {
      if (Math.abs(position - measureStart - beatsPerMeasure) > 1e-6) {
        throw new Error(`${prefix} : mesure incomplète avant la barre n° ${Math.round(measureStart / beatsPerMeasure) + 1}`);
      }
      measureStart = position;
      return;
    }
    const [name, durTok] = tok.split('/');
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
      dynamic: opts.dynamicsByMeasure?.[measure] ?? opts.dynamic ?? 'mf',
      articulation: opts.articulation ?? 'detache',
    };
    if (isRest) n.isRest = true;
    if (dotted) n.dotted = true;
    if (!isRest && opts.fingering !== 'none') n.finger = firstPositionFinger(midi);
    if (!isRest && opts.position) n.position = opts.position;
    if (!isRest && opts.vibratoOnLong && dur >= 2) n.vibratoTarget = true;
    notes.push(n);
    position += dur;
  });
  if (Math.abs(position - measureStart - beatsPerMeasure) > 1e-6) {
    throw new Error(`${prefix} : dernière mesure incomplète`);
  }
  return notes;
}

type PieceBase = Omit<ScorePiece, 'notes' | 'source' | 'pillar' | 'composer'> & {composer?: string};

function piece(base: PieceBase, notes: ScoreNote[]): ScorePiece {
  return {composer: 'Air traditionnel', ...base, pillar: 'repertoire', source: 'repertoire', notes};
}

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
];
