import { z } from 'zod';
import rawCards from './cards.json';
import { CardDefinition, DeckList } from '../types/card';

const KeywordSchema = z.object({
  id: z.enum([
    'Land',
    'Action',
    'Landbreaker',
    'Recall',
    'Dredge',
    'Call',
    'Gear',
    'Healing',
    'Scry',
    'Dissipation',
    'Blocker',
    'Swarming',
    'Slowstrike',
    'Swiftstrike',
    'Vendetta',
    'Unblockable',
    'Tribute',
    'Lifelink',
    'Soullink',
    'Unhealable',
    'Mill',
    'Destruction',
    'Transform',
    'Transformation',
    'Immortal',
  ]),
  value: z.union([z.string(), z.number()]).optional(),
});

export const CardDefinitionSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: z.enum(['spirit', 'magic', 'trap']),
  level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5)]),
  element: z.enum(['wood', 'fire', 'earth', 'metal', 'water', 'none']),
  attack: z.number().int().nonnegative().optional(),
  fortitude: z.number().int().nonnegative().optional(),
  keywords: z.array(KeywordSchema),
  effectText: z.string(),
  quote: z.string().optional(),
  quoteAuthor: z.string().optional(),
  lore: z.array(z.string()),
  art: z
    .object({
      filename: z.string(),
      dataUrl: z.string().optional(),
      focalX: z.number().optional(),
      focalY: z.number().optional(),
      zoom: z.number().optional(),
    })
    .optional(),
  isPlaytestSupplement: z.boolean().optional(),
  isCustom: z.boolean().optional(),
  hidden: z.boolean().optional(),
});

export const CardListSchema = z.array(CardDefinitionSchema);

export const BUILTIN_CARDS: CardDefinition[] = CardListSchema.parse(rawCards);
export const VISIBLE_BUILTIN_CARDS: CardDefinition[] = BUILTIN_CARDS.filter((c) => !c.hidden);

const STORAGE_CUSTOM_CARDS_KEY = 'ritual-duel-custom-cards-v1';

/**
 * Live mutable registries updated whenever the user saves/deletes custom cards
 * or receives custom cards from a WebRTC opponent.
 * `ALL_CARDS` excludes hidden cards (archived supplements & tokens) so players only see playable cards.
 * `CARD_BY_ID` includes all cards so hidden tokens & legacy decks still resolve safely.
 */
export const ALL_CARDS: CardDefinition[] = [...VISIBLE_BUILTIN_CARDS];

export const CARD_BY_ID: Record<string, CardDefinition> = Object.fromEntries(
  BUILTIN_CARDS.map((card) => [card.id, card])
);

const remotePeerCards = new Map<string, CardDefinition>();
let localCustomCards: CardDefinition[] = [];
let liveOfficialCards: CardDefinition[] | null = null;

function rebuildCardRegistry(): void {
  const baseOfficial = liveOfficialCards ?? BUILTIN_CARDS;
  const map: Record<string, CardDefinition> = {};
  for (const c of baseOfficial) map[c.id] = c;
  for (const c of localCustomCards) map[c.id] = c;
  for (const c of remotePeerCards.values()) {
    if (!map[c.id]) map[c.id] = c;
  }

  for (const key of Object.keys(CARD_BY_ID)) {
    if (!(key in map)) delete CARD_BY_ID[key];
  }
  Object.assign(CARD_BY_ID, map);

  ALL_CARDS.length = 0;
  ALL_CARDS.push(...baseOfficial.filter((c) => !c.hidden), ...localCustomCards);
}

/** Overlays live official cards synced from Jonah's Google Sheet via Cloudflare D1 */
export function applyLiveOfficialCards(cards: CardDefinition[]): number {
  const parsed = CardListSchema.safeParse(cards);
  if (!parsed.success || parsed.data.length === 0) return 0;
  liveOfficialCards = parsed.data;
  rebuildCardRegistry();
  return parsed.data.filter((c) => !c.hidden).length;
}

export function loadSavedCustomCards(): CardDefinition[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(STORAGE_CUSTOM_CARDS_KEY);
    if (!raw) return [];
    const parsed = CardListSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return [];
    localCustomCards = parsed.data.map((c) => ({ ...c, isCustom: true }));
    rebuildCardRegistry();
    return [...localCustomCards];
  } catch {
    return [];
  }
}

export function persistCustomCards(cards: CardDefinition[]): void {
  localCustomCards = cards.map((c) => ({ ...c, isCustom: true }));
  rebuildCardRegistry();
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_CUSTOM_CARDS_KEY, JSON.stringify(localCustomCards));
    }
  } catch {
    // ignore storage quota errors
  }
}

export function registerRemotePeerCards(cards: CardDefinition[]): void {
  for (const raw of cards) {
    const parsed = CardDefinitionSchema.safeParse(raw);
    if (parsed.success) {
      remotePeerCards.set(parsed.data.id, { ...parsed.data, isCustom: true });
    }
  }
  rebuildCardRegistry();
}

export function clearRemotePeerCards(): void {
  remotePeerCards.clear();
  rebuildCardRegistry();
}

export function getCustomCardsUsedInDeck(deckCards: Record<string, number>): CardDefinition[] {
  const result: CardDefinition[] = [];
  for (const [id, qty] of Object.entries(deckCards)) {
    if (qty <= 0) continue;
    const def = CARD_BY_ID[id];
    if (def?.isCustom) result.push(def);
  }
  return result;
}

// Initialize saved custom cards on module load (browser only)
loadSavedCustomCards();

export function getCard(cardId: string): CardDefinition {
  const found = CARD_BY_ID[cardId];
  if (!found) {
    throw new Error(`Unknown card ID: ${cardId}`);
  }
  return found;
}

/** Max allowed copies of a card by its level (inverse rule: Lv1=5, Lv2=4, Lv3=3, Lv4=2, Lv5=1) */
export function maxCopiesForLevel(level: number): number {
  return Math.max(1, 6 - level);
}

/** Jonah's creature max ATK / Fortitude stat guidance per level */
export const LEVEL_STAT_GUIDE: Record<1 | 2 | 3 | 4 | 5, { maxAtk: number; maxFort: number; label: string }> = {
  1: { maxAtk: 3, maxFort: 2, label: '3 ATK / 2 FORT' },
  2: { maxAtk: 6, maxFort: 4, label: '6 ATK / 4 FORT' },
  3: { maxAtk: 10, maxFort: 6, label: '10 ATK / 6 FORT' },
  4: { maxAtk: 15, maxFort: 8, label: '15 ATK / 8 FORT' },
  5: { maxAtk: 25, maxFort: 15, label: '>15 ATK / 15 FORT' },
};

export interface DeckValidationResult {
  valid: boolean;
  totalCards: number;
  errors: string[];
  warnings: string[];
}

export const MIN_DECK_SIZE = 30;

export function validateDeck(
  cards: Record<string, number>,
  options: { relaxed?: boolean } = {}
): DeckValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  let totalCards = 0;

  for (const [cardId, count] of Object.entries(cards)) {
    if (count <= 0) continue;
    const def = CARD_BY_ID[cardId];
    if (!def) {
      errors.push(`Unknown card "${cardId}" in deck.`);
      continue;
    }
    totalCards += count;
    const maxAllowed = maxCopiesForLevel(def.level);
    if (count > maxAllowed) {
      const msg = `${def.name} (Lv.${def.level}) allows at most ${maxAllowed} copies (has ${count}).`;
      if (options.relaxed) warnings.push(msg);
      else errors.push(msg);
    }
  }

  if (totalCards < MIN_DECK_SIZE) {
    const msg = `Deck has ${totalCards} cards (minimum ${MIN_DECK_SIZE} recommended).`;
    if (options.relaxed) warnings.push(msg);
    else errors.push(msg);
  }

  return {
    valid: errors.length === 0,
    totalCards,
    errors,
    warnings,
  };
}

function toBase64Url(json: string): string {
  const bytes = new TextEncoder().encode(json);
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(b64url: string): string {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 ? '='.repeat(4 - (b64.length % 4)) : '';
  const bin = atob(b64 + pad);
  const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export function encodeDeckCode(deck: Pick<DeckList, 'name' | 'cards'>): string {
  const compact = {
    n: deck.name,
    c: Object.entries(deck.cards)
      .filter(([, qty]) => qty > 0)
      .map(([id, qty]) => [id, qty]),
  };
  return 'RD1-' + toBase64Url(JSON.stringify(compact));
}

export function decodeDeckCode(code: string): { name: string; cards: Record<string, number> } | null {
  try {
    const trimmed = code.trim();
    if (!trimmed.startsWith('RD1-')) return null;
    const parsed = JSON.parse(fromBase64Url(trimmed.slice(4))) as {
      n?: string;
      c?: [string, number][];
    };
    if (!Array.isArray(parsed.c)) return null;
    const cards: Record<string, number> = {};
    for (const [id, qty] of parsed.c) {
      if (CARD_BY_ID[id] && typeof qty === 'number' && qty > 0) {
        cards[id] = Math.floor(qty);
      }
    }
    return {
      name: typeof parsed.n === 'string' && parsed.n.trim() ? parsed.n.trim() : 'Imported Grimoire',
      cards,
    };
  } catch {
    return null;
  }
}

/** Shareable single-card code (strips embedded dataUrl to keep codes compact) */
export function encodeCardCode(card: CardDefinition): string {
  const clean: CardDefinition = {
    ...card,
    art: card.art?.filename ? { ...card.art, dataUrl: undefined } : undefined,
    isCustom: true,
  };
  return 'RDC1-' + toBase64Url(JSON.stringify(clean));
}

export function decodeCardCode(code: string): CardDefinition | null {
  try {
    const trimmed = code.trim();
    if (!trimmed.startsWith('RDC1-')) return null;
    const raw = JSON.parse(fromBase64Url(trimmed.slice(5)));
    const parsed = CardDefinitionSchema.safeParse(raw);
    if (!parsed.success) return null;
    return { ...parsed.data, isCustom: true };
  } catch {
    return null;
  }
}

/** Formats a CardDefinition as a TSV row matching Jonah's "Card list RD" Google Sheet columns */
export function formatCardAsSheetTsvRow(card: CardDefinition): string {
  const kwPrefix = card.keywords
    .map((k) => `*${k.id}${k.value !== undefined ? ` ${k.value}` : ''}*`)
    .join(', ');
  const effectParts: string[] = [];
  if (kwPrefix && !card.effectText.toLowerCase().includes(card.keywords[0]?.id.toLowerCase() ?? '___')) {
    effectParts.push(kwPrefix);
  }
  if (card.effectText.trim()) effectParts.push(card.effectText.trim());
  if (card.quote?.trim()) {
    effectParts.push(`*"${card.quote.trim()}"${card.quoteAuthor ? `-${card.quoteAuthor.trim()}` : ''}*`);
  }
  const effectCell = effectParts.join(' / ');
  const familyCell = card.lore.join(', ');
  const atkCell = card.type === 'spirit' ? String(card.attack ?? 0) : '';
  const fortCell = card.type === 'spirit' ? String(card.fortitude ?? 0) : '';
  const lvCell = `LV.${card.level}`;
  const artCell = card.art?.filename
    ? [card.art.filename, card.art.focalX, card.art.focalY, card.art.zoom]
        .filter((v) => v !== undefined && v !== '')
        .join(',')
    : '';
  const elCap =
    card.element === 'none'
      ? ''
      : `${card.element[0].toUpperCase()}${card.element.slice(1)}.jpg`;

  // Columns: Copies | name | effect | family | attack | fortitude | level | card image | card image style | Nickname | card_background | element
  return ['', card.name, effectCell, familyCell, atkCell, fortCell, lvCell, artCell, '', '', '', elCap].join('\t');
}

export function expandDeckToCardIds(cards: Record<string, number>): string[] {
  const list: string[] = [];
  for (const [id, qty] of Object.entries(cards)) {
    if (!CARD_BY_ID[id]) continue;
    for (let i = 0; i < qty; i++) {
      list.push(id);
    }
  }
  return list;
}
