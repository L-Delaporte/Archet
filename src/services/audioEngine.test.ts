import {describe, expect, it} from 'vitest';
import {
  computeRmsDb,
  computeTargetCentsError,
  detectPitchYin,
  estimateVibratoFromHistory,
  freqToMidiFloat,
  getExpressiveCentsOffset,
  isMinorKey,
  getViolinOpenStrings,
  midiToFreq,
  midiToFrenchLabel,
} from './audioEngine';

const SAMPLE_RATE = 48000;

function sine(freq: number, length = 2048, amplitude = 0.5, sampleRate = SAMPLE_RATE) {
  const buf = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    buf[i] = amplitude * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  }
  return buf;
}

/** Signal plus proche d'un violon : fondamentale + harmoniques décroissantes. */
function harmonicTone(freq: number, length = 2048, sampleRate = SAMPLE_RATE) {
  const buf = new Float32Array(length);
  for (let h = 1; h <= 6; h++) {
    for (let i = 0; i < length; i++) {
      buf[i] += (0.4 / h) * Math.sin((2 * Math.PI * freq * h * i) / sampleRate);
    }
  }
  return buf;
}

const cents = (measured: number, expected: number) => 1200 * Math.log2(measured / expected);

describe('diapason : midiToFreq / freqToMidiFloat', () => {
  it('La 4 (MIDI 69) vaut exactement le diapason choisi', () => {
    expect(midiToFreq(69, 440)).toBe(440);
    expect(midiToFreq(69, 442)).toBe(442);
    expect(midiToFreq(69, 415)).toBe(415);
  });

  it('une octave double la fréquence', () => {
    expect(midiToFreq(81, 440)).toBeCloseTo(880, 9);
    expect(midiToFreq(57, 440)).toBeCloseTo(220, 9);
  });

  it('donne les cordes à vide en tempérament égal à 440 Hz', () => {
    expect(midiToFreq(55, 440)).toBeCloseTo(196.0, 1);
    expect(midiToFreq(62, 440)).toBeCloseTo(293.66, 1);
    expect(midiToFreq(76, 440)).toBeCloseTo(659.26, 1);
  });

  it('suit le diapason : tout est décalé du même rapport', () => {
    const ratio = midiToFreq(62, 442) / midiToFreq(62, 440);
    expect(ratio).toBeCloseTo(442 / 440, 12);
  });

  it('freqToMidiFloat est l’inverse de midiToFreq', () => {
    for (const ref of [415, 440, 442, 443]) {
      for (const midi of [55, 60.5, 69, 76, 93]) {
        expect(freqToMidiFloat(midiToFreq(midi, ref), ref)).toBeCloseTo(midi, 9);
      }
    }
  });

  it('applique le décalage expressif en mode « expressive »', () => {
    // Sensible de Sol majeur (Fa#, MIDI 66) : +8 cents
    const equal = midiToFreq(66, 440, 'equal', 1);
    const expressive = midiToFreq(66, 440, 'expressive', 1);
    expect(cents(expressive, equal)).toBeCloseTo(8, 6);
  });
});

describe('getExpressiveCentsOffset', () => {
  it('accorde les cordes à vide en quintes justes depuis le La', () => {
    expect(getExpressiveCentsOffset(69)).toBe(0);
    expect(getExpressiveCentsOffset(76)).toBe(2);
    expect(getExpressiveCentsOffset(62)).toBe(-2);
    expect(getExpressiveCentsOffset(55)).toBe(-3.9);
  });

  it('les cordes à vide ne dépendent pas de la tonalité', () => {
    expect(getExpressiveCentsOffset(55, 3)).toBe(-3.9);
    expect(getExpressiveCentsOffset(76, -2)).toBe(2);
  });

  it('monte la sensible et la tierce majeure selon la tonique', () => {
    // Do majeur : Si (71) sensible, Mi 4 (64) accordé sur la corde de Mi
    expect(getExpressiveCentsOffset(71, 0)).toBe(8);
    expect(getExpressiveCentsOffset(64, 0)).toBe(2);
    // Sol majeur : Si (71) tierce majeure brillante
    expect(getExpressiveCentsOffset(71, 1)).toBe(4);
    // Ré majeur (2 dièses) : Do# (73) sensible
    expect(getExpressiveCentsOffset(73, 2)).toBe(8);
    // Si bémol majeur (2 bémols) : La 5 (81) sensible, plus haute que la corde de La
    expect(getExpressiveCentsOffset(81, -2)).toBe(8);
  });

  it('les notes de corde à vide sont accordées pareil à toutes les octaves', () => {
    expect(getExpressiveCentsOffset(74, 1)).toBe(getExpressiveCentsOffset(62, 1));
    expect(getExpressiveCentsOffset(67, 2)).toBe(getExpressiveCentsOffset(55, 2));
  });

  it('en mineur, la sensible est haute (Sol# en La mineur)', () => {
    expect(getExpressiveCentsOffset(68, 0, true)).toBe(8);
    // Do est la tierce mineure de La mineur : basse.
    expect(getExpressiveCentsOffset(72, 0, true)).toBe(-5);
    // Mi mineur (1 dièse) : Ré# sensible.
    expect(getExpressiveCentsOffset(75, 1, true)).toBe(8);
  });

  it('reconnaît une tonalité mineure à son nom', () => {
    expect(isMinorKey('La mineur')).toBe(true);
    expect(isMinorKey('Ré majeur')).toBe(false);
    expect(isMinorKey(undefined)).toBe(false);
  });

  it('accepte les armures jusqu’à 7 altérations', () => {
    // Si majeur (5 dièses) : La# (70) sensible.
    expect(getExpressiveCentsOffset(70, 5)).toBe(8);
    expect(getExpressiveCentsOffset(70, 9)).toBe(getExpressiveCentsOffset(70, 7));
  });

  it('arrondit le MIDI flottant à la note la plus proche', () => {
    expect(getExpressiveCentsOffset(70.6, 0)).toBe(getExpressiveCentsOffset(71, 0));
  });
});

describe('justesse : computeTargetCentsError', () => {
  it('vaut 0 quand la note est exactement juste', () => {
    expect(
      computeTargetCentsError({measuredFreq: 440, expectedMidi: 69, referenceA4Hz: 440}),
    ).toBeCloseTo(0, 9);
  });

  it('est positif quand c’est trop haut, négatif quand c’est trop bas', () => {
    const sharp = computeTargetCentsError({
      measuredFreq: 440 * Math.pow(2, 10 / 1200),
      expectedMidi: 69,
      referenceA4Hz: 440,
    });
    const flat = computeTargetCentsError({
      measuredFreq: 440 * Math.pow(2, -25 / 1200),
      expectedMidi: 69,
      referenceA4Hz: 440,
    });
    expect(sharp).toBeCloseTo(10, 6);
    expect(flat).toBeCloseTo(-25, 6);
  });

  it('un demi-ton d’écart fait 100 cents', () => {
    expect(
      computeTargetCentsError({measuredFreq: midiToFreq(70, 440), expectedMidi: 69, referenceA4Hz: 440}),
    ).toBeCloseTo(100, 6);
  });

  it('tient compte du diapason : un La à 440 Hz est trop bas pour un diapason à 442', () => {
    const err = computeTargetCentsError({measuredFreq: 440, expectedMidi: 69, referenceA4Hz: 442});
    expect(err).toBeCloseTo(cents(440, 442), 6);
    expect(err).toBeLessThan(-7);
  });

  it('mesure l’écart par rapport à la cible expressive', () => {
    // Si sensible en Do majeur joué en tempérament égal : 8 cents trop bas pour la cible expressive
    const err = computeTargetCentsError({
      measuredFreq: midiToFreq(71, 440),
      expectedMidi: 71,
      referenceA4Hz: 440,
      intonationMode: 'expressive',
      sharpsOrFlats: 0,
    });
    expect(err).toBeCloseTo(-8, 6);
  });
});

describe('midiToFrenchLabel', () => {
  it('nomme les notes en solfège français avec l’octave', () => {
    expect(midiToFrenchLabel(60)).toBe('Do 4');
    expect(midiToFrenchLabel(69)).toBe('La 4');
    expect(midiToFrenchLabel(55)).toBe('Sol 3');
    expect(midiToFrenchLabel(76)).toBe('Mi 5');
  });

  it('utilise dièses ou bémols selon la préférence', () => {
    expect(midiToFrenchLabel(70)).toBe('La# 4');
    expect(midiToFrenchLabel(70, true)).toBe('Sib 4');
    expect(midiToFrenchLabel(61, true)).toBe('Réb 4');
  });

  it('arrondit un MIDI flottant', () => {
    expect(midiToFrenchLabel(68.7)).toBe('La 4');
  });
});

describe('getViolinOpenStrings', () => {
  it('renvoie Sol, Ré, La, Mi dans l’ordre', () => {
    const strings = getViolinOpenStrings(440);
    expect(strings.map((s) => s.name)).toEqual(['Sol', 'Ré', 'La', 'Mi']);
    expect(strings.map((s) => s.midi)).toEqual([55, 62, 69, 76]);
  });

  it('place la corde de La sur le diapason', () => {
    expect(getViolinOpenStrings(442)[2].freq).toBe(442);
  });

  it('en mode expressif, les cordes sont en quintes justes (3:2)', () => {
    const [sol, re, la, mi] = getViolinOpenStrings(440, 'expressive');
    const pureFifth = 1200 * Math.log2(3 / 2);
    expect(cents(re.freq, sol.freq)).toBeCloseTo(pureFifth, 0);
    expect(cents(la.freq, re.freq)).toBeCloseTo(pureFifth, 0);
    expect(cents(mi.freq, la.freq)).toBeCloseTo(pureFifth, 0);
  });
});

describe('computeRmsDb', () => {
  it('renvoie -96 dB pour le silence', () => {
    expect(computeRmsDb(new Float32Array(1024))).toBe(-96);
  });

  it('une sinusoïde d’amplitude 1 fait environ -3 dB', () => {
    expect(computeRmsDb(sine(440, 4800, 1))).toBeCloseTo(-3.01, 1);
  });

  it('diviser l’amplitude par 10 retire 20 dB', () => {
    const loud = computeRmsDb(sine(440, 4800, 0.5));
    const soft = computeRmsDb(sine(440, 4800, 0.05));
    expect(loud - soft).toBeCloseTo(20, 1);
  });
});

describe('detectPitchYin', () => {
  it.each([
    [1760, 48000],
    [2349.3, 48000],
    [2637, 48000],
    [3136, 48000],
    [2637, 44100],
    [3136, 44100],
  ])('ne tire pas les notes aiguës vers le haut (%d Hz à %d Hz)', (freq, sr) => {
    // Avant l'affinage fractionnaire, l'aigu sortait 2 à 5 cents trop haut (audit A16).
    for (const tone of [sine(freq, 2048, 0.5, sr), harmonicTone(freq, 2048, sr)]) {
      const {frequency} = detectPitchYin(tone, sr);
      expect(frequency).not.toBeNull();
      expect(Math.abs(cents(frequency!, freq))).toBeLessThan(2.5);
    }
  });

  it.each([196, 293.66, 440, 659.26, 1318.5])(
    'détecte une sinusoïde à %d Hz à moins de 3 cents',
    (freq) => {
      const {frequency, clarity} = detectPitchYin(sine(freq), SAMPLE_RATE);
      expect(frequency).not.toBeNull();
      expect(Math.abs(cents(frequency!, freq))).toBeLessThan(3);
      expect(clarity).toBeGreaterThan(0.8);
    },
  );

  it('entend le Sol grave avec un diapason baroque (La = 392 Hz), même un peu bas', () => {
    const sol392 = 392 * Math.pow(2, -14 / 12); // 174,6 Hz
    for (const f of [sol392, sol392 * Math.pow(2, -30 / 1200)]) {
      const {frequency} = detectPitchYin(harmonicTone(f), SAMPLE_RATE);
      expect(frequency).not.toBeNull();
      expect(Math.abs(cents(frequency!, f))).toBeLessThan(5);
    }
  });

  it('entend un pianissimo (amplitude 0,01)', () => {
    const {frequency} = detectPitchYin(sine(440, 2048, 0.01), SAMPLE_RATE);
    expect(frequency).not.toBeNull();
  });

  it('détecte la fondamentale d’un son riche en harmoniques', () => {
    const {frequency} = detectPitchYin(harmonicTone(196), SAMPLE_RATE);
    expect(frequency).not.toBeNull();
    expect(Math.abs(cents(frequency!, 196))).toBeLessThan(5);
  });

  it('fonctionne aussi à 44,1 kHz', () => {
    const {frequency} = detectPitchYin(sine(440, 2048, 0.5, 44100), 44100);
    expect(Math.abs(cents(frequency!, 440))).toBeLessThan(3);
  });

  it('distingue un La juste d’un La 15 cents trop haut', () => {
    const target = 440;
    const played = target * Math.pow(2, 15 / 1200);
    const {frequency} = detectPitchYin(sine(played), SAMPLE_RATE);
    const err = computeTargetCentsError({measuredFreq: frequency!, expectedMidi: 69, referenceA4Hz: 440});
    expect(err).toBeGreaterThan(12);
    expect(err).toBeLessThan(18);
  });

  it('ne renvoie rien sur du silence ou un signal très faible', () => {
    expect(detectPitchYin(new Float32Array(2048), SAMPLE_RATE)).toEqual({frequency: null, clarity: 0});
    expect(detectPitchYin(sine(440, 2048, 0.005), SAMPLE_RATE).frequency).toBeNull();
  });

  it('ne renvoie rien sur du bruit blanc', () => {
    let seed = 42;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) * 2 - 1;
    const noise = new Float32Array(2048).map(() => 0.5 * rand());
    expect(detectPitchYin(noise, SAMPLE_RATE).frequency).toBeNull();
  });

  it('ignore les fréquences sous la corde de Sol (hors plage violon)', () => {
    expect(detectPitchYin(sine(110, 4096), SAMPLE_RATE).frequency).toBeNull();
  });

  it('ne plante pas sur un tampon trop court', () => {
    expect(detectPitchYin(sine(440, 64), SAMPLE_RATE)).toEqual({frequency: null, clarity: 0});
  });
});

describe('vibrato ou trille', () => {
  const hist = (fn: (t: number) => number) =>
    Array.from({length: 33}, (_, i) => ({t: i * 21, midiFloat: 69 + fn(i * 21) / 100}));

  it('reconnaît un vibrato de 6 Hz et 50 cents', () => {
    const v = estimateVibratoFromHistory(hist((t) => 25 * Math.sin((2 * Math.PI * 6 * t) / 1000)));
    expect(v.rateHz).toBeGreaterThan(5);
    expect(v.rateHz).toBeLessThan(7);
    expect(v.widthCents).toBeGreaterThan(30);
  });

  it('ne compte pas un trille d’un demi-ton comme du vibrato', () => {
    // Deux notes alternées à 7 Hz : la hauteur saute de 100 cents d'une trame à l'autre.
    const v = estimateVibratoFromHistory(hist((t) => (Math.floor((t / 1000) * 14) % 2 === 0 ? -50 : 50)));
    expect(v.rateHz).toBe(0);
  });
});
