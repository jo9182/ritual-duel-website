import { DurableObject } from 'cloudflare:workers';
import { GameFormat, MatchRules, normalizeMatchRules } from '../../src/engine/state';

export interface PublicRoomSummary {
  roomCode: string;
  format: GameFormat;
  hostName: string;
  filledSeats: number;
  maxSeats: number;
  inMatch: boolean;
  spectatorCount: number;
  rules?: MatchRules;
  updatedAt: number;
}

const ROOM_TTL_MS = 20 * 60 * 1000;

function parseFormat(raw: string): GameFormat {
  if (raw === '2v2' || raw === 'ffa3' || raw === 'ffa4') return raw;
  return '1v1';
}

/**
 * Lightweight SQLite Durable Object tracking open public Ritual Duel lobbies
 * and live public matches (for Quick Match and Live Spectating).
 */
export class LobbyDirectoryDO extends DurableObject<Record<string, unknown>> {
  constructor(ctx: DurableObjectState, env: Record<string, unknown>) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS public_rooms (
          room_code TEXT PRIMARY KEY,
          format TEXT NOT NULL,
          host_name TEXT NOT NULL,
          filled_seats INTEGER NOT NULL,
          max_seats INTEGER NOT NULL,
          in_match INTEGER NOT NULL DEFAULT 0,
          spectator_count INTEGER NOT NULL DEFAULT 0,
          updated_at INTEGER NOT NULL
        )
      `);
      // Safe idempotent upgrades for existing instances created before v3
      try {
        this.ctx.storage.sql.exec('ALTER TABLE public_rooms ADD COLUMN in_match INTEGER NOT NULL DEFAULT 0');
      } catch {
        // column already exists
      }
      try {
        this.ctx.storage.sql.exec('ALTER TABLE public_rooms ADD COLUMN spectator_count INTEGER NOT NULL DEFAULT 0');
      } catch {
        // column already exists
      }
      try {
        this.ctx.storage.sql.exec('ALTER TABLE public_rooms ADD COLUMN rules_json TEXT');
      } catch {
        // column already exists
      }
    });
  }

  private pruneExpired(): void {
    const cutoff = Date.now() - ROOM_TTL_MS;
    this.ctx.storage.sql.exec('DELETE FROM public_rooms WHERE updated_at < ?', cutoff);
  }

  async upsertRoom(room: PublicRoomSummary): Promise<void> {
    this.pruneExpired();
    if (room.filledSeats <= 0) {
      this.ctx.storage.sql.exec('DELETE FROM public_rooms WHERE room_code = ?', room.roomCode);
      return;
    }
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO public_rooms
       (room_code, format, host_name, filled_seats, max_seats, in_match, spectator_count, rules_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      room.roomCode,
      room.format,
      room.hostName,
      room.filledSeats,
      room.maxSeats,
      room.inMatch ? 1 : 0,
      room.spectatorCount ?? 0,
      room.rules ? JSON.stringify(normalizeMatchRules(room.rules)) : null,
      room.updatedAt
    );
  }

  async removeRoom(roomCode: string): Promise<void> {
    this.ctx.storage.sql.exec('DELETE FROM public_rooms WHERE room_code = ?', roomCode);
  }

  async listRooms(formatFilter?: GameFormat): Promise<PublicRoomSummary[]> {
    this.pruneExpired();
    type Row = {
      room_code: string;
      format: string;
      host_name: string;
      filled_seats: number;
      max_seats: number;
      in_match: number;
      spectator_count: number;
      rules_json: string | null;
      updated_at: number;
    };
    const rows = formatFilter
      ? this.ctx.storage.sql
          .exec<Row>(
            `SELECT room_code, format, host_name, filled_seats, max_seats, in_match, spectator_count, rules_json, updated_at
             FROM public_rooms
             WHERE format = ? AND (in_match = 1 OR filled_seats < max_seats)
             ORDER BY in_match ASC, updated_at DESC
             LIMIT 30`,
            formatFilter
          )
          .toArray()
      : this.ctx.storage.sql
          .exec<Row>(
            `SELECT room_code, format, host_name, filled_seats, max_seats, in_match, spectator_count, rules_json, updated_at
             FROM public_rooms
             WHERE (in_match = 1 OR filled_seats < max_seats)
             ORDER BY in_match ASC, updated_at DESC
             LIMIT 30`
          )
          .toArray();

    return rows.map((r) => ({
      roomCode: r.room_code,
      format: parseFormat(r.format),
      hostName: r.host_name,
      filledSeats: r.filled_seats,
      maxSeats: r.max_seats,
      inMatch: r.in_match === 1,
      spectatorCount: r.spectator_count ?? 0,
      rules: r.rules_json ? normalizeMatchRules(JSON.parse(r.rules_json) as Partial<MatchRules>) : undefined,
      updatedAt: r.updated_at,
    }));
  }

  async findQuickMatch(format: GameFormat): Promise<PublicRoomSummary | null> {
    this.pruneExpired();
    type Row = {
      room_code: string;
      format: string;
      host_name: string;
      filled_seats: number;
      max_seats: number;
      in_match: number;
      spectator_count: number;
      updated_at: number;
    };
    const rows = this.ctx.storage.sql
      .exec<Row>(
        `SELECT room_code, format, host_name, filled_seats, max_seats, in_match, spectator_count, updated_at
         FROM public_rooms
         WHERE format = ? AND in_match = 0 AND filled_seats < max_seats
         ORDER BY updated_at ASC
         LIMIT 1`,
        format
      )
      .toArray();
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      roomCode: r.room_code,
      format: parseFormat(r.format),
      hostName: r.host_name,
      filledSeats: r.filled_seats,
      maxSeats: r.max_seats,
      inMatch: false,
      spectatorCount: r.spectator_count ?? 0,
      updatedAt: r.updated_at,
    };
  }
}
