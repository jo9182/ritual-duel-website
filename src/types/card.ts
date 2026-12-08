export type Element = 'wood' | 'fire' | 'earth' | 'metal' | 'water' | 'none';
export type CoreElement = Exclude<Element, 'none'>;
export type CardType = 'spirit' | 'magic' | 'trap';

export type KeywordId =
  | 'Land'
  | 'Action'
  | 'Landbreaker'
  | 'Recall'
  | 'Dredge'
  | 'Call'
  | 'Gear'
  | 'Healing'
  | 'Scry'
  | 'Dissipation'
  | 'Blocker'
  | 'Swarming'
  | 'Slowstrike'
  | 'Swiftstrike'
  | 'Vendetta'
  | 'Unblockable'
  | 'Tribute'
  | 'Lifelink'
  | 'Soullink'
  | 'Unhealable'
  | 'Mill'
  | 'Destruction'
  | 'Transform'
  | 'Transformation'
  | 'Immortal';

export interface CardKeyword {
  id: KeywordId;
  value?: string | number;
}

export interface CardArtCrop {
  filename: string;
  /** Optional resized data URL for user-uploaded custom card art */
  dataUrl?: string;
  focalX?: number;
  focalY?: number;
  zoom?: number;
}

export interface CardDefinition {
  id: string;
  name: string;
  type: CardType;
  level: 1 | 2 | 3 | 4 | 5;
  element: Element;
  attack?: number;
  fortitude?: number;
  keywords: CardKeyword[];
  effectText: string;
  quote?: string;
  quoteAuthor?: string;
  lore: string[];
  art?: CardArtCrop;
  isPlaytestSupplement?: boolean;
  isCustom?: boolean;
  /** Hidden from player-facing deckbuilder/catalog (kept in code for legacy decks, engine tokens, or archived supplements) */
  hidden?: boolean;
}

export interface DeckList {
  id: string;
  name: string;
  description?: string;
  /** Map of cardId -> quantity */
  cards: Record<string, number>;
  updatedAt: number;
}
