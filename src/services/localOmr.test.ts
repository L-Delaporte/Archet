import {describe, expect, it} from 'vitest';
import {runLocalOmrOnCanvas} from './localOmr';

/**
 * Partition de synthèse dessinée en mémoire (aucun navigateur) : portées de 5 lignes,
 * têtes de notes pleines ou creuses, hampes et barres de croches.
 */
const SP = 12; // interligne en pixels
const WIDTH = 1200;

type NoteSpec = {step: number; kind: 'quarter' | 'half' | 'eighth'; sharp?: boolean};

function drawScore(staves: NoteSpec[][], opts: {keySharps?: number[]; barEvery?: number} = {}) {
  const height = 120 + staves.length * SP * 10;
  const ink = new Uint8Array(WIDTH * height);
  const set = (x: number, y: number) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi >= 0 && xi < WIDTH && yi >= 0 && yi < height) ink[yi * WIDTH + xi] = 1;
  };
  const rect = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = Math.round(y0); y <= Math.round(y1); y++)
      for (let x = Math.round(x0); x <= Math.round(x1); x++) set(x, y);
  };

  staves.forEach((notes, s) => {
    const top = 80 + s * SP * 10;
    const bottom = top + 4 * SP;
    for (let l = 0; l < 5; l++) rect(40, top + l * SP, 1160, top + l * SP + 1);
    rect(1159, top, 1161, bottom + 1); // barre finale

    // Dièse : deux traits verticaux de 2,8 interlignes et deux barres épaisses.
    const drawSharp = (x: number, y: number) => {
      rect(x - SP * 0.25, y - SP * 1.4, x - SP * 0.25 + 1, y + SP * 1.4);
      rect(x + SP * 0.25, y - SP * 1.5, x + SP * 0.25 + 1, y + SP * 1.3);
      rect(x - SP * 0.5, y - SP * 0.55, x + SP * 0.5, y - SP * 0.25);
      rect(x - SP * 0.5, y + SP * 0.25, x + SP * 0.5, y + SP * 0.55);
    };
    // Clé (bloc plein qui touche les 4 interlignes), puis armure.
    rect(48, top - SP * 1.2, 48 + SP * 2.2, bottom + SP * 1.2);
    (opts.keySharps ?? []).forEach((step, k) => drawSharp(48 + SP * 3.5 + k * SP, bottom - (step * SP) / 2));
    if (opts.barEvery) {
      for (let i = opts.barEvery; i < notes.length; i += opts.barEvery) {
        rect(120 + i * 40 - 20, top, 120 + i * 40 - 19, bottom);
      }
    }

    let prevEighthStem: {x: number; y: number} | null = null;
    notes.forEach((n, i) => {
      const cx = 120 + i * 40;
      const cy = bottom - (n.step * SP) / 2;
      if (n.sharp) drawSharp(cx - SP * 1.6, cy);
      const rx = SP * 0.6;
      const ry = SP * 0.48;
      for (let y = -ry; y <= ry; y++) {
        for (let x = -rx; x <= rx; x++) {
          const d = (x * x) / (rx * rx) + (y * y) / (ry * ry);
          if (n.kind === 'half' ? d <= 1 && d >= 0.45 : d <= 1) set(cx + x, cy + y);
        }
      }
      const stemX = cx + rx - 1;
      const tipY = cy - SP * 3.5;
      rect(stemX, tipY, stemX + 1, cy);
      if (n.kind === 'eighth') {
        if (prevEighthStem) {
          // Barre de croche (épaisseur 0,5 interligne) entre les deux hampes.
          const from = prevEighthStem;
          for (let x = from.x; x <= stemX + 1; x++) {
            const t = (x - from.x) / Math.max(1, stemX - from.x);
            const y = from.y + (tipY - from.y) * t;
            rect(x, y, x, y + SP * 0.5);
          }
          prevEighthStem = null;
        } else {
          prevEighthStem = {x: stemX, y: tipY};
        }
      }
    });
  });

  const data = new Uint8ClampedArray(WIDTH * height * 4);
  for (let i = 0; i < ink.length; i++) {
    const v = ink[i] ? 0 : 255;
    data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v;
    data[i * 4 + 3] = 255;
  }
  const canvas = {
    width: WIDTH,
    height,
    getContext: () => ({getImageData: () => ({data})}),
  };
  return canvas as unknown as HTMLCanvasElement;
}

function run(canvas: HTMLCanvasElement, sharpsOrFlats: number | 'auto' = 0) {
  return runLocalOmrOnCanvas(canvas, {
    title: 'Test',
    sourceType: 'pdf-local',
    beatsPerMeasure: 4,
    sharpsOrFlats,
    skipPreviewRender: true,
    allowEmptyFallback: false,
  });
}

// Pas diatoniques au-dessus de Mi 4 (ligne du bas) : 0 = Mi4, 1 = Fa4, 2 = Sol4, 3 = La4…
const STEP_TO_MIDI: Record<number, number> = {0: 64, 1: 65, 2: 67, 3: 69, 4: 71, 5: 72, 6: 74, 7: 76, 8: 77};

describe('runLocalOmrOnCanvas', () => {
  it('trouve chaque portée même quand elle est remplie de notes', () => {
    // 26 noires serrées : hampes et têtes noircissent les interlignes. Avant le correctif,
    // les 5 lignes fusionnaient en une seule bande et la portée était ignorée.
    const dense: NoteSpec[] = Array.from({length: 26}, (_, i) => ({step: (i * 3) % 9, kind: 'quarter'}));
    const res = run(drawScore([dense, dense, dense]));
    expect(res.diagnostics.stavesDetected).toBe(3);
    const pitched = res.piece.notes.filter((n) => !n.isRest);
    expect(pitched.length).toBe(78);
    expect(pitched.slice(0, 26).map((n) => n.midi)).toEqual(dense.map((n) => STEP_TO_MIDI[n.step]));
  });

  it('distingue blanches, noires et croches liées', () => {
    const notes: NoteSpec[] = [
      {step: 2, kind: 'half'},
      {step: 4, kind: 'quarter'},
      {step: 3, kind: 'quarter'},
      {step: 5, kind: 'eighth'},
      {step: 6, kind: 'eighth'},
      {step: 7, kind: 'eighth'},
      {step: 6, kind: 'eighth'},
      {step: 4, kind: 'half'},
      {step: 6, kind: 'half'},
      {step: 2, kind: 'half'},
      {step: 3, kind: 'half'},
      {step: 0, kind: 'half'},
    ];
    const res = run(drawScore([notes]));
    const pitched = res.piece.notes.filter((n) => !n.isRest);
    expect(pitched.map((n) => n.midi)).toEqual(notes.map((n) => STEP_TO_MIDI[n.step]));
    expect(pitched.map((n) => n.durationBeats)).toEqual([2, 1, 1, 0.5, 0.5, 0.5, 0.5, 2, 2, 2, 2, 2]);
  });

  it("lit l'armure, les dièses accidentels et les barres de mesure", () => {
    // Armure : un dièse (fa, ligne du haut = pas 8). Le dièse accidentel vaut jusqu'à la barre.
    const notes: NoteSpec[] = [
      {step: 1, kind: 'quarter'}, // Fa4 -> Fa#4 (armure)
      {step: 5, kind: 'quarter', sharp: true}, // Do#5
      {step: 5, kind: 'quarter'}, // Do#5 (même mesure)
      {step: 4, kind: 'quarter'},
      {step: 5, kind: 'quarter'}, // nouvelle mesure : Do5
      {step: 3, kind: 'quarter'},
      {step: 2, kind: 'quarter'},
      {step: 8, kind: 'quarter'}, // Fa5 -> Fa#5
    ];
    const res = run(drawScore([notes], {keySharps: [8], barEvery: 4}), 'auto');
    expect(res.piece.sharpsOrFlats).toBe(1);
    const pitched = res.piece.notes.filter((n) => !n.isRest);
    expect(pitched.map((n) => n.midi)).toEqual([66, 73, 73, 71, 72, 69, 67, 78]);
    expect(pitched.map((n) => n.measure)).toEqual([1, 1, 1, 1, 2, 2, 2, 2]);
  });
});
