# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

L'Archet is an installable PWA that acts as a virtual violin teacher: real-time pitch/vibrato/dynamics analysis in the browser, technique paths, local conversion of PDF/photo scores to notes (OMR), and Gemini-written lesson reports. UI text, comments, commit messages and docs are in **French** — keep it that way.

**`README.md` is partly outdated**: Firebase/Firestore and the server-side Gemini routes (`/api/evaluate-phrase`, `/api/analyze-lesson`) and the WebSocket pupitre sync no longer exist. The app is now fully client-side and deployed statically to GitHub Pages. Trust the code and `docs/synchro-google-drive.md` over the README.

## Commands

- Install: `npx --yes bun install` (CI uses bun + `bun.lock`; `npm install` fails on an esbuild peer conflict)
- Dev server: `npm run dev` → `tsx server.ts`, Express + Vite middleware on http://localhost:3000
- Type check (the only "lint"): `npm run lint` (`tsc --noEmit`)
- Tests: `npm test` (vitest run) · single file: `npx vitest run src/services/syncMerge.test.ts` · by name: `npx vitest run -t "fragment of test name"`
- Build: `npm run build` (output `dist/`). `BASE_PATH=/Archet/` sets the public base path as on GitHub Pages.

Tests run in the `node` environment (`vitest.config.ts`, separate from `vite.config.ts` so PWA/Tailwind plugins aren't loaded). They cover `src/**/*.test.ts` and `tests/**/*.test.ts`; there are no component tests. IndexedDB is simulated with `import 'fake-indexeddb/auto'`, and `src/test-utils/memoryStorage.ts` installs an in-memory `localStorage`.

## Workflow (solo, no PRs)

- `main` on GitHub = the stable version: every push to `main` runs `pages.yml`, which runs `npm run lint` + `npm test` and only then builds and deploys to GitHub Pages (a failed check publishes nothing). There is no other CI and no PR previews.
- Local work on the next version happens on the `suivante` branch. Don't push unless the user asks.
- To publish: on `suivante`, run `npm run lint`, `npm test`, `npm run build`; then `git checkout main && git merge suivante && git push`, and go back to `suivante`. A hotfix for the stable version goes on `main` directly, then gets merged into `suivante`.

`docs/audit-2026-12.md` is the running audit + prioritized action plan (section 6, "Lots" with checkboxes, ticked as fixes land). When a change addresses one of its items, tick it there.

## Architecture

**No backend for data or AI.** `server.ts` only serves the app (Vite in dev, `dist/` in prod) plus `/api/health`; it exports `startServer()` so `tests/server.test.ts` can start it without the frontend. Production is a static build on GitHub Pages (`.github/workflows/pages.yml`). The workbox `navigateFallbackAllowlist` in `vite.config.ts` still excludes `pr-<N>/` paths, a harmless leftover from the former PR previews.

**Storage layering** (`src/services/`):
- `localDb.ts` — IndexedDB key/value store loaded fully into memory by `initLocalDb()` *before* the first React render (`src/main.tsx`), so reads (`kvGet`) are synchronous and usable in state initializers; writes update the cache then persist in order in the background. Falls back to localStorage, then memory. Migrates legacy `larchet_v1_*` localStorage keys on first run.
- `storage.ts` — domain load/save (settings, repertoire, lesson reports, sessions). Every mutation also stamps a per-item modification/deletion time in a sync "clock" (`KEYS.clock`); keep that when adding new save paths.
- `syncMerge.ts` — pure merge of two snapshots: last-write-wins per item by clock (deletions included); session history and validated exercises are unioned.
- `driveSync.ts` — optional Google Drive sync, browser-only via Google Identity Services, scope `drive.appdata`, single `larchet-sync.json` file. Needs `VITE_GOOGLE_CLIENT_ID` at build time (empty = feature disabled).
- `mediaStore.ts` — large blobs (score preview images, lesson audio, drafts) in a separate IndexedDB store; not synced. `trash.ts` keeps deleted items + their media locally until restored/purged.
- `storageHealth.ts` surfaces failed device writes (quota full, strict private mode) to the UI; `tabPresence.ts` warns when the app is open in several tabs, since each tab holds its data in memory and rewrites it.

**Gemini** is called directly from the browser with the user's own API key (`geminiKey.ts`, stored only in localStorage, never in settings/backup/sync). `geminiTeacher.ts` holds the calls; it is loaded lazily via `geminiLazy.ts` to keep `@google/genai` out of the startup bundle. The model names in its header comment were verified — don't "correct" them. `offlineEvaluator.ts` produces the same `TeacherEvaluation` contract deterministically when AI is unavailable.

**Score OMR** (`localOmr.ts`) runs fully on-device with pdf.js. The `pdfjsAssets.ts` Vite plugin serves/emits pdf.js `wasm/` decoders (JBIG2 — required for IMSLP scans, otherwise pages render blank) and `standard_fonts/` under `<base>/pdfjs/`.

**Pupitre mode** (phone → tablet): direct WebRTC on the local network with no server. `pupitreSignal.ts` (pure, tested) compresses SDP into ~100–150 char payloads exchanged through two QR codes; `pupitreSync.ts` runs the connection; `TabletPupitreView.tsx` is the tablet UI.

**App updates**: the PWA uses `registerType: 'prompt'`; `appUpdate.ts` defers applying a new service worker until nothing is "busy" (`setAppBusy` — lesson recording, phrase being played/analysed). `staleChunk.ts` / `lazyWithReload.ts` reload once when a lazily-imported chunk from an old deploy is missing.

**UI**: `src/App.tsx` is the shell (tabs, global state); large views live in `src/components/` (`PracticeStudio`, `RepertoireView`, `LessonsView`, `TechniqueView`, …), some lazy-loaded. Static pedagogical content is in `src/data/` (`curriculum.ts`, `techniquePath.ts`, `repertoirePath.ts`); shared types in `src/types.ts`. Real-time audio analysis is `audioEngine.ts`; per-note metrics are computed after the take in pure services (`phraseMetrics.ts`, and `phraseAlignment.ts`, which re-aligns metronome takes with one global mic-latency offset learned per device under a local-only key). Path alias `@/` maps to the repo root.

## Environment

`.env.local` (gitignored): `VITE_GOOGLE_CLIENT_ID` (public OAuth client ID for Drive sync), optional `PORT`, `DISABLE_HMR=true` (disables HMR and file watching — inherited from AI Studio, leave the `vite.config.ts` logic as is). No Gemini key on the server.
