import type {
  AppSettings,
  LessonReport,
  PedagogicalProfileConfig,
  PedagogicalProfileId,
  ScoreNote,
  ScorePiece,
  SkillLevel,
  SkillPillar,
} from '../types';
import {REPERTOIRE_PATH} from './repertoirePath';

export const DIAPASON_PRESETS = [
  {hz: 415, label: '415 Hz', subtitle: 'Baroque'},
  {hz: 432, label: '432 Hz', subtitle: 'Alternatif'},
  {hz: 440, label: '440 Hz', subtitle: 'Standard'},
  {hz: 442, label: '442 Hz', subtitle: 'Orchestre'},
] as const;

export const MIN_DIAPASON_HZ = 390;
export const MAX_DIAPASON_HZ = 466;

export const PEDAGOGICAL_PROFILES: Record<PedagogicalProfileId, PedagogicalProfileConfig> = {
  debutant: {
    id: 'debutant',
    label: 'Débutant',
    shortLabel: 'Débutant',
    tagline: 'Pour découvrir le violon ou reprendre après une pause.',
    description:
      'Une note un peu à côté est acceptée, seule la justesse compte pour valider, et une note tenue en fond aide l’oreille.',
    centsTolerance: 22,
    autoDrone: true,
    defaultPureListening: false,
    loopTempoRatio: 0.65,
    requiredConsecutivePasses: 1,
    passIntonationPct: 60,
    minArticulationPct: null,
    minDynamicsPct: null,
    strictnessNote: 'Tolérance ±22 cents · Justesse seule · 1 réussite',
    rules: [
      'Justesse : une note peut s’écarter jusqu’à 22 cents (un petit quart de demi-ton).',
      'Pour valider : 60 % des notes justes suffisent, nuances et coups d’archet ne bloquent pas.',
      'Aides : la note de la corde à vide est jouée en fond et l’aiguille de justesse reste visible.',
      'Passage difficile : repris lentement, à 65 % du tempo, et une réussite suffit.',
    ],
  },
  bienveillant: {
    id: 'bienveillant',
    label: 'Intermédiaire',
    shortLabel: 'Intermédiaire',
    tagline: 'Pour progresser régulièrement, après quelques mois de pratique.',
    description:
      'Justesse plus précise et coups d’archet pris en compte, avec l’aiguille de justesse toujours visible.',
    centsTolerance: 15,
    autoDrone: false,
    defaultPureListening: false,
    loopTempoRatio: 0.75,
    requiredConsecutivePasses: 1,
    passIntonationPct: 70,
    minArticulationPct: 60,
    minDynamicsPct: null,
    strictnessNote: 'Tolérance ±15 cents · Justesse + archet · 1 réussite',
    rules: [
      'Justesse : une note peut s’écarter jusqu’à 15 cents.',
      'Pour valider : 70 % de justesse et des coups d’archet corrects (liés, détachés, piqués).',
      'Aides : l’aiguille de justesse reste visible ; la note tenue en fond s’allume à la demande.',
      'Passage difficile : repris à 75 % du tempo, et une réussite suffit.',
    ],
  },
  conservatoire: {
    id: 'conservatoire',
    label: 'Avancé',
    shortLabel: 'Avancé',
    tagline: 'Pour préparer un examen, une audition ou un concert.',
    description:
      'Justesse serrée, nuances et coups d’archet exigés, et l’oreille travaille seule pendant la phrase.',
    centsTolerance: 8,
    autoDrone: false,
    defaultPureListening: true,
    loopTempoRatio: 0.8,
    requiredConsecutivePasses: 2,
    passIntonationPct: 80,
    minArticulationPct: 70,
    minDynamicsPct: 65,
    strictnessNote: 'Tolérance ±8 cents · Justesse + archet + nuances · 2 réussites',
    rules: [
      'Justesse : une note peut s’écarter de 8 cents seulement.',
      'Pour valider : 80 % de justesse, des coups d’archet propres et des nuances respectées (piano, forte…).',
      'Écoute pure : l’aiguille est cachée pendant la phrase, pour entraîner votre oreille.',
      'Passage difficile : repris à 80 % du tempo, et il faut 2 réussites de suite pour en sortir.',
    ],
  },
};

export const PILLAR_META: Record<
  SkillPillar,
  {label: string; shortLabel: string; description: string}
> = {
  justesse: {
    label: 'Justesse',
    shortLabel: 'Justesse',
    description: 'Intonation fine, placement des demi-tons, écoute sur bourdon et intervalles purs.',
  },
  demanche: {
    label: 'Changement de position',
    shortLabel: 'Démanché',
    description: 'Glissandos guidés, précision 1ère ↔ 3ème ↔ 5ème position et démanchés silencieux.',
  },
  vibrato: {
    label: 'Vibrato',
    shortLabel: 'Vibrato',
    description: 'Impulsions lentes métronomées, continuité sur les liaisons et contrôle d’amplitude.',
  },
  archet_dynamiques: {
    label: 'Coups d’archet & Dynamiques',
    shortLabel: 'Archet & Nuances',
    description: 'Détaché, legato, martelé, staccato, spiccato et maîtrise des nuances p / mf / f.',
  },
  gammes: {
    label: 'Gammes & arpèges',
    shortLabel: 'Gammes',
    description: 'Gammes majeures et mineures, arpèges et gamme chromatique, d’une à trois octaves.',
  },
  main_gauche: {
    label: 'Technique de main gauche',
    shortLabel: 'Main gauche',
    description: 'Placement et indépendance des doigts, 4ème doigt, extensions, trilles et agilité.',
  },
  repertoire: {
    label: 'Répertoire',
    shortLabel: 'Répertoire',
    description: 'Interprétation globale de vos morceaux et partitions scannées.',
  },
};

export const LEVEL_LABELS: Record<SkillLevel, string> = {
  debutant: 'Débutant',
  intermediaire: 'Intermédiaire',
  avance: 'Avancé',
};

export const DEFAULT_SETTINGS: AppSettings = {
  referenceA4Hz: 440,
  // Un nouvel élève commence en « Débutant » (il peut changer de niveau à tout moment).
  profile: 'debutant',
  calibratedMfDb: -24,
  pureListeningMode: false,
  metronomeEnabled: true,
  droneEnabled: false,
  cloudProvider: 'local_only',
};

export function makeNotes(
  prefix: string,
  defs: Array<{
    midi: number;
    dur: number;
    m: number;
    b: number;
    dyn?: ScoreNote['dynamic'];
    art?: ScoreNote['articulation'];
    f?: string;
    pos?: string;
    shift?: boolean;
    vib?: boolean;
    slurStart?: boolean;
    slurEnd?: boolean;
  }>,
): ScoreNote[] {
  return defs.map((d, i) => ({
    id: `${prefix}-n${i + 1}`,
    midi: d.midi,
    durationBeats: d.dur,
    measure: d.m,
    beatInMeasure: d.b,
    dynamic: d.dyn ?? 'mf',
    articulation: d.art ?? 'detache',
    finger: d.f,
    position: d.pos,
    shiftCue: d.shift,
    vibratoTarget: d.vib,
    slurStart: d.slurStart,
    slurEnd: d.slurEnd,
  }));
}


/** Exercices d'origine, placés dans le parcours par niveaux (voir techniquePath.ts). */
export const CORE_TECHNICAL_EXERCISES: ScorePiece[] = [
  // =========================================================================
  // 1. PARCOURS JUSTESSE — 6 ÉTAPES (DÉCOUVERTE → AVANCÉ)
  // =========================================================================
  {
    id: 'tech-justesse-0',
    title: 'Cordes à vide & 1er doigt en résonance',
    composer: 'Parcours technique',
    pillar: 'justesse',
    level: 'debutant',
    techniqueFocus: 'Placement du 1er doigt & écoute des quintes',
    keyCheckpoints: [
      'Écouter la résonance pure des cordes à vide de Ré et de La',
      'Poser le 1er doigt rond et centré sans appuyer excessivement',
      'Vérifier la justesse de Mi4 et Si4 face au bourdon de Ré',
    ],
    keySignature: 'Ré majeur',
    sharpsOrFlats: 2,
    timeSignature: [4, 4],
    targetBpm: 60,
    droneMidi: 62, // Ré4
    pedagogicalGoal:
      'Caler votre oreille sur les cordes à vide et poser le 1er doigt (Mi4, Si4) avec une attaque stable et centrée.',
    source: 'technique',
    notes: makeNotes('tj0', [
      {midi: 62, dur: 2, m: 1, b: 1, dyn: 'mf', art: 'detache', f: '0', pos: '1ère'},
      {midi: 64, dur: 2, m: 1, b: 3, dyn: 'mf', art: 'detache', f: '1'},
      {midi: 62, dur: 2, m: 2, b: 1, dyn: 'mf', art: 'detache', f: '0'},
      {midi: 69, dur: 2, m: 2, b: 3, dyn: 'mf', art: 'detache', f: '0'},
      {midi: 71, dur: 2, m: 3, b: 1, dyn: 'mf', art: 'detache', f: '1'},
      {midi: 69, dur: 2, m: 3, b: 3, dyn: 'mf', art: 'detache', f: '0'},
      {midi: 64, dur: 2, m: 4, b: 1, dyn: 'p', art: 'legato', f: '1', slurStart: true},
      {midi: 62, dur: 2, m: 4, b: 3, dyn: 'p', art: 'legato', f: '0', slurEnd: true},
    ]),
  },
  {
    id: 'tech-justesse-1',
    title: 'Tétracorde de Ré sur bourdon',
    composer: 'Parcours technique',
    pillar: 'justesse',
    level: 'debutant',
    techniqueFocus: 'Schéma majeur (2–3 serrés) en 1ère position',
    keyCheckpoints: [
      'Écarter franchement le 1er et le 2ème doigt (Mi–Fa#)',
      'Coller le 3ème doigt contre le 2ème (Fa#–Sol)',
      'Garder les doigts posés en montant pour stabiliser le cadre de main',
    ],
    keySignature: 'Ré majeur',
    sharpsOrFlats: 2,
    timeSignature: [4, 4],
    targetBpm: 68,
    droneMidi: 62, // Ré4
    pedagogicalGoal:
      'Poser chaque doigt en 1ère position sur la corde de Ré en écoutant la résonance du bourdon de Ré à vide.',
    source: 'technique',
    notes: makeNotes('tj1', [
      {midi: 62, dur: 2, m: 1, b: 1, dyn: 'mf', art: 'detache', f: '0', pos: '1ère'},
      {midi: 64, dur: 2, m: 1, b: 3, dyn: 'mf', art: 'detache', f: '1'},
      {midi: 66, dur: 2, m: 2, b: 1, dyn: 'mf', art: 'detache', f: '2'},
      {midi: 67, dur: 2, m: 2, b: 3, dyn: 'mf', art: 'detache', f: '3'},
      {midi: 67, dur: 1, m: 3, b: 1, dyn: 'mf', art: 'detache', f: '3'},
      {midi: 66, dur: 1, m: 3, b: 2, dyn: 'mf', art: 'detache', f: '2'},
      {midi: 64, dur: 1, m: 3, b: 3, dyn: 'mf', art: 'detache', f: '1'},
      {midi: 62, dur: 1, m: 3, b: 4, dyn: 'mf', art: 'detache', f: '0'},
      {midi: 62, dur: 4, m: 4, b: 1, dyn: 'p', art: 'legato', f: '0'},
    ]),
  },
  {
    id: 'tech-justesse-2b',
    title: 'Alternance des schémas (2ème doigt bas / haut)',
    composer: 'Parcours technique',
    pillar: 'justesse',
    level: 'intermediaire',
    techniqueFocus: 'Fa naturel / Fa# et Do naturel / Do#',
    keyCheckpoints: [
      'Reculer franchement le 2ème doigt contre le 1er pour Fa naturel et Do naturel',
      'Ne pas faire glisser le 1er doigt ni le pouce lors de l’alternance',
      'Contrôler l’unisson du 4ème doigt avec la corde supérieure',
    ],
    keySignature: 'Sans armure (Fa et Do naturels, puis Do#)',
    sharpsOrFlats: 0,
    timeSignature: [4, 4],
    targetBpm: 72,
    droneMidi: 62, // Ré4
    pedagogicalGoal:
      'Passer avec précision du demi-ton 1–2 (mineur) au demi-ton 2–3 (majeur) sur Ré et La sans bouger le cadre de la main.',
    source: 'technique',
    notes: makeNotes('tj2b', [
      {midi: 64, dur: 1, m: 1, b: 1, dyn: 'mf', art: 'detache', f: '1', pos: '1ère'},
      {midi: 65, dur: 1, m: 1, b: 2, dyn: 'mf', art: 'detache', f: '2'},
      {midi: 67, dur: 1, m: 1, b: 3, dyn: 'mf', art: 'detache', f: '3'},
      {midi: 69, dur: 1, m: 1, b: 4, dyn: 'mf', art: 'detache', f: '4'},
      {midi: 69, dur: 1, m: 2, b: 1, dyn: 'mf', art: 'detache', f: '0'},
      {midi: 71, dur: 1, m: 2, b: 2, dyn: 'mf', art: 'detache', f: '1'},
      {midi: 72, dur: 1, m: 2, b: 3, dyn: 'mf', art: 'legato', f: '2', slurStart: true},
      {midi: 73, dur: 1, m: 2, b: 4, dyn: 'f', art: 'legato', f: '2', slurEnd: true},
      {midi: 74, dur: 2, m: 3, b: 1, dyn: 'f', art: 'detache', f: '3'},
      {midi: 72, dur: 1, m: 3, b: 3, dyn: 'mf', art: 'detache', f: '2'},
      {midi: 71, dur: 1, m: 3, b: 4, dyn: 'mf', art: 'detache', f: '1'},
      {midi: 69, dur: 2, m: 4, b: 1, dyn: 'p', art: 'legato', f: '0', slurStart: true},
      {midi: 65, dur: 2, m: 4, b: 3, dyn: 'p', art: 'legato', f: '2', slurEnd: true},
    ]),
  },
  {
    id: 'tech-justesse-2',
    title: 'Demi-tons serrés en Sol majeur',
    composer: 'Parcours technique',
    pillar: 'justesse',
    level: 'intermediaire',
    techniqueFocus: 'Demi-tons expressifs sur 2 cordes & crescendo',
    keyCheckpoints: [
      'Serrer Si–Do (corde de La) et Fa#–Sol (corde de Mi)',
      'Garder la justesse intacte malgré l’augmentation du poids d’archet',
      'Anticiper le passage de corde de La vers Mi avec le coude droit',
    ],
    keySignature: 'Sol majeur',
    sharpsOrFlats: 1,
    timeSignature: [4, 4],
    targetBpm: 76,
    droneMidi: 55, // Sol3
    pedagogicalGoal:
      'Serrer précisément les demi-tons Si–Do et Fa#–Sol tout en ouvrant le son en crescendo.',
    source: 'technique',
    notes: makeNotes('tj2', [
      {midi: 67, dur: 1, m: 1, b: 1, dyn: 'mf', art: 'detache', f: '3'},
      {midi: 69, dur: 1, m: 1, b: 2, dyn: 'mf', art: 'detache', f: '0'},
      {midi: 71, dur: 1, m: 1, b: 3, dyn: 'mf', art: 'legato', f: '1', slurStart: true},
      {midi: 72, dur: 1, m: 1, b: 4, dyn: 'mf', art: 'legato', f: '2', slurEnd: true},
      {midi: 74, dur: 1, m: 2, b: 1, dyn: 'cresc', art: 'detache', f: '3'},
      {midi: 76, dur: 1, m: 2, b: 2, dyn: 'cresc', art: 'detache', f: '0'},
      {midi: 78, dur: 1, m: 2, b: 3, dyn: 'f', art: 'legato', f: '1', slurStart: true},
      {midi: 79, dur: 1, m: 2, b: 4, dyn: 'f', art: 'legato', f: '2', slurEnd: true},
      {midi: 78, dur: 1, m: 3, b: 1, dyn: 'f', art: 'detache', f: '1'},
      {midi: 76, dur: 1, m: 3, b: 2, dyn: 'mf', art: 'detache', f: '0'},
      {midi: 74, dur: 1, m: 3, b: 3, dyn: 'mf', art: 'detache', f: '3'},
      {midi: 72, dur: 1, m: 3, b: 4, dyn: 'p', art: 'detache', f: '2'},
      {midi: 71, dur: 2, m: 4, b: 1, dyn: 'p', art: 'legato', f: '1', slurStart: true},
      {midi: 67, dur: 2, m: 4, b: 3, dyn: 'p', art: 'legato', f: '3', slurEnd: true},
    ]),
  },
  {
    id: 'tech-justesse-3',
    title: 'Intervalles expressifs & sensible (La mineur)',
    composer: 'Parcours technique',
    pillar: 'justesse',
    level: 'avance',
    techniqueFocus: 'Quintes, sixtes, octaves & sensible Sol#',
    keyCheckpoints: [
      'Entendre mentalement la cible avant de poser le doigt sur les grands sauts',
      'Placer le Sol# bien haut vers la résolution sur La5',
      'Maintenir une justesse homogène en decrescendo final',
    ],
    keySignature: 'La mineur',
    sharpsOrFlats: 0,
    timeSignature: [4, 4],
    targetBpm: 72,
    droneMidi: 69, // La4
    pedagogicalGoal:
      'Stabiliser les grands intervalles (quinte, sixte, octave) et placer la sensible Sol# avec justesse expressive.',
    source: 'technique',
    notes: makeNotes('tj3', [
      {midi: 69, dur: 1, m: 1, b: 1, dyn: 'mf', art: 'legato', f: '0', slurStart: true},
      {midi: 76, dur: 1, m: 1, b: 2, dyn: 'mf', art: 'legato', f: '0', slurEnd: true},
      {midi: 72, dur: 1, m: 1, b: 3, dyn: 'mf', art: 'detache', f: '2'},
      {midi: 77, dur: 1, m: 1, b: 4, dyn: 'f', art: 'detache', f: '1'},
      {midi: 76, dur: 2, m: 2, b: 1, dyn: 'f', art: 'detache', f: '0'},
      {midi: 80, dur: 2, m: 2, b: 3, dyn: 'f', art: 'legato', f: '2', slurStart: true},
      {midi: 81, dur: 2, m: 3, b: 1, dyn: 'f', art: 'legato', f: '3', slurEnd: true},
      {midi: 76, dur: 2, m: 3, b: 3, dyn: 'decresc', art: 'detache', f: '0'},
      {midi: 72, dur: 2, m: 4, b: 1, dyn: 'p', art: 'legato', f: '2', slurStart: true},
      {midi: 69, dur: 2, m: 4, b: 3, dyn: 'p', art: 'legato', f: '0', slurEnd: true},
    ]),
  },
  {
    id: 'tech-justesse-4',
    title: 'Chromatismes & arpèges de concert (Mi mineur)',
    composer: 'Parcours technique',
    pillar: 'justesse',
    level: 'avance',
    techniqueFocus: 'Intonation chromatique, extensions & 3ème position',
    keyCheckpoints: [
      'Conserver des demi-tons chromatiques égaux sans glisser la main',
      'Assurer la pureté de la quarte Ré#–Sol et de l’octave Mi4–Mi5',
      'Allier tolérance serrée et phrasé legato expressif',
    ],
    keySignature: 'Mi mineur',
    sharpsOrFlats: 1,
    timeSignature: [4, 4],
    targetBpm: 80,
    droneMidi: 76, // Mi5
    pedagogicalGoal:
      'Enchaîner altérations chromatiques (Do#, Ré#) et grands intervalles jusqu’en 3ème position avec justesse de concert.',
    source: 'technique',
    notes: makeNotes('tj4', [
      {midi: 64, dur: 1, m: 1, b: 1, dyn: 'mf', art: 'legato', f: '1', pos: '1ère', slurStart: true},
      {midi: 67, dur: 1, m: 1, b: 2, dyn: 'mf', art: 'legato', f: '3'},
      {midi: 71, dur: 1, m: 1, b: 3, dyn: 'cresc', art: 'legato', f: '1'},
      {midi: 76, dur: 1, m: 1, b: 4, dyn: 'f', art: 'legato', f: '0', slurEnd: true},
      {midi: 75, dur: 1, m: 2, b: 1, dyn: 'f', art: 'detache', f: '1', pos: '3ème', shift: true},
      {midi: 76, dur: 1, m: 2, b: 2, dyn: 'f', art: 'detache', f: '2'},
      {midi: 79, dur: 1, m: 2, b: 3, dyn: 'f', art: 'legato', f: '4', slurStart: true},
      {midi: 83, dur: 1, m: 2, b: 4, dyn: 'f', art: 'legato', f: '2', slurEnd: true},
      {midi: 82, dur: 1, m: 3, b: 1, dyn: 'decresc', art: 'detache', f: '1'},
      {midi: 81, dur: 1, m: 3, b: 2, dyn: 'mf', art: 'detache', f: '1'},
      {midi: 79, dur: 1, m: 3, b: 3, dyn: 'mf', art: 'detache', f: '4'},
      {midi: 78, dur: 1, m: 3, b: 4, dyn: 'p', art: 'detache', f: '3'},
      {midi: 76, dur: 4, m: 4, b: 1, dyn: 'p', art: 'legato', f: '2', vib: true},
    ]),
  },

  // =========================================================================
  // 2. PARCOURS CHANGEMENT DE POSITION (DÉMANCHÉ) — 6 ÉTAPES
  // =========================================================================
  {
    id: 'tech-demanche-0',
    title: 'Glissando libre & relâchement du pouce',
    composer: 'Parcours technique',
    pillar: 'demanche',
    level: 'debutant',
    techniqueFocus: 'Mouvement d’ensemble bras–main–pouce sur corde de La',
    keyCheckpoints: [
      'Décoller légèrement la pression du doigt pendant le glissement',
      'Faire voyager le pouce en même temps que le 1er doigt',
      'Repérer l’arrivée en 3ème position lorsque la paume frôle l’éclisse',
    ],
    keySignature: 'La majeur',
    sharpsOrFlats: 3,
    timeSignature: [4, 4],
    targetBpm: 56,
    droneMidi: 69, // La4
    pedagogicalGoal:
      'Découvrir la sensation d’un bras gauche libre en glissant lentement du Si4 (1ère) au Ré5 (3ème) puis Mi5.',
    source: 'technique',
    notes: makeNotes('td0', [
      {midi: 69, dur: 2, m: 1, b: 1, dyn: 'mf', art: 'detache', f: '0', pos: '1ère'},
      {midi: 71, dur: 2, m: 1, b: 3, dyn: 'mf', art: 'legato', f: '1', slurStart: true},
      {midi: 74, dur: 4, m: 2, b: 1, dyn: 'mf', art: 'legato', f: '1', pos: '3ème', shift: true, slurEnd: true},
      {midi: 76, dur: 2, m: 3, b: 1, dyn: 'mf', art: 'legato', f: '2', slurStart: true},
      {midi: 74, dur: 2, m: 3, b: 3, dyn: 'mf', art: 'legato', f: '1', slurEnd: true},
      {midi: 71, dur: 2, m: 4, b: 1, dyn: 'p', art: 'detache', f: '1', pos: '1ère', shift: true},
      {midi: 69, dur: 2, m: 4, b: 3, dyn: 'p', art: 'detache', f: '0'},
    ]),
  },
  {
    id: 'tech-demanche-1',
    title: 'Démanché 1ère ↔ 3ème avec note guide',
    composer: 'Parcours technique',
    pillar: 'demanche',
    level: 'debutant',
    techniqueFocus: 'Aller-retour 1ère ↔ 3ème position en rythme',
    keyCheckpoints: [
      'Glisser le 1er doigt de Si4 vers Ré5 sans serrer le manche',
      'Placer immédiatement le 2ème doigt (Mi5) en cadre de 3ème position',
      'Anticiper le retour en 1ère position par un léger recul du pouce',
    ],
    keySignature: 'Ré majeur',
    sharpsOrFlats: 2,
    timeSignature: [4, 4],
    targetBpm: 64,
    droneMidi: 69, // La4
    pedagogicalGoal:
      'Glisser librement le 1er doigt de Si4 (1ère) vers Ré5 (3ème) sur la corde de La sans serrer le pouce.',
    source: 'technique',
    notes: makeNotes('td1', [
      {midi: 69, dur: 2, m: 1, b: 1, dyn: 'mf', art: 'detache', f: '0', pos: '1ère'},
      {midi: 71, dur: 2, m: 1, b: 3, dyn: 'mf', art: 'legato', f: '1', slurStart: true},
      {midi: 74, dur: 2, m: 2, b: 1, dyn: 'mf', art: 'legato', f: '1', pos: '3ème', shift: true, slurEnd: true},
      {midi: 76, dur: 2, m: 2, b: 3, dyn: 'mf', art: 'detache', f: '2'},
      {midi: 74, dur: 2, m: 3, b: 1, dyn: 'mf', art: 'legato', f: '1', slurStart: true},
      {midi: 71, dur: 2, m: 3, b: 3, dyn: 'mf', art: 'legato', f: '1', pos: '1ère', shift: true, slurEnd: true},
      {midi: 69, dur: 4, m: 4, b: 1, dyn: 'p', art: 'detache', f: '0'},
    ]),
  },
  {
    id: 'tech-demanche-1b',
    title: 'Démanché de substitution (1er → 3ème doigt)',
    composer: 'Parcours technique',
    pillar: 'demanche',
    level: 'intermediaire',
    techniqueFocus: 'Changement de doigt pendant le démanché (méthode classique)',
    keyCheckpoints: [
      'Glisser sur le doigt de départ (1er doigt) jusqu’à la position d’arrivée',
      'Poser le 3ème doigt (Si4, puis Fa#5) seulement une fois la 3ème position atteinte',
      'Garder l’archet fluide sans à-coup pendant la substitution',
    ],
    keySignature: 'Sol majeur',
    sharpsOrFlats: 1,
    timeSignature: [4, 4],
    targetBpm: 70,
    droneMidi: 62, // Ré4
    pedagogicalGoal:
      'Réussir le démanché avec changement de doigt (1er doigt en 1ère position → 3ème doigt en 3ème position) avec une justesse immédiate.',
    source: 'technique',
    notes: makeNotes('td1b', [
      {midi: 62, dur: 1, m: 1, b: 1, dyn: 'mf', art: 'detache', f: '0', pos: '1ère'},
      {midi: 64, dur: 1, m: 1, b: 2, dyn: 'mf', art: 'legato', f: '1', slurStart: true},
      {midi: 71, dur: 2, m: 1, b: 3, dyn: 'mf', art: 'legato', f: '3', pos: '3ème', shift: true, slurEnd: true},
      {midi: 69, dur: 2, m: 2, b: 1, dyn: 'mf', art: 'detache', f: '2'},
      {midi: 67, dur: 2, m: 2, b: 3, dyn: 'mf', art: 'detache', f: '1'},
      {midi: 71, dur: 2, m: 3, b: 1, dyn: 'cresc', art: 'legato', f: '1', pos: '1ère', shift: true, slurStart: true},
      {midi: 78, dur: 2, m: 3, b: 3, dyn: 'f', art: 'legato', f: '3', pos: '3ème', shift: true, slurEnd: true},
      {midi: 74, dur: 2, m: 4, b: 1, dyn: 'decresc', art: 'detache', f: '1'},
      {midi: 71, dur: 2, m: 4, b: 3, dyn: 'p', art: 'detache', f: '1', pos: '1ère', shift: true},
    ]),
  },
  {
    id: 'tech-demanche-2',
    title: 'Navettes 1ère ↔ 2ème ↔ 4ème position',
    composer: 'Parcours technique',
    pillar: 'demanche',
    level: 'intermediaire',
    techniqueFocus: 'Positions paires (2ème et 4ème) sur corde de Ré',
    keyCheckpoints: [
      'Adapter les écarts légèrement plus resserrés dès la 2ème et 4ème position',
      'Contrôler le La4 en 4ème position par sympathie avec la corde de La à vide',
      'Soigner le retour en 2ème puis 1ère sans glissando audible',
    ],
    keySignature: 'Sol majeur',
    sharpsOrFlats: 1,
    timeSignature: [4, 4],
    targetBpm: 74,
    droneMidi: 62, // Ré4
    pedagogicalGoal:
      'Enchaîner les positions intermédiaires avec arrivée juste dès le premier contact du doigt.',
    source: 'technique',
    notes: makeNotes('td2', [
      {midi: 64, dur: 1, m: 1, b: 1, dyn: 'mf', art: 'detache', f: '1', pos: '1ère'},
      {midi: 66, dur: 1, m: 1, b: 2, dyn: 'mf', art: 'detache', f: '1', pos: '2ème', shift: true},
      {midi: 67, dur: 2, m: 1, b: 3, dyn: 'mf', art: 'detache', f: '2'},
      {midi: 69, dur: 2, m: 2, b: 1, dyn: 'f', art: 'legato', f: '1', pos: '4ème', shift: true, slurStart: true},
      {midi: 71, dur: 2, m: 2, b: 3, dyn: 'f', art: 'legato', f: '2', slurEnd: true},
      {midi: 69, dur: 1, m: 3, b: 1, dyn: 'mf', art: 'detache', f: '1'},
      {midi: 66, dur: 1, m: 3, b: 2, dyn: 'mf', art: 'detache', f: '1', pos: '2ème', shift: true},
      {midi: 64, dur: 2, m: 3, b: 3, dyn: 'p', art: 'detache', f: '1', pos: '1ère', shift: true},
      {midi: 62, dur: 4, m: 4, b: 1, dyn: 'p', art: 'detache', f: '0'},
    ]),
  },
  {
    id: 'tech-demanche-3',
    title: 'Grand saut silencieux 1ère → 5ème position',
    composer: 'Parcours technique',
    pillar: 'demanche',
    level: 'avance',
    techniqueFocus: 'Pivot du coude gauche & allègement d’archet en 5ème',
    keyCheckpoints: [
      'Passer le coude gauche sous la caisse du violon pour atteindre la 5ème position',
      'Alléger imperceptiblement l’archet au moment exact du saut',
      'Rapprocher l’archet du chevalet pour garder un timbre clair dans l’aigu',
    ],
    keySignature: 'Ré majeur',
    sharpsOrFlats: 2,
    timeSignature: [4, 4],
    targetBpm: 76,
    droneMidi: 76, // Mi5
    pedagogicalGoal:
      'Alléger la pression de l’archet pendant le grand déplacement du 1er doigt, de Fa#5 (1ère position) à Do#6 (5ème position) sur la corde de Mi.',
    source: 'technique',
    notes: makeNotes('td3', [
      {midi: 76, dur: 1, m: 1, b: 1, dyn: 'mf', art: 'detache', f: '0', pos: '1ère'},
      {midi: 78, dur: 1, m: 1, b: 2, dyn: 'mf', art: 'detache', f: '1'},
      {midi: 85, dur: 2, m: 1, b: 3, dyn: 'f', art: 'detache', f: '1', pos: '5ème', shift: true},
      {midi: 86, dur: 2, m: 2, b: 1, dyn: 'f', art: 'legato', f: '2', slurStart: true},
      {midi: 88, dur: 2, m: 2, b: 3, dyn: 'f', art: 'legato', f: '3', slurEnd: true},
      {midi: 85, dur: 2, m: 3, b: 1, dyn: 'mf', art: 'detache', f: '1'},
      {midi: 78, dur: 2, m: 3, b: 3, dyn: 'p', art: 'detache', f: '1', pos: '1ère', shift: true},
      {midi: 76, dur: 4, m: 4, b: 1, dyn: 'p', art: 'detache', f: '0'},
    ]),
  },
  {
    id: 'tech-demanche-4',
    title: 'Arpège virtuose 1ère → 3ème → 5ème → 7ème',
    composer: 'Parcours technique',
    pillar: 'demanche',
    level: 'avance',
    techniqueFocus: 'Démanchés enchaînés jusqu’à l’extrême aigu (Mi6)',
    keyCheckpoints: [
      'Glisser sur le 1er doigt de La5 (3ème) à Do#6 (5ème) puis Mi6 (7ème), en raccourcissant chaque glissé',
      'Garder le pouce bas sous le talon du manche pour libérer la main',
      'Enchaîner montée et descente sans rupture de tempo ni de son',
    ],
    keySignature: 'La majeur',
    sharpsOrFlats: 3,
    timeSignature: [4, 4],
    targetBpm: 84,
    droneMidi: 69, // La4
    pedagogicalGoal:
      'Enchaîner quatre positions (1ère, 3ème, 5ème et 7ème) en arpège chantant avec arrivée juste instantanée.',
    source: 'technique',
    notes: makeNotes('td4', [
      {midi: 69, dur: 1, m: 1, b: 1, dyn: 'mf', art: 'legato', f: '0', pos: '1ère', slurStart: true},
      {midi: 73, dur: 1, m: 1, b: 2, dyn: 'mf', art: 'legato', f: '2'},
      {midi: 76, dur: 1, m: 1, b: 3, dyn: 'cresc', art: 'legato', f: '2', pos: '3ème', shift: true},
      {midi: 81, dur: 1, m: 1, b: 4, dyn: 'cresc', art: 'legato', f: '1', slurEnd: true},
      {midi: 85, dur: 2, m: 2, b: 1, dyn: 'f', art: 'legato', f: '1', pos: '5ème', shift: true, slurStart: true},
      {midi: 88, dur: 2, m: 2, b: 3, dyn: 'f', art: 'legato', f: '1', pos: '7ème', shift: true, vib: true, slurEnd: true},
      {midi: 85, dur: 1, m: 3, b: 1, dyn: 'f', art: 'detache', f: '1', pos: '5ème', shift: true},
      {midi: 81, dur: 1, m: 3, b: 2, dyn: 'mf', art: 'detache', f: '1', pos: '3ème', shift: true},
      {midi: 76, dur: 1, m: 3, b: 3, dyn: 'mf', art: 'detache', f: '2'},
      {midi: 73, dur: 1, m: 3, b: 4, dyn: 'p', art: 'detache', f: '2', pos: '1ère', shift: true},
      {midi: 69, dur: 4, m: 4, b: 1, dyn: 'p', art: 'legato', f: '0'},
    ]),
  },

  // =========================================================================
  // 3. PARCOURS VIBRATO — 6 ÉTAPES (DÉCOUVERTE → AVANCÉ)
  // =========================================================================
  {
    id: 'tech-vibrato-0',
    title: 'Bascule lente de la phalange',
    composer: 'Parcours technique',
    pillar: 'vibrato',
    level: 'debutant',
    techniqueFocus: 'Souplesse de la dernière phalange & roulement en arrière',
    keyCheckpoints: [
      'Poser le 2ème puis le 3ème doigt en 1ère position, le poignet souple et droit',
      'Rouler la pulpe vers le sillet puis revenir exactement sur la note juste',
      'Garder l’archet long et régulier, totalement indépendant de la main gauche',
    ],
    keySignature: 'Ré majeur',
    sharpsOrFlats: 2,
    timeSignature: [4, 4],
    targetBpm: 54,
    droneMidi: 62, // Ré4
    pedagogicalGoal:
      'Découvrir le roulement souple de la dernière phalange sur des rondes calmes sans tension dans la main gauche.',
    source: 'technique',
    notes: makeNotes('tv0', [
      {midi: 66, dur: 4, m: 1, b: 1, dyn: 'mf', art: 'legato', f: '2', pos: '1ère', vib: true},
      {midi: 67, dur: 4, m: 2, b: 1, dyn: 'mf', art: 'legato', f: '3', vib: true},
      {midi: 74, dur: 4, m: 3, b: 1, dyn: 'mf', art: 'legato', f: '3', vib: true},
      {midi: 73, dur: 4, m: 4, b: 1, dyn: 'p', art: 'legato', f: '2', vib: true},
    ]),
  },
  {
    id: 'tech-vibrato-1',
    title: 'Impulsions lentes de vibrato (poignet souple)',
    composer: 'Parcours technique',
    pillar: 'vibrato',
    level: 'debutant',
    techniqueFocus: 'Régularité rythmique (2 impulsions / temps)',
    keyCheckpoints: [
      'Compter 2 balancements réguliers par temps de métronome',
      'Ne jamais serrer la base de l’index contre le manche',
      'Rester centré sur la hauteur juste au sommet de chaque oscillation',
    ],
    keySignature: 'Do majeur',
    sharpsOrFlats: 0,
    timeSignature: [4, 4],
    targetBpm: 60,
    droneMidi: 69, // La4
    pedagogicalGoal:
      'Maintenir 2 oscillations régulières par temps sur des blanches et rondes sans crisper le poignet gauche.',
    source: 'technique',
    notes: makeNotes('tv1', [
      {midi: 71, dur: 4, m: 1, b: 1, dyn: 'mf', art: 'legato', f: '1', vib: true},
      {midi: 72, dur: 4, m: 2, b: 1, dyn: 'mf', art: 'legato', f: '2', vib: true},
      {midi: 74, dur: 2, m: 3, b: 1, dyn: 'f', art: 'legato', f: '3', vib: true},
      {midi: 72, dur: 2, m: 3, b: 3, dyn: 'mf', art: 'legato', f: '2', vib: true},
      {midi: 71, dur: 4, m: 4, b: 1, dyn: 'p', art: 'legato', f: '1', vib: true},
    ]),
  },
  {
    id: 'tech-vibrato-1b',
    title: 'Égalité des 4 doigts & accélération progressive',
    composer: 'Parcours technique',
    pillar: 'vibrato',
    level: 'intermediaire',
    techniqueFocus: 'Vibrato du 4ème doigt & passage 2 → 4 impulsions',
    keyCheckpoints: [
      'Soutenir le 4ème doigt (Mi5) en rapprochant le 3ème doigt à côté de lui',
      'Passer progressivement de 2 à 4 oscillations par temps sans rétrécir le son',
      'Garder la même chaleur de timbre du 1er au 4ème doigt',
    ],
    keySignature: 'Ré majeur',
    sharpsOrFlats: 2,
    timeSignature: [4, 4],
    targetBpm: 64,
    droneMidi: 69, // La4
    pedagogicalGoal:
      'Égaliser la vitesse et la souplesse du vibrato sur les quatre doigts, en renforçant particulièrement le 4ème doigt.',
    source: 'technique',
    notes: makeNotes('tv1b', [
      {midi: 71, dur: 2, m: 1, b: 1, dyn: 'mf', art: 'legato', f: '1', vib: true},
      {midi: 73, dur: 2, m: 1, b: 3, dyn: 'mf', art: 'legato', f: '2', vib: true},
      {midi: 74, dur: 2, m: 2, b: 1, dyn: 'cresc', art: 'legato', f: '3', vib: true},
      {midi: 76, dur: 2, m: 2, b: 3, dyn: 'f', art: 'legato', f: '4', vib: true},
      {midi: 76, dur: 4, m: 3, b: 1, dyn: 'f', art: 'legato', f: '4', vib: true},
      {midi: 74, dur: 2, m: 4, b: 1, dyn: 'decresc', art: 'legato', f: '3', vib: true},
      {midi: 73, dur: 2, m: 4, b: 3, dyn: 'p', art: 'legato', f: '2', vib: true},
    ]),
  },
  {
    id: 'tech-vibrato-2',
    title: 'Vibrato continu sur liaisons chantantes',
    composer: 'Parcours technique',
    pillar: 'vibrato',
    level: 'intermediaire',
    techniqueFocus: 'Continuité du vibrato lors des changements de doigts',
    keyCheckpoints: [
      'Ne pas figer la main gauche une fraction de seconde avant le doigt suivant',
      'Transférer le poids du doigt qui part vers le doigt qui arrive',
      'Soutenir la ligne chantante avec un archet legato sans creux',
    ],
    keySignature: 'Sol majeur',
    sharpsOrFlats: 1,
    timeSignature: [4, 4],
    targetBpm: 66,
    droneMidi: 62, // Ré4
    pedagogicalGoal:
      'Relier les doigts sans interrompre le balancement du vibrato lors du passage d’une note à la suivante.',
    source: 'technique',
    notes: makeNotes('tv2', [
      {midi: 66, dur: 2, m: 1, b: 1, dyn: 'mf', art: 'legato', f: '2', vib: true, slurStart: true},
      {midi: 67, dur: 2, m: 1, b: 3, dyn: 'mf', art: 'legato', f: '3', vib: true, slurEnd: true},
      {midi: 71, dur: 2, m: 2, b: 1, dyn: 'cresc', art: 'legato', f: '1', vib: true, slurStart: true},
      {midi: 72, dur: 2, m: 2, b: 3, dyn: 'f', art: 'legato', f: '2', vib: true, slurEnd: true},
      {midi: 74, dur: 2, m: 3, b: 1, dyn: 'f', art: 'legato', f: '3', vib: true, slurStart: true},
      {midi: 71, dur: 2, m: 3, b: 3, dyn: 'decresc', art: 'legato', f: '1', vib: true, slurEnd: true},
      {midi: 67, dur: 4, m: 4, b: 1, dyn: 'p', art: 'legato', f: '3', vib: true},
    ]),
  },
  {
    id: 'tech-vibrato-3',
    title: 'Amplitude expressive (senza vibrato → espressivo)',
    composer: 'Parcours technique',
    pillar: 'vibrato',
    level: 'avance',
    techniqueFocus: 'Dosage de la largeur et de la vitesse selon la nuance',
    keyCheckpoints: [
      'Commencer mesure 1 en son pur sans vibrato (senza vibrato)',
      'Élargir progressivement l’oscillation au sommet du crescendo forte',
      'Resserrer puis calmer le vibrato dans le decrescendo final',
    ],
    keySignature: 'Ré majeur',
    sharpsOrFlats: 2,
    timeSignature: [4, 4],
    targetBpm: 62,
    droneMidi: 69, // La4
    pedagogicalGoal:
      'Démarrer piano avec un son pur puis élargir progressivement la vitesse et l’amplitude du vibrato dans le crescendo.',
    source: 'technique',
    notes: makeNotes('tv3', [
      {midi: 73, dur: 4, m: 1, b: 1, dyn: 'p', art: 'legato', f: '2', vib: false},
      {midi: 74, dur: 2, m: 2, b: 1, dyn: 'cresc', art: 'legato', f: '3', vib: true, slurStart: true},
      {midi: 78, dur: 2, m: 2, b: 3, dyn: 'f', art: 'legato', f: '1', vib: true, slurEnd: true},
      {midi: 76, dur: 2, m: 3, b: 1, dyn: 'f', art: 'legato', f: '4', vib: true, slurStart: true},
      {midi: 73, dur: 2, m: 3, b: 3, dyn: 'decresc', art: 'legato', f: '2', vib: true, slurEnd: true},
      {midi: 74, dur: 4, m: 4, b: 1, dyn: 'p', art: 'legato', f: '3', vib: true},
    ]),
  },
  {
    id: 'tech-vibrato-4',
    title: 'Cantabile lyrique en 3ème & 5ème position',
    composer: 'Parcours technique',
    pillar: 'vibrato',
    level: 'avance',
    techniqueFocus: 'Vibrato serré dans l’aigu & démanchés vibrés',
    keyCheckpoints: [
      'Réduire légèrement l’amplitude en 5ème position pour ne pas fausser la hauteur',
      'Conserver un vibrato intense et serré sur le La5 forte et le Si5 (corde de La, 5ème position)',
      'Enchaîner le démanché descendant sans couper la vibration sonore',
    ],
    keySignature: 'Mi mineur',
    sharpsOrFlats: 1,
    timeSignature: [4, 4],
    targetBpm: 66,
    droneMidi: 76, // Mi5
    pedagogicalGoal:
      'Sculpter une phrase cantabile dans l’aigu en adaptant finesse et rapidité du vibrato aux positions hautes.',
    source: 'technique',
    notes: makeNotes('tv4', [
      {midi: 76, dur: 2, m: 1, b: 1, dyn: 'p', art: 'legato', f: '2', pos: '3ème', vib: true, slurStart: true},
      {midi: 78, dur: 2, m: 1, b: 3, dyn: 'cresc', art: 'legato', f: '3', vib: true, slurEnd: true},
      {midi: 81, dur: 3, m: 2, b: 1, dyn: 'f', art: 'legato', f: '3', pos: '5ème', shift: true, vib: true, slurStart: true},
      {midi: 83, dur: 1, m: 2, b: 4, dyn: 'f', art: 'legato', f: '4', vib: true, slurEnd: true},
      {midi: 79, dur: 2, m: 3, b: 1, dyn: 'decresc', art: 'legato', f: '2', vib: true, slurStart: true},
      {midi: 78, dur: 2, m: 3, b: 3, dyn: 'p', art: 'legato', f: '1', vib: true, slurEnd: true},
      {midi: 76, dur: 4, m: 4, b: 1, dyn: 'p', art: 'legato', f: '2', pos: '3ème', shift: true, vib: true},
    ]),
  },

  // =========================================================================
  // 4. PARCOURS COUPS D'ARCHET & DYNAMIQUES — 6 ÉTAPES
  // =========================================================================
  {
    id: 'tech-archet-0',
    title: 'Cordes à vide : archet droit talon → pointe',
    composer: 'Parcours technique',
    pillar: 'archet_dynamiques',
    level: 'debutant',
    techniqueFocus: 'Trajectoire parallèle au chevalet & vitesse uniforme',
    keyCheckpoints: [
      'Tirer et pousser tout l’archet à vitesse constante sans accélérer au milieu',
      'Garder la mèche à mi-chemin entre la touche et le chevalet',
      'Changer de corde par un mouvement souple de l’avant-bras et du coude',
    ],
    keySignature: 'Sol majeur',
    sharpsOrFlats: 1,
    timeSignature: [4, 4],
    targetBpm: 64,
    droneMidi: 62, // Ré4
    pedagogicalGoal:
      'Produire un son plein, homogène et droit du talon à la pointe sur les quatre cordes à vide.',
    source: 'technique',
    notes: makeNotes('ta0', [
      {midi: 55, dur: 2, m: 1, b: 1, dyn: 'mf', art: 'detache', f: '0'},
      {midi: 62, dur: 2, m: 1, b: 3, dyn: 'mf', art: 'detache', f: '0'},
      {midi: 69, dur: 2, m: 2, b: 1, dyn: 'mf', art: 'detache', f: '0'},
      {midi: 76, dur: 2, m: 2, b: 3, dyn: 'mf', art: 'detache', f: '0'},
      {midi: 69, dur: 2, m: 3, b: 1, dyn: 'p', art: 'detache', f: '0'},
      {midi: 62, dur: 2, m: 3, b: 3, dyn: 'p', art: 'detache', f: '0'},
      {midi: 55, dur: 4, m: 4, b: 1, dyn: 'mf', art: 'detache', f: '0'},
    ]),
  },
  {
    id: 'tech-archet-1',
    title: 'Détaché régulier & contraste piano / forte',
    composer: 'Parcours technique',
    pillar: 'archet_dynamiques',
    level: 'debutant',
    techniqueFocus: 'Contrôle du poids d’archet & point de contact',
    keyCheckpoints: [
      'Jouer piano près de la touche avec un bras droit suspendu et léger',
      'Basculer vers le chevalet en forte en utilisant le poids naturel du bras',
      'Éviter d’écraser la corde lors des changements de sens d’archet',
    ],
    keySignature: 'Ré majeur',
    sharpsOrFlats: 2,
    timeSignature: [4, 4],
    targetBpm: 80,
    droneMidi: 69, // La4
    pedagogicalGoal:
      'Marquer une vraie différence d’énergie entre piano (archet léger près de la touche) et forte (poids vers le chevalet).',
    source: 'technique',
    notes: makeNotes('ta1', [
      {midi: 69, dur: 1, m: 1, b: 1, dyn: 'p', art: 'detache', f: '0'},
      {midi: 71, dur: 1, m: 1, b: 2, dyn: 'p', art: 'detache', f: '1'},
      {midi: 73, dur: 1, m: 1, b: 3, dyn: 'p', art: 'detache', f: '2'},
      {midi: 74, dur: 1, m: 1, b: 4, dyn: 'p', art: 'detache', f: '3'},
      {midi: 76, dur: 1, m: 2, b: 1, dyn: 'f', art: 'detache', f: '0'},
      {midi: 74, dur: 1, m: 2, b: 2, dyn: 'f', art: 'detache', f: '3'},
      {midi: 73, dur: 1, m: 2, b: 3, dyn: 'f', art: 'detache', f: '2'},
      {midi: 71, dur: 1, m: 2, b: 4, dyn: 'f', art: 'detache', f: '1'},
      {midi: 69, dur: 2, m: 3, b: 1, dyn: 'p', art: 'legato', f: '0', slurStart: true},
      {midi: 74, dur: 2, m: 3, b: 3, dyn: 'f', art: 'legato', f: '3', slurEnd: true},
      {midi: 69, dur: 4, m: 4, b: 1, dyn: 'mf', art: 'detache', f: '0'},
    ]),
  },
  {
    id: 'tech-archet-1b',
    title: 'Legato chantant & changements de cordes liés',
    composer: 'Parcours technique',
    pillar: 'archet_dynamiques',
    level: 'intermediaire',
    techniqueFocus: 'Liaisons par 2 et par 4 & distribution d’archet',
    keyCheckpoints: [
      'Répartir équitablement la longueur d’archet entre les 4 notes liées',
      'Arrondir le passage entre corde de Ré et corde de La sans accent parasite',
      'Gérer un crescendo progressif sur un seul archet lié',
    ],
    keySignature: 'Do majeur',
    sharpsOrFlats: 0,
    timeSignature: [4, 4],
    targetBpm: 76,
    droneMidi: 62, // Ré4
    pedagogicalGoal:
      'Relier des groupes de 2 puis 4 notes sur deux cordes avec une conduite d’archet souple et un crescendo homogène.',
    source: 'technique',
    notes: makeNotes('ta1b', [
      {midi: 64, dur: 1, m: 1, b: 1, dyn: 'p', art: 'legato', f: '1', slurStart: true},
      {midi: 67, dur: 1, m: 1, b: 2, dyn: 'p', art: 'legato', f: '3', slurEnd: true},
      {midi: 69, dur: 1, m: 1, b: 3, dyn: 'mf', art: 'legato', f: '0', slurStart: true},
      {midi: 72, dur: 1, m: 1, b: 4, dyn: 'mf', art: 'legato', f: '2', slurEnd: true},
      {midi: 74, dur: 1, m: 2, b: 1, dyn: 'cresc', art: 'legato', f: '3', slurStart: true},
      {midi: 72, dur: 1, m: 2, b: 2, dyn: 'cresc', art: 'legato', f: '2'},
      {midi: 71, dur: 1, m: 2, b: 3, dyn: 'f', art: 'legato', f: '1'},
      {midi: 69, dur: 1, m: 2, b: 4, dyn: 'f', art: 'legato', f: '0', slurEnd: true},
      {midi: 67, dur: 1, m: 3, b: 1, dyn: 'decresc', art: 'legato', f: '3', slurStart: true},
      {midi: 65, dur: 1, m: 3, b: 2, dyn: 'decresc', art: 'legato', f: '2'},
      {midi: 64, dur: 1, m: 3, b: 3, dyn: 'p', art: 'legato', f: '1'},
      {midi: 62, dur: 1, m: 3, b: 4, dyn: 'p', art: 'legato', f: '0', slurEnd: true},
      {midi: 60, dur: 4, m: 4, b: 1, dyn: 'p', art: 'legato', f: '3'},
    ]),
  },
  {
    id: 'tech-archet-2',
    title: 'Martelé, Staccato & Crescendo mesuré',
    composer: 'Parcours technique',
    pillar: 'archet_dynamiques',
    level: 'intermediaire',
    techniqueFocus: 'Mordant d’attaque, arrêts nets & relâchement immédiat',
    keyCheckpoints: [
      'Mordre la corde avant de lancer l’archet en martelé puis relâcher aussitôt',
      'Laisser un vrai micro-silence entre chaque note staccato',
      'Dosage progressif du crescendo sur les 4 temps de la mesure 2',
    ],
    keySignature: 'Sol majeur',
    sharpsOrFlats: 1,
    timeSignature: [4, 4],
    targetBpm: 88,
    droneMidi: 62, // Ré4
    pedagogicalGoal:
      'Produire des attaques franches suivies de micro-silences nets en martelé/staccato, puis un crescendo progressif.',
    source: 'technique',
    notes: makeNotes('ta2', [
      {midi: 67, dur: 1, m: 1, b: 1, dyn: 'mf', art: 'martele', f: '3'},
      {midi: 69, dur: 1, m: 1, b: 2, dyn: 'mf', art: 'martele', f: '0'},
      {midi: 71, dur: 1, m: 1, b: 3, dyn: 'mf', art: 'staccato', f: '1'},
      {midi: 74, dur: 1, m: 1, b: 4, dyn: 'mf', art: 'staccato', f: '3'},
      {midi: 71, dur: 1, m: 2, b: 1, dyn: 'p', art: 'staccato', f: '1'},
      {midi: 72, dur: 1, m: 2, b: 2, dyn: 'cresc', art: 'staccato', f: '2'},
      {midi: 74, dur: 1, m: 2, b: 3, dyn: 'cresc', art: 'staccato', f: '3'},
      {midi: 76, dur: 1, m: 2, b: 4, dyn: 'f', art: 'martele', f: '0'},
      {midi: 74, dur: 2, m: 3, b: 1, dyn: 'f', art: 'legato', f: '3', slurStart: true},
      {midi: 71, dur: 2, m: 3, b: 3, dyn: 'decresc', art: 'legato', f: '1', slurEnd: true},
      {midi: 67, dur: 4, m: 4, b: 1, dyn: 'p', art: 'detache', f: '3'},
    ]),
  },
  {
    id: 'tech-archet-3',
    title: 'Spiccato léger & dynamique rebondie',
    composer: 'Parcours technique',
    pillar: 'archet_dynamiques',
    level: 'avance',
    techniqueFocus: 'Rebond naturel au point d’équilibre & souplesse digitale',
    keyCheckpoints: [
      'Trouver la zone de rebond naturel (tiers inférieur de l’archet)',
      'Amortir le rebond avec la souplesse des doigts droits sans raidir le poignet',
      'Passer du spiccato aérien piano à l’éclat forte puis au martelé',
    ],
    keySignature: 'Do majeur',
    sharpsOrFlats: 0,
    timeSignature: [4, 4],
    targetBpm: 104,
    droneMidi: 69, // La4
    pedagogicalGoal:
      'Laisser rebondir la baguette au point d’équilibre avec régularité rythmique et légèreté piano puis éclat forte.',
    source: 'technique',
    notes: makeNotes('ta3', [
      {midi: 69, dur: 0.5, m: 1, b: 1, dyn: 'p', art: 'spiccato', f: '0'},
      {midi: 71, dur: 0.5, m: 1, b: 1.5, dyn: 'p', art: 'spiccato', f: '1'},
      {midi: 72, dur: 0.5, m: 1, b: 2, dyn: 'p', art: 'spiccato', f: '2'},
      {midi: 74, dur: 0.5, m: 1, b: 2.5, dyn: 'p', art: 'spiccato', f: '3'},
      {midi: 76, dur: 1, m: 1, b: 3, dyn: 'mf', art: 'spiccato', f: '0'},
      {midi: 74, dur: 1, m: 1, b: 4, dyn: 'mf', art: 'spiccato', f: '3'},
      {midi: 72, dur: 0.5, m: 2, b: 1, dyn: 'cresc', art: 'spiccato', f: '2'},
      {midi: 74, dur: 0.5, m: 2, b: 1.5, dyn: 'cresc', art: 'spiccato', f: '3'},
      {midi: 76, dur: 0.5, m: 2, b: 2, dyn: 'f', art: 'spiccato', f: '0'},
      {midi: 77, dur: 0.5, m: 2, b: 2.5, dyn: 'f', art: 'spiccato', f: '1'},
      {midi: 79, dur: 2, m: 2, b: 3, dyn: 'f', art: 'martele', f: '2'},
      {midi: 76, dur: 1, m: 3, b: 1, dyn: 'mf', art: 'spiccato', f: '0'},
      {midi: 72, dur: 1, m: 3, b: 2, dyn: 'mf', art: 'spiccato', f: '2'},
      {midi: 71, dur: 2, m: 3, b: 3, dyn: 'p', art: 'detache', f: '1'},
      {midi: 69, dur: 4, m: 4, b: 1, dyn: 'p', art: 'detache', f: '0'},
    ]),
  },
  {
    id: 'tech-archet-4',
    title: 'Rebond sur deux cordes, bariolage & contrastes',
    composer: 'Parcours technique',
    pillar: 'archet_dynamiques',
    level: 'avance',
    techniqueFocus: 'Changements de cordes rebondis, subito piano & martelé',
    keyCheckpoints: [
      'Maintenir le poignet droit souple sur les allers-retours rapides La–Mi',
      'Réussir le subito piano net à la mesure 3 sans perdre la pulsation',
      'Garder les attaques martelées de la mesure 2 brillantes puis finir sur un son plein et tenu',
    ],
    keySignature: 'Ré mineur',
    sharpsOrFlats: -1,
    timeSignature: [4, 4],
    targetBpm: 112,
    droneMidi: 62, // Ré4
    pedagogicalGoal:
      'Enchaîner croches sautillées sur changements de cordes, contrastes subito piano et attaques martelées de concert.',
    source: 'technique',
    notes: makeNotes('ta4', [
      {midi: 74, dur: 0.5, m: 1, b: 1, dyn: 'f', art: 'spiccato', f: '3'},
      {midi: 76, dur: 0.5, m: 1, b: 1.5, dyn: 'f', art: 'spiccato', f: '0'},
      {midi: 77, dur: 0.5, m: 1, b: 2, dyn: 'f', art: 'spiccato', f: '1'},
      {midi: 76, dur: 0.5, m: 1, b: 2.5, dyn: 'f', art: 'spiccato', f: '0'},
      {midi: 74, dur: 0.5, m: 1, b: 3, dyn: 'f', art: 'spiccato', f: '3'},
      {midi: 76, dur: 0.5, m: 1, b: 3.5, dyn: 'f', art: 'spiccato', f: '0'},
      {midi: 81, dur: 1, m: 1, b: 4, dyn: 'f', art: 'martele', f: '3'},
      {midi: 79, dur: 0.5, m: 2, b: 1, dyn: 'mf', art: 'spiccato', f: '2'},
      {midi: 76, dur: 0.5, m: 2, b: 1.5, dyn: 'mf', art: 'spiccato', f: '0'},
      {midi: 77, dur: 0.5, m: 2, b: 2, dyn: 'mf', art: 'spiccato', f: '1'},
      {midi: 76, dur: 0.5, m: 2, b: 2.5, dyn: 'mf', art: 'spiccato', f: '0'},
      {midi: 73, dur: 1, m: 2, b: 3, dyn: 'f', art: 'martele', f: '2'},
      {midi: 74, dur: 1, m: 2, b: 4, dyn: 'f', art: 'martele', f: '3'},
      {midi: 74, dur: 0.5, m: 3, b: 1, dyn: 'p', art: 'spiccato', f: '3'},
      {midi: 76, dur: 0.5, m: 3, b: 1.5, dyn: 'p', art: 'spiccato', f: '0'},
      {midi: 77, dur: 0.5, m: 3, b: 2, dyn: 'cresc', art: 'spiccato', f: '1'},
      {midi: 79, dur: 0.5, m: 3, b: 2.5, dyn: 'cresc', art: 'spiccato', f: '2'},
      {midi: 81, dur: 2, m: 3, b: 3, dyn: 'f', art: 'legato', f: '3', vib: true},
      {midi: 74, dur: 4, m: 4, b: 1, dyn: 'f', art: 'detache', f: '3'},
    ]),
  },
];

export const STARTER_REPERTOIRE: ScorePiece[] = [
  {
    id: 'rep-menuet-sol',
    pathLevel: 2,
    title: 'Menuet en Sol majeur (extrait)',
    composer: 'Christian Petzold · Cahier d’Anna Magdalena',
    pillar: 'repertoire',
    level: 'debutant',
    keySignature: 'Sol majeur',
    sharpsOrFlats: 1,
    timeSignature: [3, 4],
    targetBpm: 92,
    droneMidi: 55,
    pedagogicalGoal:
      'Alterner élégamment noires détachées et croches liées tout en marquant la reprise en écho piano.',
    source: 'repertoire',
    notes: makeNotes('rmg', [
      {midi: 74, dur: 1, m: 1, b: 1, dyn: 'mf', art: 'detache', f: '3'},
      {midi: 67, dur: 0.5, m: 1, b: 2, dyn: 'mf', art: 'legato', f: '3', slurStart: true},
      {midi: 69, dur: 0.5, m: 1, b: 2.5, dyn: 'mf', art: 'legato', f: '0'},
      {midi: 71, dur: 0.5, m: 1, b: 3, dyn: 'mf', art: 'legato', f: '1'},
      {midi: 72, dur: 0.5, m: 1, b: 3.5, dyn: 'mf', art: 'legato', f: '2', slurEnd: true},
      {midi: 74, dur: 1, m: 2, b: 1, dyn: 'f', art: 'detache', f: '3'},
      {midi: 67, dur: 1, m: 2, b: 2, dyn: 'mf', art: 'staccato', f: '3'},
      {midi: 67, dur: 1, m: 2, b: 3, dyn: 'mf', art: 'staccato', f: '3'},
      {midi: 76, dur: 1, m: 3, b: 1, dyn: 'p', art: 'detache', f: '0'},
      {midi: 72, dur: 0.5, m: 3, b: 2, dyn: 'p', art: 'legato', f: '2', slurStart: true},
      {midi: 74, dur: 0.5, m: 3, b: 2.5, dyn: 'p', art: 'legato', f: '3'},
      {midi: 76, dur: 0.5, m: 3, b: 3, dyn: 'p', art: 'legato', f: '0'},
      {midi: 78, dur: 0.5, m: 3, b: 3.5, dyn: 'p', art: 'legato', f: '1', slurEnd: true},
      {midi: 79, dur: 1, m: 4, b: 1, dyn: 'f', art: 'detache', f: '2'},
      {midi: 67, dur: 1, m: 4, b: 2, dyn: 'mf', art: 'staccato', f: '3'},
      {midi: 67, dur: 1, m: 4, b: 3, dyn: 'mf', art: 'staccato', f: '3'},
    ]),
  },
  {
    id: 'rep-gavotte-re',
    pathLevel: 3,
    title: 'Gavotte en Ré majeur (extrait)',
    composer: 'François-Joseph Gossec',
    pillar: 'repertoire',
    level: 'intermediaire',
    keySignature: 'Ré majeur',
    sharpsOrFlats: 2,
    timeSignature: [4, 4],
    targetBpm: 96,
    droneMidi: 62,
    pedagogicalGoal:
      'Maintenir un staccato pétillant et léger sur les croches et soigner la justesse du Do#.',
    source: 'repertoire',
    notes: makeNotes('rgr', [
      {midi: 74, dur: 1, m: 1, b: 1, dyn: 'mf', art: 'staccato', f: '3'},
      {midi: 73, dur: 1, m: 1, b: 2, dyn: 'mf', art: 'staccato', f: '2'},
      {midi: 74, dur: 1, m: 1, b: 3, dyn: 'mf', art: 'staccato', f: '3'},
      {midi: 69, dur: 1, m: 1, b: 4, dyn: 'mf', art: 'staccato', f: '0'},
      {midi: 71, dur: 1, m: 2, b: 1, dyn: 'f', art: 'martele', f: '1'},
      {midi: 67, dur: 1, m: 2, b: 2, dyn: 'mf', art: 'staccato', f: '3'},
      {midi: 69, dur: 2, m: 2, b: 3, dyn: 'mf', art: 'detache', f: '0'},
      {midi: 74, dur: 1, m: 3, b: 1, dyn: 'p', art: 'staccato', f: '3'},
      {midi: 76, dur: 1, m: 3, b: 2, dyn: 'cresc', art: 'staccato', f: '0'},
      {midi: 78, dur: 1, m: 3, b: 3, dyn: 'cresc', art: 'staccato', f: '1'},
      {midi: 79, dur: 1, m: 3, b: 4, dyn: 'f', art: 'martele', f: '2'},
      {midi: 78, dur: 2, m: 4, b: 1, dyn: 'f', art: 'legato', f: '1', slurStart: true},
      {midi: 74, dur: 2, m: 4, b: 3, dyn: 'mf', art: 'legato', f: '3', slurEnd: true},
    ]),
  },
  {
    id: 'rep-kayser-etude',
    pathLevel: 5,
    title: 'Étude n° 1 en Do majeur (extrait)',
    composer: 'Heinrich Ernst Kayser, Op. 20',
    pillar: 'repertoire',
    level: 'intermediaire',
    keySignature: 'Do majeur',
    sharpsOrFlats: 0,
    timeSignature: [4, 4],
    targetBpm: 92,
    droneMidi: 69,
    pedagogicalGoal:
      'Travailler la conduite d’archet ample en détaché-martelé avec crescendos rigoureux sur les montées.',
    source: 'repertoire',
    notes: makeNotes('rke', [
      {midi: 60, dur: 1, m: 1, b: 1, dyn: 'mf', art: 'martele', f: '3'},
      {midi: 64, dur: 1, m: 1, b: 2, dyn: 'mf', art: 'martele', f: '1'},
      {midi: 67, dur: 1, m: 1, b: 3, dyn: 'cresc', art: 'martele', f: '3'},
      {midi: 72, dur: 1, m: 1, b: 4, dyn: 'f', art: 'martele', f: '2'},
      {midi: 71, dur: 1, m: 2, b: 1, dyn: 'f', art: 'detache', f: '1'},
      {midi: 67, dur: 1, m: 2, b: 2, dyn: 'mf', art: 'detache', f: '3'},
      {midi: 69, dur: 1, m: 2, b: 3, dyn: 'mf', art: 'detache', f: '0'},
      {midi: 65, dur: 1, m: 2, b: 4, dyn: 'p', art: 'detache', f: '2'},
      {midi: 64, dur: 1, m: 3, b: 1, dyn: 'p', art: 'legato', f: '1', slurStart: true},
      {midi: 67, dur: 1, m: 3, b: 2, dyn: 'cresc', art: 'legato', f: '3'},
      {midi: 72, dur: 1, m: 3, b: 3, dyn: 'cresc', art: 'legato', f: '2'},
      {midi: 76, dur: 1, m: 3, b: 4, dyn: 'f', art: 'legato', f: '0', slurEnd: true},
      {midi: 72, dur: 4, m: 4, b: 1, dyn: 'f', art: 'detache', f: '2', vib: true},
    ]),
  },
];

/**
 * Répertoire affiché : celui de l'élève, plus les airs progressifs fournis avec l'app
 * (ils viennent du code et ne sont pas enregistrés, sauf si l'élève les modifie).
 * Les morceaux fournis reçoivent leur niveau du parcours s'il manque (anciennes données).
 */
const BUILT_IN_PATH_LEVEL = new Map(
  [...STARTER_REPERTOIRE, ...REPERTOIRE_PATH].map((p) => [p.id, p.pathLevel]),
);
export function withBuiltInRepertoire(stored: ScorePiece[]): ScorePiece[] {
  const ids = new Set(stored.map((p) => p.id));
  const own = stored.map((p) =>
    p.pathLevel === undefined && BUILT_IN_PATH_LEVEL.get(p.id) !== undefined
      ? {...p, pathLevel: BUILT_IN_PATH_LEVEL.get(p.id)}
      : p,
  );
  return [...own, ...REPERTOIRE_PATH.filter((p) => !ids.has(p.id))];
}

export const INITIAL_LESSON_REPORTS: LessonReport[] = [
  {
    id: 'lesson-demo-1',
    title: 'Cours hebdomadaire — Menuet & 3ème position',
    teacherName: 'Claire Moreau (Professeur)',
    dateIso: new Date(Date.now() - 1000 * 60 * 60 * 48).toISOString(),
    durationSec: 2700,
    transcript:
      'Très bon son sur la corde de Ré aujourd’hui. Sur le Menuet en Sol majeur, mesure 3, le Fa# reste légèrement bas avant le Sol : serre bien le 1er et le 2ème doigt. Pense aussi à relâcher le pouce gauche avant de monter en 3ème position et à bien marquer l’écho piano mesure 3.',
    summary:
      'Séance axée sur la précision des demi-tons en Sol majeur et l’initiation fluide au démanché 1ère → 3ème position. Le son de base est bien posé ; priorité cette semaine à la justesse du Fa# et aux contrastes de nuances.',
    piecesWorked: ['Menuet en Sol majeur', 'Tétracorde de Ré', 'Démanché 1ère ↔ 3ème'],
    strengths: [
      'Archet droit et son plein sur les cordes à vide',
      'Pulsation régulière à 3 temps dans le Menuet',
    ],
    markers: [
      {id: 'm1', timeSec: 420, category: 'Justesse', note: 'Fa# trop bas mesure 3'},
      {id: 'm2', timeSec: 1180, category: 'Doigté', note: 'Pouce souple en 3ème position'},
      {id: 'm3', timeSec: 1940, category: 'Nuance', note: 'Écho piano plus contrasté'},
    ],
    workPoints: [
      {
        id: 'wp-demo-1',
        lessonId: 'lesson-demo-1',
        title: 'Serrer le demi-ton Fa#–Sol sur corde de Mi',
        detail:
          'Jouer lentement avec bourdon de Sol en vérifiant que le Fa# n’est pas trop bas avant la résolution sur Sol.',
        measureRef: 'Menuet · Mesure 3',
        pillar: 'justesse',
        pillarConfidence: 0.94,
        priorityScore: 88,
        priorityLabel: 'Priorité immédiate',
        pinnedToDesk: true,
        recommendedExerciseId: 'tech-justesse-2',
        status: 'a_travailler',
      },
      {
        id: 'wp-demo-2',
        lessonId: 'lesson-demo-1',
        title: 'Glissando léger 1ère → 3ème sans serrer le pouce',
        detail:
          'Faire entendre la note guide du 1er doigt (Si4 vers Ré5) à tempo lent avant d’accélérer.',
        measureRef: 'Exercice Démanché · Mesures 1–2',
        pillar: 'demanche',
        pillarConfidence: 0.92,
        priorityScore: 76,
        priorityLabel: 'Priorité immédiate',
        pinnedToDesk: true,
        recommendedExerciseId: 'tech-demanche-1',
        status: 'a_travailler',
      },
      {
        id: 'wp-demo-3',
        lessonId: 'lesson-demo-1',
        title: 'Contraster nettement l’écho piano',
        detail:
          'Rapprocher l’archet de la touche et alléger le bras droit pour un vrai piano après le forte.',
        measureRef: 'Menuet · Mesures 2–3',
        pillar: 'archet_dynamiques',
        pillarConfidence: 0.89,
        priorityScore: 64,
        priorityLabel: 'Priorité élevée',
        pinnedToDesk: true,
        recommendedExerciseId: 'tech-archet-1',
        status: 'en_cours',
      },
    ],
  },
];
