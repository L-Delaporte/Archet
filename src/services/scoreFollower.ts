/**
 * Suivi de la partition dans les modes « Attente » et « Souple » : quelle note l'élève joue-t-il,
 * et à quelle note revient chaque trame du micro ?
 *
 * Le curseur ne change pas de note en même temps que l'élève :
 * - en Attente, il avance dès que la note est tenue juste 0,2 s, alors qu'elle sonne encore (un
 *   vibrato est jugé sur son centre, ce qui demande 0,45 s) ;
 * - en Souple, il avance quand il a reconnu la note suivante, donc un peu après son début, ou
 *   après un temps limite si l'élève tient la note plus longtemps qu'écrit.
 * Ranger chaque trame dans la note sous le curseur accusait donc des notes justes. Ici, le son
 * qui continue reste à la note qui l'a produit, et la note suivante commence quand on l'entend.
 *
 * Seul un son ININTERROMPU change de note : après un vrai arrêt ou un changement de hauteur, ce
 * que l'élève joue compte pour la note attendue, même si c'est une fausse note.
 *
 * Module pur, sans React : testé dans scoreFollower.test.ts. Les prises au métronome suivent un
 * autre chemin (phraseAlignment.ts).
 */
import type {ScoreNote} from '../types';
import type {LiveAudioFrame} from './audioEngine';
import {isChord, isJudged, samePitches, slurredFromPrevious, soundsLikeChord} from './chords';

export interface FollowerOptions {
  mode: 'wait' | 'flexible';
  notes: ScoreNote[];
  beatMs: number;
  /** Écart en cents entre cette fréquence et la note, dans le tempérament choisi. */
  centsFrom: (frequency: number, note: ScoreNote) => number;
  /** Attente : écart accepté pour passer à la note suivante. */
  waitToleranceCents: number;
}

export interface FollowerStep {
  /** Le curseur a changé de note, ou la phrase est finie. */
  moved: boolean;
  /** Attente : écart de la note jouée, mesuré au centre du vibrato, tant qu'elle n'est pas juste. */
  offByCents: number | null;
}

/** Attente : durée pendant laquelle la note doit être tenue juste. */
const HOLD_MS = 220;
/** Une oscillation complète de vibrato, même lent : la moyenne sur cette durée en donne le centre. */
const VIBRATO_MS = 250;
/** Souple : écart accepté pour reconnaître la note suivante. */
const NEXT_NOTE_CENTS = 45;
/** Trames de suite qu'il faut pour croire à un changement (environ 50 ms). */
const SURE_FRAMES = 3;
/** Un son qui bouge de moins que ça (en demi-tons) est toujours la même note. */
const SAME_SOUND = 0.6;
/** Entre deux notes, l'analyse entend un mélange des deux pendant quelques trames. */
const BLURRED_FRAMES = 4;
/** Silence gardé avant une note, pour en mesurer l'attaque. */
const LEAD_IN_FRAMES = 6;
/** Souple : temps pendant lequel on attend un élève qui hésite ou qui tient une note. */
const PATIENCE_MS = 4000;
/** Souple : la note suivante est affichée au plus tard après ce multiple de la durée écrite. */
const LONGEST = 1.55;

const pitchOf = (f: LiveAudioFrame): number | null =>
  f.frequency === null || f.midi === null ? null : f.midi + f.cents / 100;

function medianOf(values: number[]): number {
  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

export class ScoreFollower {
  /** Trames attribuées à chaque note. */
  readonly samples = new Map<string, LiveAudioFrame[]>();
  /** Attente, note répétée : on attend un nouveau coup d'archet. */
  needsReattack = false;

  /** Réglages au départ de la prise : ils ne changent pas en cours de route. */
  readonly options: FollowerOptions;
  private idx = -1;
  private enteredMs = 0;
  /** Silences écrits juste avant la note en cours. */
  private restMs = 0;
  /** Trames de suite où la note en cours s'entend ; elle est « entendue » à partir de SURE_FRAMES. */
  private heardRun: LiveAudioFrame[] = [];
  private heard = false;
  private previousHeard = true;
  private inTuneSinceMs: number | null = null;
  /** Attente : son en cours, pour juger le centre d'un vibrato qui sort de la tolérance. */
  private vibrato: Array<{ms: number; cents: number}> = [];
  private strayFrames = 0;
  private centredSinceMs: number | null = null;
  private nextNoteFrames = 0;
  /** Double corde en mode Attente : temps pendant lequel on l'a entendue sonner. */
  private chordHeardMs = 0;
  private lastFrameMs = 0;
  /** La double corde d'avant sonne encore : ce son n'est pas à compter pour la note en cours. */
  private chordStillRinging = false;
  /** Son commencé avant la note en cours, et qui dure encore : il revient à la note `owner`. */
  private ringing: {pitch: number; owner: string} | null = null;
  /** Trames qui ne ressemblent plus à ce son, tant qu'on n'est pas sûr qu'il a cessé. */
  private away: LiveAudioFrame[] = [];

  constructor(options: FollowerOptions, startMs: number) {
    this.options = options;
    options.notes.forEach((n) => this.samples.set(n.id, []));
    this.enter(0, startMs);
  }

  get finished(): boolean {
    return this.idx >= this.options.notes.length;
  }

  /** Note attendue, ou null quand la phrase est finie. */
  get note(): ScoreNote | null {
    return this.options.notes[this.idx] ?? null;
  }

  /** L'élève renonce à la note en cours. */
  skip(nowMs: number): void {
    if (!this.finished) this.moveOn(nowMs);
  }

  push(frame: LiveAudioFrame): FollowerStep {
    const before = this.idx;
    const offByCents = this.finished ? null : this.follow(frame);
    return {moved: this.idx !== before, offByCents};
  }

  private follow(frame: LiveAudioFrame): number | null {
    const note = this.options.notes[this.idx];
    const now = frame.timestampMs;
    const writtenMs = note.durationBeats * this.options.beatMs;

    if (this.chordStillRinging) {
      if (
        frame.onsetDetected ||
        !soundsLikeChord(frame, null) ||
        frame.midi === note.midi ||
        now - this.enteredMs >= Math.max(1500, writtenMs * 1.5)
      ) {
        this.chordStillRinging = false;
      }
    }
    if (this.ringing && this.stillRinging(frame, note)) {
      // Souple : on ne retient pas le curseur indéfiniment sur un son qui ne cesse pas.
      if (this.options.mode === 'flexible' && now - this.enteredMs >= Math.max(PATIENCE_MS, writtenMs * 3)) {
        this.moveOn(now);
      }
      return null;
    }
    if (!this.chordStillRinging) this.give(note, frame);

    return this.options.mode === 'wait' ? this.waitFor(note, frame) : this.accompany(note, frame);
  }

  private waitFor(note: ScoreNote, frame: LiveAudioFrame): number | null {
    const now = frame.timestampMs;
    const elapsed = now - this.enteredMs;
    const writtenMs = note.durationBeats * this.options.beatMs;

    if (isChord(note)) {
      // Le micro ne peut pas la juger : on avance quand elle a sonné le temps écrit.
      const sounding = soundsLikeChord(frame, this.idx > 0 ? this.options.notes[this.idx - 1] : null);
      // La précédente tenue plus longtemps qu'écrit ne compte pas pour celle-ci. Un coup
      // d'archet trop lié pour être entendu ne doit pas bloquer : on repart après un temps.
      if (!sounding || frame.onsetDetected || elapsed >= Math.max(1500, writtenMs * 1.5)) {
        this.needsReattack = false;
      }
      if (this.lastFrameMs > 0 && sounding && !this.needsReattack) {
        this.chordHeardMs += Math.min(100, now - this.lastFrameMs);
      }
      this.lastFrameMs = now;
      if (this.chordHeardMs >= Math.max(350, Math.min(3000, writtenMs * 0.9))) this.moveOn(now);
      return null;
    }

    if (this.chordStillRinging) return null;
    // Même note que la précédente : la tenir ne suffit pas, il faut la rejouer. Sans
    // nouveau coup d'archet détecté, on avance quand même après sa durée écrite.
    if (this.needsReattack) {
      if (!frame.onsetDetected && elapsed < writtenMs) return null;
      this.needsReattack = false;
    }
    const tolerance = this.options.waitToleranceCents;
    const err = frame.frequency ? this.options.centsFrom(frame.frequency, note) : null;
    const inTune = err !== null && Math.abs(err) <= tolerance;
    const centre = this.centreOfSound(err, now);
    const centred = centre !== null && Math.abs(centre) <= tolerance;
    this.inTuneSinceMs = inTune ? (this.inTuneSinceMs ?? now) : null;
    this.centredSinceMs = centred ? (this.centredSinceMs ?? now) : null;
    if ([this.inTuneSinceMs, this.centredSinceMs].some((since) => since !== null && now - since >= HOLD_MS)) {
      this.moveOn(now);
      return null;
    }
    if (inTune || centred) return null;
    // Une autre note se signale tout de suite ; près de la bonne, on attend de connaître le centre.
    return centre ?? (err !== null && Math.abs(err) > SAME_SOUND * 100 ? err : null);
  }

  /**
   * Écart moyen sur une oscillation, ou null tant qu'on n'en a pas entendu une entière. Une ou
   * deux trames perdues ou aberrantes sont sautées : le détecteur se trompe plus souvent quand la
   * hauteur bouge.
   */
  private centreOfSound(err: number | null, now: number): number | null {
    if (err === null || Math.abs(err) > SAME_SOUND * 100) {
      if (++this.strayFrames >= SURE_FRAMES) this.vibrato = [];
    } else {
      this.strayFrames = 0;
      this.vibrato = [...this.vibrato.filter((f) => f.ms >= now - VIBRATO_MS), {ms: now, cents: err}];
    }
    const heard = this.vibrato;
    if (heard.length === 0 || now - heard[0].ms < VIBRATO_MS - 20) return null;
    return heard.reduce((sum, f) => sum + f.cents, 0) / heard.length;
  }

  private accompany(note: ScoreNote, frame: LiveAudioFrame): null {
    const now = frame.timestampMs;
    const elapsed = now - this.enteredMs;
    const writtenMs = note.durationBeats * this.options.beatMs;
    const nextIdx = this.playableFrom(this.idx + 1);
    const next = this.options.notes[nextIdx];
    // Une double corde peut faire entendre la note suivante par accident : on attend plus.
    const early = isChord(note) ? 0.72 : 0.55;

    if (elapsed >= writtenMs * early && next) {
      if (isChord(next) && !samePitches(next, note)) {
        // Pas de hauteur à reconnaître : la note simple a cessé, ou un coup d'archet repart
        // (sous une liaison il n'y en a pas : on suit la durée écrite).
        const left = !isChord(note)
          ? soundsLikeChord(frame, note)
          : slurredFromPrevious(this.options.notes, nextIdx)
            ? elapsed >= writtenMs
            : frame.onsetDetected;
        this.nextNoteFrames = left ? this.nextNoteFrames + 1 : 0;
        if (elapsed >= writtenMs * 0.72 && this.nextNoteFrames >= (isChord(note) ? 1 : SURE_FRAMES)) {
          this.moveOn(now, (f) => (isChord(note) ? f === frame : soundsLikeChord(f, note)));
          return null;
        }
      } else if (samePitches(next, note)) {
        // Note tenue par une liaison : aucun coup d'archet à attendre, on suit la durée écrite.
        const held = Boolean(note.slurStart && next.slurEnd);
        if (held ? elapsed >= writtenMs : frame.onsetDetected) {
          this.moveOn(now, (f) => f === frame);
          return null;
        }
      } else if (frame.frequency) {
        const playsNext = (f: LiveAudioFrame) =>
          f.frequency !== null && Math.abs(this.options.centsFrom(f.frequency, next)) <= NEXT_NOTE_CENTS;
        this.nextNoteFrames = playsNext(frame) ? this.nextNoteFrames + 1 : 0;
        if (this.nextNoteFrames >= SURE_FRAMES) {
          this.moveOn(now, playsNext);
          return null;
        }
      }
    }

    // Rien entendu depuis la note d'avant : l'élève hésite, ou compte un silence écrit. S'il
    // n'avait déjà rien joué à la note d'avant, il s'est arrêté : on va au bout de la phrase.
    const longest = this.heard
      ? Math.max(450, writtenMs * LONGEST)
      : Math.max(this.previousHeard ? PATIENCE_MS : 450, (this.restMs + writtenMs) * LONGEST);
    if (elapsed >= longest) this.moveOn(now, this.changedFrom(note));
    return null;
  }

  /**
   * L'élève a joué cette note, puis une autre qui n'est pas la suivante : c'est une fausse note à
   * la place de la suivante, elle ne doit pas salir celle-ci. Un saut d'une octave est plus
   * souvent une erreur du détecteur.
   */
  private changedFrom(note: ScoreNote): ((f: LiveAudioFrame) => boolean) | undefined {
    if (!isJudged(note)) return undefined;
    const own = this.samples.get(note.id)!;
    const gap = (f: LiveAudioFrame) => Math.abs((pitchOf(f) ?? note.midi) - note.midi);
    const other = (f: LiveAudioFrame) => gap(f) > SAME_SOUND && Math.abs(gap(f) - 12) > SAME_SOUND;
    const played = own.filter((f) => pitchOf(f) !== null && gap(f) <= SAME_SOUND).length;
    return played >= SURE_FRAMES && own.slice(-SURE_FRAMES).every(other) ? other : undefined;
  }

  /** Attribue la trame à la note en cours, qui commence vraiment quand on l'entend. */
  private give(note: ScoreNote, frame: LiveAudioFrame): void {
    const own = this.samples.get(note.id)!;
    own.push(frame);
    if (this.heard) return;
    const sounds = isChord(note) ? soundsLikeChord(frame, null) : frame.frequency !== null;
    this.heardRun = sounds ? [...this.heardRun, frame] : [];
    if (this.heardRun.length >= SURE_FRAMES) {
      this.heard = true;
      this.enteredMs = this.heardRun[0].timestampMs;
    } else if (!sounds && own.length > LEAD_IN_FRAMES) {
      // Le temps passé à attendre n'est pas de la musique : il fausserait la nuance et l'attaque.
      own.splice(0, own.length - LEAD_IN_FRAMES);
    }
  }

  /**
   * La trame prolonge-t-elle encore le son commencé avant ? Il faut plusieurs trames différentes
   * de suite pour dire que non : le détecteur perd parfois la hauteur un instant.
   */
  private stillRinging(frame: LiveAudioFrame, note: ScoreNote): boolean {
    const {pitch, owner} = this.ringing!;
    const samples = this.samples.get(owner)!;
    const p = pitchOf(frame);
    if (p !== null && Math.abs(p - pitch) <= SAME_SOUND && Math.abs(p - pitch) < Math.abs(p - note.midi)) {
      samples.push(...this.away, frame);
      this.away = [];
      return true;
    }
    this.away.push(frame);
    if (this.away.length < SURE_FRAMES) return true;

    // Le son a cessé. Seules les trames du nouveau son comptent pour la note en cours : les
    // premières mélangent souvent les deux. La dernière est attribuée par l'appelant.
    const fresh = this.away.slice(0, -1).filter((f) => {
      const q = pitchOf(f);
      return p !== null && q !== null && Math.abs(q - p) <= SAME_SOUND;
    });
    this.ringing = null;
    this.away = [];
    this.enteredMs = (fresh[0] ?? frame).timestampMs;
    fresh.forEach((f) => this.give(note, f));
    return false;
  }

  /**
   * Passe à la note suivante. `isNext` reconnaît les trames déjà jouées pour elle : elles lui
   * reviennent, et elle a commencé à la première.
   */
  private moveOn(nowMs: number, isNext?: (f: LiveAudioFrame) => boolean): void {
    const from = this.options.notes[this.idx];
    const own = this.samples.get(from.id)!;
    let start = own.length;
    while (isNext && start > 0 && isNext(own[start - 1])) start--;
    let early = own.slice(start);
    const kept = own.slice(0, start);
    const voiced = kept.map(pitchOf).filter((p): p is number => p !== null);
    if (voiced.length < SURE_FRAMES) {
      // L'élève a sauté cette note, ou joué la suivante à sa place : elle garde ce son, qui la
      // signale fausse, et il compte aussi pour la suivante. Avant une double corde, ce peut être
      // une simple fausse note : on ne fait pas commencer la double corde plus tôt.
      if (isChord(this.options.notes[this.playableFrom(this.idx + 1)] ?? from)) early = early.slice(-SURE_FRAMES);
    } else if (early.length > 0) {
      const main = medianOf(voiced);
      for (let i = 0; i < BLURRED_FRAMES && kept.length > SURE_FRAMES; i++) {
        const p = pitchOf(kept[kept.length - 1]);
        if (p === null || Math.abs(p - main) <= SAME_SOUND) break;
        kept.pop();
      }
      this.samples.set(from.id, kept);
    }
    const lasting = this.ringing ?? this.soundOf(from, own);
    this.previousHeard = this.heard || this.ringing !== null;
    this.enter(this.idx + 1, early[0]?.timestampMs ?? nowMs);

    const note = this.note;
    if (!note) return;
    early.forEach((f) => this.give(note, f));
    this.ringing = null;
    if (!lasting || early.length > 0 || !isJudged(note)) {
      this.away = [];
    } else if (Math.abs(lasting.pitch - note.midi) > 0.5) {
      this.ringing = lasting;
    } else if (lasting.owner !== from.id) {
      // Note passée sans être jouée, et celle d'avant est la même que la nouvelle : à rejouer.
      this.needsReattack = true;
    }
  }

  /** Son que l'on entend encore à la fin de ces trames, ou null s'il a cessé. */
  private soundOf(note: ScoreNote, own: LiveAudioFrame[]): {pitch: number; owner: string} | null {
    if (!isJudged(note)) return null;
    const last = own.slice(-SURE_FRAMES).map(pitchOf).filter((p): p is number => p !== null);
    if (last.length < 2) return null;
    // Avec un vibrato, les dernières trames peuvent être tout en haut ou tout en bas : on prend le
    // centre de l'oscillation, sinon l'autre extrême passerait pour un nouveau son.
    const from = own[own.length - 1].timestampMs - VIBRATO_MS;
    const recent = own
      .filter((f) => f.timestampMs >= from)
      .map(pitchOf)
      .filter((p): p is number => p !== null && Math.abs(p - medianOf(last)) < 0.8);
    return {pitch: medianOf(recent), owner: note.id};
  }

  /** Première note à jouer à partir de cette place : on passe les silences écrits. */
  private playableFrom(idx: number): number {
    const {notes} = this.options;
    let i = idx;
    while (i < notes.length && (notes[i].isRest || notes[i].midi <= 0)) i++;
    return i;
  }

  private enter(nextIdx: number, nowMs: number): void {
    const {notes, beatMs} = this.options;
    const idx = this.playableFrom(nextIdx);
    this.restMs = notes.slice(nextIdx, idx).reduce((ms, n) => ms + n.durationBeats * beatMs, 0);
    this.idx = idx;
    this.enteredMs = nowMs;
    this.heardRun = [];
    this.heard = false;
    this.inTuneSinceMs = null;
    this.vibrato = [];
    this.strayFrames = 0;
    this.centredSinceMs = null;
    this.nextNoteFrames = 0;
    this.chordHeardMs = 0;
    this.lastFrameMs = 0;
    this.needsReattack = false;
    this.chordStillRinging = false;
    if (idx >= notes.length) return;

    const note = notes[idx];
    const previous = idx > 0 ? notes[idx - 1] : null;
    // Deux fois la même note sous une liaison : c'est une note tenue, pas un nouveau coup d'archet.
    const tied = Boolean(previous?.slurStart && note.slurEnd);
    // Après une autre double corde, le micro ne reconnaît pas le changement : il attend l'attaque.
    const chordAfterChord = Boolean(previous && isChord(previous) && isChord(note));
    this.needsReattack = chordAfterChord
      ? !slurredFromPrevious(notes, idx)
      : Boolean(previous && samePitches(previous, note) && !tied);
    this.chordStillRinging = Boolean(previous && isChord(previous) && isJudged(note));
  }
}
