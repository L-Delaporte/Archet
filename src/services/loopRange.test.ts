import {describe, expect, it} from 'vitest';
import {bridgeRange, loopStartIn, measureList, normalizeLoopRange, notesInRange, rangeLabel} from './loopRange';

const notes = [0, 1, 1, 2, 3, 3, 4].map((measure, i) => ({id: `n${i}`, measure}));
const measures = measureList(notes); // levée en mesure 0

describe('boucle sur un fragment', () => {
  it('une mesure absente de la partition donne la phrase entière, pas une fausse boucle', () => {
    expect(normalizeLoopRange(measures, 9)).toBeNull();
    expect(normalizeLoopRange(measures, null)).toBeNull();
    expect(normalizeLoopRange(measures, 2)).toEqual({start: 2, end: 2});
  });

  it('ne garde que les notes de la plage', () => {
    expect(notesInRange(notes, {start: 1, end: 2}).map((n) => n.measure)).toEqual([1, 1, 2]);
    expect(notesInRange(notes, null)).toHaveLength(notes.length);
  });

  it('enchaîne avec la mesure suivante, même avec une levée', () => {
    expect(bridgeRange(measures, {start: 0, end: 0})).toEqual({start: 0, end: 1});
    expect(bridgeRange(measures, {start: 2, end: 2})).toEqual({start: 2, end: 3});
  });

  it('suit les numéros réels quand ils ne se suivent pas', () => {
    expect(bridgeRange([1, 2, 5, 6], {start: 2, end: 2})).toEqual({start: 2, end: 5});
  });

  it('en fin de morceau, ajoute la mesure d’avant', () => {
    expect(bridgeRange(measures, {start: 4, end: 4})).toEqual({start: 3, end: 4});
  });

  it('ne propose pas d’enchaîner quand il n’y a qu’une mesure ou que tout serait couvert', () => {
    expect(bridgeRange([1], {start: 1, end: 1})).toBeNull();
    expect(bridgeRange([1, 2], {start: 1, end: 1})).toBeNull();
    expect(normalizeLoopRange([1, 2], 1, 2)).toBeNull();
    // Morceau d'une seule mesure : la « boucle » serait la phrase entière.
    expect(normalizeLoopRange([1], 1)).toBeNull();
  });

  it('s’arrête à quatre mesures', () => {
    const many = [1, 2, 3, 4, 5, 6, 7, 8];
    expect(bridgeRange(many, {start: 2, end: 4})).toEqual({start: 2, end: 5});
    expect(bridgeRange(many, {start: 2, end: 5})).toBeNull();
  });

  it('un point de cours vers une mesure absente ouvre le morceau, sans proposer de la répéter', () => {
    expect(loopStartIn(notes, 3)).toBe(3);
    expect(loopStartIn(notes, 12)).toBeNull();
    expect(loopStartIn(notes, undefined)).toBeNull();
  });

  it('nomme la plage', () => {
    expect(rangeLabel({start: 3, end: 3})).toBe('Mesure 3');
    expect(rangeLabel({start: 3, end: 4})).toBe('Mesures 3 à 4');
  });
});
