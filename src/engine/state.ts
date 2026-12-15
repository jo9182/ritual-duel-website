import { CardDefinition, Element } from '../types/card';

export type PlayerId = string;
export type GameFormat = '1v1' | '2v2' | 'ffa3' | 'ffa4';
export type TeamId = 'teamA' | 'teamB';

export function isFfaFormat(format: GameFormat): boolean {
  return format === 'ffa3' || format === 'ffa4';
}

export function formatLabel(format: GameFormat): string {
  if (format === '2v2') return '⬡ 2v2';
  if (format === 'ffa3') return '1v1v1 FFA';
  if (format === 'ffa4') return '1v1v1v1 FFA';
  return '1v1';
}

export type DamageBleedMode = 'all-faceup' | 'summon-only' | 'none';
export type DirectAttackMode = 'off' | 'empty-board' | 'always';

export interface MatchRules {
  /** How excess combat damage bleeds onto the defending player's Fortitude */
  damageBleed: DamageBleedMode;
  /** Whether a Summoned Spirit can attack an opponent directly for full ATK */
  directAttack: DirectAttackMode;
  /** Starting player Fortitude (HP, 1 to 40) */
  startingFortitude: number;
  /** Whether newly summoned spirits have Summoning Fatigue */
  summoningFatigue: boolean;
  /** Whether Combat is locked on Round 1 */
  roundOneCombatLock: boolean;
}

export const DEFAULT_MATCH_RULES: MatchRules = {
  damageBleed: 'all-faceup',
  directAttack: 'off',
  startingFortitude: 20,
  summoningFatigue: true,
  roundOneCombatLock: true,
};

export function normalizeMatchRules(raw?: Partial<MatchRules> | null): MatchRules {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_MATCH_RULES };
  const damageBleed: DamageBleedMode =
    raw.damageBleed === 'summon-only' || raw.damageBleed === 'none'
      ? raw.damageBleed
      : 'all-faceup';
  const directAttack: DirectAttackMode =
    raw.directAttack === 'empty-board' || raw.directAttack === 'always'
      ? raw.directAttack
      : 'off';
  const rawFort = typeof raw.startingFortitude === 'number' ? Math.round(raw.startingFortitude) : 20;
  const startingFortitude = Number.isFinite(rawFort) ? Math.max(1, Math.min(40, rawFort)) : 20;
  return {
    damageBleed,
    directAttack,
    startingFortitude,
    summoningFatigue: raw.summoningFatigue !== false,
    roundOneCombatLock: raw.roundOneCombatLock !== false,
  };
}

export function summarizeCustomRules(rules?: MatchRules | null): string[] {
  const r = normalizeMatchRules(rules);
  const tags: string[] = [];
  if (r.damageBleed === 'summon-only') tags.push('Bleed: Summon Only');
  else if (r.damageBleed === 'none') tags.push('Bleed: Off');
  if (r.directAttack === 'empty-board') tags.push('Direct: Open Summon');
  else if (r.directAttack === 'always') tags.push('Direct: Always');
  if (r.startingFortitude !== 20) tags.push(`${r.startingFortitude} HP`);
  if (!r.summoningFatigue) tags.push('No Fatigue');
  if (!r.roundOneCombatLock) tags.push('Turn 1 Combat');
  return tags;
}

export interface TeamState {
  id: TeamId;
  name: string;
  memberIds: PlayerId[];
  /** Shared Land Zone for the team's Hexagram (2v2 mode) */
  landZone: CardInstance | null;
}

export type GamePhase =
  | 'SETUP_CUT'
  | 'SETUP_ROLL'
  | 'DRAW'
  | 'RESTORATION'
  | 'LAY'
  | 'COMBAT'
  | 'END'
  | 'PACT_VOTE'
  | 'GAME_OVER';

export type ZoneName =
  | 'deck'
  | 'hand'
  | 'ritual'
  | 'summon'
  | 'land'
  | 'cemetery'
  | 'abyss';

export interface CardInstance {
  instanceId: string;
  cardId: string;
  ownerId: PlayerId;
  faceUp: boolean;
  setOnTurn: number | null;
  enteredFieldOnTurn: number | null;
  currentFortitude: number;
  hasAttackedThisTurn: boolean;
  /** Freeform named counters: revenge, D, atkMod, fortMod, tempAtkMod, etc. */
  counters: Record<string, number>;
  /** Players who have peeked at this face-down card (e.g. via Scry) */
  revealedTo: PlayerId[];
  /** Used once-per-turn card abilities this turn */
  usedAbilityThisTurn?: boolean;
}

/** Sanitized placeholder for hidden opponent cards over WebRTC */
export interface HiddenCardInstance {
  instanceId: string;
  ownerId: PlayerId;
  hidden: true;
  faceUp: false;
  counters: Record<string, number>;
}

export type VisibleCardInstance = CardInstance | HiddenCardInstance;

export function isHiddenCard(card: VisibleCardInstance): card is HiddenCardInstance {
  return 'hidden' in card && card.hidden === true;
}

export interface TurnBudgets {
  setUsed: boolean;
  shiftUsed: boolean;
  summonUsed: boolean;
  landUsed: boolean;
}

export interface PlayerState {
  id: PlayerId;
  name: string;
  teamId?: TeamId;
  eliminated?: boolean;
  fortitude: number;
  deck: CardInstance[];
  hand: CardInstance[];
  /** 5 ritual zones in 1v1 (pentagram) or 3 ritual zones per ally in 2v2 (shared hexagram) */
  ritualZones: (CardInstance | null)[];
  summonZone: CardInstance | null;
  landZone: CardInstance | null;
  cemetery: CardInstance[];
  abyss: CardInstance[];
  turnBudgets: TurnBudgets;
  hasCompletedFirstDraw: boolean;
  hasCutOpponentDeck: boolean;
  initiativeRoll: number | null;
  pactVote: PlayerId | null;
  /** Temporary Vampire-buff or similar aura active until player's next restoration */
  tempLoreAtkBuffs: { lore: string; delta: number }[];
}

export interface SanitizedPlayerState {
  id: PlayerId;
  name: string;
  teamId?: TeamId;
  eliminated?: boolean;
  fortitude: number;
  deckCount: number;
  /** Full deck is only included for own player (so Call/Transform search works) or empty for opponent */
  deck: CardInstance[];
  hand: VisibleCardInstance[];
  ritualZones: (VisibleCardInstance | null)[];
  summonZone: VisibleCardInstance | null;
  landZone: VisibleCardInstance | null;
  cemetery: CardInstance[];
  abyss: CardInstance[];
  turnBudgets: TurnBudgets;
  hasCompletedFirstDraw: boolean;
  hasCutOpponentDeck: boolean;
  initiativeRoll: number | null;
  pactVote: PlayerId | null;
  tempLoreAtkBuffs: { lore: string; delta: number }[];
}

export interface CombatTargetRef {
  playerId: PlayerId;
  zone: 'summon' | 'ritual' | 'land' | 'player';
  slotIndex?: number;
  instanceId: string;
}

export interface PendingCombat {
  attackerPlayerId: PlayerId;
  attackerInstanceId: string;
  targets: CombatTargetRef[];
  /** Defender has a Blocker or Varney redirect opportunity before resolution */
  awaitingBlockDecisionFrom: PlayerId | null;
  blockedByInstanceId?: string | null;
}

export type PendingEffectKind =
  | 'CALL_CARD'
  | 'PLACE_COUNTERS'
  | 'RECALL_CARD'
  | 'DREDGE_CARD'
  | 'TRIBUTE_SAVE'
  | 'TRANSFORM_CONFIRM'
  | 'RECALL_SUMMON'
  | 'SCRY_PEEK'
  | 'FLIP_RITUAL_SPIRIT'
  | 'SEND_DECK_TO_CEMETERY'
  | 'DEAL_DAMAGE_TARGET'
  | 'DISCARD_THEN_DREDGE'
  | 'DISCARD_FOR_ELEMENT'
  | 'TRIBUTE_HEAL_SUMMON'
  | 'RECAST_TARGET'
  | 'CURSE_ITEM_TARGET'
  | 'FETCH_LAND_ANYWHERE'
  | 'SET_FROM_HAND'
  | 'SUMMON_HUMAN_FREE';

export interface EffectChoiceOption {
  /** instanceId of the candidate card (or slot key like "slot-0" for RECALL_SUMMON) */
  instanceId: string;
  cardId: string;
  ownerId: PlayerId;
  /** Optional subtitle shown in popup (e.g., "Summon Zone", "Ritual 2", "Cost: 3 Fortitude") */
  sublabel?: string;
  /** Optional ritual slot index for slot-targeted prompts */
  slotIndex?: number;
  /** True when the candidate is a hidden opponent card (e.g. Scry target) */
  isHiddenTarget?: boolean;
}

export interface PendingEffectPrompt {
  id: string;
  kind: PendingEffectKind;
  playerId: PlayerId;
  sourceCardId: string;
  sourceCardName: string;
  /** Keyword badge highlighted in the Duel Links walkthrough header */
  keywordTag?: string;
  title: string;
  description: string;
  options: EffectChoiceOption[];
  allowSkip: boolean;
  /** Payload metadata used when resolving */
  counterName?: string;
  counterAmount?: number;
  /** Optional post-choice mill count (e.g. Ast-spn mills 5 after calling) */
  thenMillCount?: number;
  /** Optional fortitude cost map by instanceId (e.g. Our Lady of the Crimson Night) */
  fortitudeCostByInstance?: Record<string, number>;
  /** Source card instanceId for Transform / Tribute-save / Recall-summon */
  sourceInstanceId?: string;
  /** Zone info for Tribute-save fallback destruction if skipped */
  fallbackZone?: 'summon' | 'ritual';
  fallbackSlotIndex?: number;
  /** Optional damage amount for DEAL_DAMAGE_TARGET prompts (e.g. Dyzamite, Musket Trap) */
  damageAmount?: number;
  /** Optional zone info to destroy source card after resolving (e.g. Dyzamite) */
  destroySourceAfter?: boolean;
  sourceZone?: 'summon' | 'ritual';
  sourceSlotIndex?: number;
}

export interface LogEntry {
  id: string;
  turn: number;
  phase: GamePhase;
  timestamp: number;
  text: string;
  kind: 'phase' | 'action' | 'combat' | 'effect' | 'abyss' | 'override' | 'system';
}

export interface GameState {
  matchId: string;
  format: GameFormat;
  rules: MatchRules;
  teams?: Record<TeamId, TeamState>;
  seq: number;
  turnNumber: number;
  phase: GamePhase;
  turnOrder: PlayerId[];
  activePlayerIndex: number;
  players: Record<PlayerId, PlayerState>;
  pendingCombat: PendingCombat | null;
  pendingEffects: PendingEffectPrompt[];
  lastRollSummary: string | null;
  winnerId: PlayerId | TeamId | 'DRAW_ALL_LOSE' | null;
  winReason: string | null;
  log: LogEntry[];
  /** Custom card registry overrides if any */
  rngSeed: number;
}

export interface PlayerViewState {
  viewerId: PlayerId;
  matchId: string;
  format: GameFormat;
  rules: MatchRules;
  teams?: Record<TeamId, TeamState>;
  seq: number;
  turnNumber: number;
  phase: GamePhase;
  turnOrder: PlayerId[];
  activePlayerIndex: number;
  players: Record<PlayerId, SanitizedPlayerState>;
  pendingCombat: PendingCombat | null;
  pendingEffect: PendingEffectPrompt | null;
  lastRollSummary: string | null;
  winnerId: PlayerId | TeamId | 'DRAW_ALL_LOSE' | null;
  winReason: string | null;
  log: LogEntry[];
}

export type GameAction =
  | { type: 'CUT_DECK'; cutIndex: number }
  | { type: 'ROLL_INITIATIVE' }
  | { type: 'ADVANCE_PHASE' }
  | { type: 'SET_IN_RITUAL'; handInstanceId: string; slotIndex: number }
  | { type: 'PLAY_TO_RITUAL'; handInstanceId: string; slotIndex: number }
  | { type: 'SUMMON_FROM_HAND'; handInstanceId: string }
  | { type: 'ACTIVATE_RITUAL_CARD'; slotIndex: number; targetOwnerId?: PlayerId }
  | { type: 'SHIFT_CARD'; ritualSlotIndex: number }
  | { type: 'PLAY_LAND'; handInstanceId: string }
  | { type: 'DECLARE_ATTACK'; targets: CombatTargetRef[] }
  | {
      type: 'BLOCK_DECISION';
      acceptBlock: boolean;
      blockerInstanceId?: string;
      sinisterTrapInstanceId?: string;
      redirectTarget?: CombatTargetRef;
    }
  | { type: 'RESOLVE_EFFECT_CHOICE'; promptId: string; chosenInstanceId: string | null }
  | {
      type: 'USE_CARD_ABILITY';
      zone: 'summon' | 'ritual';
      slotIndex?: number;
      targetOwnerId?: PlayerId;
      payload?: Record<string, unknown>;
    }
  | { type: 'CAST_PACT_VOTE'; nomineePlayerId: PlayerId }
  | { type: 'FORFEIT' }
  // Wizard's Table Override (manual logged controls for playtesting & custom rulings)
  | { type: 'OVERRIDE_ADJUST_FORTITUDE'; targetPlayerId: PlayerId; delta: number; note?: string }
  | {
      type: 'OVERRIDE_MOVE_CARD';
      ownerId: PlayerId;
      instanceId: string;
      toZone: ZoneName;
      toSlotIndex?: number;
      faceUp?: boolean;
    }
  | { type: 'OVERRIDE_FLIP_CARD'; ownerId: PlayerId; instanceId: string }
  | {
      type: 'OVERRIDE_SET_COUNTER';
      ownerId: PlayerId;
      instanceId: string;
      counter: string;
      delta: number;
    }
  | { type: 'OVERRIDE_DRAW'; targetPlayerId: PlayerId; count: number }
  | { type: 'OVERRIDE_MILL'; targetPlayerId: PlayerId; count: number }
  | { type: 'OVERRIDE_SHUFFLE_DECK'; targetPlayerId: PlayerId }
  | { type: 'OVERRIDE_SCRY_PEEK'; targetPlayerId: PlayerId; slotIndex: number }
  | { type: 'OVERRIDE_NOTE'; text: string };

export interface ActionResult {
  state: GameState;
  error?: string;
}

export type CardLookup = (cardId: string) => CardDefinition;

export interface EffectiveElementInfo {
  element: Element;
  fromGear?: string;
  fromBlackout?: boolean;
}
