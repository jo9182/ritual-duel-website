import { DurableObject } from 'cloudflare:workers';
import { registerRemotePeerCards } from '../../src/data/cardLoader';
import { PRESET_DECKS } from '../../src/data/presetDecks';
import { chooseNextCpuAction, CpuDifficulty } from '../../src/engine/cpuAi';
import { applyGameAction, createInitialGameState } from '../../src/engine/reducer';
import { sanitizeStateForPlayer } from '../../src/engine/sanitize';
import {
  DEFAULT_MATCH_RULES,
  GameFormat,
  GameState,
  isFfaFormat,
  MatchRules,
  normalizeMatchRules,
  PlayerId,
  PlayerViewState,
  TeamId,
} from '../../src/engine/state';
import { ChatEntry, LobbySeatInfo, NetMessage } from '../../src/net/protocol';
import { CardDefinition } from '../../src/types/card';
import { LobbyDirectoryDO } from './lobbyDO';

export interface Env {
  DB: D1Database;
  RITUAL_ROOMS: DurableObjectNamespace<RitualRoomDO>;
  LOBBY_DIRECTORY: DurableObjectNamespace<LobbyDirectoryDO>;
  /** Secret passcode unlocking Creator Mode endpoints. */
  CREATOR_PASSCODE?: string;
  /** Optional R2 bucket for full-res card art (D1 fallback when unbound). */
  ART_BUCKET?: R2Bucket;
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
  turnTimerSeconds: 0 | 60 | 90;
  turnDeadlineMs: number | null;
  rules?: MatchRules;
  recordedMatchId: string | null;
  hostToken: string | null;
  cpuDifficulty: CpuDifficulty;
  seats: LobbySeatInfo[];
  decksBySeat: Record<string, StoredPlayerDeck>;
  customCards: CardDefinition[];
  cpuPlayerIds: PlayerId[];
  gameState: GameState | null;
  replayFrames?: PlayerViewState[];
  chatMessages: ChatEntry[];
}

interface SocketAttachment {
  seatId: PlayerId | null;
  reconnectToken: string | null;
  role: 'host' | 'guest' | 'spectator';
  spectatorName?: string;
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
  if (format === 'ffa3' || format === 'ffa4') {
    const count = format === 'ffa4' ? 4 : 3;
    return Array.from({ length: count }, (_, idx) => ({
      seatId: `p${idx + 1}`,
      kind: 'empty' as const,
      name: idx === 0 ? 'Open Seat (Host)' : `Open Seat (Wizard ${idx + 1})`,
    }));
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
        turnTimerSeconds: isPublic ? 90 : 0,
        turnDeadlineMs: null,
        rules: { ...DEFAULT_MATCH_RULES },
        recordedMatchId: null,
        hostToken: null,
        cpuDifficulty: 'tactical',
        seats: makeInitialSeats(format),
        decksBySeat: {},
        customCards: [],
        cpuPlayerIds: [],
        gameState: null,
        replayFrames: [],
        chatMessages: [],
      };
      this.persistRoom();
    }
    return this.room;
  }

  private getSpectatorCount(): number {
    let count = 0;
    for (const ws of this.ctx.getWebSockets()) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (att?.role === 'spectator') count++;
    }
    return count;
  }

  private async syncDirectory(): Promise<void> {
    if (!this.room) return;
    const dir = this.env.LOBBY_DIRECTORY.getByName('global');
    const filledSeats = this.room.seats.filter((s) => s.kind !== 'empty').length;
    const maxSeats = this.room.seats.length;
    const isFinished = this.room.gameState?.phase === 'GAME_OVER';
    if (!this.room.isPublic || isFinished || filledSeats <= 0) {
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
      inMatch: this.room.gameState !== null,
      spectatorCount: this.getSpectatorCount(),
      rules: normalizeMatchRules(this.room.rules),
      updatedAt: Date.now(),
    });
  }

  private captureReplayFrame(): void {
    if (!this.room?.gameState) return;
    if (!this.room.replayFrames) this.room.replayFrames = [];
    // Keep replays compact (~70 frames max, always preserving the latest/final frame)
    const snap = sanitizeStateForPlayer(this.room.gameState, '__spectator__');
    // Trim log per frame to last 8 entries so D1 row size stays tiny
    snap.log = snap.log.slice(-8);
    if (this.room.replayFrames.length >= 70) {
      this.room.replayFrames = [
        this.room.replayFrames[0],
        ...this.room.replayFrames.slice(2),
      ];
    }
    this.room.replayFrames.push(snap);
  }

  private async recordMatchIfFinished(): Promise<void> {
    if (!this.room?.gameState) return;
    const gs = this.room.gameState;
    if (gs.phase !== 'GAME_OVER') return;
    if (this.room.recordedMatchId === gs.matchId) return;

    this.room.recordedMatchId = gs.matchId;
    this.room.turnDeadlineMs = null;
    this.persistRoom();
    await this.syncDirectory();

    const winnerLabel =
      gs.winnerId === 'DRAW_ALL_LOSE'
        ? 'Draw (All Lose)'
        : gs.winnerId === 'teamA' || gs.winnerId === 'teamB'
          ? gs.teams?.[gs.winnerId]?.name ?? gs.winnerId
          : gs.players[gs.winnerId ?? '']?.name ?? 'Unknown';

    const playersSummary = gs.turnOrder.map((pid) => {
      const p = gs.players[pid];
      const isWinner =
        gs.winnerId === pid || (gs.format === '2v2' && p.teamId !== undefined && gs.winnerId === p.teamId);
      const seatDeck = this.room!.decksBySeat[pid]?.deckCards;
      const deckCardIds = seatDeck
        ? Object.keys(seatDeck).filter((cid) => (seatDeck[cid] ?? 0) > 0)
        : Array.from(
            new Set([
              ...p.deck.map((c) => c.cardId),
              ...p.hand.map((c) => c.cardId),
              ...p.cemetery.map((c) => c.cardId),
              ...p.abyss.map((c) => c.cardId),
              ...(p.summonZone ? [p.summonZone.cardId] : []),
              ...p.ritualZones.filter((s): s is NonNullable<typeof s> => s !== null).map((s) => s.cardId),
            ])
          );
      return {
        name: p.name,
        teamId: p.teamId ?? null,
        isWinner,
        isCpu: this.room!.cpuPlayerIds.includes(pid),
        finalFortitude: p.fortitude,
        deckCardIds,
      };
    });

    const replayJson =
      this.room.replayFrames && this.room.replayFrames.length > 0
        ? JSON.stringify(this.room.replayFrames)
        : null;

    try {
      await this.env.DB.prepare(
        `INSERT OR IGNORE INTO match_history
         (id, room_code, format, winner_label, win_reason, players_json, turn_count, log_json, finished_at, replay_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          gs.matchId,
          this.room.roomCode,
          gs.format,
          winnerLabel,
          gs.winReason || 'Match concluded.',
          JSON.stringify(playersSummary),
          gs.turnNumber,
          JSON.stringify(gs.log.slice(-80)),
          Date.now(),
          replayJson
        )
        .run();
    } catch {
      // Non-fatal if D1 unavailable
    }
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
    const roleParam = url.searchParams.get('role');
    const role: 'host' | 'guest' | 'spectator' =
      roleParam === 'host' ? 'host' : roleParam === 'spectator' ? 'spectator' : 'guest';
    const fmtRaw = url.searchParams.get('format');
    const format: GameFormat =
      fmtRaw === '2v2' || fmtRaw === 'ffa3' || fmtRaw === 'ffa4' ? fmtRaw : '1v1';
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
    const attachment: SocketAttachment = {
      seatId: role === 'spectator' ? '__spectator__' : null,
      reconnectToken: null,
      role,
    };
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
        turnTimerSeconds: this.room.turnTimerSeconds ?? 0,
        rules: normalizeMatchRules(this.room.rules),
      });
    }
  }

  private broadcastGameState(includeCustomCards = false): void {
    if (!this.room?.gameState) return;
    const canonical = this.room.gameState;
    const spectatorCount = this.getSpectatorCount();
    const turnDeadlineMs = this.room.turnDeadlineMs ?? null;
    const sockets = this.ctx.getWebSockets();
    for (const ws of sockets) {
      const att = ws.deserializeAttachment() as SocketAttachment | null;
      if (!att?.seatId) continue;
      const isSpec = att.role === 'spectator' || att.seatId === '__spectator__';
      if (!isSpec && !canonical.players[att.seatId]) continue;
      this.sendWs(ws, {
        type: 'STATE_SYNC',
        seatId: isSpec ? '__spectator__' : att.seatId,
        view: sanitizeStateForPlayer(canonical, isSpec ? '__spectator__' : att.seatId),
        isSpectator: isSpec,
        spectatorCount,
        turnDeadlineMs,
        ...(includeCustomCards && this.room.customCards.length > 0
          ? { customCards: this.room.customCards }
          : {}),
      });
    }
  }

  private refreshTurnDeadline(): void {
    if (!this.room?.gameState) return;
    if (this.room.gameState.phase === 'GAME_OVER' || !this.room.turnTimerSeconds) {
      this.room.turnDeadlineMs = null;
      return;
    }
    this.room.turnDeadlineMs = Date.now() + this.room.turnTimerSeconds * 1000;
  }

  private async scheduleCpuAlarmIfNeeded(): Promise<void> {
    if (!this.room?.gameState || this.room.gameState.phase === 'GAME_OVER') return;
    let nextWakeMs: number | null = null;

    if (this.room.cpuPlayerIds.length > 0) {
      const hasCpuMove = this.room.cpuPlayerIds.some((cid) => {
        if (!this.room?.gameState?.players[cid]) return false;
        const view = sanitizeStateForPlayer(this.room.gameState, cid);
        return chooseNextCpuAction(view, this.room.cpuDifficulty) !== null;
      });
      if (hasCpuMove) {
        nextWakeMs = Date.now() + 620;
      }
    }

    if (this.room.turnDeadlineMs) {
      nextWakeMs = nextWakeMs !== null ? Math.min(nextWakeMs, this.room.turnDeadlineMs) : this.room.turnDeadlineMs;
    }

    if (nextWakeMs !== null) {
      await this.ctx.storage.setAlarm(nextWakeMs);
    }
  }

  async alarm(): Promise<void> {
    if (!this.room?.gameState || this.room.gameState.phase === 'GAME_OVER') return;

    // 1. Run CPU action if a CPU seat is currently up
    if (this.room.cpuPlayerIds.length > 0) {
      for (const cid of this.room.cpuPlayerIds) {
        if (!this.room.gameState.players[cid]) continue;
        const view = sanitizeStateForPlayer(this.room.gameState, cid);
        const action = chooseNextCpuAction(view, this.room.cpuDifficulty);
        if (!action) continue;

        const res = applyGameAction(this.room.gameState, cid, action);
        const nextState = !res.error
          ? res.state
          : applyGameAction(this.room.gameState, cid, { type: 'ADVANCE_PHASE' }).state;
        this.room.gameState = nextState;
        this.captureReplayFrame();
        this.refreshTurnDeadline();
        this.persistRoom();
        await this.recordMatchIfFinished();
        this.broadcastGameState(false);
        await this.scheduleCpuAlarmIfNeeded();
        return;
      }
    }

    // 2. AFK Turn Timer Auto-Pass
    if (this.room.turnDeadlineMs && Date.now() >= this.room.turnDeadlineMs) {
      let gs = this.room.gameState;
      if (gs.pendingCombat?.awaitingBlockDecisionFrom) {
        gs = applyGameAction(gs, gs.pendingCombat.awaitingBlockDecisionFrom, {
          type: 'BLOCK_DECISION',
          acceptBlock: false,
        }).state;
      } else if (gs.pendingEffects.length > 0) {
        const pe = gs.pendingEffects[0];
        gs = applyGameAction(gs, pe.playerId, {
          type: 'RESOLVE_EFFECT_CHOICE',
          promptId: pe.id,
          chosenInstanceId: pe.allowSkip ? null : pe.options[0]?.instanceId ?? null,
        }).state;
      } else {
        const activeId = gs.turnOrder[gs.activePlayerIndex];
        // Advance through remaining phases of the AFK player's turn (up to 4 advances)
        for (let step = 0; step < 4; step++) {
          if (gs.phase === 'GAME_OVER' || gs.turnOrder[gs.activePlayerIndex] !== activeId) break;
          if (gs.phase === 'SETUP_CUT') {
            gs = applyGameAction(gs, activeId, { type: 'CUT_DECK', cutIndex: 10 }).state;
            break;
          }
          if (gs.phase === 'SETUP_ROLL') {
            gs = applyGameAction(gs, activeId, { type: 'ROLL_INITIATIVE' }).state;
            break;
          }
          const adv = applyGameAction(gs, activeId, { type: 'ADVANCE_PHASE' });
          if (adv.error) break;
          gs = adv.state;
        }
      }
      this.room.gameState = gs;
      this.refreshTurnDeadline();
      this.persistRoom();
      await this.recordMatchIfFinished();
      this.broadcastGameState(false);
      await this.scheduleCpuAlarmIfNeeded();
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
      // Spectator joining: read-only live view + All Chat, never claims a seat!
      if (att.role === 'spectator') {
        ws.serializeAttachment({
          seatId: '__spectator__',
          reconnectToken: msg.reconnectToken,
          role: 'spectator',
          spectatorName: msg.playerName || 'Spectator',
        });
        await this.syncDirectory();
        if (room.gameState) {
          this.sendWs(ws, {
            type: 'STATE_SYNC',
            seatId: '__spectator__',
            view: sanitizeStateForPlayer(room.gameState, '__spectator__'),
            isSpectator: true,
            spectatorCount: this.getSpectatorCount(),
            turnDeadlineMs: room.turnDeadlineMs ?? null,
            ...(room.customCards.length > 0 ? { customCards: room.customCards } : {}),
          });
        } else {
          this.sendWs(ws, {
            type: 'LOBBY_STATE',
            format: room.format,
            roomCode: room.roomCode,
            assignedSeatId: '__spectator__',
            seats: room.seats,
            isPublic: room.isPublic,
            turnTimerSeconds: room.turnTimerSeconds ?? 0,
          });
        }
        for (const chat of room.chatMessages.slice(-30)) {
          if (chat.channel === 'all') {
            this.sendWs(ws, { type: 'CHAT_MESSAGE', entry: chat });
          }
        }
        return;
      }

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
          assignedSeatId = room.format === '2v2' ? 'a1' : isFfaFormat(room.format) ? 'p1' : 'host';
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

      const isHostSeat = assignedSeatId === 'host' || assignedSeatId === 'a1' || assignedSeatId === 'p1';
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

    if (msg.type === 'REQUEST_SEAT_SWAP' && att.seatId && room.format !== '1v1' && !room.gameState) {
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

    if (msg.type === 'TOGGLE_CPU_SEAT' && att.role === 'host' && room.format !== '1v1' && !room.gameState) {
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

    if (msg.type === 'SET_TURN_TIMER' && att.role === 'host' && !room.gameState) {
      room.turnTimerSeconds = msg.seconds === 60 || msg.seconds === 90 ? msg.seconds : 0;
      this.persistRoom();
      this.broadcastLobby();
      return;
    }

    if (msg.type === 'SET_MATCH_RULES' && att.role === 'host' && !room.gameState) {
      room.rules = normalizeMatchRules(msg.rules);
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
      const orderedIds: PlayerId[] =
        room.format === '2v2'
          ? ['a1', 'b1', 'a2', 'b2']
          : isFfaFormat(room.format)
            ? room.seats.map((s) => s.seatId)
            : ['host', 'guest'];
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
      room.recordedMatchId = null;
      room.replayFrames = [];
      room.gameState = createInitialGameState({
        matchId: `cf-${room.roomCode}-${Date.now()}`,
        format: room.format,
        rules: normalizeMatchRules(room.rules),
        skipSetup: cpuIds.length > 0,
        players,
      });
      this.captureReplayFrame();
      this.refreshTurnDeadline();
      this.persistRoom();
      await this.syncDirectory();
      this.broadcastGameState(true);
      await this.scheduleCpuAlarmIfNeeded();
      return;
    }

    if (msg.type === 'GAME_INTENT' && att.role !== 'spectator' && att.seatId && room.gameState) {
      const res = applyGameAction(room.gameState, att.seatId, msg.action);
      if (res.error) {
        this.sendWs(ws, { type: 'ACTION_ERROR', message: res.error });
        return;
      }
      room.gameState = res.state;
      this.captureReplayFrame();
      this.refreshTurnDeadline();
      this.persistRoom();
      await this.recordMatchIfFinished();
      this.broadcastGameState(false);
      await this.scheduleCpuAlarmIfNeeded();
      return;
    }

    if (msg.type === 'CHAT_MESSAGE' && att.seatId) {
      const isSpec = att.role === 'spectator';
      const seat = isSpec ? null : room.seats.find((s) => s.seatId === att.seatId);
      const verified: ChatEntry = {
        ...msg.entry,
        channel: !isSpec && room.format === '2v2' ? msg.entry.channel : 'all',
        senderId: att.seatId,
        senderName: isSpec ? `👁️ ${att.spectatorName || msg.entry.senderName}` : seat?.name ?? msg.entry.senderName,
        teamId: seat?.teamId,
      };
      room.chatMessages = [...room.chatMessages.slice(-79), verified];
      this.persistRoom();

      // Strictly route Team Chat ONLY to non-spectator sockets on the same team!
      for (const sock of this.ctx.getWebSockets()) {
        const sockAtt = sock.deserializeAttachment() as SocketAttachment | null;
        if (!sockAtt?.seatId) continue;
        if (verified.channel === 'all') {
          this.sendWs(sock, { type: 'CHAT_MESSAGE', entry: verified });
        } else if (sockAtt.role !== 'spectator') {
          const sockTeam = room.seats.find((s) => s.seatId === sockAtt.seatId)?.teamId;
          if (verified.teamId && sockTeam === verified.teamId) {
            this.sendWs(sock, { type: 'CHAT_MESSAGE', entry: verified });
          }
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
    if (att?.role === 'spectator') {
      await this.syncDirectory();
      return;
    }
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
