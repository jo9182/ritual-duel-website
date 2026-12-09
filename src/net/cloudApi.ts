import { CardDefinition, DeckList } from '../types/card';
import { getConfiguredWorkerUrl } from './wsTransport';

export interface SharedDeckSummary {
  code: string;
  name: string;
  author: string;
  cardCount: number;
  createdAt: number;
}

export interface SharedDeckPayload {
  code: string;
  name: string;
  author: string;
  cards: Record<string, number>;
  customCards: CardDefinition[];
  createdAt: number;
}

export interface SharedCardEntry {
  id: string;
  name: string;
  author: string;
  card: CardDefinition;
  createdAt: number;
}

function apiBase(): string {
  const base = getConfiguredWorkerUrl();
  if (!base) throw new Error('Cloudflare backend URL is not configured.');
  return base;
}

export function buildDeckShareUrl(code: string): string {
  const loc = (globalThis as { location?: { origin: string; pathname: string } }).location;
  const base = loc ? `${loc.origin}${loc.pathname}` : '';
  return `${base}#deck=${encodeURIComponent(code.trim().toUpperCase())}`;
}

export function parseDeckCodeFromHash(): string | null {
  const loc = (globalThis as { location?: { hash: string } }).location;
  const hash = loc?.hash ?? '';
  const match = hash.match(/deck=([A-Za-z0-9-]+)/i);
  return match ? decodeURIComponent(match[1]).toUpperCase() : null;
}

export async function publishSharedDeck(
  deck: DeckList,
  author: string,
  customCards: CardDefinition[]
): Promise<{ code: string; shareUrl: string }> {
  const res = await fetch(`${apiBase()}/api/decks`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: deck.name,
      author: author || 'Wandering Hermit',
      cards: deck.cards,
      customCards,
    }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to share deck (${res.status})`);
  }
  const data = (await res.json()) as { code: string };
  return { code: data.code, shareUrl: buildDeckShareUrl(data.code) };
}

export async function fetchSharedDeck(code: string): Promise<SharedDeckPayload> {
  const clean = encodeURIComponent(code.trim().toUpperCase());
  const res = await fetch(`${apiBase()}/api/decks/${clean}`);
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Deck "${code}" not found.`);
  }
  return (await res.json()) as SharedDeckPayload;
}

export async function listSharedDecks(): Promise<SharedDeckSummary[]> {
  const res = await fetch(`${apiBase()}/api/decks`);
  if (!res.ok) return [];
  const data = (await res.json()) as { decks?: SharedDeckSummary[] };
  return Array.isArray(data.decks) ? data.decks : [];
}

export async function publishSharedCard(
  card: CardDefinition,
  author: string
): Promise<{ id: string }> {
  const res = await fetch(`${apiBase()}/api/cards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      author: author || 'Wandering Hermit',
      card,
    }),
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Failed to publish card (${res.status})`);
  }
  return (await res.json()) as { id: string };
}

export async function listSharedCards(): Promise<SharedCardEntry[]> {
  const res = await fetch(`${apiBase()}/api/cards`);
  if (!res.ok) return [];
  const data = (await res.json()) as { cards?: SharedCardEntry[] };
  return Array.isArray(data.cards) ? data.cards : [];
}

export async function fetchLiveOfficialCards(): Promise<{
  cards: CardDefinition[] | null;
  syncedAt: number | null;
}> {
  const base = getConfiguredWorkerUrl();
  if (!base) return { cards: null, syncedAt: null };
  const res = await fetch(`${base}/api/official-cards`);
  if (!res.ok) return { cards: null, syncedAt: null };
  const data = (await res.json()) as { cards?: CardDefinition[] | null; syncedAt?: number | null };
  return {
    cards: Array.isArray(data.cards) ? data.cards : null,
    syncedAt: typeof data.syncedAt === 'number' ? data.syncedAt : null,
  };
}

export async function triggerOfficialSheetSync(): Promise<{
  ok: boolean;
  cardCount: number;
  totalParsed: number;
  addedIds: string[];
  updatedIds: string[];
  syncedAt: number;
  cards: CardDefinition[];
}> {
  const res = await fetch(`${apiBase()}/api/official-cards/sync`, { method: 'POST' });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Sheet sync failed (${res.status})`);
  }
  return (await res.json()) as {
    ok: boolean;
    cardCount: number;
    totalParsed: number;
    addedIds: string[];
    updatedIds: string[];
    syncedAt: number;
    cards: CardDefinition[];
  };
}
