import Peer, { DataConnection } from 'peerjs';
import { NetMessage, roomCodeToPeerId } from './protocol';

export type ConnectionStatus =
  | 'idle'
  | 'initializing'
  | 'waiting-for-guest'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'error';

export interface PeerCallbacks {
  onStatusChange: (status: ConnectionStatus, detail?: string) => void;
  onMessage: (msg: NetMessage) => void;
}

const PEER_CONFIG = {
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
    ],
  },
};

/**
 * Zero-backend WebRTC P2P transport powered by PeerJS.
 * Works directly on GitHub Pages with no custom backend required.
 */
export class RitualPeerTransport {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private callbacks: PeerCallbacks;

  constructor(callbacks: PeerCallbacks) {
    this.callbacks = callbacks;
  }

  hostRoom(roomCode: string): void {
    this.dispose();
    this.callbacks.onStatusChange('initializing', 'Opening parchment circle...');
    const peerId = roomCodeToPeerId(roomCode);

    const peer = new Peer(peerId, PEER_CONFIG);
    this.peer = peer;

    peer.on('open', () => {
      this.callbacks.onStatusChange('waiting-for-guest', `Room ${roomCode} open — awaiting challenger.`);
    });

    peer.on('connection', (incoming) => {
      if (this.conn && this.conn.open) {
        this.conn.close();
      }
      this.attachConnection(incoming);
    });

    peer.on('error', (err) => {
      const msg =
        err.type === 'unavailable-id'
          ? `Room code ${roomCode} is already in use. Try generating a fresh seal.`
          : `Connection error (${err.type}): ${err.message}`;
      this.callbacks.onStatusChange('error', msg);
    });

    peer.on('disconnected', () => {
      this.callbacks.onStatusChange('disconnected', 'Signaling link dropped. Attempting to reconnect...');
      try {
        peer.reconnect();
      } catch {
        // Ignore if destroyed
      }
    });
  }

  joinRoom(roomCode: string, helloMsg: Extract<NetMessage, { type: 'HELLO' }>): void {
    this.dispose();
    this.callbacks.onStatusChange('connecting', `Seeking circle ${roomCode}...`);

    const peer = new Peer(PEER_CONFIG);
    this.peer = peer;

    peer.on('open', () => {
      const hostPeerId = roomCodeToPeerId(roomCode);
      const conn = peer.connect(hostPeerId, { reliable: true });
      this.attachConnection(conn, () => {
        this.send(helloMsg);
      });
    });

    peer.on('error', (err) => {
      const msg =
        err.type === 'peer-unavailable'
          ? `Could not find room "${roomCode}". Double-check the room code or ensure the host still has the tab open.`
          : `Connection error (${err.type}): ${err.message}`;
      this.callbacks.onStatusChange('error', msg);
    });
  }

  private attachConnection(conn: DataConnection, onOpenExtra?: () => void): void {
    this.conn = conn;

    conn.on('open', () => {
      this.callbacks.onStatusChange('connected', 'Connected across the woods!');
      onOpenExtra?.();
    });

    conn.on('data', (raw) => {
      if (raw && typeof raw === 'object' && 'type' in raw) {
        this.callbacks.onMessage(raw as NetMessage);
      }
    });

    conn.on('close', () => {
      this.callbacks.onStatusChange('disconnected', 'Opponent disconnected from the table.');
    });

    conn.on('error', (err) => {
      this.callbacks.onStatusChange('error', `Link error: ${err.message}`);
    });
  }

  send(msg: NetMessage): boolean {
    if (!this.conn || !this.conn.open) return false;
    this.conn.send(msg);
    return true;
  }

  dispose(): void {
    try {
      this.conn?.close();
    } catch {
      // ignore
    }
    try {
      this.peer?.destroy();
    } catch {
      // ignore
    }
    this.conn = null;
    this.peer = null;
  }
}
