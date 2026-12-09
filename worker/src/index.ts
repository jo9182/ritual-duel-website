import { Env, RitualRoomDO } from './roomDO';

export { RitualRoomDO };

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
          features: ['1v1', '2v2-hexagram', 'team-chat', 'durable-objects-ws'],
        },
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
