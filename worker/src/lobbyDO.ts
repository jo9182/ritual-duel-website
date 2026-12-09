import { DurableObject } from 'cloudflare:workers';
import { GameFormat } from '../../src/engine/state';

export interface PublicRoomSummary {
  roomCode: string;
  format: GameFormat;
  hostName: string;
  filledSeats: number;
  maxSeats: number;
  updatedAt: number;
}

const ROOM_TTL_MS = 15 * 60 * 1000;

/**
 * Lightweight SQLite Durable Object tracking currently open public Ritual Duel lobbies
 * for the Public Room Browser and Quick Match queue.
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
          updated_at INTEGER NOT NULL
        )
      `);
    });
  }

  private pruneExpired(): void {
    const cutoff = Date.now() - ROOM_TTL_MS;
    this.ctx.storage.sql.exec('DELETE FROM public_rooms WHERE updated_at < ?', cutoff);
  }

  async upsertRoom(room: PublicRoomSummary): Promise<void> {
    this.pruneExpired();
    if (room.filledSeats >= room.maxSeats || room.filledSeats <= 0) {
      this.ctx.storage.sql.exec('DELETE FROM public_rooms WHERE room_code = ?', room.roomCode);
      return;
    }
    this.ctx.storage.sql.exec(
      `INSERT OR REPLACE INTO public_rooms (room_code, format, host_name, filled_seats, max_seats, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      room.roomCode,
      room.format,
      room.hostName,
      room.filledSeats,
      room.maxSeats,
      room.updatedAt
    );
  }

  async removeRoom(roomCode: string): Promise<void> {
    this.ctx.storage.sql.exec('DELETE FROM public_rooms WHERE room_code = ?', roomCode);
  }

  async listRooms(formatFilter?: GameFormat): Promise<PublicRoomSummary[]> {
    this.pruneExpired();
    const rows = formatFilter
      ? this.ctx.storage.sql
          .exec<{
            room_code: string;
            format: string;
            host_name: string;
            filled_seats: number;
            max_seats: number;
            updated_at: number;
          }>(
            `SELECT room_code, format, host_name, filled_seats, max_seats, updated_at
             FROM public_rooms
             WHERE format = ? AND filled_seats < max_seats
             ORDER BY updated_at DESC
             LIMIT 30`,
            formatFilter
          )
          .toArray()
      : this.ctx.storage.sql
          .exec<{
            room_code: string;
            format: string;
            host_name: string;
            filled_seats: number;
            max_seats: number;
            updated_at: number;
          }>(
            `SELECT room_code, format, host_name, filled_seats, max_seats, updated_at
             FROM public_rooms
             WHERE filled_seats < max_seats
             ORDER BY updated_at DESC
             LIMIT 30`
          )
          .toArray();

    return rows.map((r) => ({
      roomCode: r.room_code,
      format: r.format === '2v2' ? '2v2' : '1v1',
      hostName: r.host_name,
      filledSeats: r.filled_seats,
      maxSeats: r.max_seats,
      updatedAt: r.updated_at,
    }));
  }

  async findQuickMatch(format: GameFormat): Promise<PublicRoomSummary | null> {
    this.pruneExpired();
    const rows = this.ctx.storage.sql
      .exec<{
        room_code: string;
        format: string;
        host_name: string;
        filled_seats: number;
        max_seats: number;
        updated_at: number;
      }>(
        `SELECT room_code, format, host_name, filled_seats, max_seats, updated_at
         FROM public_rooms
         WHERE format = ? AND filled_seats < max_seats
         ORDER BY updated_at ASC
         LIMIT 1`,
        format
      )
      .toArray();
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      roomCode: r.room_code,
      format: r.format === '2v2' ? '2v2' : '1v1',
      hostName: r.host_name,
      filledSeats: r.filled_seats,
      maxSeats: r.max_seats,
      updatedAt: r.updated_at,
    };
  }
}
