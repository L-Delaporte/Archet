import {signInWithPopup, signOut, type User} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import {auth, db, googleProvider, handleFirestoreError, OperationType} from '../firebase';
import type {
  AppSettings,
  LessonReport,
  PracticeSessionRecord,
  ScorePiece,
  WorkPoint,
} from '../types';

export function sanitizeFirestoreId(raw: string, fallbackPrefix = 'item'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '-').slice(0, 120);
  return cleaned.length > 0 ? cleaned : `${fallbackPrefix}-${Date.now()}`;
}

function clamp(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, val));
}

function cleanString(val: unknown, maxLen: number, fallback = ''): string {
  const str = typeof val === 'string' ? val.trim() : fallback;
  return str.slice(0, maxLen);
}

// Strip undefined properties deeply so Firestore never rejects payloads
function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    Object.entries(value as Record<string, unknown>).forEach(([k, v]) => {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    });
    return out as T;
  }
  return value;
}

export async function signInWithGoogle(): Promise<User> {
  const res = await signInWithPopup(auth, googleProvider);
  return res.user;
}

export async function signOutFromCloud(): Promise<void> {
  await signOut(auth);
}

/**
 * Ensures /users/{uid} exists before any subcollection write (required by Master Gate in firestore.rules).
 */
export async function ensureUserProfileDoc(
  uid: string,
  settings: AppSettings,
  completedExercises: string[],
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        ownerId: uid,
        referenceA4Hz: Math.round(clamp(settings.referenceA4Hz, 390, 466)),
        profile: settings.profile,
        calibratedMfDb: Number(clamp(settings.calibratedMfDb, -80, 0).toFixed(1)),
        pureListeningMode: Boolean(settings.pureListeningMode),
        metronomeEnabled: Boolean(settings.metronomeEnabled),
        droneEnabled: Boolean(settings.droneEnabled),
        completedExercises: completedExercises.slice(0, 60).map((e) => cleanString(e, 80)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function syncUserProfileToCloud(
  uid: string,
  settings: AppSettings,
  completedExercises: string[],
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await ensureUserProfileDoc(uid, settings, completedExercises);
      return;
    }
    await updateDoc(ref, {
      referenceA4Hz: Math.round(clamp(settings.referenceA4Hz, 390, 466)),
      profile: settings.profile,
      calibratedMfDb: Number(clamp(settings.calibratedMfDb, -80, 0).toFixed(1)),
      pureListeningMode: Boolean(settings.pureListeningMode),
      metronomeEnabled: Boolean(settings.metronomeEnabled),
      droneEnabled: Boolean(settings.droneEnabled),
      completedExercises: completedExercises.slice(0, 60).map((e) => cleanString(e, 80)),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveScoreToCloud(uid: string, piece: ScorePiece): Promise<void> {
  const scoreId = sanitizeFirestoreId(piece.id, 'score');
  const path = `users/${uid}/scores/${scoreId}`;
  const ref = doc(db, 'users', uid, 'scores', scoreId);

  const payload = {
    ownerId: uid,
    title: cleanString(piece.title, 160, 'Partition sans titre') || 'Partition sans titre',
    composer: cleanString(piece.composer, 120, ''),
    pillar: piece.pillar,
    level: piece.level,
    keySignature: cleanString(piece.keySignature, 40, 'Do majeur') || 'Do majeur',
    sharpsOrFlats: Math.round(clamp(piece.sharpsOrFlats, -7, 7)),
    timeBeats: Math.round(clamp(piece.timeSignature[0], 1, 12)),
    timeBeatType: Math.round(clamp(piece.timeSignature[1], 2, 16)),
    targetBpm: Math.round(clamp(piece.targetBpm, 30, 220)),
    droneMidi: Math.round(clamp(piece.droneMidi ?? 69, 48, 88)),
    pedagogicalGoal: cleanString(piece.pedagogicalGoal, 500, ''),
    source: piece.source,
    // Strip sourcePreviewDataUrl (never store large Base64 images in Firestore)
    notes: stripUndefined(piece.notes.slice(0, 250)),
  };

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const {ownerId: _ignored, ...updateFields} = payload;
      await updateDoc(ref, {
        ...updateFields,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteScoreFromCloud(uid: string, scoreId: string): Promise<void> {
  const cleanId = sanitizeFirestoreId(scoreId, 'score');
  const path = `users/${uid}/scores/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'scores', cleanId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveLessonToCloud(uid: string, report: LessonReport): Promise<void> {
  const lessonId = sanitizeFirestoreId(report.id, 'lesson');
  const path = `users/${uid}/lessons/${lessonId}`;
  const ref = doc(db, 'users', uid, 'lessons', lessonId);

  const payload = {
    ownerId: uid,
    title: cleanString(report.title, 160, 'Cours de violon') || 'Cours de violon',
    teacherName: cleanString(report.teacherName, 120, 'Professeur'),
    dateIso: cleanString(report.dateIso, 40, new Date().toISOString()) || new Date().toISOString(),
    durationSec: Math.round(clamp(report.durationSec, 0, 18000)),
    transcript: cleanString(report.transcript, 12000, ''),
    summary: cleanString(report.summary, 2000, ''),
    piecesWorked: report.piecesWorked.slice(0, 30).map((s) => cleanString(s, 120)),
    strengths: report.strengths.slice(0, 20).map((s) => cleanString(s, 240)),
    markers: stripUndefined(report.markers.slice(0, 80)),
    workPoints: stripUndefined(report.workPoints.slice(0, 30)),
  };

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        title: payload.title,
        teacherName: payload.teacherName,
        summary: payload.summary,
        workPoints: payload.workPoints,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updateLessonWorkPointsInCloud(
  uid: string,
  lessonId: string,
  workPoints: WorkPoint[],
): Promise<void> {
  const cleanId = sanitizeFirestoreId(lessonId, 'lesson');
  const path = `users/${uid}/lessons/${cleanId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'lessons', cleanId), {
      workPoints: stripUndefined(workPoints.slice(0, 30)),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteLessonFromCloud(uid: string, lessonId: string): Promise<void> {
  const cleanId = sanitizeFirestoreId(lessonId, 'lesson');
  const path = `users/${uid}/lessons/${cleanId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'lessons', cleanId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveSessionToCloud(
  uid: string,
  record: PracticeSessionRecord,
): Promise<void> {
  const sessionId = sanitizeFirestoreId(record.id, 'sess');
  const path = `users/${uid}/sessions/${sessionId}`;
  const ref = doc(db, 'users', uid, 'sessions', sessionId);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) return; // Sessions are strictly append-only
    await setDoc(ref, {
      ownerId: uid,
      pieceId: sanitizeFirestoreId(record.pieceId, 'piece'),
      pieceTitle: cleanString(record.pieceTitle, 160, 'Exercice') || 'Exercice',
      pillar: record.pillar,
      dateIso: cleanString(record.dateIso, 40, new Date().toISOString()) || new Date().toISOString(),
      referenceA4Hz: Math.round(clamp(record.referenceA4Hz, 390, 466)),
      intonationPct: Math.round(clamp(record.intonationPct, 0, 100)),
      dynamicsPct: Math.round(clamp(record.dynamicsPct, 0, 100)),
      articulationPct: Math.round(clamp(record.articulationPct, 0, 100)),
      passed: Boolean(record.passed),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function uploadLocalDataToCloud(
  uid: string,
  localData: {
    settings: AppSettings;
    completedExercises: string[];
    repertoire: ScorePiece[];
    lessons: LessonReport[];
    history: PracticeSessionRecord[];
  },
): Promise<{scoresUploaded: number; lessonsUploaded: number; sessionsUploaded: number}> {
  await ensureUserProfileDoc(uid, localData.settings, localData.completedExercises);
  await syncUserProfileToCloud(uid, localData.settings, localData.completedExercises);

  let scoresUploaded = 0;
  for (const piece of localData.repertoire.slice(0, 40)) {
    if (piece.notes.length > 0) {
      await saveScoreToCloud(uid, piece);
      scoresUploaded++;
    }
  }

  let lessonsUploaded = 0;
  for (const lesson of localData.lessons.slice(0, 30)) {
    await saveLessonToCloud(uid, lesson);
    lessonsUploaded++;
  }

  let sessionsUploaded = 0;
  for (const sess of localData.history.slice(0, 40)) {
    await saveSessionToCloud(uid, sess);
    sessionsUploaded++;
  }

  return {scoresUploaded, lessonsUploaded, sessionsUploaded};
}

export interface CloudSubscriptionsCallbacks {
  onProfile: (partialSettings: Partial<AppSettings>, completedExercises: string[]) => void;
  onScores: (scores: ScorePiece[]) => void;
  onLessons: (lessons: LessonReport[]) => void;
  onSessions: (sessions: PracticeSessionRecord[]) => void;
  onSyncError?: (message: string) => void;
}

export function subscribeToCloudData(
  uid: string,
  callbacks: CloudSubscriptionsCallbacks,
): Unsubscribe {
  const unsubs: Unsubscribe[] = [];

  // 1. User Profile & Settings
  const profilePath = `users/${uid}`;
  unsubs.push(
    onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data();
        callbacks.onProfile(
          {
            referenceA4Hz: typeof data.referenceA4Hz === 'number' ? data.referenceA4Hz : 440,
            profile: data.profile ?? 'debutant',
            calibratedMfDb: typeof data.calibratedMfDb === 'number' ? data.calibratedMfDb : -26,
            pureListeningMode: Boolean(data.pureListeningMode),
            metronomeEnabled: Boolean(data.metronomeEnabled),
            droneEnabled: Boolean(data.droneEnabled),
            cloudProvider: 'firebase_cloud',
          },
          Array.isArray(data.completedExercises) ? (data.completedExercises as string[]) : [],
        );
      },
      (err) => {
        callbacks.onSyncError?.(err.message);
        handleFirestoreError(err, OperationType.GET, profilePath);
      },
    ),
  );

  // 2. Repertoire & Converted Scores (scoped with ownerId filter + limit)
  const scoresPath = `users/${uid}/scores`;
  const scoresQuery = query(
    collection(db, 'users', uid, 'scores'),
    where('ownerId', '==', uid),
    limit(50),
  );
  unsubs.push(
    onSnapshot(
      scoresQuery,
      (snapshot) => {
        const list: ScorePiece[] = snapshot.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            title: String(data.title ?? 'Partition'),
            composer: String(data.composer ?? ''),
            pillar: data.pillar ?? 'repertoire',
            level: data.level ?? 'intermediaire',
            keySignature: String(data.keySignature ?? 'Do majeur'),
            sharpsOrFlats: Number(data.sharpsOrFlats ?? 0),
            timeSignature: [Number(data.timeBeats ?? 4), Number(data.timeBeatType ?? 4)],
            targetBpm: Number(data.targetBpm ?? 76),
            droneMidi: Number(data.droneMidi ?? 69),
            pedagogicalGoal: String(data.pedagogicalGoal ?? ''),
            source: data.source ?? 'repertoire',
            notes: Array.isArray(data.notes) ? data.notes : [],
            createdAt:
              data.createdAt && typeof data.createdAt.toDate === 'function'
                ? data.createdAt.toDate().toISOString()
                : undefined,
          };
        });
        callbacks.onScores(list);
      },
      (err) => {
        callbacks.onSyncError?.(err.message);
        handleFirestoreError(err, OperationType.LIST, scoresPath);
      },
    ),
  );

  // 3. Recorded Lesson Reports
  const lessonsPath = `users/${uid}/lessons`;
  const lessonsQuery = query(
    collection(db, 'users', uid, 'lessons'),
    where('ownerId', '==', uid),
    limit(50),
  );
  unsubs.push(
    onSnapshot(
      lessonsQuery,
      (snapshot) => {
        const list: LessonReport[] = snapshot.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              title: String(data.title ?? 'Cours'),
              teacherName: String(data.teacherName ?? 'Professeur'),
              dateIso: String(data.dateIso ?? new Date().toISOString()),
              durationSec: Number(data.durationSec ?? 0),
              transcript: String(data.transcript ?? ''),
              summary: String(data.summary ?? ''),
              piecesWorked: Array.isArray(data.piecesWorked) ? data.piecesWorked : [],
              strengths: Array.isArray(data.strengths) ? data.strengths : [],
              markers: Array.isArray(data.markers) ? data.markers : [],
              workPoints: Array.isArray(data.workPoints) ? data.workPoints : [],
            };
          })
          .sort((a, b) => b.dateIso.localeCompare(a.dateIso));
        callbacks.onLessons(list);
      },
      (err) => {
        callbacks.onSyncError?.(err.message);
        handleFirestoreError(err, OperationType.LIST, lessonsPath);
      },
    ),
  );

  // 4. Practice History Sessions
  const sessionsPath = `users/${uid}/sessions`;
  const sessionsQuery = query(
    collection(db, 'users', uid, 'sessions'),
    where('ownerId', '==', uid),
    limit(50),
  );
  unsubs.push(
    onSnapshot(
      sessionsQuery,
      (snapshot) => {
        const list: PracticeSessionRecord[] = snapshot.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              pieceId: String(data.pieceId ?? ''),
              pieceTitle: String(data.pieceTitle ?? ''),
              pillar: data.pillar ?? 'justesse',
              dateIso: String(data.dateIso ?? new Date().toISOString()),
              referenceA4Hz: Number(data.referenceA4Hz ?? 440),
              intonationPct: Number(data.intonationPct ?? 0),
              dynamicsPct: Number(data.dynamicsPct ?? 0),
              articulationPct: Number(data.articulationPct ?? 0),
              passed: Boolean(data.passed),
            };
          })
          .sort((a, b) => b.dateIso.localeCompare(a.dateIso));
        callbacks.onSessions(list);
      },
      (err) => {
        callbacks.onSyncError?.(err.message);
        handleFirestoreError(err, OperationType.LIST, sessionsPath);
      },
    ),
  );

  return () => {
    unsubs.forEach((u) => u());
  };
}
