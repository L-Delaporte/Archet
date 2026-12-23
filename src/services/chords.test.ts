import {describe, expect, it, vi} from 'vitest';
import type {ScoreNote} from '../types';
import {midiToFreq, violinSynth} from './audioEngine';
import {anchorOf, isChord, isJudged, placeHeads, pureFrequencies, pureRatio, samePitches, slurredFromPrevious, soundsLikeChord, voicesOf, withVoices} from './chords';

const note = (midi: number, extra: Partial<ScoreNote> = {}): ScoreNote =>
  ({id: `n${midi}`, midi, measure: 1, beatInMeasure: 1, durationBeats: 1, dynamic: 'mf', articulation: 'detache', ...extra}) as ScoreNote;
const cents = (a: number, b: number) => 1200 * Math.log2(a / b);

describe('notes jouées ensemble', () => {
  it('la plus haute est la note principale, sans doublon ni note hors du violon', () => {
    const chord = withVoices(note(62), [{midi: 62}, {midi: 69, finger: '1'}, {midi: 69}, {midi: 40}]);
    expect(chord.midi).toBe(69);
    expect(chord.finger).toBe('1');
    expect(chord.chord).toEqual([{midi: 62}]);
    expect(voicesOf(chord).map((v) => v.midi)).toEqual([69, 62]);
  });

  it('redevient une note simple quand il n’en reste qu’une', () => {
    const single = withVoices(note(69, {chord: [{midi: 62}]}), [{midi: 62, accidental: 'sharp'}]);
    expect(single.midi).toBe(62);
    expect(single.accidental).toBe('sharp');
    expect('chord' in single).toBe(false);
  });

  it('le micro ne juge ni un silence ni une double corde', () => {
    expect(isJudged(note(69))).toBe(true);
    expect(isJudged(note(69, {chord: [{midi: 62}]}))).toBe(false);
    expect(isJudged(note(0, {isRest: true}))).toBe(false);
    expect(isChord(note(0, {isRest: true, chord: [{midi: 62}]}))).toBe(false);
  });

  it('compare toutes les notes, pas seulement celle du haut', () => {
    expect(samePitches(note(69, {chord: [{midi: 62}]}), note(69, {chord: [{midi: 62}]}))).toBe(true);
    expect(samePitches(note(69, {chord: [{midi: 62}]}), note(69))).toBe(false);
    expect(samePitches(note(0, {isRest: true}), note(0, {isRest: true}))).toBe(false);
  });
});

describe('intervalles purs', () => {
  it('la quinte, la sixte et l’octave ne battent pas', () => {
    expect(pureRatio(7)).toBe(1.5);
    expect(pureRatio(9)).toBeCloseTo(5 / 3, 10);
    expect(pureRatio(12)).toBe(2);
    expect(pureRatio(16)).toBe(2.5);
  });

  it('la note d’ancrage ne bouge pas, les autres s’accordent sur elle', () => {
    const [top, low] = pureFrequencies([73, 69], 73, midiToFreq(73, 440));
    expect(top).toBeCloseTo(midiToFreq(73, 440), 6);
    expect(top / low).toBeCloseTo(5 / 4, 10);
  });
});

describe('note d’appui', () => {
  it('est la corde à vide, que le doigt ne peut pas corriger', () => {
    expect(anchorOf(note(73, {chord: [{midi: 69}]}))).toBe(69);
    expect(anchorOf(note(79, {chord: [{midi: 71}, {midi: 62}, {midi: 55}]}))).toBe(55);
  });

  it('est la note du haut quand le La est joué avec un doigt, ou sans corde à vide', () => {
    expect(anchorOf(note(73, {chord: [{midi: 69, finger: '4'}]}))).toBe(73);
    expect(anchorOf(note(73, {chord: [{midi: 64}]}))).toBe(73);
  });
});

describe('gravure des têtes', () => {
  it('décale une seconde du bon côté de la hampe', () => {
    expect(placeHeads([5, 4], false).map((p) => p.shift)).toEqual([0, -1]);
    expect(placeHeads([2, 1], true).map((p) => p.shift)).toEqual([1, 0]);
    expect(placeHeads([4, 4], false).map((p) => p.shift)).toEqual([0, -1]);
    expect(placeHeads([6, 4, 2], true).map((p) => p.shift)).toEqual([0, 0, 0]);
  });

  it('ne met pas deux altérations proches l’une sur l’autre', () => {
    expect(placeHeads([5, 3], true, [true, true]).map((p) => p.column)).toEqual([0, 1]);
    expect(placeHeads([9, 2], true, [true, true]).map((p) => p.column)).toEqual([0, 0]);
    expect(placeHeads([5, 3], true, [true, false]).map((p) => p.column)).toEqual([0, 0]);
  });
});

describe('modèle joué par l’app', () => {
  const played = (run: () => void) => {
    const spy = vi.spyOn(violinSynth, 'playTone').mockImplementation(() => undefined);
    run();
    const calls = spy.mock.calls.map(([p]) => p);
    spy.mockRestore();
    return calls;
  };

  it('joue toutes les notes d’une double corde, sans battement ni saturation', () => {
    const calls = played(() => violinSynth.playNote(note(78, {chord: [{midi: 69}]}), {referenceA4Hz: 440}, 1));
    expect(calls).toHaveLength(2);
    expect(calls[0].freq / calls[1].freq).toBeCloseTo(5 / 3, 10);
    expect(calls[0].gain).toBeCloseTo(Math.SQRT1_2, 10);
  });

  it('suit la tonique mineure en intonation expressive, comme le jugement du micro', () => {
    const tuning = {referenceA4Hz: 440, intonationMode: 'expressive' as const, sharpsOrFlats: 0};
    const [major] = played(() => violinSynth.playNote(note(80), {...tuning, minor: false}, 1));
    const [minor] = played(() => violinSynth.playNote(note(80), {...tuning, minor: true}, 1));
    expect(minor.freq).toBeCloseTo(midiToFreq(80, 440, 'expressive', 0, true), 6);
    expect(Math.abs(cents(minor.freq, major.freq))).toBeGreaterThan(1);
  });

  it('ne rejoue que la note qui change quand l’autre est tenue par une liaison', () => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
    try {
      const calls = played(() => {
        violinSynth.playNotesSequence({
          notes: [
            note(74, {id: 'a', chord: [{midi: 62}], slurStart: true}),
            note(76, {id: 'b', chord: [{midi: 62}], slurEnd: true}),
          ],
          bpm: 60,
          referenceA4Hz: 440,
        });
        vi.advanceTimersByTime(3000);
      });
      expect(calls.map((c) => Math.round(cents(c.freq, 440) / 100) + 69)).toEqual([74, 62, 76]);
      expect(calls[1].durationSec).toBeCloseTo(2 * calls[0].durationSec, 2);
    } finally {
      vi.unstubAllGlobals();
      vi.useRealTimers();
    }
  });
});

describe('mode Attente', () => {
  it('sait quelles notes se jouent dans le même coup d’archet', () => {
    const slur = [note(69, {slurStart: true}), note(71), note(72, {slurEnd: true}), note(74)];
    expect(slur.map((_, i) => slurredFromPrevious(slur, i))).toEqual([false, true, true, false]);
  });

  it('avance sur du son, pas sur le silence ni sur la fin de la note d’avant', () => {
    expect(soundsLikeChord({midi: null, relativeDb: -40}, null)).toBe(false);
    expect(soundsLikeChord({midi: null, relativeDb: -5}, null)).toBe(true);
    expect(soundsLikeChord({midi: 69, relativeDb: -5}, note(69))).toBe(false);
    expect(soundsLikeChord({midi: 57, relativeDb: -5}, note(69))).toBe(true);
  });
});
