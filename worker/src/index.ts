import { CardDefinitionSchema } from '../../src/data/cardLoader';
import { GameFormat } from '../../src/engine/state';
import { LobbyDirectoryDO } from './lobbyDO';
import { Env, RitualRoomDO } from './roomDO';
import { syncCardsFromGoogleSheet } from './sheetSync';

export { LobbyDirectoryDO, RitualRoomDO };

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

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
    if (url.pathname === '/api/matches' && request.method === 'GET') {
      const { results } = await env.DB.prepare(
        `SELECT id, room_code, format, winner_label, win_reason, players_json, turn_count, log_json, finished_at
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
      }>();

      const matches = (results ?? []).map((r) => ({
        id: r.id,
        roomCode: r.room_code,
        format: r.format === '2v2' ? '2v2' : '1v1',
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
      return Response.json(
        {
          cards: JSON.parse(row.cards_json),
          syncedAt: row.synced_at,
          cardCount: row.card_count,
        },
        { headers: CORS_HEADERS }
      );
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
        fmtParam === '1v1' || fmtParam === '2v2' ? fmtParam : undefined;
      const dir = env.LOBBY_DIRECTORY.getByName('global');
      const rooms = await dir.listRooms(formatFilter);
      return Response.json({ rooms }, { headers: CORS_HEADERS });
    }

    if (url.pathname === '/lobby/quickmatch' && request.method === 'POST') {
      let format: GameFormat = '1v1';
      try {
        const body = (await request.json()) as { format?: string };
        if (body.format === '2v2') format = '2v2';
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
