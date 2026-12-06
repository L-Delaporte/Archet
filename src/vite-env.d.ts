/// <reference types="vite/client" />

declare module 'pdfjs-dist/legacy/build/pdf.worker.min.mjs' {
  export const WorkerMessageHandler: unknown;
}

interface ImportMetaEnv {
  /** ID client OAuth Google (public) pour la synchro Google Drive. Vide : synchro désactivée. */
  readonly VITE_GOOGLE_CLIENT_ID?: string;
}
