import { DurableObject } from 'cloudflare:workers';
import { registerRemotePeerCards } from '../../src/data/cardLoader';
import { PRESET_DECKS } from '../../src/data/presetDecks';
import { chooseNextCpuAction, CpuDifficulty } from '../../src/engine/cpuAi';
import { applyGameAction, createInitialGameState } from '../../src/engine/reducer';
import { sanitizeStateForPlayer } from '../../src/engine/sanitize';
import { GameFormat, GameState, PlayerId, TeamId } from '../../src/engine/state';
import { ChatEntry, LobbySeatInfo, NetMessage } from '../../src/net/protocol';
import { CardDefinition } from '../../src/types/card';
import { LobbyDirectoryDO } from './lobbyDO';

export interface Env {
  DB: D1Database;
  RITUAL_ROOMS: DurableObjectNamespace<RitualRoomDO>;
  LOBBY_DIRECTORY: DurableObjectNamespace<LobbyDirectoryDO>;
}

interface StoredPlayerDeck {
  name: string;
  deckCards: Record<string, number>;
  customCards?: CardDefinition[];
  reconnectToken: string;
}

interface PersistedRoom {
  roomCode: string;
  format: GameFormat;
  isPublic: boolean;
  hostToken: string | null;
  cpuDifficulty: CpuDifficulty;
  seats: LobbySeatInfo[];
  decksBySeat: Record<string, StoredPlayerDeck>;
  customCards: CardDefinition[];
  cpuPlayerIds: PlayerId[];
  gameState: GameState | null;
  chatMessages: ChatEntry[];
}

interface SocketAttachment {
  seatId: PlayerId | null;
  reconnectToken: string | null;
  role: 'host' | 'guest';
}

function makeInitialSeats(format: GameFormat): LobbySeatInfo[] {
  if (format === '2v2') {
    return [
      { seatId: 'a1', teamId: 'teamA', kind: 'empty', name: 'Open Seat (Host)' },
      { seatId: 'a2', teamId: 'teamA', kind: 'empty', name: 'Open Seat (Ally)' },
      { seatId: 'b1', teamId: 'teamB', kind: 'empty', name: 'Open Seat (Rival 1)' },
      { seatId: 'b2', teamId: 'teamB', kind: 'empty', name: 'Open Seat (Rival 2)' },
    ];
  }
  return [
    { seatId: 'host', kind: 'empty', name: 'Host' },
    { seatId: 'guest', kind: 'empty', name: 'Challenger' },
  ];
}

function countCards(deckCards: Record<string, number>): number {
  return Object.values(deckCards).reduce((a, b) => a + b, 0);
}

/**
 * Authoritative Ritual Duel Room Durable Object.
 * - One Durable Object per room code (`getByName(roomCode)`).
 * - Persists canonical GameState + lobby seats in SQLite so state survives hibernation.
 * - Runs the exact TypeScript Ritual Duel engine (`applyGameAction`, `sanitizeStateForPlayer`,
 *   `chooseNextCpuAction`) on the edge, keeping hidden info & 2v2 Team Chat strictly server-side.
 */
export class RitualRoomDO extends DurableObject<Env> {
  private room: PersistedRoom | null = null;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_kv (
          k TEXT PRIMARY KEY,
          v TEXT NOT NULL
        )
      `);
      this.loadRoomFromSql();
    });
  }

  private loadRoomFromSql(): void {
    const rows = this.ctx.storage.sql
      .exec<{ v: string }>('SELECT v FROM room_kv WHERE k = ?', 'state')
      .toArray();
    if (rows.length > 0) {
      try {
        this.room = JSON.parse(rows[0].v) as PersistedRoom;
        if (this.room.customCards?.length) {
          registerRemotePeerCards(this.room.customCards);
        }
      } catch {
        this.room = null;
      }
    }
  }

  private persistRoom(): void {
    if (!this.room) return;
    this.ctx.storage.sql.exec(
      'INSERT OR REPLACE INTO room_kv (k, v) VALUES (?, ?)',
      'state',
      JSON.stringify(this.room)
    );
  }

  private ensureRoom(roomCode: string, format: GameFormat, isPublic = false): PersistedRoom {
    if (!this.room) {
      this.room = {
        roomCode,
        format,
        isPublic,
        hostToken: null,
        cpuDifficulty: 'tactical',
        seats: makeInitialSeats(format),
        decksBySeat: {},
        customCards: [],
        cpuPlayerIds: [],
        gameState: null,
        chatMessages: [],
      };
      this.persistRoom();
    }
    return this.room;
  }

  private async syncDirectory(): Promise<void> {
    if (!this.room) return;
    const dir = this.env.LOBBY_DIRECTORY.getByName('global');
    const filledSeats = this.room.seats.filter((s) => s.kind !== 'empty').length;
    const maxSeats = this.room.seats.length;
    if (!this.room.isPublic || this.room.gameState !== null || filledSeats <= 0 || filledSeats >= maxSeats) {
      await dir.removeRoom(this.room.roomCode);
      return;
    }
    const hostSeat = this.room.seats.find((s) => s.kind === 'host');
    await dir.upsertRoom({
      roomCode: this.room.roomCode,
      format: this.room.format,
      hostName: hostSeat?.name ?? 'Wizard Host',
      filledSeats,
      maxSeats,
      updatedAt: Date.now(),
    });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const upgradeHeader = request.headers.get('Upgrade');
    if (upgradeHeader?.toLowerCase() !== 'websocket') {
      return Response.json(
        {
          ok: true,
          roomCode: this.room?.roomCode ?? null,
          format: this.room?.format ?? null,
          inMatch: Boolean(this.room?.gameState),
        },
        { headers: { 'Access-Control-Allow-Origin': '*' } }
      );
    }

    const roomCode = (url.searchParams.get('code') || 'ROOM').toUpperCase();
    const role = url.searchParams.get('role') === 'host' ? 'host' : 'guest';
    const format: GameFormat = url.searchParams.get('format') === '2v2' ? '2v2' : '1v1';
    const isPublic = url.searchParams.get('public') === '1';

    if (role === 'host') {
      // Fresh host opening a brand-new room resets any old finished lobby
      if (!this.room || this.room.gameState?.phase === 'GAME_OVER') {
        this.room = null;
        this.ensureRoom(roomCode, format, isPublic);
      }
    } else if (!this.room) {
      this.ensureRoom(roomCode, format, false);
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    const attachment: SocketAttachment = { seatId: null, reconnectToken: null, role };
    server.serializeAttachment(attachment);

    return new Response(null, { status: 101, webSocket: client });
  }

  private sendWs(ws: WebSocket, msg: NetMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // Socket closed
    }
  }

  private broadcastLobby(): void {
    if (!this.room) return;
    const sockets = this.ctx.getWebSockets();
    for (const ws of sockets) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att?.seatId) continue;
      this.sendWs(ws, {
        type: 'LOBBY_STATE',
        format: this.room.format,
        roomCode: this.room.roomCode,
        assignedSeatId: att.seatId,
        seats: this.room.seats,
        isPublic: this.room.isPublic,
      });
    }
  }

  private broadcastGameState(includeCustomCards = false): void {
    if (!this.room?.gameState) return;
    const canonical = this.room.gameState;
    const sockets = this.ctx.getWebSockets();
    for (const ws of sockets) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att?.seatId || !canonical.players[att.seatId]) continue;
      this.sendWs(ws, {
        type: 'STATE_SYNC',
        seatId: att.seatId,
        view: sanitizeStateForPlayer(canonical, att.seatId),
        ...(includeCustomCards && this.room.customCards.length > 0
          ? { customCards: this.room.customCards }
          : {}),
      });
    }
  }

  private async scheduleCpuAlarmIfNeeded(): Promise<void> {
    if (!this.room?.gameState || this.room.cpuPlayerIds.length === 0) return;
    if (this.room.gameState.phase === 'GAME_OVER') return;
    const hasCpuMove = this.room.cpuPlayerIds.some((cid) => {
      if (!this.room?.gameState?.players[cid]) return false;
      const view = sanitizeStateForPlayer(this.room.gameState, cid);
      return chooseNextCpuAction(view, this.room.cpuDifficulty) !== null;
    });
    if (hasCpuMove) {
      await this.ctx.storage.setAlarm(Date.now() + 620);
    }
  }

  async alarm(): Promise<void> {
    if (!this.room?.gameState || this.room.cpuPlayerIds.length === 0) return;
    if (this.room.gameState.phase === 'GAME_OVER') return;

    for (const cid of this.room.cpuPlayerIds) {
      if (!this.room.gameState.players[cid]) continue;
      const view = sanitizeStateForPlayer(this.room.gameState, cid);
      const action = chooseNextCpuAction(view, this.room.cpuDifficulty);
      if (!action) continue;

      const res = applyGameAction(this.room.gameState, cid, action);
      if (!res.error) {
        this.room.gameState = res.state;
        this.persistRoom();
        this.broadcastGameState(false);
        await this.scheduleCpuAlarmIfNeeded();
        return;
      }
      // Fallback: advance phase so CPU never stalls
      const fallback = applyGameAction(this.room.gameState, cid, { type: 'ADVANCE_PHASE' });
      if (!fallback.error) {
        this.room.gameState = fallback.state;
        this.persistRoom();
        this.broadcastGameState(false);
        await this.scheduleCpuAlarmIfNeeded();
        return;
      }
    }
  }

  async webSocketMessage(ws: WebSocket, rawMessage: string | ArrayBuffer): Promise<void> {
    if (typeof rawMessage !== 'string') return;
    let msg: NetMessage;
    try {
      msg = JSON.parse(rawMessage) as NetMessage;
    } catch {
      return;
    }
    if (!this.room) return;
    const room = this.room;
    const att = (ws.deserializeAttachment() as SocketAttachment | null) ?? {
      seatId: null,
      reconnectToken: null,
      role: 'guest',
    };

    if (msg.type === 'HELLO') {
      if (msg.customCards?.length) {
        const byId = new Map(room.customCards.map((c) => [c.id, c]));
        for (const c of msg.customCards) byId.set(c.id, c);
        room.customCards = Array.from(byId.values());
        registerRemotePeerCards(room.customCards);
      }

      // 1. Check if this reconnectToken already owns a seat (seamless refresh / reconnect!)
      let assignedSeatId: PlayerId | null = null;
      for (const [sid, deckInfo] of Object.entries(room.decksBySeat)) {
        if (deckInfo.reconnectToken === msg.reconnectToken) {
          assignedSeatId = sid;
          break;
        }
      }

      // 2. Otherwise assign host seat (if role === 'host') or first open seat
      if (!assignedSeatId) {
        if (att.role === 'host' && (!room.hostToken || room.hostToken === msg.reconnectToken)) {
          room.hostToken = msg.reconnectToken;
          assignedSeatId = room.format === '2v2' ? 'a1' : 'host';
        } else {
          const openSeat = room.seats.find((s) => s.kind === 'empty');
          if (!openSeat) {
            this.sendWs(ws, {
              type: 'ACTION_ERROR',
              message: `Room ${room.roomCode} is full.`,
            });
            return;
          }
          assignedSeatId = openSeat.seatId;
        }
      }

      const isHostSeat = assignedSeatId === 'host' || assignedSeatId === 'a1';
      room.decksBySeat[assignedSeatId] = {
        name: msg.playerName,
        deckCards: msg.deckCards,
        customCards: msg.customCards,
        reconnectToken: msg.reconnectToken,
      };
      room.seats = room.seats.map((s) =>
        s.seatId === assignedSeatId
          ? {
              ...s,
              kind: isHostSeat ? 'host' : 'guest',
              name: msg.playerName,
              deckCount: countCards(msg.deckCards),
            }
          : s
      );

      const updatedAtt: SocketAttachment = {
        seatId: assignedSeatId,
        reconnectToken: msg.reconnectToken,
        role: isHostSeat ? 'host' : 'guest',
      };
      ws.serializeAttachment(updatedAtt);
      this.persistRoom();

      // Send lobby state to everyone + replay chat history & live match state if already running
      this.broadcastLobby();
      await this.syncDirectory();
      if (room.gameState && room.gameState.players[assignedSeatId]) {
        this.sendWs(ws, {
          type: 'STATE_SYNC',
          seatId: assignedSeatId,
          view: sanitizeStateForPlayer(room.gameState, assignedSeatId),
          ...(room.customCards.length > 0 ? { customCards: room.customCards } : {}),
        });
      }
      const myTeamId = room.seats.find((s) => s.seatId === assignedSeatId)?.teamId;
      for (const chat of room.chatMessages.slice(-30)) {
        if (chat.channel === 'all' || (chat.teamId && chat.teamId === myTeamId)) {
          this.sendWs(ws, { type: 'CHAT_MESSAGE', entry: chat });
        }
      }
      return;
    }

    if (msg.type === 'UPDATE_DECK' && att.seatId) {
      const existing = room.decksBySeat[att.seatId];
      if (msg.customCards?.length) {
        const byId = new Map(room.customCards.map((c) => [c.id, c]));
        for (const c of msg.customCards) byId.set(c.id, c);
        room.customCards = Array.from(byId.values());
        registerRemotePeerCards(room.customCards);
      }
      room.decksBySeat[att.seatId] = {
        name: msg.playerName,
        deckCards: msg.deckCards,
        customCards: msg.customCards,
        reconnectToken: existing?.reconnectToken ?? att.reconnectToken ?? 'tok',
      };
      room.seats = room.seats.map((s) =>
        s.seatId === att.seatId ? { ...s, name: msg.playerName, deckCount: countCards(msg.deckCards) } : s
      );
      this.persistRoom();
      this.broadcastLobby();
      return;
    }

    if (msg.type === 'REQUEST_SEAT_SWAP' && att.seatId && room.format === '2v2' && !room.gameState) {
      const fromIdx = room.seats.findIndex((s) => s.seatId === att.seatId);
      const toIdx = room.seats.findIndex((s) => s.seatId === msg.targetSeatId && s.kind === 'empty');
      if (fromIdx < 0 || toIdx < 0 || att.role === 'host') return;
      const mover = room.seats[fromIdx];
      const target = room.seats[toIdx];
      room.decksBySeat[target.seatId] = room.decksBySeat[mover.seatId];
      delete room.decksBySeat[mover.seatId];
      room.seats[toIdx] = {
        ...target,
        kind: 'guest',
        name: mover.name,
        deckCount: mover.deckCount,
      };
      room.seats[fromIdx] = {
        seatId: mover.seatId,
        teamId: mover.teamId,
        kind: 'empty',
        name: mover.seatId === 'a2' ? 'Open Seat (Ally)' : `Open Seat (${mover.seatId.toUpperCase()})`,
      };
      ws.serializeAttachment({ ...att, seatId: target.seatId });
      this.persistRoom();
      this.broadcastLobby();
      return;
    }

    if (msg.type === 'TOGGLE_CPU_SEAT' && att.role === 'host' && room.format === '2v2' && !room.gameState) {
      const tag = room.cpuDifficulty === 'casual' ? 'Hermit' : 'Archmage';
      const defaultCpuDeck = PRESET_DECKS[1] ?? PRESET_DECKS[0];
      const deckCount = countCards(defaultCpuDeck.cards);
      room.seats = room.seats.map((s) => {
        if (s.seatId !== msg.seatId || s.kind === 'host' || s.kind === 'guest') return s;
        if (s.kind === 'empty') {
          return {
            ...s,
            kind: 'cpu',
            name: s.seatId === 'a2' ? `Ally ${tag} (CPU)` : `Rival ${tag} (${s.seatId.toUpperCase()} CPU)`,
            deckId: defaultCpuDeck.id,
            deckCount,
          };
        }
        return {
          seatId: s.seatId,
          teamId: s.teamId,
          kind: 'empty',
          name: s.seatId === 'a2' ? 'Open Seat (Ally)' : `Open Seat (${s.seatId.toUpperCase()})`,
        };
      });
      this.persistRoom();
      this.broadcastLobby();
      await this.syncDirectory();
      return;
    }

    if (msg.type === 'SET_ROOM_PUBLIC' && att.role === 'host' && !room.gameState) {
      room.isPublic = Boolean(msg.isPublic);
      this.persistRoom();
      this.broadcastLobby();
      await this.syncDirectory();
      return;
    }

    if (msg.type === 'SET_CPU_DIFFICULTY' && att.role === 'host') {
      room.cpuDifficulty = msg.difficulty;
      this.persistRoom();
      return;
    }

    if (msg.type === 'START_MATCH' && att.role === 'host') {
      const empty = room.seats.filter((s) => s.kind === 'empty');
      if (empty.length > 0) {
        this.sendWs(ws, {
          type: 'ACTION_ERROR',
          message: 'All seats must be filled before starting the duel.',
        });
        return;
      }
      const fallbackDeck = PRESET_DECKS[1] ?? PRESET_DECKS[0];
      const cpuIds: PlayerId[] = [];
      const orderedIds: PlayerId[] = room.format === '2v2' ? ['a1', 'b1', 'a2', 'b2'] : ['host', 'guest'];
      const players = orderedIds.map((sid) => {
        const seat = room.seats.find((s) => s.seatId === sid)!;
        if (seat.kind === 'cpu') {
          cpuIds.push(sid);
          const cpuDeck = PRESET_DECKS.find((d) => d.id === seat.deckId) ?? fallbackDeck;
          return {
            id: sid,
            name: seat.name,
            teamId: seat.teamId,
            deckCards: cpuDeck.cards,
          };
        }
        const deckInfo = room.decksBySeat[sid];
        return {
          id: sid,
          name: deckInfo?.name ?? seat.name,
          teamId: seat.teamId,
          deckCards: deckInfo?.deckCards ?? fallbackDeck.cards,
        };
      });

      room.cpuPlayerIds = cpuIds;
      room.gameState = createInitialGameState({
        matchId: `cf-${room.roomCode}-${Date.now()}`,
        format: room.format,
        skipSetup: cpuIds.length > 0,
        players,
      });
      this.persistRoom();
      await this.syncDirectory();
      this.broadcastGameState(true);
      await this.scheduleCpuAlarmIfNeeded();
      return;
    }

    if (msg.type === 'GAME_INTENT' && att.seatId && room.gameState) {
      const res = applyGameAction(room.gameState, att.seatId, msg.action);
      if (res.error) {
        this.sendWs(ws, { type: 'ACTION_ERROR', message: res.error });
        return;
      }
      room.gameState = res.state;
      this.persistRoom();
      this.broadcastGameState(false);
      await this.scheduleCpuAlarmIfNeeded();
      return;
    }

    if (msg.type === 'CHAT_MESSAGE' && att.seatId) {
      const seat = room.seats.find((s) => s.seatId === att.seatId);
      const verified: ChatEntry = {
        ...msg.entry,
        channel: room.format === '2v2' ? msg.entry.channel : 'all',
        senderId: att.seatId,
        senderName: seat?.name ?? msg.entry.senderName,
        teamId: seat?.teamId,
      };
      room.chatMessages = [...room.chatMessages.slice(-79), verified];
      this.persistRoom();

      // Strictly route Team Chat ONLY to sockets on the same team!
      for (const sock of this.ctx.getWebSockets()) {
        const sockAtt = sock.deserializeAttachment() as SocketAttachment | null;
        if (!sockAtt?.seatId) continue;
        const sockTeam = room.seats.find((s) => s.seatId === sockAtt.seatId)?.teamId;
        if (verified.channel === 'all' || (verified.teamId && sockTeam === verified.teamId)) {
          this.sendWs(sock, { type: 'CHAT_MESSAGE', entry: verified });
        }
      }
      return;
    }

    if (msg.type === 'MARGINALIA_PING' && att.seatId) {
      for (const sock of this.ctx.getWebSockets()) {
        if (sock !== ws) this.sendWs(sock, msg);
      }
      return;
    }

    if (msg.type === 'REMATCH_REQUEST') {
      for (const sock of this.ctx.getWebSockets()) {
        if (sock !== ws) this.sendWs(sock, msg);
      }
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    if (!this.room) return;
    const att = ws.deserializeAttachment() as SocketAttachment | null;
    if (!this.room.gameState) {
      if (att?.role === 'host') {
        // Host left before match started -> remove from public browser
        this.room.isPublic = false;
        this.persistRoom();
        await this.syncDirectory();
        return;
      }
      if (att?.seatId) {
        const seatId = att.seatId;
        delete this.room.decksBySeat[seatId];
        this.room.seats = this.room.seats.map((s) =>
          s.seatId === seatId
            ? {
                seatId: s.seatId,
                teamId: s.teamId,
                kind: 'empty',
                name: s.seatId === 'a2' ? 'Open Seat (Ally)' : `Open Seat (${s.seatId.toUpperCase()})`,
              }
            : s
        );
        this.persistRoom();
        this.broadcastLobby();
        await this.syncDirectory();
      }
    }
  }
}
