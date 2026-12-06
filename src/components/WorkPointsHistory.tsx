import React, {useMemo, useState} from 'react';
import {CheckCircle2, Circle, RotateCcw} from 'lucide-react';
import {PILLAR_META} from '../data/curriculum';
import type {LessonReport, WorkPoint} from '../types';

const formatDate = (iso: string | undefined) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleDateString('fr-FR', {day: 'numeric', month: 'long', year: 'numeric'});
};

/**
 * Suivi de tous les points à retravailler, tous cours confondus : ce qui reste à faire
 * (le plus prioritaire d'abord) et ce qui a été validé (le plus récent d'abord).
 */
export const WorkPointsHistory: React.FC<{
  lessons: LessonReport[];
  onSetStatus: (lessonId: string, workPointId: string, status: WorkPoint['status']) => void;
}> = ({lessons, onSetStatus}) => {
  const [tab, setTab] = useState<'todo' | 'done'>('todo');

  const {todo, done} = useMemo(() => {
    const entries = lessons.flatMap((lesson) => lesson.workPoints.map((wp) => ({wp, lesson})));
    return {
      todo: entries
        .filter(({wp}) => wp.status !== 'maitrise')
        .sort((a, b) => b.wp.priorityScore - a.wp.priorityScore),
      done: entries
        .filter(({wp}) => wp.status === 'maitrise')
        .sort((a, b) =>
          (b.wp.validatedIso ?? b.lesson.dateIso).localeCompare(a.wp.validatedIso ?? a.lesson.dateIso),
        ),
    };
  }, [lessons]);

  const list = tab === 'todo' ? todo : done;

  return (
    <div>
      <div className="flex gap-1 rounded-xl border border-[#E4DBCD] bg-[#F2ECE1] p-1" role="tablist">
        {(
          [
            ['todo', `À faire (${todo.length})`],
            ['done', `Validés (${done.length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`min-h-[40px] flex-1 rounded-lg px-3 text-sm font-medium transition-colors ${
              tab === id ? 'bg-white text-[#1C1917] shadow-xs' : 'text-[#57534E] hover:text-[#1C1917]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {list.length === 0 ? (
        <p className="mt-4 rounded-xl border border-[#E4DBCD] bg-white p-4 text-sm text-[#57534E]">
          {tab === 'todo'
            ? lessons.length === 0
              ? 'Aucun cours enregistré pour l’instant. Les conseils de votre professeur apparaîtront ici.'
              : 'Rien à retravailler : tous vos points de cours sont validés.'
            : 'Aucun point validé pour l’instant. Touchez le rond devant un point pour le valider.'}
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-[#E4DBCD] rounded-xl border border-[#E4DBCD] bg-white">
          {list.map(({wp, lesson}) => (
            <li key={wp.id} className="flex items-start gap-3 p-3.5">
              {wp.status === 'maitrise' ? (
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#15803D]" />
              ) : (
                <Circle
                  className={`mt-0.5 h-5 w-5 shrink-0 ${
                    wp.status === 'en_cours' ? 'text-[#B45309]' : 'text-[#78716C]'
                  }`}
                />
              )}
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-[#1C1917]">{wp.title}</div>
                <div className="mt-0.5 text-xs text-[#57534E]">
                  {PILLAR_META[wp.pillar]?.shortLabel ?? wp.pillar} · {lesson.title} du{' '}
                  {formatDate(lesson.dateIso)}
                </div>
                {wp.status === 'maitrise' && wp.validatedIso && (
                  <div className="mt-0.5 text-xs font-medium text-[#15803D]">
                    Validé le {formatDate(wp.validatedIso)}
                  </div>
                )}
                {wp.status === 'en_cours' && (
                  <div className="mt-0.5 text-xs font-medium text-[#B45309]">En cours</div>
                )}
              </div>
              {wp.status === 'maitrise' ? (
                <button
                  type="button"
                  onClick={() => onSetStatus(wp.lessonId, wp.id, 'a_travailler')}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-[#E4DBCD] px-2.5 text-xs font-medium text-[#1C1917] hover:bg-[#F2ECE1]"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Remettre à faire
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onSetStatus(wp.lessonId, wp.id, 'maitrise')}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-[#E4DBCD] px-2.5 text-xs font-medium text-[#15803D] hover:bg-[#F2ECE1]"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Valider
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
