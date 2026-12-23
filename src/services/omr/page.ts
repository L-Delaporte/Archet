/**
 * D'une page en niveaux de gris aux portées de violon prêtes pour le modèle.
 * Sans navigateur : exécuté dans un worker par l'app, et tel quel dans les tests.
 */
import {cropStaff, estimateStaffSpace, findStaves, groupSystems, inkFromGray, type StaffCrop, type StaffTrack} from './staves';

export interface PreparedStaff {
  track: StaffTrack;
  crop: StaffCrop;
  /** Écart avec la portée lue au-dessus, rapporté à l'écart habituel de la page (0 : première). */
  gap: number;
  /** Retrait du début de la portée, en interlignes, par rapport aux autres. */
  indent: number;
}

export interface PreparedPage {
  staves: PreparedStaff[];
  /** Portées écartées : piano, deuxième violon. */
  otherStaves: number;
  /** Interligne estimé, en pixels ; 0 si aucune portée. */
  space: number;
}

const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)];

/**
 * Portée du violon dans chaque système : celle du haut. Dans une partition avec piano, la portée
 * du violon n'est pas toujours reliée aux deux du piano ; elle est alors seule au-dessus d'elles.
 */
export function pickViolinStaves(systems: number[][]): number[] {
  const pairs = systems.filter((s) => s.length === 2).length;
  const led = systems.filter((s, i) => s.length === 2 && systems[i - 1]?.length === 1).length;
  const violinAbovePiano = pairs > 0 && led >= pairs * 0.6;
  return systems
    .filter((s, i) => !(violinAbovePiano && s.length === 2 && systems[i - 1]?.length === 1))
    .map((s) => s[0]);
}

export function preparePage(gray: Uint8Array | Uint8ClampedArray, width: number, height: number): PreparedPage {
  const ink = inkFromGray(gray, width, height);
  const rough = estimateStaffSpace(ink);
  const found = findStaves(ink, rough);
  if (found.length === 0) return {staves: [], otherStaves: 0, space: 0};
  const picked = pickViolinStaves(groupSystems(ink, found)).map((i) => found[i]);
  const middle = (t: StaffTrack) => t.midY[Math.floor(t.midY.length / 2)];
  const gaps = picked.slice(1).map((t, i) => middle(t) - middle(picked[i]));
  const usualGap = gaps.length ? median(gaps) : 1;
  const usualStart = median(picked.map((t) => t.xStart));
  return {
    space: median(picked.map((t) => t.space)),
    otherStaves: found.length - picked.length,
    staves: picked.map((track, i) => ({
      track,
      crop: cropStaff(ink, track),
      gap: i === 0 ? 0 : gaps[i - 1] / usualGap,
      indent: (track.xStart - usualStart) / track.space,
    })),
  };
}
