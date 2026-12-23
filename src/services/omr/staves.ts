/**
 * Repérage des portées sur une page (scan, photo ou PDF net) et redressement de chacune.
 *
 * Un vieux scan est rarement droit : la page penche, gondole près de la reliure, l'encre bave.
 * Au lieu de chercher des lignes horizontales sur toute la largeur, on cherche dans des bandes
 * étroites le motif « cinq lignes régulières », puis on relie les bandes par le chemin le plus
 * plausible. Chaque portée est ensuite redressée à une taille fixe : c'est ce que lit le modèle.
 */

/** Encre de la page : 0 = papier, 1 = noir. */
export interface InkMap {
  data: Float32Array;
  width: number;
  height: number;
}

export interface StaffTrack {
  /** Bornes horizontales, en pixels. */
  xStart: number;
  xEnd: number;
  /** Interligne moyen, en pixels. */
  space: number;
  /** Largeur d'une bande et, au centre de chacune, ordonnée de la ligne du milieu et interligne. */
  stripWidth: number;
  midY: Float32Array;
  spaceAt: Float32Array;
  /** Netteté du motif « cinq lignes » (0 à 1 environ). */
  score: number;
}

/** Géométrie attendue par le modèle (la même qu'à l'entraînement). */
export const CROP = {space: 16, height: 288, midY: 164, marginSpaces: 2} as const;

export function inkFromGray(gray: Uint8Array | Uint8ClampedArray, width: number, height: number): InkMap {
  // Papier : maximum local sur de grands pavés, lissé. Efface les ombres d'une photo.
  const cell = Math.max(16, Math.round(Math.max(width, height) / 60));
  const gw = Math.ceil(width / cell);
  const gh = Math.ceil(height / cell);
  const paper = new Float32Array(gw * gh);
  const hist = new Uint32Array(256);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      hist.fill(0);
      let n = 0;
      const y1 = Math.min(height, (gy + 1) * cell);
      const x1 = Math.min(width, (gx + 1) * cell);
      for (let y = gy * cell; y < y1; y += 2) {
        for (let x = gx * cell; x < x1; x += 2) {
          hist[gray[y * width + x]]++;
          n++;
        }
      }
      // 85e centile : le papier domine toujours, même sous des notes serrées.
      let left = n * 0.15;
      let v = 255;
      while (v > 0 && (left -= hist[v]) > 0) v--;
      paper[gy * gw + gx] = v;
    }
  }
  // Un pavé tout noir (bord de scan) prend la valeur de ses voisins plus clairs.
  const smooth = new Float32Array(gw * gh);
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      let max = 0;
      let sum = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const x = gx + dx;
          const y = gy + dy;
          if (x < 0 || y < 0 || x >= gw || y >= gh) continue;
          const v = paper[y * gw + x];
          max = Math.max(max, v);
          sum += v;
          n++;
        }
      }
      smooth[gy * gw + gx] = Math.max(60, (max + sum / n) / 2);
    }
  }
  const data = new Float32Array(width * height);
  const inkHist = new Uint32Array(101);
  for (let y = 0; y < height; y++) {
    const fy = Math.max(0, Math.min(gh - 1, (y + 0.5) / cell - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(gh - 1, y0 + 1);
    const wy = fy - y0;
    for (let x = 0; x < width; x++) {
      const fx = Math.max(0, Math.min(gw - 1, (x + 0.5) / cell - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(gw - 1, x0 + 1);
      const wx = fx - x0;
      const p =
        (smooth[y0 * gw + x0] * (1 - wx) + smooth[y0 * gw + x1] * wx) * (1 - wy) +
        (smooth[y1 * gw + x0] * (1 - wx) + smooth[y1 * gw + x1] * wx) * wy;
      const ink = Math.max(0, 1 - gray[y * width + x] / p);
      data[y * width + x] = ink;
      if (ink > 0.25) inkHist[Math.min(100, Math.round(ink * 100))]++;
    }
  }
  // Encre pâle : on ramène le noir typique vers 1.
  let total = 0;
  for (const n of inkHist) total += n;
  let left = total * 0.25;
  let dark = 100;
  while (dark > 30 && (left -= inkHist[dark]) > 0) dark--;
  const gain = 1 / (dark / 100);
  if (gain > 1.05) for (let i = 0; i < data.length; i++) data[i] = Math.min(1, data[i] * gain);
  return {data, width, height};
}

/**
 * Interligne le plus fréquent de la page : la distance « ligne noire + blanc » qui revient le
 * plus souvent en descendant les colonnes. Rend 0 si aucune distance ne domine.
 */
export function estimateStaffSpace(ink: InkMap): number {
  const {data, width, height} = ink;
  const maxGap = Math.min(120, Math.round(height / 12));
  const votes = new Float32Array(maxGap + 2);
  const step = Math.max(1, Math.floor(width / 500));
  for (let x = 0; x < width; x += step) {
    let prevStart = -1;
    let prevLen = 0;
    let y = 0;
    while (y < height) {
      if (data[y * width + x] < 0.5) {
        y++;
        continue;
      }
      const start = y;
      while (y < height && data[y * width + x] >= 0.5) y++;
      const len = y - start;
      if (prevStart >= 0) {
        const gap = start + len / 2 - (prevStart + prevLen / 2);
        // Deux traits fins à la suite : probablement deux lignes d'une même portée.
        if (gap >= 5 && gap <= maxGap && len < gap * 0.45 && prevLen < gap * 0.45) votes[Math.round(gap)]++;
      }
      prevStart = start;
      prevLen = len;
    }
  }
  let best = 0;
  let bestVotes = 0;
  let total = 0;
  for (let g = 5; g <= maxGap; g++) {
    const v = votes[g - 1] + votes[g] + votes[g + 1];
    total += votes[g];
    if (v > bestVotes) {
      bestVotes = v;
      best = (votes[g - 1] * (g - 1) + votes[g] * g + votes[g + 1] * (g + 1)) / v;
    }
  }
  return total > 200 && bestVotes > total * 0.12 ? best : 0;
}

/** Trouve les portées de la page, de haut en bas. */
export function findStaves(ink: InkMap, roughSpace = estimateStaffSpace(ink)): StaffTrack[] {
  if (roughSpace < 5) return [];
  const {data, width, height} = ink;
  const stripWidth = Math.max(8, Math.round(roughSpace * 1.5));
  const strips = Math.floor(width / stripWidth);
  if (strips < 8) return [];

  // Encre moyenne de chaque rangée dans chaque bande, puis « crête » : une ligne fine est plus
  // sombre que ce qui l'entoure ; une tête de note ou une barre de croches ne l'est pas.
  const reach = Math.max(2, Math.round(roughSpace * 0.32));
  const ridge = new Float32Array(strips * height);
  const row = new Float32Array(height);
  for (let s = 0; s < strips; s++) {
    for (let y = 0; y < height; y++) {
      let sum = 0;
      const off = y * width + s * stripWidth;
      for (let x = 0; x < stripWidth; x++) sum += data[off + x];
      row[y] = sum / stripWidth;
    }
    for (let y = reach; y < height - reach; y++) {
      ridge[s * height + y] = Math.min(0.7, Math.max(0, row[y] - Math.max(row[y - reach], row[y + reach])));
    }
  }
  const at = (s: number, y: number) => {
    const i = Math.round(y);
    if (i < 1 || i >= height - 1) return 0;
    const k = s * height + i;
    return Math.max(ridge[k], 0.85 * ridge[k - 1], 0.85 * ridge[k + 1]);
  };
  /** Ressemblance à cinq lignes centrées en y ; une sixième ligne régulière la fait baisser. */
  const comb = (s: number, y: number, sp: number) => {
    const a = at(s, y - 2 * sp);
    const b = at(s, y - sp);
    const c = at(s, y);
    const d = at(s, y + sp);
    const e = at(s, y + 2 * sp);
    const min = Math.min(a + b, d + e, a + e, b + d);
    return (a + b + c + d + e) / 5 + min * 0.25 - 0.3 * Math.max(at(s, y - 3 * sp), at(s, y + 3 * sp));
  };

  // Une page peut mêler deux tailles de portée (violon au-dessus du piano).
  const scales = [0.7, 0.76, 0.82, 0.88, 0.94, 1, 1.06, 1.13, 1.2, 1.3, 1.4];
  const response = new Float32Array(strips * height);
  const scaleAt = new Uint8Array(strips * height);
  // La taille se décide sur une fenêtre de plusieurs bandes : seule, une bande hésite.
  const perScale = scales.map((k) => {
    const r = new Float32Array(strips * height);
    const sp = roughSpace * k;
    const edge = Math.ceil(sp * 2) + 1;
    for (let s = 0; s < strips; s++) {
      for (let y = edge; y < height - edge; y++) r[s * height + y] = Math.max(0, comb(s, y, sp));
    }
    return r;
  });
  for (let k = 0; k < scales.length; k++) {
    // Légère préférence pour la taille dominante de la page.
    const bonus = 1 - 0.12 * Math.abs(scales[k] - 1);
    for (let i = 0; i < response.length; i++) {
      const v = perScale[k][i] * bonus;
      if (v > response[i]) {
        response[i] = v;
        scaleAt[i] = k;
      }
    }
  }

  const found: StaffTrack[] = [];
  const maxStep = Math.max(1, Math.ceil(stripWidth * 0.09));
  const best = new Float32Array(strips * height);
  const from = new Int8Array(strips * height);
  let reference = 0;
  for (let round = 0; round < 40; round++) {
    // Meilleur chemin de gauche à droite (programmation dynamique).
    for (let y = 0; y < height; y++) best[y] = response[y];
    for (let s = 1; s < strips; s++) {
      const cur = s * height;
      const prev = cur - height;
      for (let y = 0; y < height; y++) {
        let b = best[prev + y];
        let f = 0;
        for (let d = 1; d <= maxStep; d++) {
          const cost = 0.015 * d;
          if (y - d >= 0 && best[prev + y - d] - cost > b) {
            b = best[prev + y - d] - cost;
            f = -d;
          }
          if (y + d < height && best[prev + y + d] - cost > b) {
            b = best[prev + y + d] - cost;
            f = d;
          }
        }
        best[cur + y] = b + response[cur + y];
        from[cur + y] = f;
      }
    }
    const last = (strips - 1) * height;
    let endY = 0;
    for (let y = 1; y < height; y++) if (best[last + y] > best[last + endY]) endY = y;
    const path = new Int32Array(strips);
    path[strips - 1] = endY;
    for (let s = strips - 1; s > 0; s--) path[s - 1] = path[s] + from[s * height + path[s]];

    const track = traceStaff(path);
    const erase = (space: number) => {
      for (let s = 0; s < strips; s++) {
        const y0 = Math.max(0, Math.round(path[s] - space * 4.2));
        const y1 = Math.min(height - 1, Math.round(path[s] + space * 4.2));
        response.fill(0, s * height + y0, s * height + y1 + 1);
      }
    };
    if (!track) {
      if (best[last + endY] < strips * 0.015) break;
      erase(roughSpace * 0.5);
      continue;
    }
    if (reference === 0) reference = track.score;
    erase(track.space);
    if (track.score < Math.max(0.09, reference * 0.3)) continue;
    found.push(track);
  }
  // Un faux positif (texte serré, faisceau de barres) répond bien moins que les vraies portées.
  const scores = found.map((f) => f.score).sort((a, b) => a - b);
  const typical = scores[scores.length >> 1] ?? 0;
  // Des lignes de texte régulières ressemblent un peu à une portée (≈ 0,27) ; une vraie dépasse 0,5.
  const kept = found
    .filter((f) => f.score >= Math.max(0.32, typical * 0.5))
    .sort((a, b) => a.midY[a.midY.length >> 1] - b.midY[b.midY.length >> 1])
    // Deux portées ne se chevauchent jamais : la moins nette mélange les lignes de ses voisines.
    .filter((f, _, all) => !all.some((g) => g.score > f.score && distance(f, g) < 1.7 * (f.space + g.space)));
  return kept.map((track, i) => straighten(track, kept.slice(Math.max(0, i - 4), i + 5)));

  /**
   * Seconde passe. Sous une barre de croches, la ligne du haut disparaît et les lignes
   * supplémentaires du sol grave font croire à une portée un ou deux crans plus bas. La page
   * tranche : ses portées ondulent ensemble, et une vraie ligne n'est pas coupée entre les notes.
   */
  function straighten(track: StaffTrack, neighbours: StaffTrack[]): StaffTrack {
    const {space} = track;
    const drift = new Float32Array(strips);
    for (let s = 1; s < strips; s++) {
      const slopes = neighbours.map((t) => t.midY[s] - t.midY[s - 1]).sort((a, b) => a - b);
      const mid = slopes.length >> 1;
      drift[s] = drift[s - 1] + (slopes.length % 2 ? slopes[mid] : (slopes[mid - 1] + slopes[mid]) / 2);
    }
    const offsets = Array.from(track.midY, (y, s) => y - drift[s]).sort((a, b) => a - b);
    const centre = offsets[offsets.length >> 1];
    const reachPx = Math.round(space * 3.3);
    const states = 2 * reachPx + 1;
    const total = new Float32Array(strips * states);
    const back = new Int8Array(strips * states);
    const stepCost = 4 / space;
    for (let s = 0; s < strips; s++) {
      for (let k = 0; k < states; k++) {
        const y = centre + drift[s] + k - reachPx;
        const here = Math.max(0, comb(s, y, space)) + 0.8 * unbroken(s, y, space);
        let b = 0;
        let f = 0;
        if (s > 0) {
          const prev = (s - 1) * states;
          b = total[prev + k];
          if (k > 0 && total[prev + k - 1] - stepCost > b) {
            b = total[prev + k - 1] - stepCost;
            f = -1;
          }
          if (k < states - 1 && total[prev + k + 1] - stepCost > b) {
            b = total[prev + k + 1] - stepCost;
            f = 1;
          }
        }
        total[s * states + k] = b + here;
        back[s * states + k] = f;
      }
    }
    let k = 0;
    const last = (strips - 1) * states;
    for (let q = 1; q < states; q++) if (total[last + q] > total[last + k]) k = q;
    const path = new Int32Array(strips);
    for (let s = strips - 1; s >= 0; s--) {
      path[s] = Math.round(centre + drift[s] + k - reachPx);
      k += back[s * states + k];
    }
    return traceStaff(path) ?? track;
  }

  /** Part des colonnes de la bande où la moins présente des cinq lignes est encrée. */
  function unbroken(s: number, y: number, sp: number): number {
    let least = 1;
    for (let l = -2; l <= 2; l++) {
      const cy = Math.round(y + l * sp);
      if (cy < 1 || cy >= height - 1) return 0;
      let n = 0;
      for (let x = s * stripWidth; x < (s + 1) * stripWidth; x += 2) {
        const i = cy * width + x;
        if (data[i] > 0.4 || data[i - width] > 0.4 || data[i + width] > 0.4) n++;
      }
      least = Math.min(least, (2 * n) / stripWidth);
    }
    return least;
  }

  /** Bornes, taille et ondulation d'une portée le long d'un chemin ; null si ce n'en est pas une. */
  function traceStaff(path: Int32Array): StaffTrack | null {
    // Taille : celle qui répond le mieux sur l'ensemble du chemin.
    let k = 0;
    let bestSum = -1;
    for (let c = 0; c < scales.length; c++) {
      let sum = 0;
      for (let s = 0; s < strips; s++) {
        let m = 0;
        for (let d = -2; d <= 2; d++) m = Math.max(m, perScale[c][s * height + clamp(path[s] + d, 0, height - 1)]);
        sum += m;
      }
      sum *= 1 - 0.12 * Math.abs(scales[c] - 1);
      if (sum > bestSum) {
        bestSum = sum;
        k = c;
      }
    }
    // Affinage : interligne au pour-cent près, puis hauteur de chaque bande.
    let space = roughSpace * scales[k];
    const scoreFor = (sp: number) => {
      let sum = 0;
      for (let s = 0; s < strips; s++) {
        let m = 0;
        for (let d = -2; d <= 2; d++) m = Math.max(m, comb(s, path[s] + d, sp));
        sum += m;
      }
      return sum;
    };
    const base = space;
    let top = scoreFor(space);
    for (let f = -7; f <= 7; f++) {
      const v = scoreFor(base * (1 + f / 100));
      if (v > top) {
        top = v;
        space = base * (1 + f / 100);
      }
    }
    const local = new Float32Array(strips);
    const conf = new Float32Array(strips);
    for (let s = 0; s < strips; s++) {
      let bestV = 0;
      let bestY = path[s];
      for (let d = -Math.ceil(space * 0.3); d <= Math.ceil(space * 0.3); d++) {
        const v = comb(s, path[s] + d, space);
        if (v > bestV) {
          bestV = v;
          bestY = path[s] + d;
        }
      }
      // Position au dixième de pixel : barycentre des cinq crêtes autour des lignes attendues.
      let num = 0;
      let den = 0;
      const r = Math.max(1, Math.round(space * 0.2));
      for (let l = -2; l <= 2; l++) {
        const cy = bestY + l * space;
        for (let y = Math.round(cy) - r; y <= Math.round(cy) + r; y++) {
          if (y < 0 || y >= height) continue;
          const w = ridge[s * height + y];
          num += w * (y - l * space);
          den += w;
        }
      }
      local[s] = den > 0 ? num / den : bestY;
      conf[s] = bestV;
    }
    // Étendue : la plus longue suite de bandes où le motif est présent (petits trous tolérés).
    const sorted = Array.from(conf).sort((a, b) => b - a);
    const strong = sorted[Math.floor(sorted.length * 0.15)];
    const need = Math.max(0.06, strong * 0.28);
    let bestFrom = -1;
    let bestTo = -1;
    let start = -1;
    let lastOk = -1;
    for (let s = 0; s <= strips; s++) {
      const ok = s < strips && conf[s] >= need;
      if (ok) {
        if (start < 0) start = s;
        lastOk = s;
      } else if (start >= 0 && (s === strips || s - lastOk > 5)) {
        if (lastOk - start > bestTo - bestFrom) {
          bestFrom = start;
          bestTo = lastOk;
        }
        start = -1;
      }
    }
    if (bestFrom < 0 || (bestTo - bestFrom + 1) * stripWidth < Math.max(space * 9, width * 0.12)) return null;

    // Courbe lisse : moyenne pondérée des bandes voisines, sans les bandes douteuses.
    const midY = new Float32Array(strips);
    const spaceAt = new Float32Array(strips).fill(space);
    const sigma = 3;
    for (let s = 0; s < strips; s++) {
      // Droite ajustée localement : suit la pente jusqu'aux bords.
      let sw = 0;
      let sx = 0;
      let sy = 0;
      let sxx = 0;
      let sxy = 0;
      const c = clamp(s, bestFrom, bestTo);
      for (let t = Math.max(bestFrom, c - 9); t <= Math.min(bestTo, c + 9); t++) {
        const w = Math.exp(-((t - c) ** 2) / (2 * sigma * sigma)) * Math.max(0.0001, conf[t] - need * 0.5);
        sw += w;
        sx += w * (t - c);
        sy += w * local[t];
        sxx += w * (t - c) ** 2;
        sxy += w * (t - c) * local[t];
      }
      const det = sw * sxx - sx * sx;
      const slope = det > 1e-9 ? clamp((sw * sxy - sx * sy) / det, -0.1 * stripWidth, 0.1 * stripWidth) : 0;
      const at0 = (sy - slope * sx) / sw;
      midY[s] = at0 + slope * (s - c);
    }
    let score = 0;
    for (let s = bestFrom; s <= bestTo; s++) score += conf[s];
    score /= bestTo - bestFrom + 1;

    const [xStart, xEnd] = exactExtent(midY, space, bestFrom, bestTo);
    return {xStart, xEnd, space, stripWidth, midY, spaceAt, score};
  }

  /** Bords gauche et droit au pixel : où les lignes commencent et s'arrêtent vraiment. */
  function exactExtent(midY: Float32Array, space: number, fromStrip: number, toStrip: number): [number, number] {
    const lineInk = (x: number) => {
      const y = sampleTrack(midY, stripWidth, x);
      let n = 0;
      for (let l = -2; l <= 2; l++) {
        let m = 0;
        const r = Math.max(1, Math.round(space * 0.12));
        for (let d = -r; d <= r; d++) {
          const yy = Math.round(y + l * space) + d;
          if (yy >= 0 && yy < height) m = Math.max(m, data[yy * width + x]);
        }
        if (m > 0.45) n++;
      }
      return n;
    };
    const present = (x: number, dir: 1 | -1) => {
      // Au moins trois lignes présentes sur la plupart des pixels suivants.
      let ok = 0;
      const len = Math.max(6, Math.round(space * 0.8));
      for (let i = 0; i < len; i++) {
        const xx = x + dir * i;
        if (xx >= 0 && xx < width && lineInk(xx) >= 3) ok++;
      }
      return ok >= len * 0.6;
    };
    let x0 = fromStrip * stripWidth;
    const x0Min = Math.max(0, x0 - stripWidth * 4);
    let x1 = Math.min(width - 1, (toStrip + 1) * stripWidth);
    const x1Max = Math.min(width - 1, x1 + stripWidth * 4);
    for (let x = x0; x >= x0Min; x--) if (present(x, 1)) x0 = x;
    for (let x = x1; x <= x1Max; x++) if (present(x, -1)) x1 = x;
    return [x0, x1];
  }
}

/** Écart entre les lignes du milieu de deux portées, au centre de la page. */
function distance(a: StaffTrack, b: StaffTrack): number {
  const s = a.midY.length >> 1;
  return Math.abs(a.midY[s] - b.midY[s]);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Valeur d'une courbe donnée au centre des bandes, à l'abscisse x (prolongée aux bords). */
export function sampleTrack(values: Float32Array, stripWidth: number, x: number): number {
  const f = x / stripWidth - 0.5;
  const i = clamp(Math.floor(f), 0, values.length - 2);
  const t = f - i;
  return values[i] + (values[i + 1] - values[i]) * clamp(t, -4, 5);
}

/** Portée redressée, prête pour le modèle : encre 0..1, lignes à hauteur fixe. */
export interface StaffCrop {
  data: Float32Array;
  width: number;
  height: number;
}

/** Point de la page (en pixels) correspondant à un point de la portée redressée. */
export function cropToPage(staff: StaffTrack, cx: number, cy: number): {x: number; y: number} {
  const x = staff.xStart + (cx / CROP.space - CROP.marginSpaces) * staff.space;
  return {
    x,
    y: sampleTrack(staff.midY, staff.stripWidth, x) + ((cy - CROP.midY) / CROP.space) * sampleTrack(staff.spaceAt, staff.stripWidth, x),
  };
}

export function cropStaff(ink: InkMap, staff: StaffTrack): StaffCrop {
  const {data, width, height} = ink;
  const k = staff.space / CROP.space;
  const x0 = staff.xStart - CROP.marginSpaces * staff.space;
  const span = staff.xEnd - staff.xStart + 2 * CROP.marginSpaces * staff.space;
  // Largeur multiple de 16 : le modèle divise par 16.
  const w = Math.max(256, Math.ceil(span / k / 16) * 16);
  const h = CROP.height;
  const out = new Float32Array(w * h);
  // Page plus fine que le modèle : moyenne de plusieurs points pour ne pas perdre les traits.
  const sub = k > 1.25 ? Math.min(4, Math.ceil(k)) : 1;
  const bilinear = (x: number, y: number) => {
    if (x < 0 || y < 0 || x > width - 1 || y > height - 1) return 0;
    const xi = Math.min(width - 2, Math.floor(x));
    const yi = Math.min(height - 2, Math.floor(y));
    const fx = x - xi;
    const fy = y - yi;
    const p = yi * width + xi;
    return (data[p] * (1 - fx) + data[p + 1] * fx) * (1 - fy) + (data[p + width] * (1 - fx) + data[p + width + 1] * fx) * fy;
  };
  for (let cx = 0; cx < w; cx++) {
    for (let sx = 0; sx < sub; sx++) {
      const px = x0 + (cx + (sx + 0.5) / sub - 0.5) * k;
      const yMid = sampleTrack(staff.midY, staff.stripWidth, px);
      const sp = sampleTrack(staff.spaceAt, staff.stripWidth, px) / CROP.space;
      for (let cy = 0; cy < h; cy++) {
        let v = 0;
        for (let sy = 0; sy < sub; sy++) v += bilinear(px, yMid + (cy + (sy + 0.5) / sub - 0.5 - CROP.midY) * sp);
        out[cy * w + cx] += v;
      }
    }
  }
  if (sub > 1) for (let i = 0; i < out.length; i++) out[i] /= sub * sub;
  return {data: out, width: w, height: h};
}

/**
 * Regroupe les portées jouées ensemble (violon + piano, duo) : un trait vertical les relie à
 * gauche. Rend, pour chaque système, les indices de ses portées de haut en bas.
 */
export function groupSystems(ink: InkMap, staves: StaffTrack[]): number[][] {
  const systems: number[][] = [];
  staves.forEach((staff, i) => {
    const above = staves[i - 1];
    if (above && areJoined(ink, staves, i - 1)) systems[systems.length - 1].push(i);
    else systems.push([i]);
  });
  return systems;
}

/** Les portées i et i + 1 sont-elles reliées par la barre qui ouvre un système ? */
function areJoined(ink: InkMap, staves: StaffTrack[], i: number): boolean {
  const {width, height} = ink;
  const a = staves[i];
  const b = staves[i + 1];
  if (Math.abs(a.xStart - b.xStart) > a.space * 3) return false;
  const from = Math.max(0, Math.round(Math.min(a.xStart, b.xStart) - a.space * 0.8));
  const to = Math.min(width - 1, Math.round(Math.max(a.xStart, b.xStart) + a.space * 0.8));
  const edge = (t: StaffTrack, x: number, side: -1 | 1) =>
    sampleTrack(t.midY, t.stripWidth, x) + side * 2 * sampleTrack(t.spaceAt, t.stripWidth, x);
  for (let x = from; x <= to; x++) {
    const y0 = Math.round(edge(a, x, 1) + a.space * 0.2);
    const y1 = Math.round(edge(b, x, -1) - b.space * 0.2);
    if (y1 - y0 < a.space || y1 >= height) continue;
    const y = (y0 + y1) >> 1;
    const top = followLine(ink, x, y, -1, a.space);
    if (top.y > y0) continue;
    const bottom = followLine(ink, x, y, 1, a.space);
    if (bottom.y < y1) continue;
    // Le bord d'une feuille photographiée fait aussi un trait, mais il ne s'arrête pas net sur la
    // première et la dernière ligne des portées qu'il longe.
    const startsAtStaff = staves.some((t) => Math.abs(top.y - edge(t, top.x, -1)) < t.space * 1.6);
    const endsAtStaff = staves.some((t) => Math.abs(bottom.y - edge(t, bottom.x, 1)) < t.space * 1.6);
    if (startsAtStaff && endsAtStaff) return true;
  }
  return false;
}

/** Suit un trait vertical, qui peut pencher ou être un peu effacé, jusqu'à son bout. */
function followLine(ink: InkMap, x0: number, y0: number, dir: -1 | 1, space: number): {x: number; y: number} {
  const {data, width, height} = ink;
  const holes = Math.max(2, Math.round(space * 0.35));
  let x = x0;
  let end = {x: x0, y: y0};
  let missing = 0;
  for (let y = y0; y >= 0 && y < height; y += dir) {
    let best = data[y * width + x];
    let at = x;
    if (best < 0.75) {
      for (const d of [-1, 1]) {
        if (x + d < 0 || x + d >= width) continue;
        const v = data[y * width + x + d];
        if (v > best + 0.05) {
          best = v;
          at = x + d;
        }
      }
    }
    if (best > 0.42) {
      x = at;
      end = {x, y};
      missing = 0;
    } else if (++missing > holes) break;
  }
  return end;
}
