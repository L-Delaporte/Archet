import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {
  GEMINI_KEY_STORAGE_KEY,
  getActiveGeminiApiKey,
  isGeminiEnabled,
  setGeminiEnabled,
  getGeminiApiKey,
  hasGeminiApiKey,
  looksLikeGeminiApiKey,
  maskGeminiApiKey,
  setGeminiApiKey,
  subscribeGeminiApiKey,
} from './geminiKey';

function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

describe('clé API Gemini stockée sur l’appareil', () => {
  beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
  afterEach(() => vi.unstubAllGlobals());

  it('est vide par défaut', () => {
    expect(getGeminiApiKey()).toBe('');
    expect(hasGeminiApiKey()).toBe(false);
  });

  it('enregistre la clé sans espaces, sous sa propre entrée', () => {
    setGeminiApiKey('  AIzaTest123  ');
    expect(getGeminiApiKey()).toBe('AIzaTest123');
    expect(localStorage.getItem(GEMINI_KEY_STORAGE_KEY)).toBe('AIzaTest123');
    expect(localStorage.getItem('larchet_v1_settings')).toBeNull();
  });

  it('efface la clé quand on enregistre une chaîne vide', () => {
    setGeminiApiKey('AIzaTest123');
    setGeminiApiKey('');
    expect(hasGeminiApiKey()).toBe(false);
    expect(localStorage.getItem(GEMINI_KEY_STORAGE_KEY)).toBeNull();
  });

  it('prévient les abonnés à chaque changement', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeGeminiApiKey(listener);
    setGeminiApiKey('AIzaTest123');
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    setGeminiApiKey('');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('fonctionne sans localStorage (renvoie une clé vide)', () => {
    vi.stubGlobal('localStorage', undefined);
    expect(getGeminiApiKey()).toBe('');
    expect(() => setGeminiApiKey('AIzaTest')).not.toThrow();
  });
});

describe('affichage et forme de la clé', () => {
  it('masque la clé', () => {
    expect(maskGeminiApiKey('AIzaSyAbcdefghijklmnop3xQ9')).toBe('AIza…3xQ9');
    expect(maskGeminiApiKey('court')).toBe('•••••');
  });

  it('reconnaît la forme d’une clé Google', () => {
    expect(looksLikeGeminiApiKey('AIzaSyA1234567890abcdefghijklmnopqrstu')).toBe(true);
    expect(looksLikeGeminiApiKey('sk-1234')).toBe(false);
  });
});

describe('interrupteur de l’IA', () => {
  beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()));
  afterEach(() => vi.unstubAllGlobals());

  it('est activé par défaut et coupe la clé active sans l’effacer', () => {
    const key = 'AIza' + 'x'.repeat(35);
    setGeminiApiKey(key);
    expect(isGeminiEnabled()).toBe(true);
    expect(getActiveGeminiApiKey()).toBe(key);
    setGeminiEnabled(false);
    expect(getActiveGeminiApiKey()).toBe('');
    expect(getGeminiApiKey()).toBe(key);
    setGeminiEnabled(true);
    expect(getActiveGeminiApiKey()).toBe(key);
  });
});
