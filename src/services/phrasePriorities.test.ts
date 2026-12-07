import {describe, expect, it} from 'vitest';
import type {NotePerformanceMetric, PhraseTelemetry} from '../types';
import {choosePhrasePriorities} from './phrasePriorities';

function m(id: string, measure: number, cents: number, extra: Partial<NotePerformanceMetric> = {}): NotePerformanceMetric {
  const abs = Math.abs(cents);
  return {
    noteId: id,
    measure,
    expectedMidi: 69,
    expectedNoteLabel: `Note ${id}`,
    measuredCentsError: cents,
    pitchStabilityCents: 2,
    vibratoRateHz: 0,
    vibratoWidthCents: 0,
    expectedDynamic: 'mf',
    measuredRelativeDb: 0,
    expectedArticulation: 'detache',
    attackSlopeScore: 0.5,
    interNoteSilenceRatio: 0.1,
    detectedSamples: 30,
    status: abs <= 15 ? 'juste' : abs <= 25 ? 'ajuster' : 'faux',
    ...extra,
  } as NotePerformanceMetric;
}

function telemetry(noteMetrics: NotePerformanceMetric[], aggregate: Partial<PhraseTelemetry['aggregate']> = {}): PhraseTelemetry {
  return {
    noteMetrics,
    aggregate: {
      meanAbsCents: 0,
      maxAbsCents: 0,
      inTuneRatio: 1,
      dynamicContrastDb: 0,
      dynamicMatchRatio: 1,
      articulationMatchRatio: 1,
      vibratoPresentRatio: 0,
      weakestMeasure: 1,
      weakestMeasureAvgCents: 0,
      dynamicsWritten: false,
      articulationWritten: false,
      ...aggregate,
    },
  } as PhraseTelemetry;
}

const OK = {dynamicsRespected: {decision: true}, articulationRespected: {decision: true}} as never;
const NUANCES_KO = {dynamicsRespected: {decision: false}, articulationRespected: {decision: true}} as never;

describe('priorités du bilan', () => {
  it('ne donne jamais plus de deux corrections', () => {
    const notes = [
      m('a', 1, 0, {issue: 'mauvaise_note', playedNoteLabel: 'Fa 5'}),
      m('b', 2, -40),
      m('c', 3, 0, {pitchStabilityCents: 14}),
      m('d', 3, 0, {pitchStabilityCents: 14}),
    ];
    const focus = choosePhrasePriorities(telemetry(notes, {dynamicsWritten: true}), 15, NUANCES_KO);
    expect(focus.priorities).toHaveLength(2);
    expect(focus.priorities[0].kind).toBe('lecture');
    expect(focus.priorities[1].kind).toBe('justesse');
  });

  it('une mauvaise note passe avant un écart de justesse, avec la note entendue', () => {
    const focus = choosePhrasePriorities(
      telemetry([m('a', 1, -40), m('f', 2, 0, {issue: 'mauvaise_note', playedNoteLabel: 'Fa 5'})]),
      15,
      OK,
    );
    expect(focus.priorities[0]).toMatchObject({kind: 'lecture', measure: 2, noteId: 'f'});
    expect(focus.priorities[0].title).toMatch(/Fa 5 au lieu de Note f/);
  });

  it('reconnaît une phrase entière trop basse plutôt qu’une seule note', () => {
    const notes = [m('a', 1, -20), m('b', 1, -24), m('c', 2, -18), m('d', 2, -30)];
    const [first] = choosePhrasePriorities(telemetry(notes), 15, OK).priorities;
    expect(first.kind).toBe('justesse_globale');
    expect(first.title).toMatch(/trop bas/);
    expect(first.action).toMatch(/accord/);
  });

  it('nomme la note la plus fausse, la mesure et le geste', () => {
    const notes = [m('a', 1, 2), m('b', 2, 35), m('c', 2, 3), m('d', 3, -4)];
    const [first] = choosePhrasePriorities(telemetry(notes), 15, OK).priorities;
    expect(first).toMatchObject({kind: 'justesse', measure: 2, noteId: 'b'});
    expect(first.title).toMatch(/nettement trop haut/);
    expect(first.action).toMatch(/volute/);
  });

  it('une seule consigne quand le micro n’a presque rien entendu', () => {
    const notes = [m('a', 1, 0, {issue: 'non_entendue', detectedSamples: 0}), m('b', 1, 0, {issue: 'non_entendue', detectedSamples: 0}), m('c', 2, -40)];
    const focus = choosePhrasePriorities(telemetry(notes), 15, OK);
    expect(focus.priorities.map((p) => p.kind)).toEqual(['micro']);
  });

  it('ne parle pas des nuances quand la partition n’en indique pas', () => {
    const focus = choosePhrasePriorities(telemetry([m('a', 1, 0)], {dynamicsWritten: false}), 15, NUANCES_KO);
    expect(focus.priorities).toEqual([]);
    expect(focus.strength).toBe('Toutes les notes sont justes.');
  });

  it('dit d’abord ce qui est réussi', () => {
    const notes = [m('a', 1, 2), m('b', 1, 3), m('c', 2, -40)];
    expect(choosePhrasePriorities(telemetry(notes), 15, OK).strength).toBe('2 notes sur 3 sont justes.');
  });

  it('sans faute nette, propose d’affiner la note la moins juste', () => {
    const [first] = choosePhrasePriorities(telemetry([m('a', 1, 2), m('b', 2, -20)]), 15, OK).priorities;
    expect(first).toMatchObject({kind: 'justesse', noteId: 'b'});
    expect(first.title).toMatch(/trop bas/);
  });

  it('une corde à vide fausse se règle à l’accord, pas au doigt', () => {
    const [first] = choosePhrasePriorities(
      telemetry([m('a', 1, 2), m('o', 2, -35, {openString: true})]),
      15,
      OK,
    ).priorities;
    expect(first.title).toMatch(/corde à vide/);
    expect(first.action).toMatch(/accord/);
    expect(first.action).not.toMatch(/doigt/);
  });

  it('des cordes à vide toutes trop basses : réaccorder le violon', () => {
    const notes = ['a', 'b', 'c'].map((id) => m(id, 1, -25, {openString: true}));
    const [first] = choosePhrasePriorities(telemetry(notes), 15, OK).priorities;
    expect(first.kind).toBe('justesse_globale');
    expect(first.action).toMatch(/Réaccordez/);
  });
});
