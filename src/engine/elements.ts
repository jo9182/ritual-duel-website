import { CardDefinition, CoreElement, Element } from '../types/card';

export const CORE_ELEMENTS: CoreElement[] = ['wood', 'fire', 'earth', 'metal', 'water'];

/**
 * Regenerative (Creative) Cycle — outer pentagon clockwise:
 * Wood -> Fire -> Earth -> Metal -> Water -> Wood
 */
export const REGEN_NEXT: Record<CoreElement, CoreElement> = {
  wood: 'fire',
  fire: 'earth',
  earth: 'metal',
  metal: 'water',
  water: 'wood',
};

/**
 * Degenerative (Controlling) Cycle — inner pentagram star:
 * Wood -> Earth -> Water -> Fire -> Metal -> Wood
 */
export const DEGEN_NEXT: Record<CoreElement, CoreElement> = {
  wood: 'earth',
  earth: 'water',
  water: 'fire',
  fire: 'metal',
  metal: 'wood',
};

export const ELEMENT_META: Record<
  Element,
  { label: string; color: string; bgTint: string; verbRegen: string; verbDegen: string }
> = {
  wood: {
    label: 'Wood',
    color: '#245934',
    bgTint: 'rgba(36, 89, 52, 0.12)',
    verbRegen: 'feeds Fire',
    verbDegen: 'breaks Earth',
  },
  fire: {
    label: 'Fire',
    color: '#a8281c',
    bgTint: 'rgba(168, 40, 28, 0.12)',
    verbRegen: 'builds Earth',
    verbDegen: 'melts Metal',
  },
  earth: {
    label: 'Earth',
    color: '#9a6b21',
    bgTint: 'rgba(154, 107, 33, 0.13)',
    verbRegen: 'forges Metal',
    verbDegen: 'dams Water',
  },
  metal: {
    label: 'Metal',
    color: '#46535e',
    bgTint: 'rgba(70, 83, 94, 0.14)',
    verbRegen: 'condenses Water',
    verbDegen: 'cuts Wood',
  },
  water: {
    label: 'Water',
    color: '#1d466b',
    bgTint: 'rgba(29, 70, 107, 0.13)',
    verbRegen: 'nourishes Wood',
    verbDegen: 'extinguishes Fire',
  },
  none: {
    label: 'Unaligned',
    color: '#4a3a28',
    bgTint: 'rgba(74, 58, 40, 0.08)',
    verbRegen: '—',
    verbDegen: '—',
  },
};

export function isCoreElement(el: Element): el is CoreElement {
  return el !== 'none';
}

/** True when `source` comes right before `target` in the Regenerative (creative) cycle */
export function regenerates(source: Element, target: Element): boolean {
  if (!isCoreElement(source) || !isCoreElement(target)) return false;
  return REGEN_NEXT[source] === target;
}

/** True when `source` comes right before `target` in the Degenerative (controlling) cycle */
export function degenerates(source: Element, target: Element): boolean {
  if (!isCoreElement(source) || !isCoreElement(target)) return false;
  return DEGEN_NEXT[source] === target;
}

/** Returns the element that regenerates `target` (e.g. for Fire -> Wood) */
export function getRegeneratorOf(target: Element): CoreElement | null {
  if (!isCoreElement(target)) return null;
  for (const el of CORE_ELEMENTS) {
    if (REGEN_NEXT[el] === target) return el;
  }
  return null;
}

/** Returns the element that degenerates `target` (e.g. for Fire -> Water) */
export function getDegeneratorOf(target: Element): CoreElement | null {
  if (!isCoreElement(target)) return null;
  for (const el of CORE_ELEMENTS) {
    if (DEGEN_NEXT[el] === target) return el;
  }
  return null;
}

export type ElementalRelation = 'regen' | 'degen' | 'neutral';

export function getElementRelation(source: Element, target: Element): ElementalRelation {
  if (regenerates(source, target)) return 'regen';
  if (degenerates(source, target)) return 'degen';
  return 'neutral';
}

/**
 * Signed modifier that `source` (of `sourceLevel`) applies to a spirit of `targetElement`.
 */
export function elementalModifierValue(
  sourceElement: Element,
  sourceLevel: number,
  targetElement: Element
): number {
  if (regenerates(sourceElement, targetElement)) return sourceLevel;
  if (degenerates(sourceElement, targetElement)) return -sourceLevel;
  return 0;
}

export interface ModifierSource {
  label: string;
  sourceElement: Element;
  delta: number;
  kind: 'ritual' | 'land' | 'combat' | 'effect' | 'swarming' | 'counter';
}

export interface AttackBreakdown {
  baseAttack: number;
  effectiveElement: Element;
  modifiers: ModifierSource[];
  totalDelta: number;
  finalAttack: number;
}

export function cardHasLore(card: CardDefinition, loreNeedle: string): boolean {
  const n = loreNeedle.toLowerCase();
  return card.lore.some((l) => l.toLowerCase() === n);
}

export function cardHasKeyword(card: CardDefinition, keywordId: string): boolean {
  return card.keywords.some((k) => k.id === keywordId);
}

export function getKeywordValue(card: CardDefinition, keywordId: string): string | number | undefined {
  return card.keywords.find((k) => k.id === keywordId)?.value;
}
