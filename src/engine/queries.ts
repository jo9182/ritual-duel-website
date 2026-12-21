import { CARD_BY_ID } from '../data/cardLoader';
import { CardDefinition, Element } from '../types/card';
import {
  AttackBreakdown,
  cardHasKeyword,
  cardHasLore,
  elementalModifierValue,
  ELEMENT_META,
  getDegeneratorOf,
  getKeywordValue,
  getRegeneratorOf,
  ModifierSource,
} from './elements';
import {
  CardInstance,
  CombatTargetRef,
  GameState,
  isHiddenCard,
  PlayerId,
  PlayerState,
  PlayerViewState,
  SanitizedPlayerState,
  VisibleCardInstance,
} from './state';

export type ReadableGameState = Pick<
  GameState | PlayerViewState,
  'turnNumber' | 'phase' | 'turnOrder' | 'activePlayerIndex' | 'pendingCombat' | 'format' | 'teams'
> & {
  rules?: GameState['rules'];
  players: Record<PlayerId, PlayerState | SanitizedPlayerState>;
};

export function getActivePlayerId(state: ReadableGameState): PlayerId {
  return state.turnOrder[state.activePlayerIndex];
}

/** Returns true if two players are the same person or share a team in 2v2 Hexagram mode */
export function areAllies(state: ReadableGameState, a: PlayerId, b: PlayerId): boolean {
  if (a === b) return true;
  const ta = state.players[a]?.teamId;
  const tb = state.players[b]?.teamId;
  return ta !== undefined && ta === tb;
}

/** Returns all players on `playerId`'s Hexagram (just `[playerId]` in 1v1; `[playerId, allyId]` in 2v2) */
export function getTeamMemberIds(state: ReadableGameState, playerId: PlayerId): PlayerId[] {
  const teamId = state.players[playerId]?.teamId;
  if (state.format === '2v2' && teamId && state.teams?.[teamId]) {
    return state.teams[teamId].memberIds;
  }
  return [playerId];
}

/** Returns all active (non-eliminated) opposing players (excludes teammates in 2v2) */
export function getOpponentIds(state: ReadableGameState, playerId: PlayerId): PlayerId[] {
  return state.turnOrder.filter((id) => !areAllies(state, playerId, id) && !state.players[id]?.eliminated);
}

/** Ritual level equals the total number of cards (face-up or face-down) in a player's Ritual Zones (or whole team's Hexagram if `state` is provided) */
export function getRitualLevel(
  player: PlayerState | SanitizedPlayerState,
  state?: ReadableGameState
): number {
  if (state && state.format === '2v2') {
    return getTeamMemberIds(state, player.id).reduce(
      (sum, pid) => sum + (state.players[pid]?.ritualZones.filter((c) => c !== null).length ?? 0),
      0
    );
  }
  return player.ritualZones.filter((c) => c !== null).length;
}

/** All Ritual Zone slots across a player's Hexagram (own 5 in 1v1, own 3 + ally's 3 = 6 in 2v2) */
export function getTeamRitualSlots(
  state: ReadableGameState | undefined,
  player: PlayerState | SanitizedPlayerState
): { ownerId: PlayerId; slotIndex: number; card: VisibleCardInstance | null }[] {
  if (state && state.format === '2v2') {
    const out: { ownerId: PlayerId; slotIndex: number; card: VisibleCardInstance | null }[] = [];
    for (const pid of getTeamMemberIds(state, player.id)) {
      const p = state.players[pid];
      if (!p) continue;
      p.ritualZones.forEach((card, slotIndex) => out.push({ ownerId: pid, slotIndex, card }));
    }
    return out;
  }
  return player.ritualZones.map((card, slotIndex) => ({ ownerId: player.id, slotIndex, card }));
}

/** Total Revenge counters on a player's field (Summon + Ritual zones) */
export function countFieldCounters(
  player: PlayerState | SanitizedPlayerState,
  counterName: string
): number {
  let total = 0;
  if (player.summonZone) {
    total += player.summonZone.counters[counterName] ?? 0;
  }
  for (const slot of player.ritualZones) {
    if (slot) total += slot.counters[counterName] ?? 0;
  }
  return total;
}

/**
 * Computes a card's effective level (accounting for Enraged Jinn's revenge-counter level reduction).
 */
export function getEffectiveCardLevel(
  state: ReadableGameState,
  ownerId: PlayerId,
  def: CardDefinition
): number {
  let lv: number = def.level;
  if (def.id === 'enraged-jinn') {
    const oppRevenge = getOpponentIds(state, ownerId).reduce(
      (sum, oid) => sum + countFieldCounters(state.players[oid], 'revenge'),
      0
    );
    lv = Math.max(0, lv - oppRevenge);
  }
  return lv;
}

/** Returns true if the player (or their Hexagram teammate in 2v2) has a face-up card with `cardId` */
export function hasFaceUpCardId(
  player: PlayerState | SanitizedPlayerState,
  cardId: string,
  state?: ReadableGameState
): boolean {
  const members = state && state.format === '2v2'
    ? getTeamMemberIds(state, player.id).map((pid) => state.players[pid]).filter(Boolean)
    : [player];
  for (const m of members) {
    if (m.summonZone && m.summonZone.faceUp && !isHiddenCard(m.summonZone) && m.summonZone.cardId === cardId) {
      return true;
    }
    if (m.ritualZones.some((s) => s !== null && !isHiddenCard(s) && s.faceUp && s.cardId === cardId)) {
      return true;
    }
  }
  return false;
}

/**
 * Effective Land card applying to `playerId`:
 * - In 2v2: own team's shared Land Zone if present, otherwise opposing team's shared Land Zone.
 * - In 1v1: own face-up Land if present, otherwise an adjacent opponent's face-up Land.
 */
export function getEffectiveLandForPlayer(
  state: ReadableGameState,
  playerId: PlayerId
): { card: CardInstance; def: CardDefinition; inheritedFrom?: PlayerId } | null {
  const self = state.players[playerId];
  if (state.format === '2v2' && state.teams && self.teamId) {
    const ownTeam = state.teams[self.teamId];
    if (ownTeam?.landZone && ownTeam.landZone.faceUp) {
      const def = CARD_BY_ID[ownTeam.landZone.cardId];
      if (def) return { card: ownTeam.landZone, def };
    }
    const oppTeamId = self.teamId === 'teamA' ? 'teamB' : 'teamA';
    const oppTeam = state.teams[oppTeamId];
    if (oppTeam?.landZone && oppTeam.landZone.faceUp) {
      const def = CARD_BY_ID[oppTeam.landZone.cardId];
      if (def) return { card: oppTeam.landZone, def, inheritedFrom: oppTeam.memberIds[0] };
    }
    return null;
  }
  if (self.landZone && self.landZone.faceUp && !isHiddenCard(self.landZone)) {
    const def = CARD_BY_ID[self.landZone.cardId];
    if (def) return { card: self.landZone, def };
  }
  // Adjacent players in turnOrder (in 2-player, the opponent; in 3-4 player, prev/next)
  const idx = state.turnOrder.indexOf(playerId);
  const len = state.turnOrder.length;
  const adjacentIndices = len <= 2 ? [(idx + 1) % len] : [(idx - 1 + len) % len, (idx + 1) % len];
  for (const adjIdx of adjacentIndices) {
    const adjId = state.turnOrder[adjIdx];
    if (adjId === playerId) continue;
    const adj = state.players[adjId];
    if (adj?.landZone && adj.landZone.faceUp && !isHiddenCard(adj.landZone)) {
      const def = CARD_BY_ID[adj.landZone.cardId];
      if (def) return { card: adj.landZone, def, inheritedFrom: adjId };
    }
  }
  return null;
}

/** Checks whether Gear[X] magic cards across the player's Hexagram apply to their Summoned Spirit */
export function getActiveGearCards(
  player: PlayerState | SanitizedPlayerState,
  state?: ReadableGameState
): { card: CardInstance; def: CardDefinition }[] {
  if (!player.summonZone || !player.summonZone.faceUp || isHiddenCard(player.summonZone)) return [];
  const summonDef = CARD_BY_ID[player.summonZone.cardId];
  if (!summonDef) return [];

  const result: { card: CardInstance; def: CardDefinition }[] = [];
  for (const { card: slot } of getTeamRitualSlots(state, player)) {
    if (!slot || isHiddenCard(slot) || !slot.faceUp) continue;
    const def = CARD_BY_ID[slot.cardId];
    if (!def) continue;
    const gearTarget = getKeywordValue(def, 'Gear');
    if (typeof gearTarget === 'string') {
      const matches =
        cardHasLore(summonDef, gearTarget) ||
        summonDef.name.toLowerCase().includes(gearTarget.toLowerCase());
      if (matches) result.push({ card: slot, def });
    }
  }
  return result;
}

const GRAPE_ELEMENT_MAP: Record<number, Element> = {
  1: 'wood',
  2: 'fire',
  3: 'earth',
  4: 'metal',
  5: 'water',
};

/**
 * Effective element of a card on the field:
 * - Ritual Zone spirits become Fire if the owner controls face-up Blackout.
 * - False Gift in Ritual Zone has the degenerating element of the player's Summoned Spirit.
 * - Summon Zone spirit becomes Fire if the owner controls face-up Face of Fire.
 * - Summon Zone spirit's attack element can be shifted by an active Gear[X] card (incl. The Grape Box).
 */
export function getEffectiveElement(
  player: PlayerState | SanitizedPlayerState,
  card: CardInstance,
  zone: 'summon' | 'ritual' | 'land',
  state?: ReadableGameState
): Element {
  const def = CARD_BY_ID[card.cardId];
  if (!def) return 'none';

  if (zone === 'ritual' && def.id === 'false-gift') {
    if (player.summonZone && player.summonZone.faceUp && !isHiddenCard(player.summonZone)) {
      const sDef = CARD_BY_ID[player.summonZone.cardId];
      const baseEl = sDef?.element ?? 'none';
      return getDegeneratorOf(baseEl) ?? 'none';
    }
    return 'none';
  }
  if (zone === 'ritual' && def.type === 'spirit' && hasFaceUpCardId(player, 'blackout', state)) {
    return 'fire';
  }
  if (zone === 'summon') {
    if (hasFaceUpCardId(player, 'face-of-fire', state)) {
      return 'fire';
    }
    const gears = getActiveGearCards(player, state);
    if (gears.length > 0) {
      const topGear = gears[gears.length - 1];
      if (topGear.def.id === 'the-grape-box' && topGear.card.counters.grapeElement) {
        return GRAPE_ELEMENT_MAP[topGear.card.counters.grapeElement] ?? topGear.def.element;
      }
      if (topGear.def.element !== 'none') {
        return topGear.def.element;
      }
    }
  }
  return def.element;
}

/** Effective Dissipation count for a Summoned Spirit (includes Uzi Gear[Gunman] -> Dissipation 2) */
export function getEffectiveDissipation(
  player: PlayerState | SanitizedPlayerState,
  def: CardDefinition,
  state?: ReadableGameState
): number {
  const own = getKeywordValue(def, 'Dissipation');
  let maxDiss = typeof own === 'number' ? own : 1;
  for (const gear of getActiveGearCards(player, state)) {
    const gDiss = getKeywordValue(gear.def, 'Dissipation');
    if (typeof gDiss === 'number' && gDiss > maxDiss) {
      maxDiss = gDiss;
    }
  }
  return maxDiss;
}

/** Whether a spirit has Healing right now (native Healing, Truth of the Beasts for NMB, or The Crimson Night's blessing for Vampires) */
export function hasHealingNow(
  player: PlayerState | SanitizedPlayerState,
  def: CardDefinition,
  state?: ReadableGameState
): boolean {
  if (cardHasKeyword(def, 'Healing')) return true;
  if (cardHasLore(def, 'NMB') && hasFaceUpCardId(player, 'truth-of-the-beasts', state)) return true;
  if (cardHasLore(def, 'Vampire') && hasFaceUpCardId(player, 'the-crimson-night-s-blessing', state)) return true;
  return false;
}

export function isFatigued(state: ReadableGameState, card: CardInstance): boolean {
  if (state.rules && !state.rules.summoningFatigue) return false;
  return card.enteredFieldOnTurn !== null && card.enteredFieldOnTurn === state.turnNumber;
}

export function hasSwiftstrikeNow(
  state: ReadableGameState,
  ownerId: PlayerId,
  def: CardDefinition
): boolean {
  if (def.id === 'bruiser-crab') {
    return getActivePlayerId(state) === ownerId;
  }
  return cardHasKeyword(def, 'Swiftstrike');
}

export function isUnblockableNow(
  player: PlayerState | SanitizedPlayerState,
  def: CardDefinition,
  state?: ReadableGameState
): boolean {
  if (def.id === 'the-phantom-gunman') {
    return getActiveGearCards(player, state).some((g) => cardHasLore(g.def, 'Firearm'));
  }
  return cardHasKeyword(def, 'Unblockable');
}

/**
 * Checks the updated Action card activation requirement:
 * Must have a face-up card in Ritual or Summon zone (on your Hexagram in 2v2) whose element equals
 * the Action card's element OR regenerates your Summoned Spirit's element.
 */
export function canActivateActionElement(
  player: PlayerState | SanitizedPlayerState,
  actionDef: CardDefinition,
  state?: ReadableGameState
): boolean {
  if (!cardHasLore(actionDef, 'Action') && !cardHasKeyword(actionDef, 'Action')) {
    return true;
  }
  if (actionDef.element === 'none') return true;

  const summonElem =
    player.summonZone && player.summonZone.faceUp && !isHiddenCard(player.summonZone)
      ? getEffectiveElement(player, player.summonZone, 'summon', state)
      : 'none';
  const genOfSummon = getRegeneratorOf(summonElem);

  const checkCard = (owner: PlayerState | SanitizedPlayerState, c: VisibleCardInstance | null, z: 'summon' | 'ritual') => {
    if (!c || isHiddenCard(c) || !c.faceUp) return false;
    const el = getEffectiveElement(owner, c, z, state);
    if (el === actionDef.element) return true;
    if (genOfSummon && el === genOfSummon) return true;
    return false;
  };

  const members =
    state && state.format === '2v2'
      ? getTeamMemberIds(state, player.id).map((pid) => state.players[pid]).filter(Boolean)
      : [player];

  for (const m of members) {
    if (checkCard(m, m.summonZone, 'summon')) return true;
    if (m.ritualZones.some((slot) => checkCard(m, slot, 'ritual'))) return true;
  }
  return false;
}

/**
 * Computes full live Attack breakdown for a spirit on the field, including:
 * - Base ATK
 * - Swarming X (in Summon Zone)
 * - Ritual Zone face-up Wu Xing elemental modifiers (for Summon Zone spirits)
 * - Land Zone Wu Xing elemental modifier (own Land or inherited adjacent Land)
 * - Card passive auras (Jinn Adviser +3, Enraged Jinn +1/Revenge, Blackout Anarch +2/D, Gear +2, Avatar of Xibalba temp buff)
 * - Optional combat matchup elemental modifier (against an opposing card)
 * - Manual counter modifiers (`atkMod`, `tempAtkMod`)
 */
export function computeSpiritAttackBreakdown(
  state: ReadableGameState,
  playerId: PlayerId,
  card: CardInstance,
  zone: 'summon' | 'ritual',
  combatOpponent?: {
    playerId: PlayerId;
    card: CardInstance;
    zone: 'summon' | 'ritual' | 'land';
    role: 'attacker' | 'defender';
  }
): AttackBreakdown {
  const player = state.players[playerId];
  const def = CARD_BY_ID[card.cardId];
  const baseAttack = def?.attack ?? 0;
  const effectiveElement = getEffectiveElement(player, card, zone, state);
  const modifiers: ModifierSource[] = [];

  if (!def) {
    return { baseAttack: 0, effectiveElement: 'none', modifiers: [], totalDelta: 0, finalAttack: 0 };
  }

  const teamSlots = getTeamRitualSlots(state, player);

  // 1. Swarming X (while in Summon Zone, including Jump'em granting Swarming Human across shared Hexagram)
  if (zone === 'summon') {
    const swarmLores: string[] = [];
    const ownSwarm = getKeywordValue(def, 'Swarming');
    if (typeof ownSwarm === 'string') swarmLores.push(ownSwarm);
    if (
      cardHasLore(def, 'Human') &&
      hasFaceUpCardId(player, 'jump-em', state) &&
      !swarmLores.some((l) => l.toLowerCase() === 'human')
    ) {
      swarmLores.push('Human');
    }
    for (const swarmLore of swarmLores) {
      for (const { card: slot } of teamSlots) {
        if (!slot || isHiddenCard(slot) || !slot.faceUp) continue;
        const sDef = CARD_BY_ID[slot.cardId];
        if (sDef && sDef.type === 'spirit' && cardHasLore(sDef, swarmLore)) {
          modifiers.push({
            label: `Swarming (${sDef.name})`,
            sourceElement: sDef.element,
            delta: sDef.attack ?? 0,
            kind: 'swarming',
          });
        }
      }
    }
  }

  // 2. Elemental Resonance from Ritual Zone (applies to Summoned Spirit across whole Hexagram)
  if (zone === 'summon') {
    for (const { card: slot } of teamSlots) {
      if (!slot || isHiddenCard(slot) || !slot.faceUp) continue;
      const sDef = CARD_BY_ID[slot.cardId];
      if (!sDef) continue;
      const slotEl = getEffectiveElement(player, slot, 'ritual', state);
      const slotLevel = sDef.id === 'false-gift' ? def.level : sDef.level;
      const delta = elementalModifierValue(slotEl, slotLevel, effectiveElement);
      if (delta !== 0) {
        modifiers.push({
          label: `${sDef.name} (${ELEMENT_META[slotEl].label} Lv.${slotLevel})`,
          sourceElement: slotEl,
          delta,
          kind: 'ritual',
        });
      }
    }

    // 3. Land Zone elemental modifier (own Land or team shared Land or opposing Land)
    const land = getEffectiveLandForPlayer(state, playerId);
    if (land) {
      const delta = elementalModifierValue(land.def.element, land.def.level, effectiveElement);
      if (delta !== 0) {
        modifiers.push({
          label: `${land.def.name}${land.inheritedFrom ? ' (Adjacent Land)' : ' (Land)'}`,
          sourceElement: land.def.element,
          delta,
          kind: 'land',
        });
      }
    }

    // 4. Jinn Adviser passive ("As long as this card is face up in the ritual zone, your Summoned Spirit gains +2 attack.")
    let advisers = 0;
    for (const { card: slot } of teamSlots) {
      if (slot && !isHiddenCard(slot) && slot.faceUp && slot.cardId === 'jinn-adviser') {
        advisers += 1;
      }
    }
    if (advisers > 0) {
      modifiers.push({
        label: advisers > 1 ? `Jinn Adviser ×${advisers}` : 'Jinn Adviser',
        sourceElement: 'fire',
        delta: 2 * advisers,
        kind: 'effect',
      });
    }

    // 5. Active Gear[X] passive bonus across shared Hexagram (Pole Cannon & Silver Six-Shooter +2 ATK)
    for (const gear of getActiveGearCards(player, state)) {
      if (gear.def.id === 'pole-cannon' || gear.def.id === 'supplement-silver-six-shooter') {
        modifiers.push({
          label: `${gear.def.name} (Gear)`,
          sourceElement: gear.def.element,
          delta: 2,
          kind: 'effect',
        });
      }
    }
  }

  // 6. Card-specific scaling passives
  if (def.id === 'enraged-jinn') {
    const oppRevenge = getOpponentIds(state, playerId).reduce(
      (sum, oid) => sum + countFieldCounters(state.players[oid], 'revenge'),
      0
    );
    if (oppRevenge > 0) {
      modifiers.push({
        label: `Revenge Counters (${oppRevenge})`,
        sourceElement: 'fire',
        delta: oppRevenge,
        kind: 'effect',
      });
    }
  }

  if (def.id === 'blackout-the-heavy-metal-anarch') {
    const dCount = card.counters.D ?? 0;
    if (dCount > 0) {
      modifiers.push({
        label: `D Counters (${dCount} × +2)`,
        sourceElement: 'metal',
        delta: dCount * 2,
        kind: 'effect',
      });
    }
  }

  // 7. Temporary lore ATK buffs (e.g., Avatar of Xibalba Vampire buff)
  for (const buff of player.tempLoreAtkBuffs) {
    if (cardHasLore(def, buff.lore) && buff.delta !== 0) {
      modifiers.push({
        label: `${buff.lore} Ritual Buff`,
        sourceElement: effectiveElement,
        delta: buff.delta,
        kind: 'effect',
      });
    }
  }

  // 8. Combat Matchup Elemental Modifier
  if (combatOpponent && combatOpponent.card.faceUp) {
    const oppPlayer = state.players[combatOpponent.playerId];
    const oppDef = CARD_BY_ID[combatOpponent.card.cardId];
    if (oppDef) {
      const oppEl = getEffectiveElement(oppPlayer, combatOpponent.card, combatOpponent.zone);
      const rawDelta = elementalModifierValue(oppEl, oppDef.level, effectiveElement);
      // Regenerative bonus applies to the attacking spirit when attacking a regenerating card;
      // Degenerative penalty applies to a Summon Zone spirit attacking or being attacked by a degenerating card.
      if (rawDelta > 0 && combatOpponent.role === 'attacker') {
        modifiers.push({
          label: `Combat Regen vs ${oppDef.name}`,
          sourceElement: oppEl,
          delta: rawDelta,
          kind: 'combat',
        });
      } else if (rawDelta < 0 && zone === 'summon') {
        modifiers.push({
          label: `Combat Degen vs ${oppDef.name}`,
          sourceElement: oppEl,
          delta: rawDelta,
          kind: 'combat',
        });
      }
    }
  }

  // 9. Manual & temporary ink counters
  const atkMod = card.counters.atkMod ?? 0;
  if (atkMod !== 0) {
    modifiers.push({
      label: 'Ink Counter (ATK)',
      sourceElement: 'none',
      delta: atkMod,
      kind: 'counter',
    });
  }
  const tempAtkMod = card.counters.tempAtkMod ?? 0;
  if (tempAtkMod !== 0) {
    modifiers.push({
      label: 'Turn Buff (ATK)',
      sourceElement: 'none',
      delta: tempAtkMod,
      kind: 'counter',
    });
  }

  const totalDelta = modifiers.reduce((sum, m) => sum + m.delta, 0);
  const finalAttack = Math.max(0, baseAttack + totalDelta);

  return {
    baseAttack,
    effectiveElement,
    modifiers,
    totalDelta,
    finalAttack,
  };
}

/** Whether Combat Phase can be entered (requires every surviving player to have had at least 1 Draw phase unless Round 1 Combat Lock is disabled) */
export function isCombatUnlocked(state: ReadableGameState): boolean {
  if (state.rules && !state.rules.roundOneCombatLock) return true;
  return state.turnOrder.every((pid) => state.players[pid].eliminated || state.players[pid].hasCompletedFirstDraw);
}

/** Returns all legal attack targets for the active player's Summoned Spirit */
export function getLegalAttackTargets(
  state: ReadableGameState,
  attackerPlayerId: PlayerId
): CombatTargetRef[] {
  const player = state.players[attackerPlayerId];
  const attacker = player.summonZone;
  if (!attacker || !attacker.faceUp || isHiddenCard(attacker)) return [];
  if (attacker.hasAttackedThisTurn || isFatigued(state, attacker)) return [];
  const attackerDef = CARD_BY_ID[attacker.cardId];
  if (!attackerDef) return [];

  const canHitLand = cardHasKeyword(attackerDef, 'Landbreaker');
  const hasVendetta = cardHasKeyword(attackerDef, 'Vendetta');

  const allTargets: CombatTargetRef[] = [];
  const revengeTargets: CombatTargetRef[] = [];
  const enemyIds = getOpponentIds(state, attackerPlayerId);

  // Protective Candle & elemental variants (protective-salt, metal-talismen, rosemary, sacred-stream-water):
  // Opponent may only target these face-up taunt items for attack.
  const PROTECTIVE_TAUNT_IDS = new Set([
    'protective-candle',
    'protective-salt',
    'metal-talismen',
    'rosemary',
    'sacred-stream-water',
  ]);
  const hexCandleTargets: CombatTargetRef[] = [];
  for (const oppId of enemyIds) {
    const opp = state.players[oppId];
    opp.ritualZones.forEach((slot, idx) => {
      if (slot && !isHiddenCard(slot) && slot.faceUp && PROTECTIVE_TAUNT_IDS.has(slot.cardId)) {
        hexCandleTargets.push({
          playerId: oppId,
          zone: 'ritual',
          slotIndex: idx,
          instanceId: slot.instanceId,
        });
      }
    });
  }
  if (hexCandleTargets.length > 0) {
    return hexCandleTargets;
  }

  for (const oppId of enemyIds) {
    const opp = state.players[oppId];
    if (opp.summonZone) {
      const ref: CombatTargetRef = {
        playerId: oppId,
        zone: 'summon',
        instanceId: opp.summonZone.instanceId,
      };
      allTargets.push(ref);
      if ((opp.summonZone.counters.revenge ?? 0) > 0) revengeTargets.push(ref);
    }
    opp.ritualZones.forEach((slot, idx) => {
      if (slot) {
        const ref: CombatTargetRef = {
          playerId: oppId,
          zone: 'ritual',
          slotIndex: idx,
          instanceId: slot.instanceId,
        };
        allTargets.push(ref);
        if ((slot.counters.revenge ?? 0) > 0) revengeTargets.push(ref);
      }
    });
    if (canHitLand && opp.landZone) {
      allTargets.push({
        playerId: oppId,
        zone: 'land',
        instanceId: opp.landZone.instanceId,
      });
    }
  }

  // In 2v2, Landbreaker can also target the opposing team's shared Land Zone
  if (canHitLand && state.format === '2v2' && state.teams && player.teamId) {
    const oppTeamId = player.teamId === 'teamA' ? 'teamB' : 'teamA';
    const oppTeam = state.teams[oppTeamId];
    if (oppTeam?.landZone) {
      allTargets.push({
        playerId: oppTeam.landZone.ownerId,
        zone: 'land',
        instanceId: oppTeam.landZone.instanceId,
      });
    }
  }

  if (hasVendetta && revengeTargets.length > 0) {
    return revengeTargets;
  }

  // Optional Direct Attack rule (when opponent's Summon Zone is clear, or always)
  // Note: Protective Candle/Salt/etc. already return early above; Ritual Zone cards do not block direct attacks.
  const directMode = state.rules?.directAttack ?? 'empty-board';
  if (directMode !== 'off') {
    for (const oppId of enemyIds) {
      const opp = state.players[oppId];
      if (!opp) continue;
      const summonClear = !opp.summonZone;
      if (directMode === 'always' || summonClear) {
        allTargets.push({
          playerId: oppId,
          zone: 'player',
          instanceId: `direct-${oppId}`,
        });
      }
    }
  }

  return allTargets;
}

/** Returns potential blockers / Varney redirectors across the defending team's Hexagram */
export function getAvailableBlockers(
  state: ReadableGameState,
  attackerPlayerId: PlayerId,
  targets: CombatTargetRef[]
): CardInstance[] {
  const attackerPlayer = state.players[attackerPlayerId];
  if (!attackerPlayer.summonZone || isHiddenCard(attackerPlayer.summonZone)) return [];
  const attackerDef = CARD_BY_ID[attackerPlayer.summonZone.cardId];
  if (!attackerDef) return [];
  if (isUnblockableNow(attackerPlayer, attackerDef, state)) return [];

  const blockers: CardInstance[] = [];
  const seen = new Set<string>();
  const targetedIds = new Set(targets.map((t) => t.instanceId));
  const defendingTeamMembers = new Set<PlayerId>();
  for (const t of targets) {
    for (const m of getTeamMemberIds(state, t.playerId)) defendingTeamMembers.add(m);
  }
  const attackingRitualOrDirect = targets.some((t) => t.zone === 'ritual' || t.zone === 'player');

  for (const defId of defendingTeamMembers) {
    const defPlayer = state.players[defId];
    if (!defPlayer) continue;
    // 1. Standard Blocker in Summon Zone (when Ritual Zone or Player directly is targeted)
    if (
      attackingRitualOrDirect &&
      defPlayer.summonZone &&
      !isHiddenCard(defPlayer.summonZone) &&
      defPlayer.summonZone.faceUp &&
      !targetedIds.has(defPlayer.summonZone.instanceId)
    ) {
      const sDef = CARD_BY_ID[defPlayer.summonZone.cardId];
      if (sDef && cardHasKeyword(sDef, 'Blocker') && !seen.has(defPlayer.summonZone.instanceId)) {
        seen.add(defPlayer.summonZone.instanceId);
        blockers.push(defPlayer.summonZone);
      }
    }
    // 2. Varney the Vampire anywhere face-up on defending Hexagram
    for (const slot of defPlayer.ritualZones) {
      if (
        slot &&
        !isHiddenCard(slot) &&
        slot.faceUp &&
        slot.cardId === 'varney-the-vampire' &&
        !targetedIds.has(slot.instanceId) &&
        !seen.has(slot.instanceId)
      ) {
        seen.add(slot.instanceId);
        blockers.push(slot);
      }
    }
  }
  return blockers;
}

/** Returns face-down Sinister Table-Turn traps across the defending team's Hexagram */
export function getAvailableAttackTraps(
  state: ReadableGameState,
  targets: CombatTargetRef[]
): { playerId: PlayerId; slotIndex: number; card: CardInstance }[] {
  const result: { playerId: PlayerId; slotIndex: number; card: CardInstance }[] = [];
  const defendingTeamMembers = new Set<PlayerId>();
  for (const t of targets) {
    for (const m of getTeamMemberIds(state, t.playerId)) defendingTeamMembers.add(m);
  }
  for (const defId of defendingTeamMembers) {
    const defPlayer = state.players[defId];
    if (!defPlayer) continue;
    defPlayer.ritualZones.forEach((slot, idx) => {
      if (
        slot &&
        !isHiddenCard(slot) &&
        !slot.faceUp &&
        slot.cardId === 'sinister-table-turn' &&
        slot.setOnTurn !== state.turnNumber
      ) {
        result.push({ playerId: defId, slotIndex: idx, card: slot });
      }
    });
  }
  return result;
}
