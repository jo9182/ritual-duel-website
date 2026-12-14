import { GameFormat, MatchRules } from '../engine/state';
import { ConnectionStatus } from './peerTransport';
import { NetMessage } from './protocol';

export interface WsCallbacks {
  onStatusChange: (status: ConnectionStatus, detail?: string) => void;
  onMessage: (msg: NetMessage) => void;
}

const DEFAULT_CF_WORKER_URL = 'https://ritual-duel-server.ritual-duel-website.workers.dev';

/**
 * Returns the configured Cloudflare Worker base URL (if any), stripping trailing slash.
 * Set VITE_CF_WORKER_URL="none" to force PeerJS P2P fallback.
 */
export function getConfiguredWorkerUrl(): string {
  const envUrl = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
    ?.VITE_CF_WORKER_URL;
  if (envUrl?.trim().toLowerCase() === 'none') return '';
  return (envUrl?.trim() || DEFAULT_CF_WORKER_URL).replace(/\/+$/, '');
}

export interface PublicRoomSummary {
  roomCode: string;
  format: GameFormat;
  hostName: string;
  filledSeats: number;
  maxSeats: number;
  inMatch?: boolean;
  spectatorCount?: number;
  rules?: MatchRules;
  updatedAt: number;
}

export async function fetchPublicRooms(format?: GameFormat): Promise<PublicRoomSummary[]> {
  const base = getConfiguredWorkerUrl();
  if (!base) return [];
  const q = format ? `?format=${format}` : '';
  const res = await fetch(`${base}/lobby/rooms${q}`);
  if (!res.ok) return [];
  const data = (await res.json()) as { rooms?: PublicRoomSummary[] };
  return Array.isArray(data.rooms) ? data.rooms : [];
}

export async function requestQuickMatch(
  format: GameFormat
): Promise<{ matched: boolean; roomCode?: string }> {
  const base = getConfiguredWorkerUrl();
  if (!base) return { matched: false };
  const res = await fetch(`${base}/lobby/quickmatch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ format }),
  });
  if (!res.ok) return { matched: false };
  return (await res.json()) as { matched: boolean; roomCode?: string };
}

function toWsUrl(
  httpBase: string,
  roomCode: string,
  role: 'host' | 'guest' | 'spectator',
  format: GameFormat,
  isPublic = false
): string {
  const wsBase = httpBase.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://');
  const cleanCode = encodeURIComponent(roomCode.trim().toUpperCase());
  return `${wsBase}/room/${cleanCode}?role=${role}&format=${format}${isPublic ? '&public=1' : ''}`;
}

/**
 * Browser WebSocket transport for Cloudflare Durable Objects authoritative rooms.
 * Automatically reconnects with exponential backoff and re-sends HELLO so players
 * reclaim their exact seat after a network drop or page refresh.
 */
export class RitualWsTransport {
  private ws: WebSocket | null = null;
  private url = '';
  private helloMsg: Extract<NetMessage, { type: 'HELLO' }> | null = null;
  private callbacks: WsCallbacks;
  private disposed = false;
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(callbacks: WsCallbacks) {
    this.callbacks = callbacks;
  }

  connect(
    workerBaseUrl: string,
    roomCode: string,
    role: 'host' | 'guest' | 'spectator',
    format: GameFormat,
    helloMsg: Extract<NetMessage, { type: 'HELLO' }>,
    isPublic = false
  ): void {
    this.dispose();
    this.disposed = false;
    this.reconnectAttempts = 0;
    this.helloMsg = helloMsg;
    this.url = toWsUrl(workerBaseUrl, roomCode, role, format, isPublic);
    this.openSocket(
      role === 'host'
        ? `Opening Cloudflare room ${roomCode}...`
        : role === 'spectator'
          ? `Joining ${roomCode} as spectator...`
          : `Connecting to Cloudflare room ${roomCode}...`
    );
  }

  private openSocket(statusDetail: string): void {
    if (this.disposed) return;
    this.callbacks.onStatusChange('connecting', statusDetail);

    let ws: WebSocket;
    try {
      ws = new WebSocket(this.url);
    } catch (err) {
      this.callbacks.onStatusChange('error', `WebSocket error: ${String(err)}`);
      return;
    }
    this.ws = ws;

    ws.onopen = () => {
      if (this.disposed) {
        ws.close();
        return;
      }
      this.reconnectAttempts = 0;
      this.callbacks.onStatusChange('connected', 'Connected to Cloudflare Edge room!');
      if (this.helloMsg) {
        this.send(this.helloMsg);
      }
    };

    ws.onmessage = (ev) => {
      if (typeof ev.data !== 'string') return;
      try {
        const parsed = JSON.parse(ev.data) as NetMessage;
        if (parsed && typeof parsed === 'object' && 'type' in parsed) {
          this.callbacks.onMessage(parsed);
        }
      } catch {
        // Ignore malformed frames
      }
    };

    ws.onerror = () => {
      // onclose handles reconnect
    };

    ws.onclose = () => {
      if (this.disposed) return;
      this.ws = null;
      this.reconnectAttempts += 1;
      if (this.reconnectAttempts > 6) {
        this.callbacks.onStatusChange(
          'error',
          'Lost connection to Cloudflare room after several retries.'
        );
        return;
      }
      const delayMs = Math.min(8000, 600 * Math.pow(1.7, this.reconnectAttempts - 1));
      this.callbacks.onStatusChange(
        'disconnected',
        `Connection dropped, reconnecting (${this.reconnectAttempts}/6)...`
      );
      this.reconnectTimer = setTimeout(() => {
        this.openSocket('Reconnecting to Cloudflare room...');
      }, delayMs);
    };
  }

  send(msg: NetMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  dispose(): void {
    this.disposed = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}
