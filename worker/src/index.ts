import { GameFormat } from '../../src/engine/state';
import { LobbyDirectoryDO } from './lobbyDO';
import { Env, RitualRoomDO } from './roomDO';

export { LobbyDirectoryDO, RitualRoomDO };

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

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
          features: ['1v1', '2v2-hexagram', 'team-chat', 'durable-objects-ws', 'public-lobby', 'quick-match'],
        },
        { headers: CORS_HEADERS }
      );
    }

    // GET /lobby/rooms(?format=1v1|2v2) -> list currently open public rooms
    if (url.pathname === '/lobby/rooms' && request.method === 'GET') {
      const fmtParam = url.searchParams.get('format');
      const formatFilter: GameFormat | undefined =
        fmtParam === '1v1' || fmtParam === '2v2' ? fmtParam : undefined;
      const dir = env.LOBBY_DIRECTORY.getByName('global');
      const rooms = await dir.listRooms(formatFilter);
      return Response.json({ rooms }, { headers: CORS_HEADERS });
    }

    // POST /lobby/quickmatch { format: '1v1' | '2v2' } -> returns oldest open public room or matched: false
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

    // Route /room/:code -> deterministic Durable Object instance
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
} satisfies ExportedHandler<Env>;
