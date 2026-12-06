/**
 * L'aide de l'IA (et la bibliothèque Google qui va avec, environ 0,5 Mo) n'est chargée
 * qu'au moment de s'en servir : l'app démarre plus vite pour ceux qui ne l'utilisent pas.
 */
export function loadGemini() {
  return import('./geminiTeacher');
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
