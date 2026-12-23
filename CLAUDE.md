# CLAUDE.md

L'Archet is an installable PWA that acts as a virtual violin teacher: live intonation analysis, technique path, on-device conversion of PDF/photo scores (OMR), lesson reports written by Gemini. UI text, comments, commit messages and docs are in **French**.

## Commands

- Install with `npx --yes bun install`. The lockfile is `bun.lock`, and `npm install` fails on an esbuild peer conflict.
- `npm run dev` serves on http://localhost:3000 (`tsx server.ts`, Express + Vite middleware).
- `npm run lint` is `tsc --noEmit`; there is no other linter.
- `npm test` runs everything in about 6 s. One file: `npx vitest run src/services/syncMerge.test.ts`; by name: `npx vitest run -t "fragment"`.
- `npm run build` writes `dist/`. `BASE_PATH=/Archet/` reproduces the public path of GitHub Pages.

Tests run in `node`, without a DOM, so components are only checked in the browser. IndexedDB is simulated with `import 'fake-indexeddb/auto'`, `localStorage` with `src/test-utils/memoryStorage.ts`.

## Workflow (solo, no PRs)

- `main` on GitHub is the stable version. A push to `main` runs `pages.yml`: types and tests first, then the public site. If a check fails, nothing is published. There are no PRs, previews or other CI.
- Local work on the next version happens on `suivante`. Push only when the user asks.
- To publish: run lint, tests and build on `suivante`, merge it into `main`, push `main`, go back to `suivante`. A hotfix goes on `main`, then into `suivante`.
- `docs/audit-2026-12.md` is the running audit and to-do list. Tick or correct its lines when a change makes them outdated.

## Things the code does not make obvious

**No backend.** Everything runs in the browser; `server.ts` only serves files. The user's Gemini key stays in localStorage and must not enter settings, backups or sync, because those leave the device.

**Storage**
- `initLocalDb()` loads IndexedDB into memory before the first render (`src/main.tsx`), which is why `kvGet` is synchronous and usable in state initializers.
- Every save or deletion in `storage.ts` also stamps the item in the sync clock (`KEYS.clock`). A new save path without a stamp loses its data at the next Drive merge (`syncMerge.ts`, last write wins per item).
- Large blobs go to `mediaStore.ts`, which is not synced.

**Gemini.** Import it through `geminiLazy.ts`, to keep `@google/genai` out of the startup bundle. The model names in the header of `geminiTeacher.ts` were checked against the API: leave them, even if they look unfamiliar. `offlineEvaluator.ts` must return the same `TeacherEvaluation` contract, since it replaces Gemini when there is no key or network.

**Score reading** (`src/services/omr/`): `staves.ts` → `page.ts` → `portees.onnx` in workers (`engine.ts`) → `decode.ts` → `assemble.ts` → `convert.ts`. The model and the ort wasm (20 MB) are kept out of the precache; `engine.ts` stores them on first use. The model is trained outside the repo with `tools/omr/`, whose README has the measurements to beat before replacing it. `tests/lecture-partition.test.ts` reads a real scan. `pdfjsAssets.ts` ships the pdf.js JBIG2 decoder: without it, IMSLP scans render blank.

**Double stops.** The Studio's pitch detector (YIN) hears one note at a time, so notes with a `chord` are drawn and played but never judged: filter with `isJudged` (`chords.ts`) wherever a take is scored. `ScoreNote.midi` stays the top note, for devices still on an older version. `doubleStops.ts` is a separate analysis for a known pair; it was only checked on simulated strings, so it advises and must not validate an exercise.

**Metronome takes** are matched to the notes afterwards, with one offset for the whole take (`phraseAlignment.ts`): microphone delay plus reaction time. The offset is learned per device under `TAKE_OFFSET_KEY`, which must stay out of settings, backups and sync. Never align note by note: a wrong note could be moved onto the right one.

**Attente and Souple takes** are followed live by `scoreFollower.ts`. The cursor never moves at the same moment as the student (it leaves early in Attente, late in Souple), so frames must not be filed under the note the cursor is on: only an uninterrupted sound may move to the neighbouring note, otherwise a wrong note would be hidden.

**Dialogs** go through `Modal.tsx`, which renders in `<body>` and makes `#root` inert. Anything that must stay usable above a dialog (the undo banner) needs its own portal.

**Pupitre mode** (phone → tablet) is direct WebRTC paired by two QR codes, so the SDP is compressed to 100–150 characters (`pupitreSignal.ts`); anything added there makes the codes harder to scan.

**App updates** wait until nothing is busy. Call `setAppBusy` around anything a page reload would ruin (recording, phrase being played).

**Technique path**
- An exercise id added after launch must be listed in `LATER_ADDITIONS` (`techniquePath.ts`), otherwise it blocks students who are already further along.
- `dailySession.ts` only looks at entries validated *before today*, so the session does not change while the student works through it.
- Scale variants use temporary ids `<scale>~<variant>` and are recorded under the base id.
- Melodies are written in the notation of `melody()` (`repertoirePath.ts`), which checks that every bar is full.

**`vite.config.ts`**: leave the `DISABLE_HMR` logic as it is, AI Studio relies on it.

`.env.local` (gitignored) may hold `VITE_GOOGLE_CLIENT_ID` (public; empty disables Drive sync), `PORT` and `DISABLE_HMR`.
