import {describe, expect, it} from 'vitest';
import type {ScoreNote} from '../types';
import {midiToFreq, type LiveAudioFrame} from './audioEngine';
import {describeLiveCents, describeLiveVolume, livePitchForNote} from './liveDescriptions';

const frame = (freq: number, midi: number, cents: number) =>
  ({frequency: freq, midi, cents, relativeDb: 0}) as LiveAudioFrame;
const note = (midi: number) => ({id: 'n', midi, durationBeats: 1, measure: 1, beatInMeasure: 1}) as ScoreNote;
const CTX = {referenceA4Hz: 440, intonationMode: 'equal' as const, sharpsOrFlats: 1};

describe('affichage en direct', () => {
  it('juge avec la même tolérance que le bilan', () => {
    expect(describeLiveCents(12, 15)).toBe('Juste');
    expect(describeLiveCents(-20, 15)).toBe('Un peu bas');
    expect(describeLiveCents(30, 15)).toBe('Trop haut');
    expect(describeLiveVolume(-6)).toBe('Doux (p)');
  });

  it('mesure l’écart par rapport à la note attendue, pas au demi-ton le plus proche', () => {
    // Un Do dièse joué 60 cents trop bas ressemble à un Do un peu haut.
    const f = midiToFreq(73, 440) * 2 ** (-60 / 1200);
    const p = livePitchForNote(frame(f, 72, 40), note(73), CTX);
    expect(p).toEqual({cents: -60, otherNote: false});
  });

  it('signale une autre note', () => {
    const p = livePitchForNote(frame(midiToFreq(71, 440), 71, 0), note(73), CTX);
    expect(p?.otherNote).toBe(true);
  });

  it('sans note attendue, garde l’écart au demi-ton', () => {
    expect(livePitchForNote(frame(440, 69, 3), null, CTX)).toEqual({cents: 3, otherNote: false});
    expect(livePitchForNote({...frame(440, 69, 3), frequency: null}, null, CTX)).toBeNull();
  });

  it('accepte la note précédente encore jouée (retard du micro)', () => {
    const p = livePitchForNote(frame(midiToFreq(71, 440), 71, 0), note(73), CTX, note(71));
    expect(p).toEqual({cents: 0, otherNote: false});
  });
});
