import type {NotePerformanceMetric, ScorePiece} from '../types';
import {
  buildOfferUrl,
  ChunkAssembler,
  compactToSdp,
  encodeSignal,
  frameMessage,
  parseScannedSignal,
  sdpToCompact,
} from './pupitreSignal';

/**
 * Synchronisation téléphone → tablette (mode pupitre) en WebRTC direct sur le réseau local.
 *
 * Aucun serveur : la signalisation passe par deux QR codes.
 *  1. Le téléphone (hôte) crée une offre et l'affiche en QR.
 *  2. La tablette la scanne, crée sa réponse et l'affiche en QR.
 *  3. Le téléphone scanne la réponse : le data channel s'ouvre.
 * Pas de STUN/TURN : seuls les candidats « host » du Wi-Fi local sont échangés.
 */

export type PupitreRole = 'host' | 'tablet';

export type PupitreRemoteCommand =
  | 'play_reference'
  | 'start_phrase'
  | 'stop'
  | 'select_measure'
  | 'toggle_drone'
  | 'adjust_bpm';

export interface PupitreLiveState {
  piece: ScorePiece | null;
  activeNoteIndex: number;
  loopMeasure: number | null;
  /** Dernière mesure de la boucle ; absente quand le téléphone a une version plus ancienne. */
  loopEndMeasure?: number | null;
  bpm: number;
  referenceA4Hz: number;
  phase: 'idle' | 'countdown' | 'listening' | 'evaluating' | 'results';
  countdownBeat: number;
  pureListeningMode: boolean;
  droneActive: boolean;
  isPlayingRef: boolean;
  noteMetrics: NotePerformanceMetric[];
  evaluationSummary: {
    teacherFeedback: string;
    shouldLoop: boolean;
    weakestMeasure: number;
    intonationPct: number;
    dynamicsPct: number;
    articulationPct: number;
    stabilityPct: number;
  } | null;
  liveTuner: {
    noteLabel: string;
    cents: number;
    relativeDb: number;
    /** Tolérance du profil, pour dire « juste » avec les mêmes seuils que le téléphone. */
    toleranceCents?: number;
    /** Une autre note que celle attendue est jouée. */
    otherNote?: boolean;
    /** Double corde : le micro n'entend qu'une hauteur, on n'affiche ni note ni justesse. */
    unjudged?: boolean;
  } | null;
  updatedAt: number;
}

/**
 * - `preparing` : collecte des adresses locales ;
 * - `awaiting-scan` : QR affiché, en attente du code de l'autre appareil ;
 * - `connecting` : codes échangés, établissement de la liaison ;
 * - `connected` / `reconnecting` (Wi-Fi qui décroche brièvement) / `disconnected`.
 */
export type PupitreStatus =
  | 'preparing'
  | 'awaiting-scan'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

export interface PupitreClientCallbacks {
  onStatusChange?: (status: PupitreStatus) => void;
  onStateSync?: (state: PupitreLiveState) => void;
  onRemoteCommand?: (cmd: {command: PupitreRemoteCommand; value: unknown}) => void;
  onError?: (message: string) => void;
}

type WireMessage =
  | {type: 'state'; state: Omit<PupitreLiveState, 'piece'> & {piece?: ScorePiece | null}; samePiece?: boolean}
  | {type: 'command'; command: PupitreRemoteCommand; value: unknown}
  | {type: 'bye'};

const GATHER_TIMEOUT_MS = 3000;
const CONNECT_TIMEOUT_MS = 20000;
const RECONNECT_GRACE_MS = 12000;

const CONNECT_FAILED_MESSAGE =
  'Connexion impossible. Vérifiez que le téléphone et la tablette sont sur le même Wi-Fi ' +
  '(pas un réseau invité qui isole les appareils), puis recommencez le jumelage.';

function waitForIceGathering(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      window.clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', onChange);
      resolve();
    };
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    // Sans STUN, la collecte est quasi instantanée ; le délai couvre les navigateurs
    // qui tardent à annoncer « complete ».
    const timer = window.setTimeout(done, GATHER_TIMEOUT_MS);
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

/**
 * Les navigateurs masquent l'IP locale derrière un nom mDNS (`….local`) tant que la page
 * n'a pas de capture micro/caméra active. Le téléphone a normalement déjà autorisé le micro :
 * on l'ouvre le temps de la collecte pour annoncer une vraie IP, ce qui rend la liaison fiable
 * même si la tablette ne sait pas résoudre les noms mDNS. Ne demande jamais d'autorisation.
 * Renvoie une fonction qui libère le micro.
 */
export async function holdMicrophoneIfGranted(): Promise<() => void> {
  try {
    const perms = navigator.permissions;
    if (!perms || !navigator.mediaDevices?.getUserMedia) return () => {};
    const status = await perms.query({name: 'microphone' as PermissionName});
    if (status.state !== 'granted') return () => {};
    const stream = await navigator.mediaDevices.getUserMedia({audio: true});
    return () => stream.getTracks().forEach((t) => t.stop());
  } catch {
    return () => {};
  }
}

export class PupitreSyncClient {
  private readonly role: PupitreRole;
  private readonly callbacks: PupitreClientCallbacks;
  private pc: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private assembler = new ChunkAssembler();
  private messageId = 0;
  private latestHostState: PupitreLiveState | null = null;
  private lastSentPiece: ScorePiece | null | undefined = undefined;
  private lastReceivedPiece: ScorePiece | null = null;
  private connectTimer: number | null = null;
  private graceTimer: number | null = null;
  private status: PupitreStatus = 'disconnected';
  private closed = false;

  constructor(role: PupitreRole, callbacks: PupitreClientCallbacks) {
    this.role = role;
    this.callbacks = callbacks;
  }

  public getStatus(): PupitreStatus {
    return this.status;
  }

  /** Téléphone, étape 1 : renvoie le texte du QR à afficher (une URL `…/?pupitre=…`). */
  public async createOffer(initialState: PupitreLiveState): Promise<string> {
    this.assertRole('host');
    this.latestHostState = initialState;
    const pc = this.createPeerConnection();
    const channel = pc.createDataChannel('pupitre', {ordered: true});
    this.attachChannel(channel);

    this.setStatus('preparing');
    const release = await holdMicrophoneIfGranted();
    try {
      await pc.setLocalDescription(await pc.createOffer());
      await waitForIceGathering(pc);
    } finally {
      release();
    }
    if (this.closed) throw new Error('Jumelage annulé.');
    const signal = sdpToCompact('offer', pc.localDescription!.sdp);
    if (signal.candidates.length === 0) {
      throw new Error('Aucune adresse réseau locale trouvée : connectez le téléphone au Wi-Fi.');
    }
    this.setStatus('awaiting-scan');
    return buildOfferUrl(window.location.origin, encodeSignal(signal));
  }

  /** Téléphone, étape 3 : applique la réponse scannée sur la tablette. */
  public async acceptAnswer(scanned: string): Promise<void> {
    this.assertRole('host');
    if (!this.pc) throw new Error('Aucun jumelage en cours.');
    const signal = parseScannedSignal(scanned, 'answer');
    this.setStatus('connecting');
    await this.pc.setRemoteDescription({type: 'answer', sdp: compactToSdp(signal)});
    this.armConnectTimeout();
  }

  /**
   * Tablette, étape 2 : applique l'offre scannée et renvoie le code de réponse à afficher.
   * Appeler pendant que la caméra du scanner est encore ouverte : la capture active fait
   * annoncer une vraie IP locale plutôt qu'un nom mDNS.
   */
  public async acceptOffer(scanned: string): Promise<string> {
    this.assertRole('tablet');
    const signal = parseScannedSignal(scanned, 'offer');
    const pc = this.createPeerConnection();
    pc.ondatachannel = (event) => this.attachChannel(event.channel);
    this.setStatus('preparing');
    await pc.setRemoteDescription({type: 'offer', sdp: compactToSdp(signal)});
    await pc.setLocalDescription(await pc.createAnswer());
    await waitForIceGathering(pc);
    if (this.closed) throw new Error('Jumelage annulé.');
    const answer = sdpToCompact('answer', pc.localDescription!.sdp);
    if (answer.candidates.length === 0) {
      throw new Error('Aucune adresse réseau locale trouvée : connectez la tablette au Wi-Fi.');
    }
    this.setStatus('awaiting-scan');
    this.armConnectTimeout();
    return encodeSignal(answer);
  }

  public pushHostState(state: PupitreLiveState) {
    this.latestHostState = state;
    this.sendState();
  }

  public sendRemoteCommand(command: PupitreRemoteCommand, value?: unknown) {
    this.send({type: 'command', command, value: value ?? null});
  }

  public disconnect() {
    if (this.closed) return;
    this.send({type: 'bye'});
    this.closed = true;
    this.teardown();
    this.setStatus('disconnected');
  }

  // -------------------------------------------------------------------------

  private assertRole(role: PupitreRole) {
    if (this.role !== role) throw new Error(`Action réservée au rôle ${role}.`);
  }

  private setStatus(status: PupitreStatus) {
    if (this.status === status) return;
    this.status = status;
    this.callbacks.onStatusChange?.(status);
  }

  private createPeerConnection(): RTCPeerConnection {
    this.teardown();
    this.closed = false;
    // Aucun serveur ICE : liaison directe sur le réseau local uniquement.
    const pc = new RTCPeerConnection({iceServers: []});
    this.pc = pc;
    pc.onconnectionstatechange = () => this.onConnectionStateChange();
    // Safari < 16 n'a pas connectionState : l'état ICE sert de repli.
    pc.oniceconnectionstatechange = () => {
      if (pc.connectionState === undefined) this.onConnectionStateChange();
    };
    return pc;
  }

  private onConnectionStateChange() {
    const pc = this.pc;
    if (!pc || this.closed) return;
    const state: string = pc.connectionState ?? pc.iceConnectionState;
    if (state === 'disconnected') {
      if (this.status === 'connected') {
        this.setStatus('reconnecting');
        this.clearGraceTimer();
        this.graceTimer = window.setTimeout(() => this.fail('La liaison avec l’autre appareil a été perdue.'), RECONNECT_GRACE_MS);
      }
    } else if (state === 'connected' || state === 'completed') {
      this.clearGraceTimer();
      if (this.channel?.readyState === 'open') this.setStatus('connected');
    } else if (state === 'failed') {
      this.fail(this.status === 'connected' || this.status === 'reconnecting'
        ? 'La liaison avec l’autre appareil a été perdue.'
        : CONNECT_FAILED_MESSAGE);
    }
  }

  private attachChannel(channel: RTCDataChannel) {
    this.channel = channel;
    channel.onopen = () => {
      this.clearConnectTimer();
      this.setStatus('connected');
      if (this.role === 'host') {
        this.lastSentPiece = undefined;
        this.sendState();
      }
    };
    channel.onclose = () => {
      if (!this.closed) this.fail('L’autre appareil a fermé le pupitre.');
    };
    channel.onmessage = (event) => {
      if (typeof event.data !== 'string') return;
      const json = this.assembler.push(event.data);
      if (json !== null) this.handleMessage(json);
    };
  }

  private handleMessage(json: string) {
    let msg: WireMessage;
    try {
      msg = JSON.parse(json) as WireMessage;
    } catch {
      return;
    }
    if (msg.type === 'bye') {
      this.fail(
        this.role === 'host'
          ? 'La tablette a quitté le pupitre.'
          : 'Le téléphone a arrêté le partage.',
      );
      return;
    }
    if (msg.type === 'state' && this.role === 'tablet' && msg.state && typeof msg.state === 'object') {
      if (!msg.samePiece) this.lastReceivedPiece = msg.state.piece ?? null;
      this.callbacks.onStateSync?.({...msg.state, piece: this.lastReceivedPiece} as PupitreLiveState);
      return;
    }
    if (msg.type === 'command' && this.role === 'host' && typeof msg.command === 'string') {
      this.callbacks.onRemoteCommand?.({command: msg.command, value: msg.value ?? null});
    }
  }

  private sendState() {
    const state = this.latestHostState;
    if (!state || this.channel?.readyState !== 'open') return;
    // La partition est volumineuse et change rarement : on ne la renvoie que si elle a changé.
    if (state.piece === this.lastSentPiece) {
      const {piece: _omit, ...rest} = state;
      this.send({type: 'state', state: rest, samePiece: true});
    } else {
      this.lastSentPiece = state.piece;
      this.send({type: 'state', state});
    }
  }

  private send(msg: WireMessage) {
    const channel = this.channel;
    if (!channel || channel.readyState !== 'open') return;
    try {
      for (const part of frameMessage(JSON.stringify(msg), ++this.messageId)) channel.send(part);
    } catch {
      // Canal en cours de fermeture : l'état de connexion prendra le relais.
    }
  }

  private armConnectTimeout() {
    this.clearConnectTimer();
    this.connectTimer = window.setTimeout(() => {
      if (this.status !== 'connected') this.fail(CONNECT_FAILED_MESSAGE);
    }, CONNECT_TIMEOUT_MS);
  }

  private fail(message: string) {
    if (this.closed) return;
    this.closed = true;
    this.teardown();
    this.setStatus('disconnected');
    this.callbacks.onError?.(message);
  }

  private clearConnectTimer() {
    if (this.connectTimer !== null) {
      window.clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  private clearGraceTimer() {
    if (this.graceTimer !== null) {
      window.clearTimeout(this.graceTimer);
      this.graceTimer = null;
    }
  }

  private teardown() {
    this.clearConnectTimer();
    this.clearGraceTimer();
    if (this.channel) {
      this.channel.onopen = this.channel.onclose = this.channel.onmessage = null;
      try {
        this.channel.close();
      } catch {
        // ignore
      }
      this.channel = null;
    }
    if (this.pc) {
      this.pc.onconnectionstatechange = this.pc.oniceconnectionstatechange = null;
      this.pc.ondatachannel = null;
      try {
        this.pc.close();
      } catch {
        // ignore
      }
      this.pc = null;
    }
    this.assembler = new ChunkAssembler();
  }
}
