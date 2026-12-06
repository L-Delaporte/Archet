/**
 * Message clair quand le micro ne s'ouvre pas, selon la cause réelle et l'appareil :
 * l'élève doit savoir quoi faire, pas seulement que « ça ne marche pas ».
 */

function platform(): 'ios' | 'android' | 'other' {
  if (typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent.toLowerCase();
  // Les iPad récents se présentent comme des Mac : on les reconnaît à leur écran tactile.
  const isIpad = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  if (/iphone|ipad|ipod/.test(ua) || isIpad) return 'ios';
  if (/android/.test(ua)) return 'android';
  return 'other';
}

function howToAllow(): string {
  switch (platform()) {
    case 'ios':
      return 'Sur iPhone ou iPad : touchez « aA » dans la barre d’adresse, puis « Réglages du site web » → Microphone → Autoriser (ou Réglages → Safari → Microphone). Rechargez ensuite la page.';
    case 'android':
      return 'Sur Android : touchez le cadenas à gauche de l’adresse, puis Autorisations → Microphone → Autoriser. Rechargez ensuite la page.';
    default:
      return 'Cliquez sur le cadenas (ou l’icône de micro barrée) à gauche de l’adresse, autorisez le microphone, puis rechargez la page.';
  }
}

export function describeMicError(err: unknown): string {
  const name = (err as {name?: string} | null)?.name ?? '';
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    return 'Le micro n’est disponible que sur une page sécurisée (adresse en https://). Ouvrez L’Archet depuis son adresse officielle.';
  }
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return `L’accès au micro a été refusé. ${howToAllow()}`;
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return 'Aucun micro n’a été trouvé sur cet appareil. Branchez un micro ou utilisez un téléphone ou une tablette.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return 'Le micro est déjà utilisé par une autre application (appel, enregistreur, visio). Fermez-la puis réessayez.';
  }
  if (typeof navigator !== 'undefined' && !navigator.mediaDevices?.getUserMedia) {
    return 'Ce navigateur ne permet pas d’utiliser le micro. Essayez avec Safari, Chrome ou Firefox à jour.';
  }
  return `Le micro n’a pas pu s’ouvrir. ${howToAllow()}`;
}
