import fs from 'node:fs';
import zlib from 'node:zlib';
import * as ort from 'onnxruntime-web/wasm';
import {beforeAll, describe, expect, it} from 'vitest';
import {assembleScore, type ReadSection} from '../src/services/omr/assemble';
import {readStaff} from '../src/services/omr/decode';
import {preparePage} from '../src/services/omr/page';

/**
 * Lecture complète d'un vrai scan avec le modèle livré : deux portées du Concertino op. 25 de
 * O. Rieding (1907, domaine public), page penchée et encre inégale. Attendu relevé à l'œil.
 */
const WIDTH = 2200;
const HEIGHT = 450;
const file = (name: string) => fs.readFileSync(new URL(name, import.meta.url));

const EXPECTED = [
  'G5/.5 E5/.5 G5/.5 A5/.5 B5/2',
  'A#5/1.5 B5/.5 C#6/.5 A#5/.5 B5/.5 C#6/.5',
  'D6/1 D6/.25 C#6/.25 B5/.25 F#5/.25 G5/.5 F#5/.5 D5/.5 B4/.5',
  'B5/2 F4/2', // Mi♯ 4, écrit ici par sa touche
  'F#4/1.5 G4/.5 F#4/1 E5/1',
  'D5/1 B4/.5 C#5/.5 D5/1 B4/.5 C#5/.5',
  'D5/.5 B4/.5 D5/.5 E5/.5 F#5/2',
  'G5/1 E5/.5 F#5/.5 G5/1 E5/.5 F#5/.5',
  'G5/.5 E5/.5 G5/.5 A5/.5 B5/2',
  'B5/.75 A#5/.25 C#6/.75 B5/.25 D6/.75 C#6/.25 E6/.75 D6/.25',
  'F#6/1.5 D6/.5 A5/.5 F#5/.5 D5/.5 B4/.5',
  'A4/1 C#4/1 F#4/1.5 E4/.5',
];
const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

describe('lecture d’un scan', () => {
  let section: ReadSection;

  beforeAll(async () => {
    const bits = zlib.gunzipSync(file('./fixtures/rieding-op25.bits.gz'));
    const gray = new Uint8Array(WIDTH * HEIGHT);
    for (let i = 0; i < gray.length; i++) gray[i] = (bits[i >> 3] >> (7 - (i & 7))) & 1 ? 20 : 245;
    ort.env.wasm.numThreads = 1;
    const session = await ort.InferenceSession.create(new Uint8Array(file('../src/services/omr/portees.onnx')));
    const lines = [];
    for (const {crop} of preparePage(gray, WIDTH, HEIGHT).staves) {
      const out = await session.run({staff: new ort.Tensor('float32', crop.data, [1, 1, crop.height, crop.width])});
      lines.push({
        page: 1,
        symbols: readStaff({grid: out.grid.data as Float32Array, lanes: out.lanes.data as Float32Array, cols: out.lanes.dims[2]}),
      });
    }
    [section] = assembleScore(lines);
  }, 60_000);

  it('retrouve l’armure et la mesure', () => {
    expect(section.sharpsOrFlats).toBe(2);
    expect(section.time).toEqual([4, 4]);
    expect(section.measures.filter((m) => !m.ok)).toEqual([]);
  });

  it('lit chaque note, sa hauteur et sa durée', () => {
    const measures: string[] = [];
    for (const n of section.notes) {
      const name = n.isRest ? 'silence' : `${NAMES[n.midi % 12]}${Math.floor(n.midi / 12) - 1}`;
      const text = `${name}/${String(n.durationBeats).replace(/^0/, '')}`;
      measures[n.measure - 1] = measures[n.measure - 1] ? `${measures[n.measure - 1]} ${text}` : text;
    }
    expect(measures).toEqual(EXPECTED);
  });
});
