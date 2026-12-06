/**
 * Signalisation WebRTC compacte pour le jumelage téléphone ↔ tablette par double QR code.
 *
 * Un SDP de data channel complet fait 600 à 1 500 caractères : trop pour un QR lisible
 * sur un écran de téléphone. On n'en garde que ce que l'autre pair ne peut pas deviner
 * (identifiants ICE, empreinte DTLS, rôle DTLS, candidats « host » du réseau local),
 * on l'encode en binaire puis en base64url (~100 à 150 caractères), et on reconstruit
 * un SDP valide de l'autre côté.
 *
 * Module pur (sans DOM) pour pouvoir être testé sous Node.
 */

export type SignalType = 'offer' | 'answer';
export type DtlsSetup = 'actpass' | 'active' | 'passive';

export interface HostCandidate {
  /** Adresse IPv4, IPv6 ou nom mDNS (`<uuid>.local`). */
  address: string;
  port: number;
}

export interface CompactSignal {
  type: SignalType;
  ufrag: string;
  pwd: string;
  /** Empreinte SHA-256 du certificat DTLS, 32 octets. */
  fingerprint: Uint8Array;
  setup: DtlsSetup;
  mid: string;
  candidates: HostCandidate[];
}

const FORMAT_VERSION = 1;
/** Paramètre d'URL porté par le QR du téléphone (ouvrable aussi avec l'appareil photo de la tablette). */
export const PUPITRE_URL_PARAM = 'pupitre';
/** Au-delà, le QR grossit sans gain réel : un appareil n'a qu'une ou deux interfaces utiles. */
export const MAX_CANDIDATES = 4;

const SETUPS: DtlsSetup[] = ['actpass', 'active', 'passive'];
const KIND_IPV4 = 0;
const KIND_MDNS = 1;
const KIND_IPV6 = 2;
const KIND_NAME = 3;

const MDNS_RE = /^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})\.local$/i;

// ---------------------------------------------------------------------------
// SDP → signal compact
// ---------------------------------------------------------------------------

function sdpAttr(sdp: string, name: string): string | null {
  const re = new RegExp(`^a=${name}:(.*)$`, 'm');
  const m = re.exec(sdp);
  return m ? m[1].trim() : null;
}

/**
 * Extrait les candidats utilisables en réseau local : composant 1, UDP, type host.
 * Les candidats srflx/relay (STUN/TURN) et TCP sont ignorés. IPv4 et mDNS passent avant IPv6.
 */
export function parseHostCandidates(sdp: string): HostCandidate[] {
  const seen = new Set<string>();
  const out: HostCandidate[] = [];
  for (const line of sdp.split(/\r?\n/)) {
    const m = /^a=candidate:\S+ (\d+) (\S+) \d+ (\S+) (\d+) typ (\S+)/i.exec(line.trim());
    if (!m) continue;
    const [, component, protocol, address, portStr, typ] = m;
    if (component !== '1' || protocol.toLowerCase() !== 'udp' || typ !== 'host') continue;
    const port = Number(portStr);
    if (!port || port > 65535) continue;
    const key = `${address}|${port}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({address, port});
  }
  const rank = (c: HostCandidate) => (c.address.includes(':') ? 1 : 0);
  return out.sort((a, b) => rank(a) - rank(b)).slice(0, MAX_CANDIDATES);
}

export function sdpToCompact(type: SignalType, sdp: string): CompactSignal {
  const ufrag = sdpAttr(sdp, 'ice-ufrag');
  const pwd = sdpAttr(sdp, 'ice-pwd');
  const fp = sdpAttr(sdp, 'fingerprint');
  const setup = (sdpAttr(sdp, 'setup') ?? (type === 'offer' ? 'actpass' : 'active')) as DtlsSetup;
  const mid = sdpAttr(sdp, 'mid') ?? '0';
  if (!ufrag || !pwd || !fp) {
    throw new Error('Ce navigateur ne permet pas la liaison avec la tablette. Essayez avec Chrome ou Safari à jour.');
  }
  const [algo, hex] = fp.split(/\s+/);
  if (algo.toLowerCase() !== 'sha-256' || !hex) {
    throw new Error('Ce navigateur ne permet pas la liaison avec la tablette. Essayez avec Chrome ou Safari à jour.');
  }
  const fingerprint = new Uint8Array(hex.split(':').map((h) => parseInt(h, 16)));
  if (fingerprint.length !== 32 || fingerprint.some((b) => Number.isNaN(b))) {
    throw new Error('Ce navigateur ne permet pas la liaison avec la tablette. Essayez avec Chrome ou Safari à jour.');
  }
  if (!SETUPS.includes(setup)) {
    throw new Error('Ce navigateur ne permet pas la liaison avec la tablette. Essayez avec Chrome ou Safari à jour.');
  }
  return {type, ufrag, pwd, fingerprint, setup, mid, candidates: parseHostCandidates(sdp)};
}

// ---------------------------------------------------------------------------
// Signal compact → SDP
// ---------------------------------------------------------------------------

export function compactToSdp(signal: CompactSignal): string {
  const fpHex = Array.from(signal.fingerprint, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':');
  const firstPort = signal.candidates[0]?.port ?? 9;
  const lines = [
    'v=0',
    `o=- ${Date.now()} 2 IN IP4 127.0.0.1`,
    's=-',
    't=0 0',
    `a=group:BUNDLE ${signal.mid}`,
    'a=msid-semantic: WMS',
    `m=application ${firstPort} UDP/DTLS/SCTP webrtc-datachannel`,
    'c=IN IP4 0.0.0.0',
    ...signal.candidates.map(
      (c, i) => `a=candidate:${i + 1} 1 udp ${2122260223 - i * 256} ${c.address} ${c.port} typ host`,
    ),
    'a=end-of-candidates',
    `a=ice-ufrag:${signal.ufrag}`,
    `a=ice-pwd:${signal.pwd}`,
    `a=fingerprint:sha-256 ${fpHex}`,
    `a=setup:${signal.setup}`,
    `a=mid:${signal.mid}`,
    'a=sctp-port:5000',
    'a=max-message-size:262144',
  ];
  return lines.join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------------------
// Encodage binaire + base64url
// ---------------------------------------------------------------------------

function pushString(bytes: number[], value: string) {
  const enc = new TextEncoder().encode(value);
  if (enc.length > 255) throw new Error('Liaison impossible avec ce réseau. Recommencez, ou essayez un autre Wi-Fi.');
  bytes.push(enc.length, ...enc);
}

function ipv4ToBytes(addr: string): number[] | null {
  const parts = addr.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return nums.every((n) => n >= 0 && n <= 255) ? nums : null;
}

function ipv6ToBytes(addr: string): number[] | null {
  if (!addr.includes(':') || addr.includes('%') || addr.includes('.')) return null;
  const [head, tail] = addr.split('::');
  if (addr.split('::').length > 2) return null;
  const h = head ? head.split(':') : [];
  const t = tail !== undefined ? (tail ? tail.split(':') : []) : [];
  const groups = tail !== undefined ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return null;
  return groups.flatMap((g) => {
    const n = parseInt(g, 16);
    return [n >> 8, n & 0xff];
  });
}

function bytesToIpv6(b: Uint8Array): string {
  const groups: string[] = [];
  for (let i = 0; i < 16; i += 2) groups.push(((b[i] << 8) | b[i + 1]).toString(16));
  return groups.join(':');
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('Le code n’a pas été lu en entier. Rapprochez l’appareil photo et scannez de nouveau.');
  const b64 = text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function encodeSignal(signal: CompactSignal): string {
  const bytes: number[] = [];
  bytes.push((FORMAT_VERSION << 4) | ((signal.type === 'answer' ? 1 : 0) << 2) | SETUPS.indexOf(signal.setup));
  pushString(bytes, signal.ufrag);
  pushString(bytes, signal.pwd);
  pushString(bytes, signal.mid);
  bytes.push(...signal.fingerprint);
  bytes.push(signal.candidates.length);
  for (const c of signal.candidates) {
    const v4 = ipv4ToBytes(c.address);
    const mdns = MDNS_RE.exec(c.address);
    const v6 = v4 || mdns ? null : ipv6ToBytes(c.address);
    if (v4) {
      bytes.push(KIND_IPV4, ...v4);
    } else if (mdns) {
      const hex = mdns.slice(1).join('');
      bytes.push(KIND_MDNS);
      for (let i = 0; i < 32; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16));
    } else if (v6) {
      bytes.push(KIND_IPV6, ...v6);
    } else {
      bytes.push(KIND_NAME);
      pushString(bytes, c.address);
    }
    bytes.push(c.port >> 8, c.port & 0xff);
  }
  return toBase64Url(Uint8Array.from(bytes));
}

export function decodeSignal(text: string): CompactSignal {
  const b = fromBase64Url(text.trim());
  let i = 0;
  const need = (n: number) => {
    if (i + n > b.length) throw new Error('Le code n’a pas été lu en entier. Rapprochez l’appareil photo et scannez de nouveau.');
  };
  const readString = () => {
    need(1);
    const len = b[i++];
    need(len);
    const s = new TextDecoder().decode(b.subarray(i, i + len));
    i += len;
    return s;
  };

  need(1);
  const head = b[i++];
  if (head >> 4 !== FORMAT_VERSION) {
    throw new Error('Code de jumelage d’une autre version de L’Archet : mettez les deux appareils à jour.');
  }
  const type: SignalType = (head >> 2) & 1 ? 'answer' : 'offer';
  const setup = SETUPS[head & 3];
  if (!setup) throw new Error('Le code n’a pas été lu en entier. Rapprochez l’appareil photo et scannez de nouveau.');
  const ufrag = readString();
  const pwd = readString();
  const mid = readString();
  need(32);
  const fingerprint = b.slice(i, i + 32);
  i += 32;
  need(1);
  const count = b[i++];
  const candidates: HostCandidate[] = [];
  for (let k = 0; k < count; k++) {
    need(1);
    const kind = b[i++];
    let address: string;
    if (kind === KIND_IPV4) {
      need(4);
      address = Array.from(b.subarray(i, i + 4)).join('.');
      i += 4;
    } else if (kind === KIND_MDNS) {
      need(16);
      const hex = Array.from(b.subarray(i, i + 16), (x) => x.toString(16).padStart(2, '0')).join('');
      address = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}.local`;
      i += 16;
    } else if (kind === KIND_IPV6) {
      need(16);
      address = bytesToIpv6(b.subarray(i, i + 16));
      i += 16;
    } else if (kind === KIND_NAME) {
      address = readString();
    } else {
      throw new Error('Le code n’a pas été lu en entier. Rapprochez l’appareil photo et scannez de nouveau.');
    }
    need(2);
    const port = (b[i] << 8) | b[i + 1];
    i += 2;
    candidates.push({address, port});
  }
  if (i !== b.length) throw new Error('Le code n’a pas été lu en entier. Rapprochez l’appareil photo et scannez de nouveau.');
  return {type, ufrag, pwd, fingerprint, setup, mid, candidates};
}

// ---------------------------------------------------------------------------
// QR : URL (offre, ouvrable par l'appareil photo de la tablette) ou code nu (réponse)
// ---------------------------------------------------------------------------

/** Texte du QR affiché par le téléphone : une URL qui ouvre directement le mode pupitre. */
export function buildOfferUrl(origin: string, code: string): string {
  return `${origin.replace(/\/$/, '')}/?${PUPITRE_URL_PARAM}=${code}`;
}

/** Accepte une URL `…?pupitre=…` ou un code nu ; renvoie le code base64url. */
export function extractSignalCode(scanned: string): string {
  const text = scanned.trim();
  if (/^https?:\/\//i.test(text)) {
    try {
      const param = new URL(text).searchParams.get(PUPITRE_URL_PARAM);
      if (param) return param;
    } catch {
      // continue avec le texte brut
    }
    throw new Error('Ce QR code ne vient pas de L’Archet.');
  }
  return text;
}

/** Décode un texte scanné et vérifie qu'il s'agit du type attendu. */
export function parseScannedSignal(scanned: string, expected: SignalType): CompactSignal {
  const signal = decodeSignal(extractSignalCode(scanned));
  if (signal.type !== expected) {
    throw new Error(
      expected === 'offer'
        ? 'Ce QR code est celui de la tablette : scannez celui affiché par le téléphone.'
        : 'Ce QR code est celui du téléphone : scannez celui affiché par la tablette.',
    );
  }
  if (signal.candidates.length === 0) {
    throw new Error('L’autre appareil ne semble pas connecté au Wi-Fi. Reliez le téléphone et la tablette au même Wi-Fi, puis recommencez.');
  }
  return signal;
}

// ---------------------------------------------------------------------------
// Découpage des messages du data channel
// ---------------------------------------------------------------------------

/**
 * Safari et Chrome n'annoncent pas la même taille maximale de message SCTP. On découpe
 * donc tout message JSON au-delà de 16 Kio (taille sûre partout) et on le recolle à l'arrivée.
 */
export const CHUNK_SIZE = 16 * 1024;

export function frameMessage(json: string, id: number): string[] {
  if (json.length <= CHUNK_SIZE) return [json];
  const total = Math.ceil(json.length / CHUNK_SIZE);
  const parts: string[] = [];
  for (let k = 0; k < total; k++) {
    parts.push(JSON.stringify({t: 'chunk', id, k, n: total, d: json.slice(k * CHUNK_SIZE, (k + 1) * CHUNK_SIZE)}));
  }
  return parts;
}

export class ChunkAssembler {
  private pending = new Map<number, {parts: string[]; received: number}>();

  /** Renvoie le message JSON complet, ou null tant qu'il manque des morceaux. */
  push(raw: string): string | null {
    let msg: unknown;
    try {
      msg = JSON.parse(raw);
    } catch {
      return null;
    }
    const chunk = msg as {t?: string; id?: number; k?: number; n?: number; d?: string};
    if (chunk?.t !== 'chunk') return raw;
    const {id, k, n, d} = chunk;
    if (typeof id !== 'number' || typeof k !== 'number' || typeof n !== 'number' || typeof d !== 'string' || k >= n) {
      return null;
    }
    let entry = this.pending.get(id);
    if (!entry) {
      entry = {parts: new Array(n), received: 0};
      this.pending.set(id, entry);
      // Ne garder que les derniers messages en cours (un message perdu ne doit pas fuir).
      if (this.pending.size > 8) this.pending.delete(this.pending.keys().next().value as number);
    }
    if (entry.parts[k] === undefined) {
      entry.parts[k] = d;
      entry.received++;
    }
    if (entry.received < n) return null;
    this.pending.delete(id);
    return entry.parts.join('');
  }
}
