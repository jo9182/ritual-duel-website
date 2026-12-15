import { CARD_BY_ID } from '../data/cardLoader';
import { cardHasKeyword, cardHasLore, elementalModifierValue } from './elements';
import {
  areAllies,
  canActivateActionElement,
  computeSpiritAttackBreakdown,
  getActivePlayerId,
  getAvailableAttackTraps,
  getAvailableBlockers,
  getEffectiveCardLevel,
  getEffectiveDissipation,
  getEffectiveElement,
  getLegalAttackTargets,
  getOpponentIds,
  getRitualLevel,
  getTeamMemberIds,
  getTeamRitualSlots,
  hasSwiftstrikeNow,
} from './queries';
import {
  CardInstance,
  CombatTargetRef,
  GameAction,
  isHiddenCard,
  PlayerId,
  PlayerViewState,
} from './state';

export type CpuDifficulty = 'casual' | 'tactical';

/**
 * Pure, non-cheating AI for Ritual Duel.
 * Operates strictly on `PlayerViewState` (sanitized for the CPU player),
 * so it never sees the human's hidden hand or un-scried face-down cards.
 */
export function chooseNextCpuAction(
  view: PlayerViewState,
  difficulty: CpuDifficulty = 'tactical'
): GameAction | null {
  const cpuId = view.viewerId;
  const cpu = view.players[cpuId];
  if (!cpu || cpu.eliminated) return null;

  if (view.phase === 'GAME_OVER') return null;

  // 1. Setup: Cut Opponent Deck
  if (view.phase === 'SETUP_CUT') {
    if (cpu.hasCutOpponentDeck) return null;
    const oppId = getOpponentIds(view, cpuId)[0];
    const oppDeckCount = oppId ? view.players[oppId].deckCount : 20;
    const cutIndex = Math.max(1, Math.min(oppDeckCount - 1, Math.floor(oppDeckCount * 0.45) + (view.seq % 5)));
    return { type: 'CUT_DECK', cutIndex };
  }

  // 2. Setup: d6 Initiative Roll
  if (view.phase === 'SETUP_ROLL') {
    if (cpu.initiativeRoll !== null) return null;
    return { type: 'ROLL_INITIATIVE' };
  }

  // 3. Simultaneous 0-Fortitude Unanimous Pact Vote
  if (view.phase === 'PACT_VOTE') {
    if (cpu.pactVote !== null) return null;
    const oppId = getOpponentIds(view, cpuId)[0] ?? cpuId;
    // Tipsy Hermit graciously yields; Forest Archmage stubbornly votes for himself!
    return {
      type: 'CAST_PACT_VOTE',
      nomineePlayerId: difficulty === 'casual' ? oppId : cpuId,
    };
  }

  // 4. Resolve Pending Triggered Effect Prompt (Call / Revenge / Recall / Dredge)
  if (view.pendingEffect) {
    if (view.pendingEffect.playerId !== cpuId) return null;
    return choosePendingEffectOption(view, cpuId);
  }

  // 5. Reactive Blocker / Varney Redirect Decision
  if (view.pendingCombat?.awaitingBlockDecisionFrom === cpuId) {
    return chooseBlockDecision(view, cpuId, difficulty);
  }

  // Only act on CPU's own active turn from here on
  if (view.pendingCombat?.awaitingBlockDecisionFrom) return null;
  if (getActivePlayerId(view) !== cpuId) return null;

  if (view.phase === 'DRAW' || view.phase === 'RESTORATION' || view.phase === 'END') {
    return { type: 'ADVANCE_PHASE' };
  }

  if (view.phase === 'LAY') {
    return chooseLayPhaseAction(view, cpuId, difficulty);
  }

  if (view.phase === 'COMBAT') {
    return chooseCombatPhaseAction(view, cpuId, difficulty);
  }

  return null;
}

function choosePendingEffectOption(view: PlayerViewState, cpuId: PlayerId): GameAction {
  const prompt = view.pendingEffect!;
  if (prompt.options.length === 0) {
    return { type: 'RESOLVE_EFFECT_CHOICE', promptId: prompt.id, chosenInstanceId: null };
  }

  // Always confirm Transform & Failed Vampire Recall-Summon & Scry Peek
  if (
    prompt.kind === 'TRANSFORM_CONFIRM' ||
    prompt.kind === 'RECALL_SUMMON' ||
    prompt.kind === 'SCRY_PEEK' ||
    prompt.kind === 'FLIP_RITUAL_SPIRIT'
  ) {
    return {
      type: 'RESOLVE_EFFECT_CHOICE',
      promptId: prompt.id,
      chosenInstanceId: prompt.options[0].instanceId,
    };
  }

  // Tribute-save: pick the lowest-level card to Tribute so Anarch survives
  if (prompt.kind === 'TRIBUTE_SAVE') {
    const cheapest = [...prompt.options].sort(
      (a, b) => (CARD_BY_ID[a.cardId]?.level ?? 5) - (CARD_BY_ID[b.cardId]?.level ?? 5)
    );
    return {
      type: 'RESOLVE_EFFECT_CHOICE',
      promptId: prompt.id,
      chosenInstanceId: cheapest[0].instanceId,
    };
  }

  if (prompt.kind === 'SET_FROM_HAND') {
    const ranked = [...prompt.options].sort((a, b) => {
      const da = CARD_BY_ID[a.cardId];
      const db = CARD_BY_ID[b.cardId];
      const sa = da?.type === 'trap' ? 20 : 10 - (da?.level ?? 3);
      const sb = db?.type === 'trap' ? 20 : 10 - (db?.level ?? 3);
      return sb - sa;
    });
    return {
      type: 'RESOLVE_EFFECT_CHOICE',
      promptId: prompt.id,
      chosenInstanceId: ranked[0]?.instanceId ?? null,
    };
  }

  if (prompt.kind === 'SUMMON_HUMAN_FREE') {
    const ranked = [...prompt.options].sort((a, b) => {
      const da = CARD_BY_ID[a.cardId];
      const db = CARD_BY_ID[b.cardId];
      return ((db?.attack ?? 0) + (db?.fortitude ?? 0)) - ((da?.attack ?? 0) + (da?.fortitude ?? 0));
    });
    return {
      type: 'RESOLVE_EFFECT_CHOICE',
      promptId: prompt.id,
      chosenInstanceId: ranked[0]?.instanceId ?? null,
    };
  }

  // Score each option intelligently based on prompt kind
  const ranked = [...prompt.options].sort((a, b) => {
    const da = CARD_BY_ID[a.cardId];
    const db = CARD_BY_ID[b.cardId];
    const scoreOpt = (opt: typeof a, d: typeof da) => {
      if (!d) return 0;
      if (prompt.kind === 'PLACE_COUNTERS' || prompt.kind === 'DEAL_DAMAGE_TARGET') {
        const targetIsAlly = areAllies(view, cpuId, opt.ownerId);
        // Never waste damage clearing a False Gift that is debuffing an opponent!
        if (prompt.kind === 'DEAL_DAMAGE_TARGET' && d.id === 'false-gift' && !targetIsAlly) {
          return -50;
        }
        // Target opposing team's strongest Spirit (never friendly-fire our own teammate in 2v2!)
        const isEnemy = !targetIsAlly ? 25 : -40;
        const isSummon = opt.sublabel?.includes('Summon') ? 10 : 0;
        const oppFort = view.players[opt.ownerId]?.fortitude ?? 20;
        const lowFortBonus = !targetIsAlly && view.format === '2v2' ? Math.max(0, 12 - oppFort) * 0.6 : 0;
        return isEnemy + isSummon + lowFortBonus + (d.attack ?? 0) * 1.5 + d.level * 2;
      }
      if (prompt.kind === 'CURSE_ITEM_TARGET') {
        return !areAllies(view, cpuId, opt.ownerId) ? 20 + d.level : -30;
      }
      if (prompt.kind === 'DISCARD_FOR_ELEMENT') {
        // Pick the card in hand whose element gives the best Wu Xing boost to our Summoned Spirit (or ally's!)
        const cpuP = view.players[cpuId];
        const allyId =
          view.format === '2v2'
            ? getTeamMemberIds(view, cpuId).find((id) => id !== cpuId) ?? null
            : null;
        const allyP = allyId ? view.players[allyId] : null;
        const mySummon = cpuP?.summonZone && !isHiddenCard(cpuP.summonZone) ? cpuP.summonZone : null;
        const allySummon = allyP?.summonZone && !isHiddenCard(allyP.summonZone) ? allyP.summonZone : null;
        let wx = 0;
        if (mySummon) wx += elementalModifierValue(d.element, 4, getEffectiveElement(cpuP, mySummon, 'summon', view));
        if (allySummon && allyP) wx += elementalModifierValue(d.element, 4, getEffectiveElement(allyP, allySummon, 'summon', view));
        return wx * 5 + (6 - d.level);
      }
      if (prompt.kind === 'DISCARD_THEN_DREDGE' || prompt.kind === 'TRIBUTE_HEAL_SUMMON') {
        // Prefer discarding/tributing lowest-level card
        return 10 - d.level * 2;
      }
      if (prompt.kind === 'SEND_DECK_TO_CEMETERY') {
        // Favor sending Failed Vampire or high-value recall targets to cemetery
        return d.id === 'failed-vampire' ? 20 : d.level;
      }
      if (prompt.kind === 'RECALL_CARD' || prompt.kind === 'DREDGE_CARD' || prompt.kind === 'FETCH_LAND_ANYWHERE') {
        // Favor Failed Vampire (auto-summons on Recall!) or high-value Spirits we can afford
        const failedBonus = d.id === 'failed-vampire' ? 12 : 0;
        const cost = prompt.fortitudeCostByInstance?.[opt.instanceId] ?? 0;
        return failedBonus + (d.attack ?? 2) + (d.fortitude ?? 2) + d.level * 2 - cost * 1.2;
      }
      // CALL_CARD: favor strong Spirits/Items/Firearms matching current Ritual Level
      const cpu = view.players[cpuId];
      const rLv = getRitualLevel(cpu, view);
      const playableSoon = d.level <= rLv + 1 ? 6 : 0;
      return playableSoon + (d.attack ?? 3) + d.level * 1.8;
    };
    return scoreOpt(b, db) - scoreOpt(a, da);
  });

  return {
    type: 'RESOLVE_EFFECT_CHOICE',
    promptId: prompt.id,
    chosenInstanceId: ranked[0].instanceId,
  };
}

function chooseBlockDecision(
  view: PlayerViewState,
  cpuId: PlayerId,
  difficulty: CpuDifficulty
): GameAction {
  const pending = view.pendingCombat!;
  const blockers = getAvailableBlockers(view, pending.attackerPlayerId, pending.targets);
  const attackTraps = getAvailableAttackTraps(view, pending.targets);
  if (blockers.length === 0 && attackTraps.length === 0) {
    return { type: 'BLOCK_DECISION', acceptBlock: false };
  }

  const cpu = view.players[cpuId];
  const opp = view.players[pending.attackerPlayerId];
  const attacker = opp?.summonZone && !isHiddenCard(opp.summonZone) ? opp.summonZone : null;
  const attackerAtk = attacker
    ? computeSpiritAttackBreakdown(view, pending.attackerPlayerId, attacker, 'summon').finalAttack
    : 4;

  // Check if the incoming unblocked attack would be lethal to the targeted teammate (in 2v2, either ally dying loses!)
  const unblockedIsLethalToTeam = pending.targets.some((t) => {
    const tp = view.players[t.playerId];
    if (!tp) return false;
    const tc =
      t.zone === 'summon'
        ? tp.summonZone
        : t.zone === 'ritual' && t.slotIndex !== undefined
          ? tp.ritualZones[t.slotIndex]
          : null;
    if (!tc || isHiddenCard(tc) || !tc.faceUp) return false;
    const tDef = CARD_BY_ID[tc.cardId];
    if (!tDef || tDef.type !== 'spirit') return false;
    return Math.max(0, attackerAtk - tc.currentFortitude) >= tp.fortitude;
  });

  let bestBlocker: CardInstance | null = null;
  let bestScore = difficulty === 'casual' ? -1 : 1;

  for (const b of blockers) {
    const def = CARD_BY_ID[b.cardId];
    if (!def) continue;
    const bOwner = view.players[b.ownerId] ?? cpu;
    const bZone = bOwner.summonZone?.instanceId === b.instanceId ? 'summon' : 'ritual';
    const bAtk = computeSpiritAttackBreakdown(view, bOwner.id, b, bZone).finalAttack;
    const overflow = Math.max(0, attackerAtk - b.currentFortitude);
    const isLethal = overflow >= bOwner.fortitude;
    const survives = b.currentFortitude > attackerAtk || cardHasKeyword(def, 'Immortal');
    const killsAttacker = attacker ? bAtk >= attacker.currentFortitude : false;

    let score = 0;
    if (isLethal) score -= 100;
    else if (unblockedIsLethalToTeam) score += 85; // Save our teammate (and our team!) from lethal overflow!
    if (killsAttacker) score += 12;
    if (survives) score += 6;
    score -= overflow * 2.5;

    // Bonus if protecting a face-up Spirit/Gear in Ritual Zone (don't block to protect a Trap!)
    const protectingTrap = pending.targets.every((t) => {
      if (t.zone !== 'ritual' || t.slotIndex === undefined) return false;
      const tp = view.players[t.playerId];
      const s = tp?.ritualZones[t.slotIndex];
      return s && !isHiddenCard(s) && CARD_BY_ID[s.cardId]?.type === 'trap';
    });
    if (protectingTrap) score -= 10;
    else score += 3;

    if (score > bestScore) {
      bestScore = score;
      bestBlocker = b;
    }
  }

  // Consider activating Sinister Table-Turn to redirect the attack into an enemy card or a Destruction Trap!
  if (attackTraps.length > 0) {
    const trap = attackTraps[0];
    const oppIds = getOpponentIds(view, cpuId);
    let bestRedirect: { ref: CombatTargetRef; score: number } | null = null;

    // Option 1: Redirect onto an opposing Ritual card so the attacker destroys their own card!
    for (const oid of oppIds) {
      const op = view.players[oid];
      if (!op) continue;
      for (let idx = 0; idx < op.ritualZones.length; idx++) {
        const slot = op.ritualZones[idx];
        if (!slot) continue;
        const sDef = !isHiddenCard(slot) ? CARD_BY_ID[slot.cardId] : null;
        if (sDef?.id === 'false-gift') continue; // Never clear a False Gift debuffing them
        const sc = 18 + (sDef ? sDef.level * 2 : 3) + (unblockedIsLethalToTeam ? 90 : 0);
        if (!bestRedirect || sc > bestRedirect.score) {
          bestRedirect = {
            ref: { playerId: oid, zone: 'ritual', slotIndex: idx, instanceId: slot.instanceId },
            score: sc,
          };
        }
      }
    }

    // Option 2: Redirect onto our own (or ally's) face-down Destruction Trap (Blackpowder / Possessed Pot / etc.)!
    for (const tid of getTeamMemberIds(view, cpuId)) {
      const tp = view.players[tid];
      if (!tp) continue;
      for (let idx = 0; idx < tp.ritualZones.length; idx++) {
        const slot = tp.ritualZones[idx];
        if (!slot || isHiddenCard(slot) || slot.instanceId === trap.card.instanceId) continue;
        const sDef = CARD_BY_ID[slot.cardId];
        if (!sDef) continue;
        if (!slot.faceUp && sDef.type === 'trap' && sDef.id !== 'sinister-table-turn') {
          // Only redirect into Table flip when losing/threatened, not when we control the board
          if (sDef.id === 'table-flip' && !unblockedIsLethalToTeam) continue;
          const sc = 22 + (unblockedIsLethalToTeam ? 90 : 0);
          if (!bestRedirect || sc > bestRedirect.score) {
            bestRedirect = {
              ref: { playerId: tid, zone: 'ritual', slotIndex: idx, instanceId: slot.instanceId },
              score: sc,
            };
          }
        }
      }
    }

    if (bestRedirect && (bestRedirect.score > bestScore || !bestBlocker)) {
      return {
        type: 'BLOCK_DECISION',
        acceptBlock: false,
        sinisterTrapInstanceId: trap.card.instanceId,
        redirectTarget: bestRedirect.ref,
      };
    }
  }

  if (bestBlocker) {
    return { type: 'BLOCK_DECISION', acceptBlock: true, blockerInstanceId: bestBlocker.instanceId };
  }
  return { type: 'BLOCK_DECISION', acceptBlock: false };
}

function scoreSpiritForSummon(
  view: PlayerViewState,
  cpuId: PlayerId,
  card: CardInstance
): number {
  const cpu = view.players[cpuId];
  const def = CARD_BY_ID[card.cardId];
  if (!def || def.type !== 'spirit') return -999;

  let score = (def.attack ?? 0) * 1.4 + (def.fortitude ?? 0) * 0.9;

  // Estimate Wu Xing synergy across all face-up ritual cards in our Pentagram / shared 2v2 Hexagram
  for (const { ownerId, card: slot } of getTeamRitualSlots(view, cpu)) {
    if (!slot || isHiddenCard(slot) || !slot.faceUp || slot.instanceId === card.instanceId) continue;
    const sDef = CARD_BY_ID[slot.cardId];
    if (!sDef) continue;
    const sOwner = view.players[ownerId] ?? cpu;
    const sEl = getEffectiveElement(sOwner, slot, 'ritual', view);
    score += elementalModifierValue(sEl, sDef.level, def.element) * 1.5;
  }

  // Bonus for strong combat keywords
  if (cardHasKeyword(def, 'Swiftstrike')) score += 2.5;
  if (cardHasKeyword(def, 'Lifelink')) score += 2;
  if (cardHasKeyword(def, 'Immortal')) score += 3;
  if (cardHasKeyword(def, 'Dissipation')) score += 2;
  if (cardHasKeyword(def, 'Swarming')) score += 2.5;

  // Prefer non-fatigued spirits already on board when shifting
  if (card.enteredFieldOnTurn !== null && card.enteredFieldOnTurn < view.turnNumber) {
    score += 3;
  }

  return score;
}

function chooseLayPhaseAction(
  view: PlayerViewState,
  cpuId: PlayerId,
  difficulty: CpuDifficulty
): GameAction {
  const cpu = view.players[cpuId];
  const ritualLevel = getRitualLevel(cpu, view);
  const hand = cpu.hand.filter((c): c is CardInstance => !isHiddenCard(c));
  const emptyRitualSlot = cpu.ritualZones.findIndex((s) => s === null);
  const summonCard = cpu.summonZone && !isHiddenCard(cpu.summonZone) ? cpu.summonZone : null;
  const summonEl = summonCard ? getEffectiveElement(cpu, summonCard, 'summon', view) : 'none';
  const allyId =
    view.format === '2v2'
      ? getTeamMemberIds(view, cpuId).find((id) => id !== cpuId) ?? null
      : null;
  const ally = allyId ? view.players[allyId] : null;
  const allySummon = ally?.summonZone && !isHiddenCard(ally.summonZone) ? ally.summonZone : null;
  const allySummonEl = ally && allySummon ? getEffectiveElement(ally, allySummon, 'summon', view) : 'none';
  const teamHasSummon = Boolean(summonCard || allySummon);

  const teamWuXingDelta = (el: CardInstance['cardId'] extends string ? typeof summonEl : never, lv: number) => {
    let delta = 0;
    if (summonEl !== 'none') delta += elementalModifierValue(el, lv, summonEl);
    if (allySummonEl !== 'none') delta += elementalModifierValue(el, lv, allySummonEl);
    return delta;
  };

  const existingTeamLand =
    view.format === '2v2' && cpu.teamId ? view.teams?.[cpu.teamId]?.landZone ?? null : cpu.landZone;

  // 1. Land Action (if unused and helpful; in 2v2 don't blindly overwrite our ally's shared Land!)
  if (!cpu.turnBudgets.landUsed) {
    const playableLands = hand.filter((c) => {
      const d = CARD_BY_ID[c.cardId];
      return d && cardHasLore(d, 'Land') && d.level <= ritualLevel;
    });
    if (playableLands.length > 0 && !existingTeamLand) {
      let bestLand = playableLands[0];
      let bestDelta = -99;
      for (const l of playableLands) {
        const d = CARD_BY_ID[l.cardId];
        const delta = teamWuXingDelta(d.element, d.level);
        if (delta > bestDelta) {
          bestDelta = delta;
          bestLand = l;
        }
      }
      if (difficulty === 'casual' || bestDelta >= 0) {
        return { type: 'PLAY_LAND', handInstanceId: bestLand.instanceId };
      }
    }
  }

  // 2. Set or Play to Ritual Zone (1/turn): critical to build Ritual Level!
  if (!cpu.turnBudgets.setUsed && emptyRitualSlot >= 0 && hand.length > 0) {
    // 2a. Prefer playing a helpful face-up Action / Gear / Adviser / Booster if Ritual Level allows
    let bestFaceUp: { card: CardInstance; score: number } | null = null;
    for (const c of hand) {
      const d = CARD_BY_ID[c.cardId];
      if (!d || d.type === 'trap' || cardHasLore(d, 'Land')) continue;
      const effLv = getEffectiveCardLevel(view, cpuId, d);
      if (effLv > ritualLevel) continue;
      if (!canActivateActionElement(cpu, d, view)) continue;

      let s = 0;
      if (cardHasLore(d, 'Action')) s += 7;
      if (d.id === 'jinn-adviser' && teamHasSummon) s += 8 + (summonCard && allySummon ? 4 : 0);
      if (d.id === 'suna-the-merchant' || d.id === 'the-phantom-gunman') s += 6;
      if (cardHasKeyword(d, 'Gear') && teamHasSummon) s += 6;
      if (teamHasSummon) {
        const elDelta = teamWuXingDelta(d.element, d.level);
        s += elDelta * 2.5;
        if (difficulty === 'tactical' && elDelta < 0) s -= 8;
      }

      if (s >= 4 && (!bestFaceUp || s > bestFaceUp.score)) {
        bestFaceUp = { card: c, score: s };
      }
    }
    if (bestFaceUp) {
      return {
        type: 'PLAY_TO_RITUAL',
        handInstanceId: bestFaceUp.card.instanceId,
        slotIndex: emptyRitualSlot,
      };
    }

    // 2b. Otherwise, set a card face-down to increase Ritual Level!
    // Priority: Traps first, then low-level/support cards we don't immediately need to summon this turn
    const sortedForSet = [...hand].sort((a, b) => {
      const da = CARD_BY_ID[a.cardId];
      const db = CARD_BY_ID[b.cardId];
      const scoreSet = (d: typeof da) => {
        if (!d) return 0;
        let pts = 0;
        if (d.type === 'trap') pts += 18;
        if (d.id === 'jinn-child') pts += 12; // Great destruction trigger!
        if (d.type === 'magic' && !cardHasLore(d, 'Land')) pts += 8;
        if (d.type === 'spirit' && summonEl !== 'none') {
          const delta = elementalModifierValue(d.element, d.level, summonEl);
          if (delta > 0) pts += 6 + delta;
        }
        // Keep our best summonable spirit in hand if summonZone is empty and we'll be able to summon it after setting!
        if (
          d.type === 'spirit' &&
          !summonCard &&
          !cpu.turnBudgets.summonUsed &&
          d.level <= ritualLevel + 1
        ) {
          pts -= (d.attack ?? 0) * 0.8;
        }
        // Prefer setting lower-level cards early
        pts += (6 - d.level) * 1.5;
        return pts;
      };
      return scoreSet(db) - scoreSet(da);
    });

    if (sortedForSet.length > 0) {
      return {
        type: 'SET_IN_RITUAL',
        handInstanceId: sortedForSet[0].instanceId,
        slotIndex: emptyRitualSlot,
      };
    }
  }

  // 3. Activate/Flip eligible face-down cards in our Ritual Zone (and ally's side of the 2v2 Hexagram!)
  const ritualOwnersToCheck = allyId ? [cpuId, allyId] : [cpuId];
  for (const targetOwnerId of ritualOwnersToCheck) {
    const ownerPlayer = view.players[targetOwnerId];
    if (!ownerPlayer) continue;
    for (let i = 0; i < ownerPlayer.ritualZones.length; i++) {
      const slot = ownerPlayer.ritualZones[i];
      if (!slot || isHiddenCard(slot) || slot.faceUp) continue;
      if (slot.setOnTurn === view.turnNumber) continue;
      const d = CARD_BY_ID[slot.cardId];
      if (!d || d.type === 'trap') continue;
      const effLv = getEffectiveCardLevel(view, cpuId, d);
      if (effLv > ritualLevel) continue;
      if (!canActivateActionElement(cpu, d, view)) continue;

      const elDelta = teamWuXingDelta(d.element, d.level);
      // For ally's face-down cards, only flip if clearly helpful (Gear, Jinn Adviser, Action, or positive Wu Xing)
      if (targetOwnerId !== cpuId) {
        const isHelpfulAllyCard =
          cardHasLore(d, 'Action') ||
          d.id === 'jinn-adviser' ||
          cardHasKeyword(d, 'Gear') ||
          (teamHasSummon && elDelta > 0);
        if (!isHelpfulAllyCard || (difficulty === 'tactical' && elDelta < 0 && d.id !== 'jinn-adviser')) {
          continue;
        }
        return { type: 'ACTIVATE_RITUAL_CARD', slotIndex: i, targetOwnerId };
      }

      if (difficulty === 'tactical' && teamHasSummon && !cardHasLore(d, 'Action') && !cardHasLore(d, 'Land')) {
        const wouldShiftIn =
          !cpu.turnBudgets.shiftUsed &&
          d.type === 'spirit' &&
          summonCard &&
          scoreSpiritForSummon(view, cpuId, slot) > scoreSpiritForSummon(view, cpuId, summonCard) + 3;
        if (elDelta < 0 && !wouldShiftIn && d.id !== 'jinn-adviser' && d.id !== 'blackout') {
          continue;
        }
      }

      return { type: 'ACTIVATE_RITUAL_CARD', slotIndex: i };
    }
  }

  // 4. Summon Spirit from Hand into empty Summon Zone (1/turn)
  if (!cpu.turnBudgets.summonUsed && !summonCard) {
    const summonable = hand.filter((c) => {
      const d = CARD_BY_ID[c.cardId];
      if (!d || d.type !== 'spirit') return false;
      return getEffectiveCardLevel(view, cpuId, d) <= ritualLevel;
    });
    if (summonable.length > 0) {
      summonable.sort((a, b) => scoreSpiritForSummon(view, cpuId, b) - scoreSpiritForSummon(view, cpuId, a));
      return { type: 'SUMMON_FROM_HAND', handInstanceId: summonable[0].instanceId };
    }
  }

  // 5. Shift Ritual <-> Summon (1/turn)
  if (!cpu.turnBudgets.shiftUsed) {
    // 5a. Abyss Rescue: if Summon Zone spirit's level > ritualLevel, rescue it!
    if (summonCard) {
      const sDef = CARD_BY_ID[summonCard.cardId];
      const reqLv = sDef ? getEffectiveCardLevel(view, cpuId, sDef) : 0;
      const wantsAbyss = summonCard.cardId === 'abyssal-god-of-death-cathhol' && cpu.cemetery.length > 0;
      if (reqLv > ritualLevel && !wantsAbyss) {
        // Swap with strongest legal face-up spirit or move into an empty slot
        let bestSwapSlot = -1;
        let bestSwapScore = -999;
        cpu.ritualZones.forEach((slot, idx) => {
          if (slot && !isHiddenCard(slot) && slot.faceUp) {
            const d = CARD_BY_ID[slot.cardId];
            if (d?.type === 'spirit' && getEffectiveCardLevel(view, cpuId, d) <= ritualLevel) {
              const sc = scoreSpiritForSummon(view, cpuId, slot);
              if (sc > bestSwapScore) {
                bestSwapScore = sc;
                bestSwapSlot = idx;
              }
            }
          }
        });
        if (bestSwapSlot >= 0) return { type: 'SHIFT_CARD', ritualSlotIndex: bestSwapSlot };
        if (emptyRitualSlot >= 0) return { type: 'SHIFT_CARD', ritualSlotIndex: emptyRitualSlot };
      }
    }

    // 5b. Fill empty Summon Zone OR upgrade to a much stronger non-fatigued face-up Spirit from Ritual Zone
    const curSummonScore = summonCard ? scoreSpiritForSummon(view, cpuId, summonCard) : -999;
    let bestUpgradeIdx = -1;
    let bestUpgradeScore = summonCard ? curSummonScore + (difficulty === 'tactical' ? 2.5 : 4) : -999;

    cpu.ritualZones.forEach((slot, idx) => {
      if (!slot || isHiddenCard(slot) || !slot.faceUp) return;
      const d = CARD_BY_ID[slot.cardId];
      if (!d || d.type !== 'spirit') return;
      if (getEffectiveCardLevel(view, cpuId, d) > ritualLevel) return;
      const sc = scoreSpiritForSummon(view, cpuId, slot);
      if (sc > bestUpgradeScore) {
        bestUpgradeScore = sc;
        bestUpgradeIdx = idx;
      }
    });

    if (bestUpgradeIdx >= 0) {
      return { type: 'SHIFT_CARD', ritualSlotIndex: bestUpgradeIdx };
    }
  }

  // 6. Trigger Useful Once-Per-Turn Card Abilities
  const fieldCards: { zone: 'summon' | 'ritual'; slotIndex?: number; card: CardInstance }[] = [];
  if (summonCard && summonCard.faceUp) fieldCards.push({ zone: 'summon', card: summonCard });
  cpu.ritualZones.forEach((slot, idx) => {
    if (slot && !isHiddenCard(slot) && slot.faceUp) {
      fieldCards.push({ zone: 'ritual', slotIndex: idx, card: slot });
    }
  });

  for (const fc of fieldCards) {
    if (fc.card.usedAbilityThisTurn) continue;
    const id = fc.card.cardId;

    if (id === 'ast-spn-the-deep-one-bishop' && cpu.deckCount >= 9) {
      return { type: 'USE_CARD_ABILITY', zone: fc.zone, slotIndex: fc.slotIndex };
    }

    if (id === 'our-lady-of-the-crimson-night' && cpu.fortitude >= 10) {
      const spiritInCem = cpu.cemetery.find((c) => CARD_BY_ID[c.cardId]?.type === 'spirit');
      if (spiritInCem) {
        const tDef = CARD_BY_ID[spiritInCem.cardId];
        const cost = cardHasLore(tDef, 'Vampire')
          ? Math.ceil((tDef.fortitude ?? 1) / 2)
          : (tDef.fortitude ?? 1);
        if (cpu.fortitude - cost >= 6) {
          return {
            type: 'USE_CARD_ABILITY',
            zone: fc.zone,
            slotIndex: fc.slotIndex,
            payload: { cemeteryInstanceId: spiritInCem.instanceId },
          };
        }
      }
    }

    if (id === 'avatar-of-xibalba' && fc.card.currentFortitude >= 6) {
      const vampCount = fieldCards.filter((other) => {
        const d = CARD_BY_ID[other.card.cardId];
        return d && cardHasLore(d, 'Vampire');
      }).length;
      if (vampCount >= 2) {
        return {
          type: 'USE_CARD_ABILITY',
          zone: fc.zone,
          slotIndex: fc.slotIndex,
          payload: { damage: 4 },
        };
      }
    }

    if (id === 'bessel-the-home-defender') {
      const ownSet = cpu.ritualZones.findIndex((s) => s !== null && !s.faceUp);
      const oppId = getOpponentIds(view, cpuId).find((oid) =>
        view.players[oid]?.ritualZones.some((s) => s !== null && !s.faceUp)
      );
      const oppSet = oppId ? view.players[oppId].ritualZones.findIndex((s) => s !== null && !s.faceUp) : -1;
      if (ownSet >= 0 && oppSet >= 0) {
        return {
          type: 'USE_CARD_ABILITY',
          zone: fc.zone,
          slotIndex: fc.slotIndex,
          payload: { ownSlotIndex: ownSet, oppSlotIndex: oppSet },
        };
      }
    }

    if (id === 'dyzamite') {
      // Detonate Dyzamite if an opponent has a Spirit we can destroy (<= 5 FORT) or a major Summon threat!
      const goodTargetExists = getOpponentIds(view, cpuId).some((oid) => {
        const op = view.players[oid];
        if (!op) return false;
        const sc = op.summonZone && !isHiddenCard(op.summonZone) ? op.summonZone : null;
        if (sc && (sc.currentFortitude <= 5 || (CARD_BY_ID[sc.cardId]?.level ?? 1) >= 3)) return true;
        return op.ritualZones.some((s) => {
          if (!s || isHiddenCard(s) || !s.faceUp) return false;
          const sd = CARD_BY_ID[s.cardId];
          return sd && sd.id !== 'false-gift' && sd.type === 'spirit' && s.currentFortitude <= 5;
        });
      });
      if (goodTargetExists) {
        return { type: 'USE_CARD_ABILITY', zone: fc.zone, slotIndex: fc.slotIndex };
      }
    }

    if (id === 'abyssal-lure' && hand.length >= 2) {
      const hasSpiritInAbyss = cpu.abyss.some((c) => CARD_BY_ID[c.cardId]?.type === 'spirit');
      if (hasSpiritInAbyss) {
        return { type: 'USE_CARD_ABILITY', zone: fc.zone, slotIndex: fc.slotIndex };
      }
    }

    if (id === 'bath-of-blood' && summonCard) {
      const sDef = CARD_BY_ID[summonCard.cardId];
      const maxFort = sDef?.fortitude ?? 1;
      const isDamagedVamp = sDef && cardHasLore(sDef, 'Vampire') && summonCard.currentFortitude <= maxFort - 3;
      const hasCheapTribute = cpu.ritualZones.some(
        (s) => s && !isHiddenCard(s) && CARD_BY_ID[s.cardId]?.type === 'spirit' && (CARD_BY_ID[s.cardId]?.level ?? 5) <= 2
      );
      if (isDamagedVamp && hasCheapTribute) {
        return { type: 'USE_CARD_ABILITY', zone: fc.zone, slotIndex: fc.slotIndex };
      }
    }

    if (id === 'the-grape-box' && teamHasSummon && hand.length >= 2) {
      const curEl = getEffectiveElement(cpu, fc.card, fc.zone, view);
      const curDelta = teamWuXingDelta(curEl, 4);
      const betterInHand = hand.some((hc) => {
        const hd = CARD_BY_ID[hc.cardId];
        if (!hd || hd.element === 'none') return false;
        return teamWuXingDelta(hd.element, 4) > curDelta + 2;
      });
      if (betterInHand) {
        return { type: 'USE_CARD_ABILITY', zone: fc.zone, slotIndex: fc.slotIndex };
      }
    }

    if (id === 'beastial-tempo' && cpu.fortitude > 4 && summonCard) {
      const sDef = CARD_BY_ID[summonCard.cardId];
      if (sDef && cardHasLore(sDef, 'NMB') && summonCard.enteredFieldOnTurn === view.turnNumber) {
        return { type: 'USE_CARD_ABILITY', zone: fc.zone, slotIndex: fc.slotIndex };
      }
    }

    if (id === 'deep-one-harbinger') {
      const hasFaceDownRitualSpirit = cpu.ritualZones.some(
        (s, idx) =>
          idx !== fc.slotIndex &&
          s &&
          !isHiddenCard(s) &&
          !s.faceUp &&
          CARD_BY_ID[s.cardId]?.type === 'spirit'
      );
      if (hasFaceDownRitualSpirit) {
        return { type: 'USE_CARD_ABILITY', zone: fc.zone, slotIndex: fc.slotIndex };
      }
    }
  }

  // Done with Lay Phase!
  return { type: 'ADVANCE_PHASE' };
}

function chooseCombatPhaseAction(
  view: PlayerViewState,
  cpuId: PlayerId,
  difficulty: CpuDifficulty
): GameAction {
  const cpu = view.players[cpuId];
  const attacker = cpu.summonZone && !isHiddenCard(cpu.summonZone) ? cpu.summonZone : null;
  if (!attacker) return { type: 'ADVANCE_PHASE' };

  const legalTargets = getLegalAttackTargets(view, cpuId);
  if (legalTargets.length === 0) return { type: 'ADVANCE_PHASE' };

  const attackerDef = CARD_BY_ID[attacker.cardId];
  if (!attackerDef) return { type: 'ADVANCE_PHASE' };

  const oppIds = getOpponentIds(view, cpuId);
  const lowestOppFort = Math.min(...oppIds.map((id) => view.players[id]?.fortitude ?? 20));

  const scoreTarget = (ref: CombatTargetRef): number => {
    const opp = view.players[ref.playerId];
    if (ref.zone === 'player') {
      const directAtk = computeSpiritAttackBreakdown(view, cpuId, attacker, 'summon').finalAttack;
      if (directAtk <= 0) return -5;
      return directAtk * 2.5 + (directAtk >= opp.fortitude ? 60 : 8);
    }
    const targetCard =
      ref.zone === 'summon'
        ? opp.summonZone
        : ref.zone === 'land'
          ? (view.format === '2v2' && opp.teamId ? view.teams?.[opp.teamId]?.landZone ?? opp.landZone : opp.landZone)
          : ref.slotIndex !== undefined
            ? opp.ritualZones[ref.slotIndex]
            : null;
    if (!targetCard) return -999;

    // 2v2 Focus-Fire: dropping EITHER opponent to 0 Fortitude wins immediately!
    const isWeakestEnemy = view.format === '2v2' && oppIds.length > 1 && opp.fortitude === lowestOppFort;

    // Face-down set card -> immediate destruction (drops opponent Ritual Level)
    if (isHiddenCard(targetCard) || !targetCard.faceUp) {
      return 6 + (isWeakestEnemy ? 1.5 : 0);
    }

    const targetDef = CARD_BY_ID[targetCard.cardId];
    if (!targetDef || targetDef.type !== 'spirit') {
      // Never destroy a face-up False Gift sitting on the opponent's field: it's debuffing them!
      if (targetDef?.id === 'false-gift') return -50;
      return 7; // Clearing opponent Magic or Land (no overflow damage; only face-up Spirits pass overflow)
    }

    const atkPower = computeSpiritAttackBreakdown(view, cpuId, attacker, 'summon', {
      playerId: ref.playerId,
      card: targetCard,
      zone: ref.zone,
      role: 'attacker',
    }).finalAttack;

    const defPower = computeSpiritAttackBreakdown(
      view,
      ref.playerId,
      targetCard,
      ref.zone === 'summon' ? 'summon' : 'ritual',
      {
        playerId: cpuId,
        card: attacker,
        zone: 'summon',
        role: 'defender',
      }
    ).finalAttack;

    const poisonPre = attackerDef.id === 'poisoned-crab' ? 2 : 0;
    const effTargetFort = Math.max(0, targetCard.currentFortitude - poisonPre);
    const atkSwift = hasSwiftstrikeNow(view, cpuId, attackerDef);
    const atkSlow = cardHasKeyword(attackerDef, 'Slowstrike');
    const defSwift = hasSwiftstrikeNow(view, ref.playerId, targetDef);
    const defSlow = cardHasKeyword(targetDef, 'Slowstrike');
    const atkSpeed = (atkSwift ? 1 : 0) - (atkSlow ? 1 : 0);
    const defSpeed = (defSwift ? 1 : 0) - (defSlow ? 1 : 0);

    const killsDefender = atkPower >= effTargetFort || (poisonPre >= targetCard.currentFortitude);
    const defenderImmortal = cardHasKeyword(targetDef, 'Immortal');
    const attackerImmortal = cardHasKeyword(attackerDef, 'Immortal');
    const defenderActuallyDies = killsDefender && !defenderImmortal;

    const defenderStrikesBack =
      !(poisonPre >= targetCard.currentFortitude) && !(atkSpeed > defSpeed && defenderActuallyDies);
    const attackerDies = defenderStrikesBack && defPower >= attacker.currentFortitude && !attackerImmortal;

    // Any face-up card deals overflow damage to its owner when hit
    const overflowAllowed = true;
    const dealtOverflow = overflowAllowed ? Math.max(0, atkPower - effTargetFort) : 0;
    const takenOverflow = defenderStrikesBack ? Math.max(0, defPower - attacker.currentFortitude) : 0;

    let score = 0;
    if (dealtOverflow >= opp.fortitude) score += 200; // Lethal!
    if (takenOverflow >= cpu.fortitude) score -= 180; // Avoid self-lethal!
    if (defenderActuallyDies) score += 10 + targetDef.level * 2;
    if (attackerDies) score -= 9 + attackerDef.level * 2;
    score += dealtOverflow * (cardHasKeyword(attackerDef, 'Lifelink') ? 3.2 : 2.2);
    if (isWeakestEnemy && dealtOverflow > 0) {
      // Focus-fire bonus: prioritize pushing the lower-Fortitude opponent closer to 0!
      score += 8 + Math.max(0, 10 - (opp.fortitude - dealtOverflow)) * 0.9;
    }
    score -= takenOverflow * 2.5;
    if (!killsDefender && !attackerDies && dealtOverflow === 0) {
      // Chipping damage is mildly positive if we survive cleanly and take little damage
      score += defPower === 0 ? 3 : -1;
    }

    return score;
  };

  // Dissipation X: check if multi-striking Ritual Zone beats best single target (includes ally Gear like Uzi!)
  const dissVal = getEffectiveDissipation(cpu, attackerDef, view);
  const ritualTargets = legalTargets.filter((t) => t.zone === 'ritual');
  if (typeof dissVal === 'number' && dissVal > 1 && ritualTargets.length >= 2) {
    const scoredRitual = ritualTargets
      .map((t) => ({ ref: t, score: scoreTarget(t) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, dissVal);
    const combinedScore = scoredRitual.reduce((s, r) => s + r.score, 0);
    const bestSingle = legalTargets.reduce((best, t) => Math.max(best, scoreTarget(t)), -999);
    if (combinedScore > bestSingle && combinedScore > 0) {
      return { type: 'DECLARE_ATTACK', targets: scoredRitual.map((r) => r.ref) };
    }
  }

  const ranked = legalTargets
    .map((ref) => ({ ref, score: scoreTarget(ref) }))
    .sort((a, b) => b.score - a.score);

  const minAttackThreshold = difficulty === 'casual' ? -4 : 0.5;
  if (ranked[0] && ranked[0].score >= minAttackThreshold) {
    return { type: 'DECLARE_ATTACK', targets: [ranked[0].ref] };
  }

  return { type: 'ADVANCE_PHASE' };
}
