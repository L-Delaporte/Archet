import {describe, expect, it} from 'vitest';
import {ECHO_VOICE_POOL, EchoListener, echoError, echoVerdict, meanAbsCents, pickEchoNote} from './echoTraining';

function feedHeld(l: EchoListener, midi: number, cents: number, frames = 40) {
  let out = null;
  for (let i = 0; i < frames && !out; i++) out = l.feed(midi, cents, 0.95);
  return out;
}

describe('reproduire la note', () => {
  it('mesure l’écart d’une note tenue', () => {
    expect(feedHeld(new EchoListener(69, 'violon'), 69, 12)).toEqual({cents: 12, octaves: 0});
  });

  it('accepte une voix une octave plus bas, sans compter de faute', () => {
    expect(feedHeld(new EchoListener(69, 'voix'), 57, -8)).toEqual({cents: -8, octaves: -1});
  });

  it('au violon, l’octave compte', () => {
    expect(echoError(69, 57, 'violon').cents).toBe(-1200);
  });

  it('attend que la note soit tenue, et repart de zéro après un silence ou un saut', () => {
    const l = new EchoListener(69, 'violon');
    for (let i = 0; i < 20; i++) expect(l.feed(69, 0, 0.95)).toBeNull();
    expect(l.feed(null, 0, 0)).toBeNull();
    for (let i = 0; i < 20; i++) expect(l.feed(71, 0, 0.95)).toBeNull();
    expect(feedHeld(l, 71, 0)).toEqual({cents: 200, octaves: 0});
  });

  it('ignore l’attaque', () => {
    const l = new EchoListener(69, 'violon');
    for (let i = 0; i < 6; i++) l.feed(69, 45, 0.95);
    expect(feedHeld(l, 69, 5)).toEqual({cents: 5, octaves: 0});
  });

  it('classe et résume', () => {
    expect(echoVerdict(10)).toBe('juste');
    expect(echoVerdict(-30)).toBe('proche');
    expect(echoVerdict(80)).toBe('loin');
    expect(meanAbsCents([{cents: 10, octaves: 0}, {cents: -20, octaves: 0}])).toBe(15);
    expect(meanAbsCents([])).toBeNull();
  });

  it('ne repropose pas la même note deux fois de suite', () => {
    for (let i = 0; i < 20; i++) expect(pickEchoNote(69, 'violon', () => i / 20)).not.toBe(69);
    for (let i = 0; i < 20; i++) expect(ECHO_VOICE_POOL).toContain(pickEchoNote(null, 'voix', () => i / 20));
  });
});
