/**
 * « Reproduire la note » : L'Archet joue une note, l'élève la chante ou la joue, le micro
 * mesure l'écart. Former l'oreille en chantant avant de jouer (Colourstrings, Schéma
 * national 2008) : on entend la note dans sa tête avant de la chercher sur la corde.
 *
 * Module pur : l'écoute reçoit les trames du micro et rend un résultat une fois la note
 * tenue assez longtemps.
 */

export type EchoMode = 'voix' | 'violon';

/** Notes proposées au violon : gamme de Sol en première position, du Sol grave au Mi aigu. */
export const ECHO_POOL = [55, 57, 59, 60, 62, 64, 66, 67, 69, 71, 72, 74, 76];
/**
 * À la voix : du Mi 4 au Do 5. Une voix grave les chante une octave plus bas (Mi 3 à Do 4),
 * encore au-dessus du plancher de détection du micro (MIN_PITCH_HZ, 155 Hz).
 */
export const ECHO_VOICE_POOL = [64, 66, 67, 69, 71, 72];
export const ECHO_ROUNDS = 8;

/** Trames ignorées au début (l'attaque, où la hauteur se pose). */
const ATTACK_FRAMES = 6;
/** Trames tenues nécessaires pour juger (~0,5 s à 60 trames/s). */
const HELD_FRAMES = 30;
const MIN_CLARITY = 0.8;

export interface EchoResult {
  /** Écart en cents par rapport à la note jouée par L'Archet (octave ramenée pour la voix). */
  cents: number;
  /** Octaves d'écart (voix : on chante souvent une octave plus bas, ce n'est pas une faute). */
  octaves: number;
}

export function pickEchoNote(previous: number | null, mode: EchoMode, rand: () => number = Math.random): number {
  const pool = (mode === 'voix' ? ECHO_VOICE_POOL : ECHO_POOL).filter((m) => m !== previous);
  return pool[Math.floor(rand() * pool.length)];
}

/** Écart, en cents, d'une hauteur chantée ou jouée par rapport à la cible. */
export function echoError(targetMidi: number, playedMidiFloat: number, mode: EchoMode): EchoResult {
  const diff = (playedMidiFloat - targetMidi) * 100;
  if (mode === 'violon') return {cents: Math.round(diff), octaves: 0};
  const octaves = Math.round(diff / 1200);
  return {cents: Math.round(diff - octaves * 1200), octaves};
}

export function echoVerdict(cents: number): 'juste' | 'proche' | 'loin' {
  const a = Math.abs(cents);
  return a <= 15 ? 'juste' : a <= 40 ? 'proche' : 'loin';
}

/** Écoute une réponse : rend un résultat dès qu'une note est tenue ~0,5 s. */
export class EchoListener {
  private run: number[] = [];

  constructor(
    private readonly targetMidi: number,
    private readonly mode: EchoMode,
  ) {}

  feed(midi: number | null, cents: number, clarity: number): EchoResult | null {
    if (midi === null || clarity < MIN_CLARITY) {
      this.run = [];
      return null;
    }
    const m = midi + cents / 100;
    // Un saut de plus d'un demi-ton : c'est une nouvelle note, on repart de zéro.
    if (this.run.length > 0 && Math.abs(m - this.run[this.run.length - 1]) > 0.6) this.run = [];
    this.run.push(m);
    if (this.run.length < ATTACK_FRAMES + HELD_FRAMES) return null;
    const held = this.run.slice(ATTACK_FRAMES).sort((a, b) => a - b);
    const median = held[Math.floor(held.length / 2)];
    this.run = [];
    return echoError(this.targetMidi, median, this.mode);
  }
}

/** Écart moyen (en valeur absolue) d'une séance. */
export function meanAbsCents(results: EchoResult[]): number | null {
  if (results.length === 0) return null;
  return Math.round(results.reduce((s, r) => s + Math.abs(r.cents), 0) / results.length);
}
