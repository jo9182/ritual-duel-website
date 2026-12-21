import { CARD_BY_ID } from '../data/cardLoader';
import { cardHasKeyword, cardHasLore } from './elements';
import {
  canActivateActionElement,
  computeSpiritAttackBreakdown,
  getActivePlayerId,
  getEffectiveCardLevel,
  getRitualLevel,
  hasSwiftstrikeNow,
} from './queries';
import { CardInstance, CombatTargetRef, isHiddenCard, PlayerId, PlayerViewState } from './state';

export interface PlayOption {
  ok: boolean;
  /** Human-readable reason when `ok` is false */
  reason?: string;
}

export interface HandPlayOptions {
  /** Summon a Spirit to the center Summon Zone */
  summon: PlayOption;
  /** Activate a Land in the Land Zone */
  land: PlayOption;
  /** Set face-down in an empty Ritual Zone */
  set: PlayOption;
  /** Play face-up in an empty Ritual Zone */
  faceUp: PlayOption;
  /** True when at least one of the options above is available */
  anyOk: boolean;
  /** Distinct reasons for the options that are not available (most relevant first) */
  reasons: string[];
}

const NO: (reason: string) => PlayOption = (reason) => ({ ok: false, reason });
const YES: PlayOption = { ok: true };

/**
 * Works out where (and whether) a card in the viewer's hand can currently be played.
 * Mirrors the checks in the reducer so the UI can enable zones and explain refusals.
 */
export function getHandPlayOptions(
  state: PlayerViewState,
  playerId: PlayerId,
  card: CardInstance
): HandPlayOptions {
  const def = CARD_BY_ID[card.cardId];
  const player = state.players[playerId];

  const blocked = (reason: string): HandPlayOptions => ({
    summon: NO(reason),
    land: NO(reason),
    set: NO(reason),
    faceUp: NO(reason),
    anyOk: false,
    reasons: [reason],
  });

  if (!def) return blocked('Unknown card.');
  if (getActivePlayerId(state) !== playerId) return blocked("It's not your turn.");
  if (state.phase !== 'LAY') return blocked('Cards can only be played during the Lay phase.');

  const ritualLevel = getRitualLevel(player, state);
  const reqLevel = getEffectiveCardLevel(state, playerId, def);
  const hasEmptyRitual = player.ritualZones.some((z) => z === null);
  const isLand = cardHasLore(def, 'Land');
  const levelReason = `Needs Ritual Level ${reqLevel} (you have ${ritualLevel}). Set a card face-down to build it.`;

  // Set face-down
  let set: PlayOption = YES;
  if (player.turnBudgets.setUsed) set = NO('You already used your Set/Play for this turn.');
  else if (!hasEmptyRitual) set = NO('All five Ritual Zones are full.');

  // Play face-up in a Ritual Zone
  let faceUp: PlayOption = YES;
  if (def.type === 'trap') faceUp = NO('Traps must be set face-down.');
  else if (isLand) faceUp = NO('Lands go in the Land Zone.');
  else if (player.turnBudgets.setUsed) faceUp = NO('You already used your Set/Play for this turn.');
  else if (!hasEmptyRitual) faceUp = NO('All five Ritual Zones are full.');
  else if (ritualLevel < reqLevel) faceUp = NO(levelReason);
  else if (!canActivateActionElement(player, def, state)) {
    faceUp = NO(`Action needs a face-up ${def.element} card (or one that regenerates your Summon) on your field.`);
  }

  // Summon
  let summon: PlayOption = YES;
  if (def.type !== 'spirit') summon = NO('Only Spirits can be summoned.');
  else if (player.turnBudgets.summonUsed) summon = NO('You already summoned this turn.');
  else if (player.summonZone !== null) summon = NO('Summon Zone is occupied. Shift it first.');
  else if (ritualLevel < reqLevel) summon = NO(levelReason);

  // Land
  let land: PlayOption = YES;
  if (!isLand) land = NO('Only Lands can go in the Land Zone.');
  else if (player.turnBudgets.landUsed) land = NO('You already played a Land this turn.');
  else if (ritualLevel < def.level) {
    land = NO(`Needs Ritual Level ${def.level} (you have ${ritualLevel}). Set a card face-down to build it.`);
  }

  const anyOk = summon.ok || land.ok || set.ok || faceUp.ok;

  // Pick the most useful reasons: those tied to what the card actually is
  const reasons: string[] = [];
  const push = (o: PlayOption) => {
    if (!o.ok && o.reason && !reasons.includes(o.reason)) reasons.push(o.reason);
  };
  if (def.type === 'spirit') push(summon);
  if (isLand) push(land);
  push(faceUp);
  push(set);

  return { summon, land, set, faceUp, anyOk, reasons };
}

export interface AttackPreview {
  targetName: string;
  /** 'facedown' | 'nonspirit' (Land/Magic) | 'spirit' */
  kind: 'facedown' | 'nonspirit' | 'spirit';
  attackerName: string;
  atk: number;
  targetFort: number;
  defenderAtk: number;
  defenderDies: boolean;
  attackerDies: boolean;
  /** Fortitude damage dealt to the defending player */
  overflowToOpponent: number;
  /** Fortitude damage dealt back to you */
  overflowToSelf: number;
  lethalToOpponent: boolean;
  lethalToSelf: boolean;
  notes: string[];
}

/** Finds the card instance a combat target ref points at (visible or hidden) */
function resolveTargetCard(state: PlayerViewState, ref: CombatTargetRef) {
  const p = state.players[ref.playerId];
  if (!p) return null;
  if (ref.zone === 'summon') return p.summonZone;
  if (ref.zone === 'land') return p.landZone;
  return ref.slotIndex !== undefined ? p.ritualZones[ref.slotIndex] : null;
}

/**
 * Predicts the result of attacking `ref` with the viewer's Summoned Spirit.
 * This is an estimate: it ignores traps, blockers and one-off card effects.
 */
export function getAttackPreview(
  state: PlayerViewState,
  attackerId: PlayerId,
  ref: CombatTargetRef
): AttackPreview | null {
  const attacker = state.players[attackerId].summonZone;
  if (!attacker || isHiddenCard(attacker)) return null;
  const attackerDef = CARD_BY_ID[attacker.cardId];
  if (ref.zone === 'player') {
    const defPlayer = state.players[ref.playerId];
    if (!defPlayer) return null;
    const atk = computeSpiritAttackBreakdown(state, attackerId, attacker, 'summon').finalAttack;
    return {
      targetName: defPlayer.name,
      kind: 'nonspirit',
      attackerName: attackerDef.name,
      atk,
      targetFort: defPlayer.fortitude,
      defenderAtk: 0,
      defenderDies: false,
      attackerDies: false,
      overflowToOpponent: atk,
      overflowToSelf: 0,
      lethalToOpponent: atk >= defPlayer.fortitude,
      lethalToSelf: false,
      notes: [`Direct Attack: deals ${atk} damage straight to ${defPlayer.name}'s Fortitude.`],
    };
  }
  const target = resolveTargetCard(state, ref);
  if (!attackerDef || !target) return null;

  const defPlayer = state.players[ref.playerId];
  const selfPlayer = state.players[attackerId];
  const base = {
    attackerName: attackerDef.name,
    atk: 0,
    targetFort: 0,
    defenderAtk: 0,
    defenderDies: false,
    attackerDies: false,
    overflowToOpponent: 0,
    overflowToSelf: 0,
    lethalToOpponent: false,
    lethalToSelf: false,
    notes: [] as string[],
  };

  if (isHiddenCard(target) || !target.faceUp) {
    return {
      ...base,
      targetName: 'Face-down card',
      kind: 'facedown',
      defenderDies: true,
      notes: ['Destroyed instantly. If it is a Trap, it triggers!'],
    };
  }

  const targetDef = CARD_BY_ID[target.cardId];
  if (!targetDef) return null;

  const atkBreakdown = computeSpiritAttackBreakdown(state, attackerId, attacker, 'summon', {
    playerId: ref.playerId,
    card: target,
    zone: ref.zone,
    role: 'attacker',
  });
  const atk = atkBreakdown.finalAttack;

  if (targetDef.type !== 'spirit') {
    return {
      ...base,
      targetName: targetDef.name,
      kind: 'nonspirit',
      atk,
      defenderDies: true,
      notes: ['Destroyed. No overflow damage (only Spirits pass it on).'],
    };
  }

  const defBreakdown = computeSpiritAttackBreakdown(
    state,
    ref.playerId,
    target,
    ref.zone === 'summon' ? 'summon' : 'ritual',
    { playerId: attackerId, card: attacker, zone: 'summon', role: 'defender' }
  );
  const defPower = defBreakdown.finalAttack;

  const poisonPre = attackerDef.id === 'poisoned-crab' ? 2 : 0;
  const targetFort = Math.max(0, target.currentFortitude - poisonPre);
  const atkSpeed =
    (hasSwiftstrikeNow(state, attackerId, attackerDef) ? 1 : 0) - (cardHasKeyword(attackerDef, 'Slowstrike') ? 1 : 0);
  const defSpeed =
    (hasSwiftstrikeNow(state, ref.playerId, targetDef) ? 1 : 0) - (cardHasKeyword(targetDef, 'Slowstrike') ? 1 : 0);

  const defImmortal = cardHasKeyword(targetDef, 'Immortal');
  const atkImmortal = cardHasKeyword(attackerDef, 'Immortal');
  const attackerFort = Math.max(0, attacker.currentFortitude);
  const poisonKills = poisonPre > 0 && poisonPre >= target.currentFortitude;

  const bleedMode = state.rules?.damageBleed ?? 'summon-only';
  const defBleedAllowed =
    bleedMode === 'all-faceup' || (bleedMode === 'summon-only' && ref.zone === 'summon');
  const atkBleedAllowed = bleedMode !== 'none';

  let defenderDies = false;
  let attackerDies = false;
  let overflowToOpponent = 0;
  let overflowToSelf = 0;

  if (poisonKills) {
    defenderDies = !defImmortal;
    overflowToOpponent = defBleedAllowed ? Math.max(0, atk) : 0;
  } else if (atkSpeed > defSpeed) {
    // Attacker strikes first
    defenderDies = atk >= targetFort && !defImmortal;
    overflowToOpponent = defBleedAllowed ? Math.max(0, atk - targetFort) : 0;
    if (!defenderDies) {
      attackerDies = defPower >= attackerFort && !atkImmortal;
      overflowToSelf = atkBleedAllowed ? Math.max(0, defPower - attackerFort) : 0;
    }
  } else if (defSpeed > atkSpeed) {
    // Defender strikes first (e.g. Slowstrike attacker or Swiftstrike defender)
    attackerDies = defPower >= attackerFort && !atkImmortal;
    overflowToSelf = atkBleedAllowed ? Math.max(0, defPower - attackerFort) : 0;
    if (!attackerDies) {
      defenderDies = atk >= targetFort && !defImmortal;
      overflowToOpponent = defBleedAllowed ? Math.max(0, atk - targetFort) : 0;
    }
  } else {
    // Simultaneous combat
    defenderDies = atk >= targetFort && !defImmortal;
    overflowToOpponent = defBleedAllowed ? Math.max(0, atk - targetFort) : 0;
    attackerDies = defPower >= attackerFort && !atkImmortal;
    overflowToSelf = atkBleedAllowed ? Math.max(0, defPower - attackerFort) : 0;
  }

  const kills = poisonKills || (atk >= targetFort && !(defSpeed > atkSpeed && attackerDies));

  const notes: string[] = [];
  if (poisonPre) notes.push('Poisoned Crab deals 2 damage first.');
  if (defImmortal && kills) notes.push(`${targetDef.name} is Immortal and survives, but its owner still takes overflow.`);
  if (atkSpeed > defSpeed) notes.push(`${attackerDef.name} strikes first.`);
  else if (defSpeed > atkSpeed) notes.push(`${targetDef.name} strikes first.`);
  if (cardHasKeyword(attackerDef, 'Lifelink') && overflowToOpponent > 0) {
    notes.push(`Lifelink heals you for ${overflowToOpponent}.`);
  }
  return {
    ...base,
    kind: 'spirit',
    targetName: targetDef.name,
    atk,
    targetFort: target.currentFortitude,
    defenderAtk: defPower,
    defenderDies,
    attackerDies,
    overflowToOpponent,
    overflowToSelf,
    lethalToOpponent: overflowToOpponent >= defPlayer.fortitude,
    lethalToSelf: overflowToSelf >= selfPlayer.fortitude,
    notes,
  };
}
