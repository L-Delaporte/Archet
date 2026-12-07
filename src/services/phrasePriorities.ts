/**
 * Ce qu'il faut travailler maintenant, tiré des mesures de la prise (et non du texte de l'IA) :
 * une ou deux corrections au plus, en mots simples, avec le geste à faire, et une chose réussie.
 *
 * Pourquoi si peu : un retour qui énumère tout (ou qui se résume à un score) aide moins qu'une
 * consigne précise et limitée — l'élève ne peut corriger qu'une chose à la fois en jouant.
 */
import type {NotePerformanceMetric, PhraseTelemetry, TeacherEvaluation} from '../types';

export type PriorityKind =
  | 'micro'
  | 'lecture'
  | 'justesse_globale'
  | 'justesse'
  | 'stabilite'
  | 'nuances'
  | 'articulation';

export interface PhrasePriority {
  kind: PriorityKind;
  /** Ce qui ne va pas, en une phrase courte. */
  title: string;
  /** Le geste à faire à la prochaine prise. */
  action: string;
  measure?: number;
  /** Note concernée : on peut la faire entendre juste. */
  noteId?: string;
  expectedMidi?: number;
}

export interface PhraseFocus {
  priorities: PhrasePriority[];
  /** Une chose réussie, dite en premier. */
  strength: string | null;
}

/** Note tenue qui « vacille » (dérive lente, hors vibrato), en cents. */
const UNSTABLE_CENTS = 9;
const MAX_PRIORITIES = 2;

type Decisions = Pick<TeacherEvaluation, 'dynamicsRespected' | 'articulationRespected'>;

function measureLabel(m: number): string {
  return `Mesure ${m}`;
}

function pitchAdvice(cents: number): string {
  return cents < 0
    ? 'avancez un peu le doigt vers le chevalet'
    : 'reculez un peu le doigt vers la volute';
}

function amountWord(absCents: number): string {
  return absCents >= 30 ? 'nettement ' : absCents < 12 ? 'un peu ' : '';
}

export function choosePhrasePriorities(
  telemetry: PhraseTelemetry,
  toleranceCents: number,
  decisions: Decisions,
): PhraseFocus {
  const notes = telemetry.noteMetrics;
  const heard = notes.filter((n) => n.detectedSamples > 0 && !n.issue);
  const missed = notes.filter((n) => n.issue === 'non_entendue');
  const wrong = notes.filter((n) => n.issue === 'mauvaise_note');
  const priorities: PhrasePriority[] = [];

  // 1. Si le micro n'a presque rien entendu, rien d'autre n'est fiable : une seule consigne.
  if (notes.length > 0 && missed.length / notes.length >= 0.5) {
    return {
      priorities: [
        {
          kind: 'micro',
          title: 'Le micro a entendu moins de la moitié des notes.',
          action:
            'Posez le téléphone à un mètre environ, face au violon, et donnez à chaque note un son franc et toute sa durée.',
        },
      ],
      strength: null,
    };
  }

  // 2. Une mauvaise note se corrige en lisant, pas en déplaçant le doigt de quelques millimètres.
  if (wrong.length > 0) {
    const first = wrong[0];
    const others = wrong.length - 1;
    priorities.push({
      kind: 'lecture',
      title: `${measureLabel(first.measure)} : ${first.playedNoteLabel ?? 'une autre note'} au lieu de ${first.expectedNoteLabel}${
        others > 0 ? ` (et ${others} autre${others > 1 ? 's' : ''} note${others > 1 ? 's' : ''} de ce genre)` : ''
      }.`,
      action: 'Relisez l’armure et les altérations (♯, ♭, ♮) de la mesure, puis jouez-la lentement en nommant les notes.',
      measure: first.measure,
      noteId: first.noteId,
      expectedMidi: first.expectedMidi,
    });
  }

  // 3. Justesse : un décalage de toute la phrase (accord, main entière) passe avant une note isolée.
  const signed = heard.map((n) => n.measuredCentsError);
  const meanSigned = signed.length > 0 ? signed.reduce((a, b) => a + b, 0) / signed.length : 0;
  const sameSide = signed.filter((c) => Math.sign(c) === Math.sign(meanSigned) && Math.abs(c) > 3).length;
  const globalOffset =
    heard.length >= 3 && Math.abs(meanSigned) > toleranceCents * 0.6 && sameSide / heard.length >= 0.7;

  if (globalOffset && heard.every((n) => n.openString)) {
    // Que des cordes à vide : c'est l'accord du violon qui est en cause, pas la main.
    const low = meanSigned < 0;
    priorities.push({
      kind: 'justesse_globale',
      title: `Les cordes à vide sonnent ${amountWord(Math.abs(meanSigned))}trop ${low ? 'bas' : 'haut'}.`,
      action: `Réaccordez le violon avec l’accordeur de l’app (${low ? 'resserrez' : 'détendez'} un peu les tendeurs), puis rejouez.`,
    });
  } else if (globalOffset) {
    const low = meanSigned < 0;
    priorities.push({
      kind: 'justesse_globale',
      title: `Presque toute la phrase sonne ${amountWord(Math.abs(meanSigned))}trop ${low ? 'bas' : 'haut'}.`,
      action: `Vérifiez d’abord l’accord du violon, puis placez toute la main ${
        low ? 'un peu plus près du chevalet' : 'un peu plus près de la volute'
      }. Le bourdon aide à l’entendre.`,
    });
  } else {
    const faux = heard
      .filter((n) => n.status === 'faux')
      .sort((a, b) => Math.abs(b.measuredCentsError) - Math.abs(a.measuredCentsError));
    if (faux.length > 0) priorities.push(notePriority(faux[0], faux));
  }

  // 4. Son qui vacille sur les notes tenues.
  const unstable = heard.filter((n) => n.pitchStabilityCents > UNSTABLE_CENTS);
  if (heard.length >= 3 && unstable.length / heard.length >= 0.4) {
    priorities.push({
      kind: 'stabilite',
      title: 'La hauteur bouge pendant les notes tenues.',
      action:
        'Gardez le doigt posé sans le crisper et la même vitesse d’archet du début à la fin de chaque note.',
    });
  }

  // 5. Nuances et coups d'archet, seulement s'ils sont écrits sur la partition.
  if (telemetry.aggregate.dynamicsWritten !== false && !decisions.dynamicsRespected.decision) {
    priorities.push({
      kind: 'nuances',
      title:
        telemetry.aggregate.dynamicContrastDb < 6
          ? 'Piano et forte se ressemblent trop.'
          : 'Les nuances ne tombent pas toujours au bon endroit.',
      action:
        'Forte : plus de poids du bras, archet plus près du chevalet. Piano : archet léger, plus près de la touche.',
    });
  }
  if (telemetry.aggregate.articulationWritten !== false && !decisions.articulationRespected.decision) {
    priorities.push({
      kind: 'articulation',
      title: 'Les coups d’archet écrits ne s’entendent pas assez.',
      action: 'Séparez nettement les notes piquées ; sur les liaisons, gardez l’archet en mouvement sans arrêt.',
    });
  }

  // 6. Rien de faux : on affine la note la moins juste, s'il y en a une à affiner.
  if (priorities.length === 0) {
    const toAdjust = heard
      .filter((n) => n.status === 'ajuster')
      .sort((a, b) => Math.abs(b.measuredCentsError) - Math.abs(a.measuredCentsError));
    if (toAdjust.length > 0) priorities.push(notePriority(toAdjust[0], toAdjust));
  }

  return {
    priorities: priorities.slice(0, MAX_PRIORITIES),
    strength: findStrength(telemetry, heard, missed.length, wrong.length, decisions),
  };
}

function notePriority(worst: NotePerformanceMetric, group: NotePerformanceMetric[]): PhrasePriority {
  const cents = worst.measuredCentsError;
  const dir = cents < 0 ? 'bas' : 'haut';
  if (worst.openString) {
    // Une corde à vide ne se corrige pas avec un doigt : on l'accorde, ou on allège l'archet.
    return {
      kind: 'justesse',
      title: `${measureLabel(worst.measure)} : la corde à vide ${worst.expectedNoteLabel} sonne ${amountWord(Math.abs(cents))}trop ${dir}.`,
      action:
        'Vérifiez l’accord de cette corde avec l’accordeur. Si elle est juste, gardez l’archet droit, sans écraser la corde : trop de poids fausse le son.',
      measure: worst.measure,
      noteId: worst.noteId,
      expectedMidi: worst.expectedMidi,
    };
  }
  // Autres notes de la même mesure, fausses du même côté : on les nomme ensemble.
  const sameMeasure = group.filter(
    (n) => n.measure === worst.measure && n.noteId !== worst.noteId && Math.sign(n.measuredCentsError) === Math.sign(cents),
  );
  const names = [worst.expectedNoteLabel, ...sameMeasure.slice(0, 1).map((n) => n.expectedNoteLabel)];
  const plural = names.length > 1;
  return {
    kind: 'justesse',
    title: `${measureLabel(worst.measure)} : ${names.join(' et ')} ${plural ? 'sont' : 'est'} ${amountWord(Math.abs(cents))}trop ${dir}.`,
    action: `${pitchAdvice(cents).replace(/^./, (c) => c.toUpperCase())}. Écoutez la note juste, puis rejouez la mesure lentement.`,
    measure: worst.measure,
    noteId: worst.noteId,
    expectedMidi: worst.expectedMidi,
  };
}

function findStrength(
  telemetry: PhraseTelemetry,
  heard: NotePerformanceMetric[],
  missedCount: number,
  wrongCount: number,
  decisions: Decisions,
): string | null {
  const total = telemetry.noteMetrics.length;
  if (total === 0) return null;
  const inTune = heard.filter((n) => n.status === 'juste').length;
  if (inTune === total) return 'Toutes les notes sont justes.';
  if (inTune >= Math.max(2, total * 0.5)) return `${inTune} notes sur ${total} sont justes.`;
  if (telemetry.aggregate.dynamicsWritten !== false && decisions.dynamicsRespected.decision) {
    return 'Les nuances sont bien marquées.';
  }
  if (missedCount === 0 && wrongCount === 0) return 'Toutes les bonnes notes sont là : reste à les ajuster.';
  const stable = heard.filter((n) => n.pitchStabilityCents <= UNSTABLE_CENTS).length;
  if (heard.length >= 3 && stable / heard.length >= 0.8) return 'Le son est stable sur les notes tenues.';
  return null;
}
