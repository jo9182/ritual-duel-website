import { CARD_BY_ID } from '../data/cardLoader';
import { cardHasKeyword, cardHasLore, elementalModifierValue, getKeywordValue } from './elements';
import {
  canActivateActionElement,
  computeSpiritAttackBreakdown,
  getActivePlayerId,
  getAvailableBlockers,
  getEffectiveCardLevel,
  getEffectiveElement,
  getLegalAttackTargets,
  getRitualLevel,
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
  if (!cpu) return null;

  if (view.phase === 'GAME_OVER') return null;

  // 1. Setup: Cut Opponent Deck
  if (view.phase === 'SETUP_CUT') {
    if (cpu.hasCutOpponentDeck) return null;
    const oppId = view.turnOrder.find((id) => id !== cpuId);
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
    const oppId = view.turnOrder.find((id) => id !== cpuId) ?? cpuId;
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

  // Score each option intelligently based on prompt kind
  const ranked = [...prompt.options].sort((a, b) => {
    const da = CARD_BY_ID[a.cardId];
    const db = CARD_BY_ID[b.cardId];
    const scoreOpt = (opt: typeof a, d: typeof da) => {
      if (!d) return 0;
      if (prompt.kind === 'PLACE_COUNTERS' || prompt.kind === 'DEAL_DAMAGE_TARGET') {
        // Never waste damage clearing a False Gift that is debuffing the opponent!
        if (prompt.kind === 'DEAL_DAMAGE_TARGET' && d.id === 'false-gift' && opt.ownerId !== cpuId) {
          return -50;
        }
        // Target opponent's strongest/highest-ATK Spirit (Summon Zone preferred), avoid hitting own cards
        const isEnemy = opt.ownerId !== cpuId ? 25 : -25;
        const isSummon = opt.sublabel?.includes('Summon') ? 10 : 0;
        return isEnemy + isSummon + (d.attack ?? 0) * 1.5 + d.level * 2;
      }
      if (prompt.kind === 'CURSE_ITEM_TARGET') {
        return opt.ownerId !== cpuId ? 20 + d.level : -10;
      }
      if (prompt.kind === 'DISCARD_THEN_DREDGE' || prompt.kind === 'DISCARD_FOR_ELEMENT' || prompt.kind === 'TRIBUTE_HEAL_SUMMON') {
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
      const rLv = getRitualLevel(cpu);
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
  if (blockers.length === 0) {
    return { type: 'BLOCK_DECISION', acceptBlock: false };
  }

  const cpu = view.players[cpuId];
  const opp = view.players[pending.attackerPlayerId];
  const attacker = opp?.summonZone && !isHiddenCard(opp.summonZone) ? opp.summonZone : null;
  const attackerAtk = attacker
    ? computeSpiritAttackBreakdown(view, pending.attackerPlayerId, attacker, 'summon').finalAttack
    : 4;

  let bestBlocker: CardInstance | null = null;
  let bestScore = difficulty === 'casual' ? -1 : 1;

  for (const b of blockers) {
    const def = CARD_BY_ID[b.cardId];
    if (!def) continue;
    const bZone = cpu.summonZone?.instanceId === b.instanceId ? 'summon' : 'ritual';
    const bAtk = computeSpiritAttackBreakdown(view, cpuId, b, bZone).finalAttack;
    const overflow = Math.max(0, attackerAtk - b.currentFortitude);
    const isLethal = overflow >= cpu.fortitude;
    const survives = b.currentFortitude > attackerAtk || cardHasKeyword(def, 'Immortal');
    const killsAttacker = attacker ? bAtk >= attacker.currentFortitude : false;

    let score = 0;
    if (isLethal) score -= 100;
    if (killsAttacker) score += 12;
    if (survives) score += 6;
    score -= overflow * 2.5;

    // Bonus if protecting a face-up Spirit/Gear in Ritual Zone (don't block to protect a Trap!)
    const protectingTrap = pending.targets.every((t) => {
      if (t.zone !== 'ritual' || t.slotIndex === undefined) return false;
      const s = cpu.ritualZones[t.slotIndex];
      return s && !isHiddenCard(s) && CARD_BY_ID[s.cardId]?.type === 'trap';
    });
    if (protectingTrap) score -= 10;
    else score += 3;

    if (score > bestScore) {
      bestScore = score;
      bestBlocker = b;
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

  // Estimate Wu Xing synergy with currently face-up ritual cards
  for (const slot of cpu.ritualZones) {
    if (!slot || isHiddenCard(slot) || !slot.faceUp || slot.instanceId === card.instanceId) continue;
    const sDef = CARD_BY_ID[slot.cardId];
    if (!sDef) continue;
    const sEl = getEffectiveElement(cpu, slot, 'ritual');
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
  const ritualLevel = getRitualLevel(cpu);
  const hand = cpu.hand.filter((c): c is CardInstance => !isHiddenCard(c));
  const emptyRitualSlot = cpu.ritualZones.findIndex((s) => s === null);
  const summonCard = cpu.summonZone && !isHiddenCard(cpu.summonZone) ? cpu.summonZone : null;
  const summonEl = summonCard ? getEffectiveElement(cpu, summonCard, 'summon') : 'none';

  // 1. Land Action (if unused and helpful)
  if (!cpu.turnBudgets.landUsed) {
    const playableLands = hand.filter((c) => {
      const d = CARD_BY_ID[c.cardId];
      return d && cardHasLore(d, 'Land') && d.level <= ritualLevel;
    });
    if (playableLands.length > 0 && !cpu.landZone) {
      let bestLand = playableLands[0];
      let bestDelta = -99;
      for (const l of playableLands) {
        const d = CARD_BY_ID[l.cardId];
        const delta = summonEl !== 'none' ? elementalModifierValue(d.element, d.level, summonEl) : 0;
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

  // 2. Set or Play to Ritual Zone (1/turn) — critical to build Ritual Level!
  if (!cpu.turnBudgets.setUsed && emptyRitualSlot >= 0 && hand.length > 0) {
    // 2a. Prefer playing a helpful face-up Action / Gear / Adviser / Booster if Ritual Level allows
    let bestFaceUp: { card: CardInstance; score: number } | null = null;
    for (const c of hand) {
      const d = CARD_BY_ID[c.cardId];
      if (!d || d.type === 'trap' || cardHasLore(d, 'Land')) continue;
      const effLv = getEffectiveCardLevel(view, cpuId, d);
      if (effLv > ritualLevel) continue;
      if (!canActivateActionElement(cpu, d)) continue;

      let s = 0;
      if (cardHasLore(d, 'Action')) s += 7;
      if (d.id === 'jinn-adviser' && summonCard) s += 8;
      if (d.id === 'suna-the-merchant' || d.id === 'the-phantom-gunman') s += 6;
      if (cardHasKeyword(d, 'Gear') && summonCard) s += 6;
      if (summonEl !== 'none') {
        const elDelta = elementalModifierValue(d.element, d.level, summonEl);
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

  // 3. Activate/Flip eligible face-down cards already in the Ritual Zone (unlimited/turn)
  for (let i = 0; i < cpu.ritualZones.length; i++) {
    const slot = cpu.ritualZones[i];
    if (!slot || isHiddenCard(slot) || slot.faceUp) continue;
    if (slot.setOnTurn === view.turnNumber) continue;
    const d = CARD_BY_ID[slot.cardId];
    if (!d || d.type === 'trap') continue;
    const effLv = getEffectiveCardLevel(view, cpuId, d);
    if (effLv > ritualLevel) continue;
    if (!canActivateActionElement(cpu, d)) continue;

    if (difficulty === 'tactical' && summonEl !== 'none' && !cardHasLore(d, 'Action') && !cardHasLore(d, 'Land')) {
      const elDelta = elementalModifierValue(d.element, d.level, summonEl);
      // Skip flipping if it would hurt our Summoned Spirit unless it's a much stronger spirit we're about to shift in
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
      const oppId = view.turnOrder.find((oid) => oid !== cpuId);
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

  const scoreTarget = (ref: CombatTargetRef): number => {
    const opp = view.players[ref.playerId];
    const targetCard =
      ref.zone === 'summon'
        ? opp.summonZone
        : ref.zone === 'land'
          ? opp.landZone
          : ref.slotIndex !== undefined
            ? opp.ritualZones[ref.slotIndex]
            : null;
    if (!targetCard) return -999;

    // Face-down set card -> immediate destruction (drops opponent Ritual Level)
    if (isHiddenCard(targetCard) || !targetCard.faceUp) {
      return 6;
    }

    const targetDef = CARD_BY_ID[targetCard.cardId];
    if (!targetDef || targetDef.type !== 'spirit') {
      // Never destroy a face-up False Gift sitting on the opponent's field — it's debuffing them!
      if (targetDef?.id === 'false-gift') return -50;
      const atkPower = computeSpiritAttackBreakdown(view, cpuId, attacker, 'summon', {
        playerId: ref.playerId,
        card: targetCard,
        zone: ref.zone,
        role: 'attacker',
      }).finalAttack;
      return 7 + atkPower * 2 + (atkPower >= opp.fortitude ? 200 : 0); // Shatters card + deals overflow damage!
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
    score -= takenOverflow * 2.5;
    if (!killsDefender && !attackerDies && dealtOverflow === 0) {
      // Chipping damage is mildly positive if we survive cleanly and take little damage
      score += defPower === 0 ? 3 : -1;
    }

    return score;
  };

  // Dissipation X: check if multi-striking Ritual Zone beats best single target
  const dissVal = getKeywordValue(attackerDef, 'Dissipation');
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
