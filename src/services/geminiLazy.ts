/**
 * L'aide de l'IA (et la bibliothèque Google qui va avec, environ 0,5 Mo) n'est chargée
 * qu'au moment de s'en servir : l'app démarre plus vite pour ceux qui ne l'utilisent pas.
 */
export function loadGemini() {
  return import('./geminiTeacher');
}

/** Erreur levée quand l'IA met trop longtemps à répondre. */
export class AiTimeoutError extends Error {
  constructor(message = 'L’IA met trop longtemps à répondre. Réessayez dans un instant.') {
    super(message);
    this.name = 'AiTimeoutError';
  }
}

/**
 * Abandonne l'attente au bout de `ms` millisecondes : une connexion qui tombe à moitié ne
 * doit jamais laisser l'écran « le professeur analyse… » bloqué.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, message?: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new AiTimeoutError(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Message lisible pour une erreur, même si le module de l'IA n'a pas pu être chargé. */
export async function describeAiFailure(err: unknown): Promise<string> {
  try {
    const {describeGeminiFailure} = await loadGemini();
    return describeGeminiFailure(err);
  } catch {
    return 'L’aide de l’IA n’a pas pu démarrer. Vérifiez votre connexion et réessayez.';
  }
}
