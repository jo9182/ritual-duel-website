import { CardDefinitionSchema } from '../../src/data/cardLoader';
import { GameFormat } from '../../src/engine/state';
import { LobbyDirectoryDO } from './lobbyDO';
import { Env, RitualRoomDO } from './roomDO';
import { syncCardsFromGoogleSheet } from './sheetSync';

export { LobbyDirectoryDO, RitualRoomDO };

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Creator-Passcode, X-Card-Id',
};

const ART_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};
const ART_MAX_BYTES = 5 * 1024 * 1024;
/** D1 rows max out near 2 MB, so the fallback store is smaller than R2. */
const ART_D1_MAX_BYTES = 1_500_000;

/** Constant-time string comparison (no early exit on first mismatch). */
function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

function isCreator(request: Request, env: Env): boolean {
  const secret = env.CREATOR_PASSCODE;
  if (!secret) return false;
  return timingSafeEqualStr(request.headers.get('X-Creator-Passcode') ?? '', secret);
}

function unauthorized(): Response {
  return Response.json({ error: 'Invalid creator passcode.' }, { status: 401, headers: CORS_HEADERS });
}

interface OverrideRow {
  id: string;
  card_json: string;
  art_url: string | null;
}

/** Layers creator overrides on top of the synced sheet cards. */
function mergeOverrides(base: Record<string, unknown>[], rows: OverrideRow[]): Record<string, unknown>[] {
  const out = [...base];
  for (const row of rows) {
    let card: Record<string, unknown> | null = null;
    try {
      const parsed = JSON.parse(row.card_json) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && typeof parsed.id === 'string') card = parsed;
    } catch {
      // art-only override
    }
    const idx = out.findIndex((c) => c.id === row.id);
    let merged: Record<string, unknown> | null = card ?? (idx >= 0 ? { ...out[idx] } : null);
    if (!merged) continue;
    if (row.art_url) {
      const prevArt = (merged.art ?? {}) as Record<string, unknown>;
      merged = {
        ...merged,
        art: {
          focalX: prevArt.focalX,
          focalY: prevArt.focalY,
          zoom: prevArt.zoom,
          filename: typeof prevArt.filename === 'string' && prevArt.filename ? prevArt.filename : 'creator-art',
          dataUrl: row.art_url,
        },
      };
    }
    if (idx >= 0) out[idx] = merged;
    else out.push(merged);
  }
  return out;
}

const DECK_WORDS = ['JINN', 'BEAST', 'PYRE', 'MOSS', 'ABYSS', 'RUNE', 'HEX', 'SEAL', 'INK', 'FANG'];

function generateDeckCode(): string {
  const w = DECK_WORDS[Math.floor(Math.random() * DECK_WORDS.length)];
  const n = Math.floor(1000 + Math.random() * 9000);
  return `${w}-${n}`;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    if (url.pathname === '/' || url.pathname === '/health') {
      return Response.json(
        {
          ok: true,
          service: 'ritual-duel-server',
          features: [
            '1v1',
            '2v2-hexagram',
            'team-chat',
            'durable-objects-ws',
            'public-lobby',
            'quick-match',
            'd1-decks-cards',
            'official-sheet-sync',
            'spectator-mode',
            'match-history',
            'turn-timer',
          ],
        },
        { headers: CORS_HEADERS }
      );
    }

    // ---- MATCH HISTORY & HALL OF RECORDS LEADERBOARD (D1) ----
    const replayMatch = url.pathname.match(/^\/api\/matches\/([^/]+)\/replay$/);
    if (replayMatch && request.method === 'GET') {
      const matchId = decodeURIComponent(replayMatch[1]);
      const row = await env.DB.prepare(
        `SELECT id, room_code, format, winner_label, replay_json
         FROM match_history
         WHERE id = ?`
      )
        .bind(matchId)
        .first<{
          id: string;
          room_code: string;
          format: string;
          winner_label: string;
          replay_json: string | null;
        }>();
      if (!row || !row.replay_json) {
        return Response.json(
          { error: 'Replay not available for this match.' },
          { status: 404, headers: CORS_HEADERS }
        );
      }
      return Response.json(
        {
          id: row.id,
          roomCode: row.room_code,
          format: row.format,
          winnerLabel: row.winner_label,
          frames: JSON.parse(row.replay_json),
        },
        { headers: CORS_HEADERS }
      );
    }

    if (url.pathname === '/api/matches' && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        `SELECT id, room_code, format, winner_label, win_reason, players_json, turn_count, log_json, finished_at,
                CASE WHEN replay_json IS NOT NULL THEN 1 ELSE 0 END AS has_replay
         FROM match_history
         ORDER BY finished_at DESC
         LIMIT 30`
      ).all<{
        id: string;
        room_code: string;
        format: string;
        winner_label: string;
        win_reason: string;
        players_json: string;
        turn_count: number;
        log_json: string;
        finished_at: number;
        has_replay: number;
      }>();

      const matches = (results ?? []).map((r) => ({
        id: r.id,
        roomCode: r.room_code,
        format: (r.format === '2v2' || r.format === 'ffa3' || r.format === 'ffa4' ? r.format : '1v1') as GameFormat,
        winnerLabel: r.winner_label,
        winReason: r.win_reason,
        players: JSON.parse(r.players_json || '[]') as {
          name: string;
          teamId: string | null;
          isWinner: boolean;
          isCpu: boolean;
          finalFortitude: number;
        }[],
        turnCount: r.turn_count,
        log: JSON.parse(r.log_json || '[]') as { id: string; turn: number; text: string; kind: string }[],
        finishedAt: r.finished_at,
        hasReplay: r.has_replay === 1,
      }));

      // Aggregate leaderboard across recent human players
      const stats = new Map<string, { name: string; wins: number; games: number }>();
      for (const m of matches) {
        for (const p of m.players) {
          if (p.isCpu) continue;
          const key = p.name.trim().toLowerCase();
          const cur = stats.get(key) ?? { name: p.name, wins: 0, games: 0 };
          cur.games += 1;
          if (p.isWinner) cur.wins += 1;
          stats.set(key, cur);
        }
      }
      const leaderboard = Array.from(stats.values())
        .sort((a, b) => b.wins - a.wins || b.games - a.games)
        .slice(0, 15);

      return Response.json({ matches, leaderboard }, { headers: CORS_HEADERS });
    }

    // ---- CARD ANALYTICS & BALANCE DASHBOARD (D1) ----
    if (url.pathname === '/api/analytics' && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        `SELECT format, players_json, turn_count
         FROM match_history
         ORDER BY finished_at DESC
         LIMIT 120`
      ).all<{
        format: string;
        players_json: string;
        turn_count: number;
      }>();

      const rows = results ?? [];
      const totalMatches = rows.length;
      const totalTurns = rows.reduce((s, r) => s + (r.turn_count || 0), 0);
      const avgTurns = totalMatches > 0 ? Number((totalTurns / totalMatches).toFixed(1)) : 0;
      const formatCounts: Record<string, number> = {};
      const cardMap = new Map<string, { cardId: string; appearances: number; wins: number }>();

      for (const r of rows) {
        const fmt = r.format || '1v1';
        formatCounts[fmt] = (formatCounts[fmt] ?? 0) + 1;
        let players: { isWinner?: boolean; deckCardIds?: string[] }[] = [];
        try {
          players = JSON.parse(r.players_json || '[]');
        } catch {
          players = [];
        }
        for (const p of players) {
          if (!Array.isArray(p.deckCardIds)) continue;
          for (const cid of p.deckCardIds) {
            const entry = cardMap.get(cid) ?? { cardId: cid, appearances: 0, wins: 0 };
            entry.appearances += 1;
            if (p.isWinner) entry.wins += 1;
            cardMap.set(cid, entry);
          }
        }
      }

      const cardStats = Array.from(cardMap.values())
        .map((c) => ({
          ...c,
          winRate: c.appearances > 0 ? Math.round((c.wins / c.appearances) * 100) : 0,
        }))
        .sort((a, b) => b.appearances - a.appearances || b.winRate - a.winRate);

      return Response.json(
        { totalMatches, avgTurns, formatCounts, cardStats },
        { headers: CORS_HEADERS }
      );
    }

    // ---- LIVE OFFICIAL CARD LIST (GOOGLE SHEET -> D1 SYNC) ----
    if (url.pathname === '/api/official-cards' && request.method === 'GET') {
      const row = await env.DB.prepare(
        `SELECT cards_json, card_count, synced_at FROM official_card_sync WHERE id = 'latest'`
      ).first<{ cards_json: string; card_count: number; synced_at: number }>();
      if (!row) {
        return Response.json(
          { cards: null, syncedAt: null, cardCount: 0 },
          { headers: CORS_HEADERS }
        );
      }
      let overrides: OverrideRow[] = [];
      try {
        const res = await env.DB.prepare(
          `SELECT id, card_json, art_url FROM creator_card_overrides`
        ).all<OverrideRow>();
        overrides = res.results ?? [];
      } catch {
        // Migration 0004 not applied yet: serve the plain sheet list
      }
      const cards = mergeOverrides(JSON.parse(row.cards_json) as Record<string, unknown>[], overrides);
      return Response.json(
        {
          cards,
          syncedAt: row.synced_at,
          cardCount: cards.length,
          overrideCount: overrides.length,
        },
        { headers: CORS_HEADERS }
      );
    }

    // ---- CREATOR MODE (passcode protected) ----
    if (url.pathname === '/api/creator/verify' && request.method === 'POST') {
      if (!isCreator(request, env)) return unauthorized();
      return Response.json({ ok: true, r2: Boolean(env.ART_BUCKET) }, { headers: CORS_HEADERS });
    }

    if (url.pathname === '/api/creator/cards' && request.method === 'POST') {
      if (!isCreator(request, env)) return unauthorized();
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return Response.json({ error: 'Invalid JSON payload.' }, { status: 400, headers: CORS_HEADERS });
      }
      const rawList: unknown[] = Array.isArray(body)
        ? body
        : Array.isArray((body as { cards?: unknown[] })?.cards)
          ? (body as { cards: unknown[] }).cards
          : [(body as { card?: unknown })?.card ?? body];
      if (rawList.length === 0 || rawList.length > 100) {
        return Response.json({ error: 'Send between 1 and 100 cards.' }, { status: 400, headers: CORS_HEADERS });
      }
      const now = Date.now();
      const stmts: D1PreparedStatement[] = [];
      const savedIds: string[] = [];
      for (const raw of rawList) {
        const entry = raw as { id?: unknown; artUrl?: unknown; name?: unknown };
        // Art-only entry: { id, artUrl } for an existing official card
        if (entry && typeof entry.id === 'string' && typeof entry.artUrl === 'string' && entry.name === undefined) {
          if (!/^https:\/\//.test(entry.artUrl)) {
            return Response.json({ error: 'artUrl must be https.' }, { status: 400, headers: CORS_HEADERS });
          }
          stmts.push(
            env.DB.prepare(
              `INSERT INTO creator_card_overrides (id, card_json, art_url, updated_at)
               VALUES (?1, '{}', ?2, ?3)
               ON CONFLICT(id) DO UPDATE SET art_url = ?2, updated_at = ?3`
            ).bind(entry.id, entry.artUrl, now)
          );
          savedIds.push(entry.id);
          continue;
        }
        const parsed = CardDefinitionSchema.safeParse(raw);
        if (!parsed.success) {
          return Response.json({ error: 'Invalid card definition.' }, { status: 400, headers: CORS_HEADERS });
        }
        const card = { ...parsed.data, isCustom: undefined };
        const artUrl = card.art?.dataUrl && /^https:\/\//.test(card.art.dataUrl) ? card.art.dataUrl : null;
        if (card.art?.dataUrl && !artUrl) {
          // Never store big base64 art in D1; require an uploaded URL
          card.art = { ...card.art, dataUrl: undefined };
        }
        const json = JSON.stringify(card);
        if (json.length > 100_000) {
          return Response.json({ error: 'Card is too large.' }, { status: 413, headers: CORS_HEADERS });
        }
        stmts.push(
          env.DB.prepare(
            `INSERT OR REPLACE INTO creator_card_overrides (id, card_json, art_url, updated_at)
             VALUES (?, ?, ?, ?)`
          ).bind(card.id, json, artUrl, now)
        );
        savedIds.push(card.id);
      }
      await env.DB.batch(stmts);
      return Response.json({ ok: true, savedIds, updatedAt: now }, { headers: CORS_HEADERS });
    }

    const creatorCardMatch = url.pathname.match(/^\/api\/creator\/cards\/([^/]+)$/);
    if (creatorCardMatch && request.method === 'DELETE') {
      if (!isCreator(request, env)) return unauthorized();
      const id = decodeURIComponent(creatorCardMatch[1]);
      await env.DB.prepare(`DELETE FROM creator_card_overrides WHERE id = ?`).bind(id).run();
      return Response.json({ ok: true, id }, { headers: CORS_HEADERS });
    }

    if (url.pathname === '/api/creator/art' && request.method === 'POST') {
      if (!isCreator(request, env)) return unauthorized();
      let bytes: ArrayBuffer;
      let contentType = (request.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
      let cardId = request.headers.get('X-Card-Id') ?? url.searchParams.get('cardId') ?? '';
      if (contentType === 'multipart/form-data') {
        const form = await request.formData();
        const file = form.get('file') ?? form.get('image');
        if (!file || typeof file === 'string') {
          return Response.json({ error: 'Missing image file.' }, { status: 400, headers: CORS_HEADERS });
        }
        const f = file as File;
        contentType = f.type.toLowerCase();
        bytes = await f.arrayBuffer();
        const idField = form.get('cardId');
        if (typeof idField === 'string' && idField) cardId = idField;
      } else {
        bytes = await request.arrayBuffer();
      }
      const ext = ART_TYPES[contentType];
      if (!ext) {
        return Response.json(
          { error: 'Only PNG, JPEG, or WebP images are allowed.' },
          { status: 415, headers: CORS_HEADERS }
        );
      }
      if (bytes.byteLength === 0 || bytes.byteLength > ART_MAX_BYTES) {
        return Response.json({ error: 'Image must be between 1 byte and 5 MB.' }, { status: 413, headers: CORS_HEADERS });
      }
      const safeId = cardId.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'card';
      const key = `cards/${safeId}-${Date.now()}.${ext}`;
      if (env.ART_BUCKET) {
        await env.ART_BUCKET.put(key, bytes, { httpMetadata: { contentType } });
      } else {
        if (bytes.byteLength > ART_D1_MAX_BYTES) {
          return Response.json(
            { error: 'Image too large for D1 fallback storage (max 1.5 MB until R2 is enabled).' },
            { status: 413, headers: CORS_HEADERS }
          );
        }
        await env.DB.prepare(
          `INSERT OR REPLACE INTO creator_art (key, content_type, data, created_at) VALUES (?, ?, ?, ?)`
        )
          .bind(key, contentType, bytes, Date.now())
          .run();
      }
      return Response.json(
        { key, url: `${url.origin}/api/art/${key}`, storage: env.ART_BUCKET ? 'r2' : 'd1' },
        { status: 201, headers: CORS_HEADERS }
      );
    }

    if (url.pathname.startsWith('/api/art/') && request.method === 'GET') {
      const key = decodeURIComponent(url.pathname.slice('/api/art/'.length));
      if (!key || key.includes('..')) {
        return new Response('Not Found', { status: 404, headers: CORS_HEADERS });
      }
      const artHeaders = (type: string): Record<string, string> => ({
        ...CORS_HEADERS,
        'Content-Type': type,
        'Cache-Control': 'public, max-age=31536000, immutable',
      });
      if (env.ART_BUCKET) {
        const obj = await env.ART_BUCKET.get(key);
        if (obj) {
          return new Response(obj.body, {
            headers: { ...artHeaders(obj.httpMetadata?.contentType ?? 'application/octet-stream'), ETag: obj.httpEtag },
          });
        }
      }
      const row = await env.DB.prepare(`SELECT content_type, data FROM creator_art WHERE key = ?`)
        .bind(key)
        .first<{ content_type: string; data: ArrayBuffer | number[] }>();
      if (!row) return new Response('Not Found', { status: 404, headers: CORS_HEADERS });
      const data = Array.isArray(row.data) ? new Uint8Array(row.data) : row.data;
      return new Response(data, { headers: artHeaders(row.content_type) });
    }

    if (url.pathname === '/api/official-cards/sync' && request.method === 'POST') {
      try {
        const result = await syncCardsFromGoogleSheet();
        const now = Date.now();
        await env.DB.prepare(
          `INSERT OR REPLACE INTO official_card_sync (id, cards_json, card_count, synced_at)
           VALUES ('latest', ?, ?, ?)`
        )
          .bind(JSON.stringify(result.cards), result.cards.length, now)
          .run();
        return Response.json(
          {
            ok: true,
            cardCount: result.cards.length,
            totalParsed: result.totalParsed,
            addedIds: result.addedIds,
            updatedIds: result.updatedIds,
            syncedAt: now,
            cards: result.cards,
          },
          { headers: CORS_HEADERS }
        );
      } catch (err) {
        return Response.json(
          { error: err instanceof Error ? err.message : 'Sheet sync failed.' },
          { status: 502, headers: CORS_HEADERS }
        );
      }
    }

    // ---- D1 SHARED DECKS API ----
    if (url.pathname === '/api/decks' && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        `SELECT code, name, author, card_count, created_at
         FROM shared_decks
         ORDER BY created_at DESC
         LIMIT 25`
      ).all<{
        code: string;
        name: string;
        author: string;
        card_count: number;
        created_at: number;
      }>();
      return Response.json(
        {
          decks: (results ?? []).map((r) => ({
            code: r.code,
            name: r.name,
            author: r.author,
            cardCount: r.card_count,
            createdAt: r.created_at,
          })),
        },
        { headers: CORS_HEADERS }
      );
    }

    if (url.pathname === '/api/decks' && request.method === 'POST') {
      let body: {
        name?: string;
        author?: string;
        cards?: Record<string, number>;
        customCards?: unknown[];
      };
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return Response.json({ error: 'Invalid JSON payload.' }, { status: 400, headers: CORS_HEADERS });
      }

      const name = String(body.name ?? '').trim().slice(0, 60);
      const author = String(body.author ?? 'Wandering Hermit').trim().slice(0, 40) || 'Wandering Hermit';
      if (!name || !body.cards || typeof body.cards !== 'object') {
        return Response.json({ error: 'Deck name and cards are required.' }, { status: 400, headers: CORS_HEADERS });
      }

      const cleanCards: Record<string, number> = {};
      let totalCount = 0;
      for (const [cid, qty] of Object.entries(body.cards)) {
        const n = Math.floor(Number(qty));
        if (cid && Number.isFinite(n) && n > 0 && n <= 20) {
          cleanCards[cid] = n;
          totalCount += n;
        }
      }
      if (totalCount === 0 || totalCount > 120) {
        return Response.json(
          { error: 'Deck must contain between 1 and 120 cards.' },
          { status: 400, headers: CORS_HEADERS }
        );
      }

      const validatedCustom: unknown[] = [];
      if (Array.isArray(body.customCards)) {
        for (const raw of body.customCards.slice(0, 30)) {
          const parsed = CardDefinitionSchema.safeParse(raw);
          if (parsed.success) validatedCustom.push({ ...parsed.data, isCustom: true });
        }
      }

      const customJson = JSON.stringify(validatedCustom);
      if (customJson.length > 900_000) {
        return Response.json(
          { error: 'Bundled custom card art is too large (max ~900 KB).' },
          { status: 413, headers: CORS_HEADERS }
        );
      }

      const code = generateDeckCode();
      const now = Date.now();
      await env.DB.prepare(
        `INSERT INTO shared_decks (code, name, author, cards_json, custom_cards_json, card_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(code, name, author, JSON.stringify(cleanCards), customJson, totalCount, now)
        .run();

      return Response.json({ code, createdAt: now }, { status: 201, headers: CORS_HEADERS });
    }

    const deckMatch = url.pathname.match(/^\/api\/decks\/([A-Za-z0-9-]+)$/);
    if (deckMatch && request.method === 'GET') {
      const code = deckMatch[1].toUpperCase();
      const row = await env.DB.prepare(
        `SELECT code, name, author, cards_json, custom_cards_json, created_at
         FROM shared_decks
         WHERE code = ?`
      )
        .bind(code)
        .first<{
          code: string;
          name: string;
          author: string;
          cards_json: string;
          custom_cards_json: string;
          created_at: number;
        }>();
      if (!row) {
        return Response.json({ error: `Deck "${code}" not found.` }, { status: 404, headers: CORS_HEADERS });
      }
      return Response.json(
        {
          code: row.code,
          name: row.name,
          author: row.author,
          cards: JSON.parse(row.cards_json),
          customCards: JSON.parse(row.custom_cards_json || '[]'),
          createdAt: row.created_at,
        },
        { headers: CORS_HEADERS }
      );
    }

    // ---- D1 SHARED CARD FORGE LIBRARY API ----
    if (url.pathname === '/api/cards' && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        `SELECT id, name, author, card_json, created_at
         FROM shared_cards
         ORDER BY created_at DESC
         LIMIT 40`
      ).all<{
        id: string;
        name: string;
        author: string;
        card_json: string;
        created_at: number;
      }>();
      return Response.json(
        {
          cards: (results ?? []).map((r) => ({
            id: r.id,
            name: r.name,
            author: r.author,
            card: JSON.parse(r.card_json),
            createdAt: r.created_at,
          })),
        },
        { headers: CORS_HEADERS }
      );
    }

    if (url.pathname === '/api/cards' && request.method === 'POST') {
      let body: { author?: string; card?: unknown };
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return Response.json({ error: 'Invalid JSON payload.' }, { status: 400, headers: CORS_HEADERS });
      }
      const parsed = CardDefinitionSchema.safeParse(body.card);
      if (!parsed.success) {
        return Response.json(
          { error: 'Invalid card definition.' },
          { status: 400, headers: CORS_HEADERS }
        );
      }
      const card = { ...parsed.data, isCustom: true };
      const cardJson = JSON.stringify(card);
      if (cardJson.length > 350_000) {
        return Response.json(
          { error: 'Card image is too large (max ~350 KB).' },
          { status: 413, headers: CORS_HEADERS }
        );
      }
      const author = String(body.author ?? 'Wandering Hermit').trim().slice(0, 40) || 'Wandering Hermit';
      const now = Date.now();
      await env.DB.prepare(
        `INSERT OR REPLACE INTO shared_cards (id, name, author, card_json, created_at)
         VALUES (?, ?, ?, ?, ?)`
      )
        .bind(card.id, card.name, author, cardJson, now)
        .run();

      return Response.json({ id: card.id, createdAt: now }, { status: 201, headers: CORS_HEADERS });
    }

    // ---- PUBLIC LOBBY & QUICK MATCH ----
    if (url.pathname === '/lobby/rooms' && request.method === 'GET') {
      const fmtParam = url.searchParams.get('format');
      const formatFilter: GameFormat | undefined =
        fmtParam === '1v1' || fmtParam === '2v2' || fmtParam === 'ffa3' || fmtParam === 'ffa4'
          ? fmtParam
          : undefined;
      const dir = env.LOBBY_DIRECTORY.getByName('global');
      const rooms = await dir.listRooms(formatFilter);
      return Response.json({ rooms }, { headers: CORS_HEADERS });
    }

    if (url.pathname === '/lobby/quickmatch' && request.method === 'POST') {
      let format: GameFormat = '1v1';
      try {
        const body = (await request.json()) as { format?: string };
        if (body.format === '2v2' || body.format === 'ffa3' || body.format === 'ffa4') {
          format = body.format;
        }
      } catch {
        // default 1v1
      }
      const dir = env.LOBBY_DIRECTORY.getByName('global');
      const match = await dir.findQuickMatch(format);
      return Response.json(
        match ? { matched: true, roomCode: match.roomCode, room: match } : { matched: false },
        { headers: CORS_HEADERS }
      );
    }

    // ---- AUTHORITATIVE DURABLE OBJECT ROOMS ----
    const roomMatch = url.pathname.match(/^\/room\/([A-Za-z0-9-]+)$/);
    if (roomMatch) {
      const roomCode = roomMatch[1].toUpperCase();
      const stub = env.RITUAL_ROOMS.getByName(roomCode);
      const forwardUrl = new URL(request.url);
      forwardUrl.searchParams.set('code', roomCode);
      return stub.fetch(new Request(forwardUrl.toString(), request));
    }

    return new Response('Not Found', { status: 404, headers: CORS_HEADERS });
  },

  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    try {
      const result = await syncCardsFromGoogleSheet();
      await env.DB.prepare(
        `INSERT OR REPLACE INTO official_card_sync (id, cards_json, card_count, synced_at)
         VALUES ('latest', ?, ?, ?)`
      )
        .bind(JSON.stringify(result.cards), result.cards.length, Date.now())
        .run();
    } catch {
      // Non-fatal; next scheduled run will retry
    }
  },
} satisfies ExportedHandler<Env>;
