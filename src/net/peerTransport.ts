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
  onMessage: (msg: NetMessage, fromPeerId: string) => void;
  onPeerDisconnect?: (peerId: string) => void;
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
 * Supports both 1v1 (single peer) and 2v2 Star-Topology (Host + up to 3 guests).
 * Works directly on GitHub Pages with no custom backend required.
 */
export class RitualPeerTransport {
  private peer: Peer | null = null;
  private conns: Map<string, DataConnection> = new Map();
  private maxPeers = 1;
  private isHost = false;
  private callbacks: PeerCallbacks;

  constructor(callbacks: PeerCallbacks) {
    this.callbacks = callbacks;
  }

  hostRoom(roomCode: string, maxPeers = 1): void {
    this.dispose();
    this.isHost = true;
    this.maxPeers = maxPeers;
    this.callbacks.onStatusChange('initializing', 'Opening parchment circle...');
    const peerId = roomCodeToPeerId(roomCode);

    const peer = new Peer(peerId, PEER_CONFIG);
    this.peer = peer;

    peer.on('open', () => {
      this.callbacks.onStatusChange(
        'waiting-for-guest',
        maxPeers > 1
          ? `2v2 Room ${roomCode} open — awaiting up to ${maxPeers} duelists.`
          : `Room ${roomCode} open — awaiting challenger.`
      );
    });

    peer.on('connection', (incoming) => {
      // In 1v1 mode, replace an existing connection if a challenger reconnects
      if (this.maxPeers === 1 && this.conns.size >= 1) {
        for (const [oldId, oldConn] of this.conns.entries()) {
          if (oldId !== incoming.peer) {
            try {
              oldConn.close();
            } catch {
              // ignore
            }
            this.conns.delete(oldId);
          }
        }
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
    this.isHost = false;
    this.maxPeers = 1;
    this.callbacks.onStatusChange('connecting', `Seeking circle ${roomCode}...`);

    const peer = new Peer(PEER_CONFIG);
    this.peer = peer;

    peer.on('open', () => {
      const hostPeerId = roomCodeToPeerId(roomCode);
      const conn = peer.connect(hostPeerId, { reliable: true });
      this.attachConnection(conn, () => {
        this.sendTo(conn.peer, helloMsg);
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
    const pid = conn.peer;
    this.conns.set(pid, conn);

    conn.on('open', () => {
      const count = this.getOpenPeerIds().length;
      this.callbacks.onStatusChange(
        'connected',
        this.isHost && this.maxPeers > 1
          ? `${count} / ${this.maxPeers} remote duelist${count === 1 ? '' : 's'} connected.`
          : 'Connected across the woods!'
      );
      onOpenExtra?.();
    });

    conn.on('data', (raw) => {
      if (raw && typeof raw === 'object' && 'type' in raw) {
        this.callbacks.onMessage(raw as NetMessage, pid);
      }
    });

    conn.on('close', () => {
      this.conns.delete(pid);
      this.callbacks.onPeerDisconnect?.(pid);
      const remaining = this.getOpenPeerIds().length;
      if (this.isHost && remaining > 0) {
        this.callbacks.onStatusChange(
          'connected',
          `A duelist disconnected (${remaining} still linked).`
        );
      } else {
        this.callbacks.onStatusChange('disconnected', 'Disconnected from the table.');
      }
    });

    conn.on('error', (err) => {
      this.callbacks.onStatusChange('error', `Link error: ${err.message}`);
    });
  }

  getOpenPeerIds(): string[] {
    const out: string[] = [];
    for (const [id, c] of this.conns.entries()) {
      if (c.open) out.push(id);
    }
    return out;
  }

  sendTo(peerId: string, msg: NetMessage): boolean {
    const conn = this.conns.get(peerId);
    if (!conn || !conn.open) return false;
    conn.send(msg);
    return true;
  }

  broadcast(msg: NetMessage, excludePeerId?: string): void {
    for (const [id, conn] of this.conns.entries()) {
      if (id === excludePeerId) continue;
      if (conn.open) conn.send(msg);
    }
  }

  /** Sends to the first open connection (guest -> host) or broadcasts if host */
  send(msg: NetMessage): boolean {
    let sent = false;
    for (const conn of this.conns.values()) {
      if (conn.open) {
        conn.send(msg);
        sent = true;
      }
    }
    return sent;
  }

  dispose(): void {
    for (const conn of this.conns.values()) {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    this.conns.clear();
    try {
      this.peer?.destroy();
    } catch {
      // ignore
    }
    this.peer = null;
  }
}
