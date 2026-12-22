/**
 * Variantes d'une gamme : la même gamme avec d'autres coups d'archet ou d'autres rythmes, comme
 * dans les méthodes de Galamian et de Flesch. Une gamme sue par cœur n'apprend plus grand-chose
 * jouée toujours pareil ; variée, elle travaille l'archet et la coordination des deux mains.
 *
 * Une variante est un morceau temporaire, d'identifiant « <gamme>~<variante> ». Rien n'est
 * enregistré sous ce nom : une réussite compte pour la gamme elle-même.
 */
import type {DynamicMarking, ScoreNote, ScorePiece} from '../types';

export type ScaleVariationId =
  | 'liees2'
  | 'liees4'
  | 'pointe'
  | 'pointe-inverse'
  | 'nuances'
  | 'martele'
  | 'spiccato';

interface ScaleVariation {
  id: ScaleVariationId;
  label: string;
  /** Niveau du parcours à partir duquel la variante est proposée. */
  minLevel: number;
  advice: string;
}

export const SCALE_VARIATIONS: ScaleVariation[] = [
  {
    id: 'liees2',
    label: 'liée par 2',
    minLevel: 2,
    advice: 'Deux notes par coup d’archet : partagez l’archet en deux moitiés égales.',
  },
  {
    id: 'nuances',
    label: 'crescendo en montant',
    minLevel: 2,
    advice: 'Piano dans le grave, forte en haut, et retour : c’est l’archet qui change, pas la justesse.',
  },
  {
    id: 'liees4',
    label: 'liée par 4',
    minLevel: 3,
    advice: 'Quatre notes par coup d’archet : avancez lentement et préparez les changements de corde.',
  },
  {
    id: 'pointe',
    label: 'long – court',
    minLevel: 3,
    advice: 'La note courte se pose juste avant la suivante : les doigts anticipent.',
  },
  {
    id: 'pointe-inverse',
    label: 'court – long',
    minLevel: 3,
    advice: 'Première note très courte, puis tenez la deuxième : l’autre moitié des enchaînements travaille.',
  },
  {
    id: 'martele',
    label: 'martelée',
    minLevel: 3,
    advice: 'Pincez la corde avant chaque note, lâchez, et laissez un petit silence.',
  },
  {
    id: 'spiccato',
    label: 'en spiccato',
    minLevel: 5,
    advice: 'Peu d’archet, au point d’équilibre : la baguette rebondit toute seule.',
  },
];

const SEP = '~';

/** Identifiant de l'exercice d'origine, pour une variante comme pour un exercice normal. */
export function baseExerciseId(id: string): string {
  const i = id.indexOf(SEP);
  return i > 0 ? id.slice(0, i) : id;
}

function slurGroups(notes: ScoreNote[], size: number): ScoreNote[] {
  const out: ScoreNote[] = notes.map((n) => ({...n, slurStart: undefined, slurEnd: undefined}));
  let i = 0;
  while (i < out.length) {
    let j = i;
    let beats = out[i].durationBeats;
    while (
      j + 1 < out.length &&
      j + 1 - i < size &&
      out[j + 1].measure === out[i].measure &&
      !out[j + 1].isRest &&
      !out[i].isRest &&
      out[j + 1].midi !== out[j].midi &&
      beats + out[j + 1].durationBeats <= 4
    ) {
      j++;
      beats += out[j].durationBeats;
    }
    if (j > i) {
      for (let k = i; k <= j; k++) out[k] = {...out[k], articulation: 'legato'};
      out[i] = {...out[i], slurStart: true};
      out[j] = {...out[j], slurEnd: true};
    }
    i = j + 1;
  }
  return out;
}

/** Paires de notes égales jouées inégales : (long, court) ou (court, long), sans changer la mesure. */
function unevenPairs(notes: ScoreNote[], first: 'long' | 'court'): ScoreNote[] {
  const out: ScoreNote[] = notes.map((n) => ({...n}));
  for (let i = 0; i + 1 < out.length; i++) {
    const a = out[i];
    const b = out[i + 1];
    const d = a.durationBeats;
    if (a.isRest || b.isRest || a.measure !== b.measure || b.durationBeats !== d || d < 0.5 || d > 2) continue;
    const da = first === 'long' ? d * 1.5 : d * 0.5;
    out[i] = {...a, durationBeats: da, dotted: first === 'long' || undefined};
    out[i + 1] = {
      ...b,
      durationBeats: 2 * d - da,
      dotted: first === 'court' || undefined,
      beatInMeasure: a.beatInMeasure + da,
    };
    i++;
  }
  return out;
}

function followPitch(notes: ScoreNote[]): ScoreNote[] {
  const midis = notes.filter((n) => !n.isRest && n.midi > 0).map((n) => n.midi);
  const low = Math.min(...midis);
  const span = Math.max(1, Math.max(...midis) - low);
  return notes.map((n) => {
    if (n.isRest) return n;
    const h = (n.midi - low) / span;
    const dynamic: DynamicMarking = h < 0.34 ? 'p' : h < 0.67 ? 'mf' : 'f';
    return {...n, dynamic};
  });
}

/** Vrai pour une gamme écrite en notes séparées : les autres exercices ont déjà leur coup d'archet. */
export function canVary(piece: ScorePiece): boolean {
  return (
    piece.pillar === 'gammes' &&
    piece.source === 'technique' &&
    !piece.id.includes(SEP) &&
    (piece.pathLevel ?? 0) >= 1 &&
    piece.notes.length >= 8 &&
    piece.notes.every((n) => n.articulation === 'detache' && !n.slurStart)
  );
}

/** Variantes proposées pour cette gamme à un élève de ce niveau. */
export function variationsFor(piece: ScorePiece, level: number): ScaleVariation[] {
  if (!canVary(piece)) return [];
  // Une gamme déjà écrite en rythme pointé ne se « pointe » pas une deuxième fois.
  const uneven = piece.notes.some((n) => n.durationBeats < 0.5);
  return SCALE_VARIATIONS.filter(
    (v) => v.minLevel <= level && !(uneven && (v.id === 'pointe' || v.id === 'pointe-inverse')),
  );
}

export function applyVariation(piece: ScorePiece, id: ScaleVariationId): ScorePiece {
  const v = SCALE_VARIATIONS.find((x) => x.id === id);
  if (!v) return piece;
  let notes = piece.notes;
  if (id === 'liees2') notes = slurGroups(notes, 2);
  else if (id === 'liees4') notes = slurGroups(notes, 4);
  else if (id === 'pointe') notes = unevenPairs(notes, 'long');
  else if (id === 'pointe-inverse') notes = unevenPairs(notes, 'court');
  else if (id === 'nuances') notes = followPitch(notes);
  else notes = notes.map((n) => (n.isRest ? n : {...n, articulation: id}));
  return {
    ...piece,
    id: `${piece.id}${SEP}${id}`,
    title: `${piece.title}, ${v.label}`,
    techniqueFocus: v.label,
    pedagogicalGoal: v.advice,
    checks: id === 'nuances' ? ['dynamics'] : id === 'martele' || id === 'spiccato' ? ['articulation'] : piece.checks,
    notes,
  };
}
