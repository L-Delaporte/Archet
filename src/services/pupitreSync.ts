import type {NotePerformanceMetric, ScorePiece} from '../types';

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
  } | null;
  updatedAt: number;
}

export interface PupitreClientCallbacks {
  onStatusChange?: (status: 'connecting' | 'connected' | 'reconnecting' | 'disconnected') => void;
  onRoomReady?: (info: {code: string; hostCount: number; tabletCount: number}) => void;
  onPresenceChange?: (info: {code: string; hostCount: number; tabletCount: number}) => void;
  onStateSync?: (state: PupitreLiveState) => void;
  onRemoteCommand?: (cmd: {
    command: PupitreRemoteCommand;
    value: unknown;
    fromDevice: string;
  }) => void;
  onError?: (message: string) => void;
}

export class PupitreSyncClient {
  private ws: WebSocket | null = null;
  private role: PupitreRole;
  private code: string | null = null;
  private callbacks: PupitreClientCallbacks;
  private latestHostState: PupitreLiveState | null = null;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private reconnectAttempts = 0;
  private closedByUser = false;

  constructor(role: PupitreRole, callbacks: PupitreClientCallbacks) {
    this.role = role;
    this.callbacks = callbacks;
  }

  public getRoomCode(): string | null {
    return this.code;
  }

  public connectAsHost(initialState: PupitreLiveState, preferredCode?: string | null) {
    this.role = 'host';
    this.latestHostState = initialState;
    if (preferredCode) this.code = preferredCode;
    this.closedByUser = false;
    this.openSocket();
  }

  public connectAsTablet(roomCode: string) {
    this.role = 'tablet';
    this.code = roomCode.replace(/\D/g, '').slice(0, 6);
    this.closedByUser = false;
    this.openSocket();
  }

  public pushHostState(state: PupitreLiveState) {
    this.latestHostState = state;
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.code) {
      this.sendRaw('state:update', {state});
    }
  }

  public sendRemoteCommand(command: PupitreRemoteCommand, value?: unknown) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.code) {
      this.sendRaw('remote:command', {command, value: value ?? null});
    }
  }

  public disconnect() {
    this.closedByUser = true;
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.callbacks.onStatusChange?.('disconnected');
  }

  private clearTimers() {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private sendRaw(type: string, payload: Record<string, unknown>) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({type, payload}));
    }
  }

  private openSocket() {
    this.clearTimers();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/ws/pupitre`;
    this.callbacks.onStatusChange?.(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

    const socket = new WebSocket(wsUrl);
    this.ws = socket;

    socket.onopen = () => {
      this.reconnectAttempts = 0;
      this.callbacks.onStatusChange?.('connected');

      if (this.role === 'host') {
        this.sendRaw('room:create', {
          preferredCode: this.code ?? undefined,
          deviceLabel: 'Téléphone Studio',
          state: this.latestHostState,
        });
      } else if (this.code) {
        this.sendRaw('room:join', {
          code: this.code,
          role: 'tablet',
          deviceLabel: 'Tablette Pupitre',
        });
      }

      this.pingTimer = window.setInterval(() => {
        this.sendRaw('ping', {});
      }, 25000);
    };

    socket.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          type?: string;
          payload?: Record<string, unknown>;
        };
        const payload = msg.payload ?? {};

        if (msg.type === 'room:created') {
          this.code = String(payload.code ?? '');
          this.callbacks.onRoomReady?.({
            code: this.code,
            hostCount: Number(payload.hostCount ?? 1),
            tabletCount: Number(payload.tabletCount ?? 0),
          });
          return;
        }

        if (msg.type === 'room:joined') {
          this.code = String(payload.code ?? '');
          this.callbacks.onRoomReady?.({
            code: this.code,
            hostCount: Number(payload.hostCount ?? 0),
            tabletCount: Number(payload.tabletCount ?? 1),
          });
          if (payload.state && typeof payload.state === 'object') {
            this.callbacks.onStateSync?.(payload.state as PupitreLiveState);
          }
          return;
        }

        if (msg.type === 'presence:update') {
          this.callbacks.onPresenceChange?.({
            code: String(payload.code ?? this.code ?? ''),
            hostCount: Number(payload.hostCount ?? 0),
            tabletCount: Number(payload.tabletCount ?? 0),
          });
          return;
        }

        if (msg.type === 'state:sync') {
          if (payload.state && typeof payload.state === 'object') {
            this.callbacks.onStateSync?.(payload.state as PupitreLiveState);
          }
          return;
        }

        if (msg.type === 'remote:command') {
          this.callbacks.onRemoteCommand?.({
            command: payload.command as PupitreRemoteCommand,
            value: payload.value ?? null,
            fromDevice: String(payload.fromDevice ?? 'Tablette'),
          });
          return;
        }

        if (msg.type === 'room:error') {
          this.callbacks.onError?.(
            String(payload.message ?? 'Impossible de rejoindre ce pupitre.'),
          );
          this.closedByUser = true;
          socket.close();
        }
      } catch {
        // Ignore malformed server message
      }
    };

    socket.onclose = () => {
      this.clearTimers();
      if (this.closedByUser) {
        this.callbacks.onStatusChange?.('disconnected');
        return;
      }
      this.reconnectAttempts++;
      const delay = Math.min(8000, 1000 * Math.pow(1.6, this.reconnectAttempts - 1));
      this.callbacks.onStatusChange?.('reconnecting');
      this.reconnectTimer = window.setTimeout(() => {
        this.openSocket();
      }, delay);
    };

    socket.onerror = () => {
      // onclose handles reconnect
    };
  }
}
