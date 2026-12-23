import {describe, expect, it} from 'vitest';
import {pickViolinStaves, preparePage} from './page';
import {CROP, cropToPage} from './staves';

const W = 1400;
const H = 1300;
const SPACE = 14;

/** Page dessinée en mémoire : portées de cinq lignes, penchées et gondolées, avec des notes. */
function drawPage(tops: number[], tilt = 0): Uint8Array {
  const gray = new Uint8Array(W * H).fill(235);
  const bend = (x: number) => tilt * (x - W / 2) + 5 * Math.sin(x / 260);
  const dot = (x: number, y: number, v = 30) => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi >= 0 && yi >= 0 && xi < W && yi < H) gray[yi * W + xi] = v;
  };
  for (const top of tops) {
    for (let l = 0; l < 5; l++) {
      for (let x = 90; x < 1310; x++) for (let t = 0; t < 2; t++) dot(x, top + l * SPACE + bend(x) + t);
    }
    for (let i = 0; i < 20; i++) {
      const cx = 200 + i * 54;
      const cy = top + ((i * 5) % 9) * (SPACE / 2) + bend(cx);
      for (let y = -6; y <= 6; y++) for (let x = -8; x <= 8; x++) if ((x / 8) ** 2 + (y / 6) ** 2 <= 1) dot(cx + x, cy + y);
      for (let y = 0; y < 45; y++) dot(cx + 8, cy - y);
    }
  }
  return gray;
}

describe('preparePage', () => {
  it('trouve et redresse chaque portée d’une page penchée', () => {
    const tops = [150, 370, 590, 810, 1030];
    const {staves, space} = preparePage(drawPage(tops, 0.012), W, H);
    expect(staves).toHaveLength(5);
    expect(space).toBeGreaterThan(SPACE - 0.5);
    expect(space).toBeLessThan(SPACE + 0.5);
    const {crop} = staves[2];
    expect(crop.height).toBe(CROP.height);
    expect(crop.width % 16).toBe(0);
    // La ligne du milieu est à la même hauteur d'un bout à l'autre.
    const row = (y: number) => {
      let sum = 0;
      for (let x = 60; x < crop.width - 60; x++) sum += Math.max(crop.data[(y - 1) * crop.width + x], crop.data[y * crop.width + x], crop.data[(y + 1) * crop.width + x]);
      return sum / (crop.width - 120);
    };
    expect(row(CROP.midY)).toBeGreaterThan(0.7);
    expect(row(CROP.midY + CROP.space / 2)).toBeLessThan(0.45);
  });

  it('sait revenir de la portée redressée à la page', () => {
    const {staves} = preparePage(drawPage([200, 500]), W, H);
    const p = cropToPage(staves[1].track, staves[1].crop.width / 2, CROP.midY);
    expect(Math.abs(p.x - 700)).toBeLessThan(20);
    expect(Math.abs(p.y - (500 + 2 * SPACE + 5 * Math.sin(700 / 260)))).toBeLessThan(3);
  });

  it('ne voit pas de portée sur une page blanche ou un texte', () => {
    expect(preparePage(new Uint8Array(W * H).fill(240), W, H).staves).toHaveLength(0);
    const text = new Uint8Array(W * H).fill(240);
    for (let line = 0; line < 30; line++) {
      for (let x = 120; x < 1280; x++) {
        if ((x * 7919 + line * 104729) % 11 < 5) for (let y = 0; y < 12; y++) if ((x + y * 3 + line) % 5 < 2) text[(100 + line * 38 + y) * W + x] = 20;
      }
    }
    expect(preparePage(text, W, H).staves).toHaveLength(0);
  });
});

describe('pickViolinStaves', () => {
  it('prend toutes les portées d’une partie de violon', () => {
    expect(pickViolinStaves([[0], [1], [2]])).toEqual([0, 1, 2]);
  });
  it('prend la portée du haut d’un système relié', () => {
    expect(pickViolinStaves([[0, 1, 2], [3, 4, 5]])).toEqual([0, 3]);
  });
  it('prend la portée seule au-dessus des deux du piano', () => {
    expect(pickViolinStaves([[0], [1, 2], [3], [4, 5]])).toEqual([0, 3]);
  });
});
