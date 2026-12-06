import {describe, expect, it} from 'vitest';
import {
  buildOfferUrl,
  ChunkAssembler,
  CHUNK_SIZE,
  compactToSdp,
  decodeSignal,
  encodeSignal,
  extractSignalCode,
  frameMessage,
  MAX_CANDIDATES,
  parseHostCandidates,
  parseScannedSignal,
  sdpToCompact,
} from './pupitreSignal';

const FINGERPRINT =
  'A1:B2:C3:D4:E5:F6:07:18:29:3A:4B:5C:6D:7E:8F:90:01:12:23:34:45:56:67:78:89:9A:AB:BC:CD:DE:EF:F0';

/** Offre data channel telle que la produit Chrome Android, candidats déjà collectés. */
const CHROME_OFFER = [
  'v=0',
  'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'a=group:BUNDLE 0',
  'a=extmap-allow-mixed',
  'a=msid-semantic: WMS',
  'm=application 54321 UDP/DTLS/SCTP webrtc-datachannel',
  'c=IN IP4 192.168.1.23',
  'a=candidate:3521370412 1 udp 2122260223 192.168.1.23 54321 typ host generation 0 network-id 1 network-cost 10',
  'a=candidate:1234567890 1 udp 2122262783 2a01:e0a:1f2:3b40::1c 54322 typ host generation 0 network-id 2',
  'a=candidate:842163049 1 udp 1686052607 88.12.34.56 54321 typ srflx raddr 192.168.1.23 rport 54321 generation 0',
  'a=candidate:2999745851 1 tcp 1518280447 192.168.1.23 9 typ host tcptype active generation 0',
  'a=candidate:3521370412 1 udp 2122260223 192.168.1.23 54321 typ host generation 0',
  'a=ice-ufrag:Xy7Q',
  'a=ice-pwd:3k9Jd8sLq0Zr1mNcVbT5wEuH',
  'a=ice-options:trickle',
  `a=fingerprint:sha-256 ${FINGERPRINT}`,
  'a=setup:actpass',
  'a=mid:0',
  'a=sctp-port:5000',
  'a=max-message-size:262144',
  '',
].join('\r\n');

/** Réponse type de Safari iPad sans capture active : l'IP est masquée derrière un nom mDNS. */
const SAFARI_ANSWER = [
  'v=0',
  'o=- 5823901 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'a=group:BUNDLE 0',
  'm=application 61000 UDP/DTLS/SCTP webrtc-datachannel',
  'c=IN IP4 0.0.0.0',
  'a=candidate:1 1 udp 2113937151 0f3c2a1b-9d4e-4f5a-8b6c-7d8e9f0a1b2c.local 61000 typ host generation 0',
  'a=ice-ufrag:aB3d',
  'a=ice-pwd:Qw8eRt6yUi4oP2aSdF0gHjKl',
  `a=fingerprint:sha-256 ${FINGERPRINT}`,
  'a=setup:active',
  'a=mid:0',
  'a=sctp-port:5000',
  '',
].join('\n');

describe('parseHostCandidates', () => {
  it('ne garde que les candidats host UDP, sans doublon, IPv4 avant IPv6', () => {
    expect(parseHostCandidates(CHROME_OFFER)).toEqual([
      {address: '192.168.1.23', port: 54321},
      {address: '2a01:e0a:1f2:3b40::1c', port: 54322},
    ]);
  });

  it('accepte les noms mDNS', () => {
    expect(parseHostCandidates(SAFARI_ANSWER)).toEqual([
      {address: '0f3c2a1b-9d4e-4f5a-8b6c-7d8e9f0a1b2c.local', port: 61000},
    ]);
  });

  it(`plafonne à ${MAX_CANDIDATES} candidats`, () => {
    const lines = Array.from({length: 8}, (_, i) => `a=candidate:${i} 1 udp 1 10.0.0.${i + 1} 5000 typ host`);
    expect(parseHostCandidates(lines.join('\n'))).toHaveLength(MAX_CANDIDATES);
  });
});

describe('encodage compact du SDP', () => {
  it('fait l’aller-retour offre → code → offre sans perte', () => {
    const compact = sdpToCompact('offer', CHROME_OFFER);
    const decoded = decodeSignal(encodeSignal(compact));
    // L'IPv6 revient sous forme développée, équivalente pour ICE.
    expect(decoded).toEqual({
      ...compact,
      candidates: [compact.candidates[0], {address: '2a01:e0a:1f2:3b40:0:0:0:1c', port: 54322}],
    });
    expect(decoded.setup).toBe('actpass');
  });

  it('fait l’aller-retour d’une réponse mDNS', () => {
    const compact = sdpToCompact('answer', SAFARI_ANSWER);
    const decoded = decodeSignal(encodeSignal(compact));
    expect(decoded).toEqual(compact);
    expect(decoded.type).toBe('answer');
    expect(decoded.setup).toBe('active');
  });

  it('produit un code court, lisible en QR', () => {
    const code = encodeSignal(sdpToCompact('offer', CHROME_OFFER));
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(code.length).toBeLessThan(160);
    expect(buildOfferUrl('https://archet.example', code).length).toBeLessThan(200);
  });

  it('reconstruit un SDP qui contient tout ce qu’il faut à l’autre pair', () => {
    const sdp = compactToSdp(sdpToCompact('offer', CHROME_OFFER));
    expect(sdp).toContain('m=application 54321 UDP/DTLS/SCTP webrtc-datachannel');
    expect(sdp).toContain('a=ice-ufrag:Xy7Q');
    expect(sdp).toContain('a=ice-pwd:3k9Jd8sLq0Zr1mNcVbT5wEuH');
    expect(sdp).toContain(`a=fingerprint:sha-256 ${FINGERPRINT}`);
    expect(sdp).toContain('a=setup:actpass');
    expect(sdp).toContain('a=mid:0');
    expect(sdp).toContain('a=sctp-port:5000');
    expect(sdp).toMatch(/a=candidate:1 1 udp \d+ 192\.168\.1\.23 54321 typ host/);
    expect(sdp).not.toContain('srflx');
    expect(sdp.endsWith('\r\n')).toBe(true);
  });

  it('refuse un SDP sans empreinte DTLS', () => {
    expect(() => sdpToCompact('offer', CHROME_OFFER.replace(/a=fingerprint.*\r\n/, ''))).toThrow(/navigateur ne permet pas/);
  });

  it('refuse un code tronqué ou corrompu', () => {
    const code = encodeSignal(sdpToCompact('offer', CHROME_OFFER));
    expect(() => decodeSignal(code.slice(0, 20))).toThrow();
    expect(() => decodeSignal('pas un code !')).toThrow(/lu en entier/);
  });
});

describe('lecture du QR', () => {
  const offerCode = encodeSignal(sdpToCompact('offer', CHROME_OFFER));
  const answerCode = encodeSignal(sdpToCompact('answer', SAFARI_ANSWER));

  it('extrait le code d’une URL ?pupitre= ou d’un code nu', () => {
    expect(extractSignalCode(buildOfferUrl('https://archet.example/', offerCode))).toBe(offerCode);
    expect(extractSignalCode(`  ${answerCode}\n`)).toBe(answerCode);
  });

  it('rejette une URL étrangère', () => {
    expect(() => extractSignalCode('https://exemple.fr/menu')).toThrow(/L’Archet/);
  });

  it('signale un QR scanné sur le mauvais appareil', () => {
    expect(() => parseScannedSignal(answerCode, 'offer')).toThrow(/tablette/);
    expect(() => parseScannedSignal(offerCode, 'answer')).toThrow(/téléphone/);
    expect(parseScannedSignal(answerCode, 'answer').type).toBe('answer');
  });
});

describe('découpage des messages', () => {
  it('laisse passer un petit message tel quel', () => {
    const json = JSON.stringify({type: 'command', command: 'stop'});
    expect(frameMessage(json, 1)).toEqual([json]);
    expect(new ChunkAssembler().push(json)).toBe(json);
  });

  it('découpe puis recolle un gros état (partition complète)', () => {
    const json = JSON.stringify({type: 'state', notes: 'x'.repeat(CHUNK_SIZE * 3 + 17)});
    const parts = frameMessage(json, 7);
    expect(parts).toHaveLength(4);
    parts.forEach((p) => expect(p.length).toBeLessThan(CHUNK_SIZE + 200));

    const assembler = new ChunkAssembler();
    const results = parts.map((p) => assembler.push(p));
    expect(results.slice(0, 3)).toEqual([null, null, null]);
    expect(results[3]).toBe(json);
  });

  it('ne mélange pas deux messages découpés entrelacés', () => {
    const a = JSON.stringify({v: 'a'.repeat(CHUNK_SIZE + 1)});
    const b = JSON.stringify({v: 'b'.repeat(CHUNK_SIZE + 1)});
    const [a1, a2] = frameMessage(a, 1);
    const [b1, b2] = frameMessage(b, 2);
    const assembler = new ChunkAssembler();
    expect([a1, b1, b2, a2].map((p) => assembler.push(p))).toEqual([null, null, b, a]);
  });
});
