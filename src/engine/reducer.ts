import { CARD_BY_ID, expandDeckToCardIds } from '../data/cardLoader';
import { cardHasKeyword, cardHasLore, getKeywordValue } from './elements';
import {
  areAllies,
  canActivateActionElement,
  computeSpiritAttackBreakdown,
  getActivePlayerId,
  getAvailableAttackTraps,
  getAvailableBlockers,
  getEffectiveCardLevel,
  getEffectiveDissipation,
  getEffectiveLandForPlayer,
  getLegalAttackTargets,
  getOpponentIds,
  getRitualLevel,
  getTeamMemberIds,
  hasFaceUpCardId,
  hasHealingNow,
  hasSwiftstrikeNow,
  isCombatUnlocked,
  isFatigued,
} from './queries';
import {
  ActionResult,
  CardInstance,
  CombatTargetRef,
  EffectChoiceOption,
  GameAction,
  GameFormat,
  GamePhase,
  GameState,
  isFfaFormat,
  LogEntry,
  MatchRules,
  normalizeMatchRules,
  PendingEffectPrompt,
  PlayerId,
  PlayerState,
  TeamId,
  ZoneName,
} from './state';

/** Simple deterministic Mulberry32 PRNG step */
function nextRand(state: GameState): number {
  let t = (state.rngSeed += 0x6d2b79f5);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function shuffleInPlace<T>(arr: T[], state: GameState): void {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand(state) * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

function cloneState(state: GameState): GameState {
  return structuredClone(state);
}

function addLog(
  state: GameState,
  text: string,
  kind: LogEntry['kind'] = 'action'
): void {
  state.log.push({
    id: `log-${state.seq}-${state.log.length}`,
    turn: state.turnNumber,
    phase: state.phase,
    timestamp: Date.now(),
    text,
    kind,
  });
  if (state.log.length > 200) {
    state.log = state.log.slice(-200);
  }
}

function createCardInstance(ownerId: PlayerId, cardId: string, idx: number): CardInstance {
  const def = CARD_BY_ID[cardId];
  return {
    instanceId: `${ownerId}-${cardId}-${idx}`,
    cardId,
    ownerId,
    faceUp: false,
    setOnTurn: null,
    enteredFieldOnTurn: null,
    currentFortitude: def?.fortitude ?? 0,
    hasAttackedThisTurn: false,
    counters: {},
    revealedTo: [],
    usedAbilityThisTurn: false,
  };
}

export interface CreateMatchOptions {
  matchId: string;
  format?: GameFormat;
  rules?: Partial<MatchRules>;
  players: { id: PlayerId; name: string; teamId?: TeamId; deckCards: Record<string, number> }[];
  seed?: number;
  skipSetup?: boolean;
}

export function createInitialGameState(opts: CreateMatchOptions): GameState {
  const format: GameFormat = opts.format ?? (opts.players.length === 4 ? '2v2' : '1v1');
  const rules = normalizeMatchRules(opts.rules);
  const ritualSlotCount = format === '2v2' ? 3 : 5;
  const teams =
    format === '2v2'
      ? {
          teamA: {
            id: 'teamA' as const,
            name: 'Team A (Hexagram)',
            memberIds: opts.players.filter((p, idx) => (p.teamId ?? (idx % 2 === 0 ? 'teamA' : 'teamB')) === 'teamA').map((p) => p.id),
            landZone: null,
          },
          teamB: {
            id: 'teamB' as const,
            name: 'Team B (Hexagram)',
            memberIds: opts.players.filter((p, idx) => (p.teamId ?? (idx % 2 === 0 ? 'teamA' : 'teamB')) === 'teamB').map((p) => p.id),
            landZone: null,
          },
        }
      : undefined;

  const state: GameState = {
    matchId: opts.matchId,
    format,
    rules,
    teams,
    seq: 1,
    turnNumber: 1,
    phase: opts.skipSetup ? 'DRAW' : 'SETUP_CUT',
    turnOrder: opts.players.map((p) => p.id),
    activePlayerIndex: 0,
    players: {},
    pendingCombat: null,
    pendingEffects: [],
    lastRollSummary: null,
    winnerId: null,
    winReason: null,
    log: [],
    rngSeed: opts.seed ?? Math.floor(Date.now() % 1_000_000_007),
  };

  for (let i = 0; i < opts.players.length; i++) {
    const p = opts.players[i];
    const teamId: TeamId | undefined = format === '2v2' ? p.teamId ?? (i % 2 === 0 ? 'teamA' : 'teamB') : undefined;
    const cardIds = expandDeckToCardIds(p.deckCards);
    const deck = cardIds.map((cid, idx) => createCardInstance(p.id, cid, idx));
    shuffleInPlace(deck, state);
    state.players[p.id] = {
      id: p.id,
      name: p.name,
      teamId,
      fortitude: rules.startingFortitude,
      deck,
      hand: [],
      ritualZones: Array.from({ length: ritualSlotCount }, () => null),
      summonZone: null,
      landZone: null,
      cemetery: [],
      abyss: [],
      turnBudgets: {
        setUsed: false,
        shiftUsed: false,
        summonUsed: false,
        landUsed: false,
      },
      hasCompletedFirstDraw: false,
      hasCutOpponentDeck: opts.skipSetup ? true : false,
      initiativeRoll: null,
      pactVote: null,
      tempLoreAtkBuffs: [],
    };
  }

  if (opts.skipSetup) {
    for (const pid of state.turnOrder) {
      drawCards(state, pid, 5, false);
    }
    addLog(
      state,
      format === '2v2'
        ? 'The twin Hexagrams are unrolled! Opening hands drawn. Begin Draw Phase.'
        : 'The parchment is unrolled. Opening hands drawn. Begin Draw Phase.',
      'phase'
    );
  } else {
    addLog(state, 'Decks shuffled. Each duelist must split their opponent’s deck.', 'phase');
  }

  return state;
}

function checkWinConditions(state: GameState): void {
  if (state.phase === 'GAME_OVER' || state.phase === 'PACT_VOTE') return;
  const newlyDefeated = state.turnOrder.filter(
    (pid) => !state.players[pid].eliminated && state.players[pid].fortitude <= 0
  );
  if (newlyDefeated.length === 0) return;

  if (state.format === '2v2' && state.teams) {
    const teamAFell = state.teams.teamA.memberIds.some((pid) => state.players[pid].fortitude <= 0);
    const teamBFell = state.teams.teamB.memberIds.some((pid) => state.players[pid].fortitude <= 0);
    if (teamAFell && teamBFell) {
      state.phase = 'PACT_VOTE';
      for (const pid of state.turnOrder) state.players[pid].pactVote = null;
      addLog(state, 'Both Hexagrams fell to 0 Fortitude simultaneously! Unanimous Pact Vote begins.', 'system');
      return;
    }
    if (teamAFell || teamBFell) {
      const winningTeam: TeamId = teamAFell ? 'teamB' : 'teamA';
      const victim = state.players[newlyDefeated[0]];
      state.winnerId = winningTeam;
      state.winReason = `${victim.name} reached 0 Fortitude. ${state.teams[winningTeam].name} wins the Hexagram Duel!`;
      state.phase = 'GAME_OVER';
      addLog(state, `${state.teams[winningTeam].name} wins the 2v2 Ritual Duel!`, 'system');
      return;
    }
    return;
  }

  for (const pid of newlyDefeated) {
    state.players[pid].eliminated = true;
    state.pendingEffects = state.pendingEffects.filter((e) => e.playerId !== pid);
    if (isFfaFormat(state.format)) {
      addLog(state, `💀 ${state.players[pid].name} reached 0 Fortitude and is eliminated!`, 'system');
    }
  }

  const survivors = state.turnOrder.filter((pid) => !state.players[pid].eliminated);
  if (survivors.length === 0) {
    state.phase = 'PACT_VOTE';
    for (const pid of state.turnOrder) {
      state.players[pid].pactVote = null;
    }
    addLog(
      state,
      'All remaining duelists fell to 0 Fortitude simultaneously! Unanimously agree on a winner or all lose.',
      'system'
    );
    return;
  }

  if (survivors.length === 1) {
    state.winnerId = survivors[0];
    state.winReason = isFfaFormat(state.format)
      ? `${state.players[survivors[0]].name} is the last wizard standing!`
      : `${state.players[newlyDefeated[0]].name} reached 0 Fortitude.`;
    state.phase = 'GAME_OVER';
    addLog(state, `${state.players[survivors[0]].name} wins the Ritual Duel!`, 'system');
  }
}

function drawCards(
  state: GameState,
  playerId: PlayerId,
  count: number,
  checkDeckOut: boolean
): boolean {
  const player = state.players[playerId];
  for (let i = 0; i < count; i++) {
    const top = player.deck.shift();
    if (!top) {
      if (checkDeckOut) {
        if (state.format === '2v2' && state.teams && player.teamId) {
          const winningTeam: TeamId = player.teamId === 'teamA' ? 'teamB' : 'teamA';
          state.winnerId = winningTeam;
          state.winReason = `${player.name} decked out. ${state.teams[winningTeam].name} wins!`;
        } else {
          const opp = getOpponentIds(state, playerId)[0];
          state.winnerId = opp ?? 'DRAW_ALL_LOSE';
          state.winReason = `${player.name} had no cards left to draw.`;
        }
        state.phase = 'GAME_OVER';
        addLog(state, `${player.name} attempted to draw from an empty deck and loses!`, 'system');
      }
      return false;
    }
    top.faceUp = false;
    player.hand.push(top);
  }
  return true;
}

/** Increment D counters on all face-up Blackout / Blackout Anarch cards on the field */
function notifyCardDestroyedOnField(state: GameState): void {
  for (const pid of state.turnOrder) {
    const p = state.players[pid];
    const fieldCards = [p.summonZone, ...p.ritualZones].filter(
      (c): c is CardInstance => c !== null && c.faceUp
    );
    for (const c of fieldCards) {
      if (c.cardId === 'blackout' || c.cardId === 'blackout-the-heavy-metal-anarch') {
        c.counters.D = (c.counters.D ?? 0) + 1;
        const name = CARD_BY_ID[c.cardId]?.name ?? 'Blackout';
        addLog(state, `${name} gains a D counter (now ${c.counters.D}).`, 'effect');
        if (c.cardId === 'blackout' && c.counters.D >= 4) {
          const targetInHandOrDeck =
            p.hand.find((x) => x.cardId === 'blackout-the-heavy-metal-anarch') ??
            p.deck.find((x) => x.cardId === 'blackout-the-heavy-metal-anarch');
          if (targetInHandOrDeck) {
            enqueueEffect(state, {
              kind: 'TRANSFORM_CONFIRM',
              playerId: pid,
              sourceCardId: c.cardId,
              sourceCardName: name,
              sourceInstanceId: c.instanceId,
              keywordTag: 'Transform',
              title: 'Blackout Reached 4 D Counters: Transform!',
              description:
                'Transform: Tribute Blackout (does not count as destruction), transfer all D counters, and lay Blackout the Heavy Metal Anarch in the same zone without Fatigue.',
              options: [
                {
                  instanceId: targetInHandOrDeck.instanceId,
                  cardId: targetInHandOrDeck.cardId,
                  ownerId: pid,
                  sublabel: p.hand.some((x) => x.instanceId === targetInHandOrDeck.instanceId)
                    ? 'From Hand'
                    : 'From Deck (will shuffle)',
                },
              ],
              allowSkip: true,
            });
          } else {
            addLog(
              state,
              `${p.name}'s Blackout reached 4 D counters, but no Blackout the Heavy Metal Anarch remained in hand or deck.`,
              'effect'
            );
          }
        }
      }
    }
  }
}

function attemptTransform(
  state: GameState,
  playerId: PlayerId,
  sourceCard: CardInstance,
  targetCardId: string
): boolean {
  const player = state.players[playerId];
  let targetCard: CardInstance | undefined;
  const handIdx = player.hand.findIndex((c) => c.cardId === targetCardId);
  if (handIdx >= 0) {
    targetCard = player.hand.splice(handIdx, 1)[0];
  } else {
    const deckIdx = player.deck.findIndex((c) => c.cardId === targetCardId);
    if (deckIdx >= 0) {
      targetCard = player.deck.splice(deckIdx, 1)[0];
      shuffleInPlace(player.deck, state);
    }
  }
  if (!targetCard) {
    addLog(
      state,
      `${player.name}'s ${CARD_BY_ID[sourceCard.cardId]?.name} reached Transform threshold, but no ${CARD_BY_ID[targetCardId]?.name} was found in hand or deck.`,
      'effect'
    );
    return false;
  }

  // Transfer all counters & preserve enteredFieldOnTurn (Transform does not cause Fatigue)
  targetCard.counters = { ...sourceCard.counters };
  targetCard.faceUp = true;
  targetCard.enteredFieldOnTurn = sourceCard.enteredFieldOnTurn;
  targetCard.hasAttackedThisTurn = sourceCard.hasAttackedThisTurn;
  targetCard.currentFortitude = CARD_BY_ID[targetCardId]?.fortitude ?? 10;

  // Tribute source card (to cemetery, does not count as destruction)
  const inSummon = player.summonZone?.instanceId === sourceCard.instanceId;
  if (inSummon) {
    player.summonZone = targetCard;
  } else {
    const rIdx = player.ritualZones.findIndex((s) => s?.instanceId === sourceCard.instanceId);
    if (rIdx >= 0) {
      player.ritualZones[rIdx] = targetCard;
    }
  }
  resetCardForGrave(sourceCard);
  player.cemetery.push(sourceCard);

  addLog(
    state,
    `⚡ ${player.name}'s ${CARD_BY_ID[sourceCard.cardId]?.name} TRANSFORMS into ${CARD_BY_ID[targetCardId]?.name}!`,
    'effect'
  );
  return true;
}

function resetCardForGrave(card: CardInstance): void {
  const def = CARD_BY_ID[card.cardId];
  card.faceUp = true;
  card.setOnTurn = null;
  card.enteredFieldOnTurn = null;
  card.hasAttackedThisTurn = false;
  card.counters = {};
  card.revealedTo = [];
  card.usedAbilityThisTurn = false;
  card.currentFortitude = def?.fortitude ?? 0;
}

function enqueueEffect(
  state: GameState,
  prompt: Omit<PendingEffectPrompt, 'id'>
): void {
  state.pendingEffects.push({
    ...prompt,
    id: `eff-${state.seq}-${state.pendingEffects.length}-${Math.random().toString(36).slice(2, 6)}`,
  });
}

function getOpponentFieldSpiritOptions(state: GameState, actorId: PlayerId): EffectChoiceOption[] {
  const opts: EffectChoiceOption[] = [];
  for (const oppId of getOpponentIds(state, actorId)) {
    const opp = state.players[oppId];
    if (opp.summonZone && opp.summonZone.faceUp) {
      const d = CARD_BY_ID[opp.summonZone.cardId];
      if (d?.type === 'spirit') {
        opts.push({
          instanceId: opp.summonZone.instanceId,
          cardId: opp.summonZone.cardId,
          ownerId: oppId,
          sublabel: `${opp.name} · Summon Zone`,
        });
      }
    }
    opp.ritualZones.forEach((slot, idx) => {
      if (slot && slot.faceUp) {
        const d = CARD_BY_ID[slot.cardId];
        if (d?.type === 'spirit') {
          opts.push({
            instanceId: slot.instanceId,
            cardId: slot.cardId,
            ownerId: oppId,
            sublabel: `${opp.name} · Ritual Zone ${idx + 1}`,
          });
        }
      }
    });
  }
  return opts;
}

function sendCardToAbyss(state: GameState, playerId: PlayerId, card: CardInstance): void {
  const player = state.players[playerId];
  const def = CARD_BY_ID[card.cardId];

  // Cetus replacement: "When this card is sent to the abyss send it to the cemetery instead."
  if (card.cardId === 'cetus') {
    resetCardForGrave(card);
    player.cemetery.push(card);
    addLog(state, `Cetus defies the Abyss and drifts into ${player.name}'s Cemetery instead!`, 'abyss');
    return;
  }

  resetCardForGrave(card);
  player.abyss.push(card);
  addLog(state, `${def?.name ?? card.cardId} is cast into ${player.name}'s Abyss!`, 'abyss');

  // Cathhol: "when this card is sent to the abyss recall a card."
  if (card.cardId === 'abyssal-god-of-death-cathhol' && player.cemetery.length > 0) {
    enqueueEffect(state, {
      kind: 'RECALL_CARD',
      playerId,
      sourceCardId: card.cardId,
      sourceCardName: def?.name ?? 'Cathhol',
      title: 'Abyssal God of Death, Cathhol Triggered!',
      description: 'Cathhol was sent to the Abyss. Choose a card from your Cemetery to Recall to your hand.',
      options: player.cemetery.map((c) => ({
        instanceId: c.instanceId,
        cardId: c.cardId,
        ownerId: playerId,
        sublabel: 'In Cemetery',
      })),
      allowSkip: true,
    });
  }
}

function handleFailedVampireRecall(state: GameState, playerId: PlayerId, card: CardInstance): void {
  if (card.cardId !== 'failed-vampire') return;
  const player = state.players[playerId];
  const emptySlots: EffectChoiceOption[] = [];
  if (player.summonZone === null) {
    emptySlots.push({
      instanceId: 'slot-summon',
      cardId: card.cardId,
      ownerId: playerId,
      slotIndex: -1,
      sublabel: 'Summon to Summon Zone',
    });
  }
  player.ritualZones.forEach((s, idx) => {
    if (s === null) {
      emptySlots.push({
        instanceId: `slot-${idx}`,
        cardId: card.cardId,
        ownerId: playerId,
        slotIndex: idx,
        sublabel: `Summon to Ritual Zone ${idx + 1}`,
      });
    }
  });
  if (emptySlots.length > 0) {
    enqueueEffect(state, {
      kind: 'RECALL_SUMMON',
      playerId,
      sourceCardId: card.cardId,
      sourceCardName: 'Failed Vampire',
      sourceInstanceId: card.instanceId,
      keywordTag: 'Recall',
      title: 'Failed Vampire Recalled: Summon to Field?',
      description:
        'Failed Vampire was Recalled! Choose any empty zone on your field (Summon or Ritual) to summon it face-up, or skip to keep it in your hand.',
      options: emptySlots,
      allowSkip: true,
    });
  }
}

/**
 * Destroys a card currently on `ownerId`'s field (Summon, Ritual, or Land).
 * Respects `Immortal` (cannot be sent to Cemetery) and Blackout Anarch tribute-save.
 * Returns true if the card actually left the field via destruction.
 */
function destroyFieldCard(
  state: GameState,
  ownerId: PlayerId,
  card: CardInstance,
  zone: 'summon' | 'ritual' | 'land',
  slotIndex?: number,
  killer?: { playerId: PlayerId; card: CardInstance }
): boolean {
  const owner = state.players[ownerId];
  const def = CARD_BY_ID[card.cardId];
  const wasFaceUp = card.faceUp;

  // Immortal: unable to be destroyed / sent to cemetery by damage
  if (wasFaceUp && def && cardHasKeyword(def, 'Immortal')) {
    card.currentFortitude = Math.max(0, card.currentFortitude);
    addLog(state, `${def.name} is Immortal and refuses to enter the Cemetery!`, 'effect');
    return false;
  }

  // Blackout the Heavy Metal Anarch tribute-save (interactive choice!)
  if (wasFaceUp && card.cardId === 'blackout-the-heavy-metal-anarch' && (zone === 'summon' || zone === 'ritual')) {
    const tributeOpts: EffectChoiceOption[] = [];
    owner.ritualZones.forEach((s, idx) => {
      if (s && s.instanceId !== card.instanceId) {
        tributeOpts.push({
          instanceId: s.instanceId,
          cardId: s.cardId,
          ownerId,
          slotIndex: idx,
          sublabel: `Tribute from Ritual Zone ${idx + 1}`,
        });
      }
    });
    if (tributeOpts.length > 0) {
      card.currentFortitude = 1; // Temporarily hold on field until player decides
      enqueueEffect(state, {
        kind: 'TRIBUTE_SAVE',
        playerId: ownerId,
        sourceCardId: card.cardId,
        sourceCardName: def?.name ?? 'Blackout the Heavy Metal Anarch',
        sourceInstanceId: card.instanceId,
        keywordTag: 'Tribute',
        title: 'Blackout Anarch: Tribute to Survive?',
        description:
          'Blackout the Heavy Metal Anarch would be destroyed! Choose a card in your Ritual Zone to Tribute (does not count as destruction) to negate its destruction and set its Fortitude to 1, or skip to let it be destroyed.',
        options: tributeOpts,
        allowSkip: true,
        fallbackZone: zone,
        fallbackSlotIndex: slotIndex,
      });
      return false;
    }
  }

  // Remove from field
  if (zone === 'summon') owner.summonZone = null;
  else if (zone === 'ritual' && slotIndex !== undefined) owner.ritualZones[slotIndex] = null;
  else if (zone === 'land') {
    if (state.format === '2v2' && state.teams && owner.teamId) {
      state.teams[owner.teamId].landZone = null;
    } else {
      owner.landZone = null;
    }
  }

  resetCardForGrave(card);
  owner.cemetery.push(card);

  addLog(
    state,
    `${owner.name}'s ${wasFaceUp ? def?.name : `set ${def?.name ?? 'card'}`} is destroyed and sent to the Cemetery.`,
    'combat'
  );

  // Unhallowed Ground: when a Ghoul is sent to the Cemetery, Recall that card
  if (def && cardHasLore(def, 'Ghoul')) {
    const land = getEffectiveLandForPlayer(state, ownerId);
    if (land?.def.id === 'unhallowed-ground') {
      const cIdx = owner.cemetery.findIndex((c) => c.instanceId === card.instanceId);
      if (cIdx >= 0) {
        const recalled = owner.cemetery.splice(cIdx, 1)[0];
        owner.hand.push(recalled);
        addLog(
          state,
          `Unhallowed Ground Recalls ${def.name} back to ${owner.name}'s hand!`,
          'effect'
        );
        handleFailedVampireRecall(state, ownerId, recalled);
      }
    }
  }

  // Antediluvian Ooze: when sent to Cemetery, Call an NMB card with level <= time counters
  if (def?.id === 'antediluvian-ooze') {
    const timeCounters = card.counters.time ?? 0;
    if (timeCounters > 0) {
      const nmbOpts: EffectChoiceOption[] = owner.deck
        .filter((c) => {
          const d = CARD_BY_ID[c.cardId];
          return d && cardHasLore(d, 'NMB') && d.level <= timeCounters;
        })
        .map((c) => ({
          instanceId: c.instanceId,
          cardId: c.cardId,
          ownerId,
          sublabel: `Lv.${CARD_BY_ID[c.cardId]?.level} NMB`,
        }));
      if (nmbOpts.length > 0) {
        enqueueEffect(state, {
          kind: 'CALL_CARD',
          playerId: ownerId,
          sourceCardId: def.id,
          sourceCardName: def.name,
          keywordTag: 'Call',
          title: `Antediluvian Ooze (${timeCounters} Time): Call an NMB!`,
          description: `Choose an NMB card of Level ${timeCounters} or lower from your deck to Call to your hand.`,
          options: nmbOpts,
          allowSkip: true,
        });
      }
    }
  }

  // Trigger Trap on destruction (ALL traps trigger on destruction!)
  if (def?.type === 'trap') {
    resolveTrapOnDestruction(state, ownerId, card, def, killer);
  }

  // Trigger Jinn Child when destroyed by opponent (even face down!)
  if (def?.id === 'jinn-child' && killer && killer.playerId !== ownerId) {
    const jinnOptions: EffectChoiceOption[] = owner.deck
      .filter((c) => {
        const d = CARD_BY_ID[c.cardId];
        return d && cardHasLore(d, 'Jinn') && getEffectiveCardLevel(state, ownerId, d) <= 3;
      })
      .map((c) => ({
        instanceId: c.instanceId,
        cardId: c.cardId,
        ownerId,
        sublabel: `Lv.${getEffectiveCardLevel(state, ownerId, CARD_BY_ID[c.cardId])} in Deck`,
      }));

    if (jinnOptions.length > 0) {
      enqueueEffect(state, {
        kind: 'CALL_CARD',
        playerId: ownerId,
        sourceCardId: def.id,
        sourceCardName: def.name,
        keywordTag: 'Call',
        title: 'Jinn Child Triggered: Call a Jinn!',
        description:
          'Jinn Child was destroyed by your opponent! Choose a LV.3 or lower Jinn from your deck to Call to your hand (your deck will shuffle). Enraged Jinn counts its reduced level here while Revenge counters are on the opponent\u2019s field.',
        options: jinnOptions,
        allowSkip: true,
      });
    } else {
      addLog(state, `Jinn Child triggered, but no LV.3 or lower Jinn remained in ${owner.name}'s deck.`, 'effect');
    }

    const spiritTargets = getOpponentFieldSpiritOptions(state, ownerId);
    if (spiritTargets.length > 0) {
      enqueueEffect(state, {
        kind: 'PLACE_COUNTERS',
        playerId: ownerId,
        sourceCardId: def.id,
        sourceCardName: def.name,
        keywordTag: 'Destruction',
        title: 'Jinn Child Destroyed: Place Revenge Counters!',
        description:
          'Jinn Child was destroyed by your opponent! Choose an opponent’s Spirit to receive +2 Revenge counters.',
        options: spiritTargets,
        allowSkip: false,
        counterName: 'revenge',
        counterAmount: 2,
      });
    }
  }

  // Trigger Nine-Eyed Eel when it destroys a card
  if (killer && killer.card.cardId === 'nine-eyed-eel' && def) {
    const kOwner = state.players[killer.playerId];
    const vampOptions: EffectChoiceOption[] = kOwner.deck
      .filter((c) => {
        const d = CARD_BY_ID[c.cardId];
        return d && cardHasLore(d, 'Vampire') && d.level <= def.level;
      })
      .map((c) => ({
        instanceId: c.instanceId,
        cardId: c.cardId,
        ownerId: killer.playerId,
        sublabel: `Lv.${CARD_BY_ID[c.cardId]?.level} Vampire in Deck`,
      }));
    if (vampOptions.length > 0) {
      enqueueEffect(state, {
        kind: 'CALL_CARD',
        playerId: killer.playerId,
        sourceCardId: 'nine-eyed-eel',
        sourceCardName: 'Nine-Eyed Eel',
        title: 'Nine-Eyed Eel Triggered: Call a Vampire!',
        description: `Nine-Eyed Eel destroyed a LV.${def.level} card. Choose a Vampire of LV.${def.level} or lower from your deck (deck shuffles).`,
        options: vampOptions,
        allowSkip: true,
      });
    }
  }

  // Notify Blackout D-counter listeners
  notifyCardDestroyedOnField(state);
  return true;
}

function resolveTrapOnDestruction(
  state: GameState,
  trapOwnerId: PlayerId,
  trapCard: CardInstance,
  def: { id: string; name: string },
  killer?: { playerId: PlayerId; card: CardInstance }
): void {
  const owner = state.players[trapOwnerId];
  addLog(state, `🪤 TRAP TRIGGERED: ${def.name}!`, 'effect');

  if (def.id === 'table-flip') {
    addLog(state, `Table flip! Every card on the field is destroyed!`, 'effect');
    for (const pid of state.turnOrder) {
      const p = state.players[pid];
      if (p.summonZone) {
        const sc = p.summonZone;
        p.summonZone = null;
        resetCardForGrave(sc);
        p.cemetery.push(sc);
      }
      p.ritualZones.forEach((slot, idx) => {
        if (slot) {
          p.ritualZones[idx] = null;
          resetCardForGrave(slot);
          p.cemetery.push(slot);
        }
      });
      if (p.landZone) {
        const lc = p.landZone;
        p.landZone = null;
        resetCardForGrave(lc);
        p.cemetery.push(lc);
      }
    }
    if (state.teams) {
      for (const tid of ['teamA', 'teamB'] as const) {
        const tl = state.teams[tid].landZone;
        if (tl) {
          state.teams[tid].landZone = null;
          resetCardForGrave(tl);
          state.players[tl.ownerId]?.cemetery.push(tl);
        }
      }
    }
    return;
  }

  if (def.id === 'blackpowder-trap' && killer) {
    const kPlayer = state.players[killer.playerId];
    const kName = CARD_BY_ID[killer.card.cardId]?.name ?? 'attacking spirit';
    addLog(state, `Blackpowder Trap detonates and destroys ${kName}!`, 'effect');
    if (kPlayer.summonZone?.instanceId === killer.card.instanceId) {
      destroyFieldCard(state, killer.playerId, killer.card, 'summon');
    } else {
      const rIdx = kPlayer.ritualZones.findIndex((s) => s?.instanceId === killer.card.instanceId);
      if (rIdx >= 0) destroyFieldCard(state, killer.playerId, killer.card, 'ritual', rIdx);
    }
  } else if (def.id === 'musket-trap') {
    const spiritTargets: EffectChoiceOption[] = [];
    for (const pid of state.turnOrder) {
      const p = state.players[pid];
      if (p.summonZone && p.summonZone.faceUp) {
        spiritTargets.push({
          instanceId: p.summonZone.instanceId,
          cardId: p.summonZone.cardId,
          ownerId: pid,
          sublabel: `${p.name}'s Summon Zone`,
        });
      }
      p.ritualZones.forEach((s, idx) => {
        if (s && s.faceUp && CARD_BY_ID[s.cardId]?.type === 'spirit') {
          spiritTargets.push({
            instanceId: s.instanceId,
            cardId: s.cardId,
            ownerId: pid,
            slotIndex: idx,
            sublabel: `${p.name}'s Ritual ${idx + 1}`,
          });
        }
      });
    }
    if (spiritTargets.length > 0) {
      enqueueEffect(state, {
        kind: 'DEAL_DAMAGE_TARGET',
        playerId: trapOwnerId,
        sourceCardId: def.id,
        sourceCardName: def.name,
        keywordTag: 'Destruction',
        title: 'Trap Triggered: Musket Trap!',
        description: 'Choose a Spirit on the field to deal 5 damage to.',
        options: spiritTargets,
        allowSkip: false,
        damageAmount: 5,
      });
    }
  } else if (def.id === 'false-gift') {
    const oppId = killer?.playerId ?? getOpponentIds(state, trapOwnerId)[0];
    if (oppId) {
      const opp = state.players[oppId];
      let freeSlot = opp.ritualZones.findIndex((s) => s === null);
      if (freeSlot < 0) {
        // Updated ruling: "if there is no free zone, make one through destruction."
        const victimSlot = opp.ritualZones.findIndex((s) => s !== null && s.cardId !== 'false-gift');
        const destroyIdx = victimSlot >= 0 ? victimSlot : 0;
        const victim = opp.ritualZones[destroyIdx];
        if (victim) {
          addLog(
            state,
            `False Gift has no free zone, so it destroys ${CARD_BY_ID[victim.cardId]?.name ?? 'a Ritual card'} in ${opp.name}'s Ritual Zone ${destroyIdx + 1} to make room!`,
            'effect'
          );
          destroyFieldCard(state, oppId, victim, 'ritual', destroyIdx);
        }
        freeSlot = opp.ritualZones.findIndex((s) => s === null);
      }
      if (freeSlot >= 0) {
        const cIdx = owner.cemetery.findIndex((c) => c.instanceId === trapCard.instanceId);
        if (cIdx >= 0) {
          const gift = owner.cemetery.splice(cIdx, 1)[0];
          gift.faceUp = true;
          opp.ritualZones[freeSlot] = gift;
          addLog(
            state,
            `False Gift slips into ${opp.name}'s Ritual Zone ${freeSlot + 1} (degenerating their Summoned Spirit)!`,
            'effect'
          );
        }
      }
    }
  } else if (def.id === 'possessed-pot') {
    if (killer) {
      killer.card.currentFortitude -= 3;
      addLog(
        state,
        `Possessed Pot deals 3 damage to ${CARD_BY_ID[killer.card.cardId]?.name}!`,
        'effect'
      );
      if (killer.card.currentFortitude <= 0) {
        const kPlayer = state.players[killer.playerId];
        if (kPlayer.summonZone?.instanceId === killer.card.instanceId) {
          destroyFieldCard(state, killer.playerId, killer.card, 'summon');
        }
      }
    }
    const itemTargets: EffectChoiceOption[] = [];
    for (const pid of state.turnOrder) {
      const p = state.players[pid];
      p.ritualZones.forEach((s, idx) => {
        if (s && s.faceUp) {
          const d = CARD_BY_ID[s.cardId];
          if (d && cardHasLore(d, 'Item')) {
            itemTargets.push({
              instanceId: s.instanceId,
              cardId: s.cardId,
              ownerId: pid,
              slotIndex: idx,
              sublabel: `${p.name}'s Ritual ${idx + 1}`,
            });
          }
        }
      });
    }
    if (itemTargets.length > 0) {
      enqueueEffect(state, {
        kind: 'CURSE_ITEM_TARGET',
        playerId: trapOwnerId,
        sourceCardId: def.id,
        sourceCardName: def.name,
        keywordTag: 'Destruction',
        title: 'Possessed Pot: Curse an Item!',
        description:
          'Choose a face-up Item on the field. Every Restoration Phase it will deal 5 damage to its controller’s Summoned Spirit.',
        options: itemTargets,
        allowSkip: true,
      });
    }
  } else if (def.id === 'sinister-table-turn') {
    addLog(
      state,
      `Sinister Table-Turn triggers! (Use Table Override if redirecting a multi-target combat mid-attack.)`,
      'effect'
    );
  } else if (def.id === 'supplement-briar-snare' && killer) {
    killer.card.currentFortitude -= 3;
    killer.card.counters.revenge = (killer.card.counters.revenge ?? 0) + 1;
    addLog(
      state,
      `Explosive Letter deals 3 damage and places 1 Revenge counter on ${CARD_BY_ID[killer.card.cardId]?.name}!`,
      'effect'
    );
    if (killer.card.currentFortitude <= 0) {
      const kPlayer = state.players[killer.playerId];
      if (kPlayer.summonZone?.instanceId === killer.card.instanceId) {
        destroyFieldCard(state, killer.playerId, killer.card, 'summon');
      }
    }
  } else if (def.id === 'supplement-grudge-seal') {
    const spiritTargets = getOpponentFieldSpiritOptions(state, trapOwnerId);
    if (spiritTargets.length > 0) {
      enqueueEffect(state, {
        kind: 'PLACE_COUNTERS',
        playerId: trapOwnerId,
        sourceCardId: def.id,
        sourceCardName: def.name,
        title: 'Trap Triggered: Wax Seal of Grudges!',
        description: 'Choose an opponent’s Spirit to receive +2 Revenge counters.',
        options: spiritTargets,
        allowSkip: false,
        counterName: 'revenge',
        counterAmount: 2,
      });
    }
    const recallOpts: EffectChoiceOption[] = owner.cemetery
      .filter((c) => {
        const d = CARD_BY_ID[c.cardId];
        return d && d.type === 'spirit' && d.level <= 2;
      })
      .map((c) => ({
        instanceId: c.instanceId,
        cardId: c.cardId,
        ownerId: trapOwnerId,
        sublabel: 'In Cemetery',
      }));
    if (recallOpts.length > 0) {
      enqueueEffect(state, {
        kind: 'RECALL_CARD',
        playerId: trapOwnerId,
        sourceCardId: def.id,
        sourceCardName: def.name,
        title: 'Wax Seal of Grudges: Recall!',
        description: 'Choose a LV.2 or lower Spirit from your Cemetery to Recall to your hand.',
        options: recallOpts,
        allowSkip: true,
      });
    }
  } else if (def.id === 'supplement-abyssal-undertow') {
    if (owner.abyss.length > 0) {
      enqueueEffect(state, {
        kind: 'DREDGE_CARD',
        playerId: trapOwnerId,
        sourceCardId: def.id,
        sourceCardName: def.name,
        title: 'Trap Triggered: Abyssal Undertow!',
        description: 'Choose a card from your Abyss to Dredge to your hand.',
        options: owner.abyss.map((c) => ({
          instanceId: c.instanceId,
          cardId: c.cardId,
          ownerId: trapOwnerId,
          sublabel: 'In Abyss',
        })),
        allowSkip: true,
      });
    }
    const oppId = killer?.playerId ?? getOpponentIds(state, trapOwnerId)[0];
    if (oppId) {
      state.players[oppId].fortitude -= 2;
      addLog(state, `Abyssal Undertow drains 2 Fortitude from ${state.players[oppId].name}.`, 'effect');
      checkWinConditions(state);
    }
  }
}

function resolveOnEnterEffects(
  state: GameState,
  playerId: PlayerId,
  card: CardInstance
): void {
  const player = state.players[playerId];
  const def = CARD_BY_ID[card.cardId];
  if (!def) return;

  if (def.id === 'suna-the-merchant') {
    const opts: EffectChoiceOption[] = player.deck
      .filter((c) => {
        const d = CARD_BY_ID[c.cardId];
        return d && d.type === 'magic' && cardHasLore(d, 'Item');
      })
      .map((c) => ({
        instanceId: c.instanceId,
        cardId: c.cardId,
        ownerId: playerId,
        sublabel: 'Item Magic in Deck',
      }));
    if (opts.length > 0) {
      enqueueEffect(state, {
        kind: 'CALL_CARD',
        playerId,
        sourceCardId: def.id,
        sourceCardName: def.name,
        title: 'Suna the Merchant: Call an Item!',
        description: 'Choose a Magic card with Item lore from your deck to add to your hand (deck shuffles).',
        options: opts,
        allowSkip: true,
      });
    } else {
      addLog(state, `Suna the Merchant triggered, but no Item Magic cards remained in ${player.name}'s deck.`, 'effect');
    }
  }

  if (def.id === 'the-phantom-gunman') {
    const opts: EffectChoiceOption[] = player.deck
      .filter((c) => {
        const d = CARD_BY_ID[c.cardId];
        return d && cardHasLore(d, 'Firearm');
      })
      .map((c) => ({
        instanceId: c.instanceId,
        cardId: c.cardId,
        ownerId: playerId,
        sublabel: 'Firearm in Deck',
      }));
    if (opts.length > 0) {
      enqueueEffect(state, {
        kind: 'CALL_CARD',
        playerId,
        sourceCardId: def.id,
        sourceCardName: def.name,
        title: 'The Phantom Gunman: Call a Firearm!',
        description: 'Choose a card with Firearm lore from your deck to add to your hand (deck shuffles).',
        options: opts,
        allowSkip: true,
      });
    } else {
      addLog(state, `The Phantom Gunman triggered, but no Firearm cards remained in ${player.name}'s deck.`, 'effect');
    }
  }

  if (def.id === 'supplement-sunas-wax-candle') {
    drawCards(state, playerId, 2, true);
    if (player.summonZone) {
      player.summonZone.counters.tempAtkMod = (player.summonZone.counters.tempAtkMod ?? 0) + 3;
    }
    addLog(state, `Suna's Wax Candle draws 2 cards and grants +3 ATK to ${player.name}'s Summoned Spirit.`, 'effect');
  }

  if (def.id === 'recall') {
    if (player.cemetery.length > 0) {
      enqueueEffect(state, {
        kind: 'RECALL_CARD',
        playerId,
        sourceCardId: def.id,
        sourceCardName: def.name,
        keywordTag: 'Recall',
        title: 'Recall: Choose a Card from Cemetery!',
        description: 'Choose any card from your Cemetery to Recall back to your hand.',
        options: player.cemetery.map((c) => ({
          instanceId: c.instanceId,
          cardId: c.cardId,
          ownerId: playerId,
          sublabel: 'In Cemetery',
        })),
        allowSkip: true,
      });
    } else {
      addLog(state, `Recall activated, but ${player.name}'s Cemetery is empty.`, 'effect');
    }
  }

  if (def.id === 'forget') {
    if (player.deck.length > 0) {
      enqueueEffect(state, {
        kind: 'SEND_DECK_TO_CEMETERY',
        playerId,
        sourceCardId: def.id,
        sourceCardName: def.name,
        keywordTag: 'Action',
        title: 'Forget: Send a Card to Cemetery!',
        description: 'Choose any card from your deck to send to your Cemetery (your deck will shuffle).',
        options: player.deck.map((c) => ({
          instanceId: c.instanceId,
          cardId: c.cardId,
          ownerId: playerId,
          sublabel: `Lv.${CARD_BY_ID[c.cardId]?.level ?? 1} in Deck`,
        })),
        allowSkip: true,
      });
    } else {
      addLog(state, `Forget activated, but ${player.name}'s deck is empty.`, 'effect');
    }
  }

  if (def.id === 'face-of-fire') {
    // Destroy any older Face of Fire in Ritual Zone
    player.ritualZones.forEach((slot, idx) => {
      if (slot && slot.faceUp && slot.cardId === 'face-of-fire' && slot.instanceId !== card.instanceId) {
        destroyFieldCard(state, playerId, slot, 'ritual', idx);
      }
    });
    addLog(state, `Face of Fire turns ${player.name}'s Summoned Spirit into Fire element!`, 'effect');
  }

  if (def.id === 'gift-of-the-three-eyed-tribe') {
    const landOpts: EffectChoiceOption[] = [];
    for (const c of player.deck) {
      const d = CARD_BY_ID[c.cardId];
      if (d && cardHasLore(d, 'Land')) {
        landOpts.push({ instanceId: c.instanceId, cardId: c.cardId, ownerId: playerId, sublabel: 'In Deck (Call)' });
      }
    }
    for (const c of player.cemetery) {
      const d = CARD_BY_ID[c.cardId];
      if (d && cardHasLore(d, 'Land')) {
        landOpts.push({ instanceId: c.instanceId, cardId: c.cardId, ownerId: playerId, sublabel: 'In Cemetery (Recall)' });
      }
    }
    for (const c of player.abyss) {
      const d = CARD_BY_ID[c.cardId];
      if (d && cardHasLore(d, 'Land')) {
        landOpts.push({ instanceId: c.instanceId, cardId: c.cardId, ownerId: playerId, sublabel: 'In Abyss (Dredge)' });
      }
    }
    const rIdx = player.ritualZones.findIndex((s) => s?.instanceId === card.instanceId);
    if (landOpts.length > 0) {
      enqueueEffect(state, {
        kind: 'FETCH_LAND_ANYWHERE',
        playerId,
        sourceCardId: def.id,
        sourceCardName: def.name,
        keywordTag: 'Call',
        title: 'Gift of the Three-Eyed Tribe: Fetch a Land!',
        description: 'Call, Recall, or Dredge a Land card to your hand, then this card is destroyed.',
        options: landOpts,
        allowSkip: true,
        destroySourceAfter: true,
        sourceInstanceId: card.instanceId,
        sourceZone: 'ritual',
        sourceSlotIndex: rIdx >= 0 ? rIdx : undefined,
      });
    } else {
      addLog(state, `Gift of the Three-Eyed Tribe found no Land cards in Deck, Cemetery, or Abyss.`, 'effect');
      if (rIdx >= 0) destroyFieldCard(state, playerId, card, 'ritual', rIdx);
    }
  }

  if (def.id === 'open-information') {
    const ownSet = player.ritualZones.filter((s) => s !== null && !s.faceUp && s.instanceId !== card.instanceId) as CardInstance[];
    const oppTargets: EffectChoiceOption[] = [];
    for (const oid of getOpponentIds(state, playerId)) {
      const opp = state.players[oid];
      opp.ritualZones.forEach((s, idx) => {
        if (s && !s.faceUp) {
          oppTargets.push({
            instanceId: s.instanceId,
            cardId: s.cardId,
            ownerId: oid,
            slotIndex: idx,
            sublabel: `${opp.name}'s Set Card (Ritual ${idx + 1})`,
            isHiddenTarget: true,
          });
        }
      });
    }
    const count = Math.min(ownSet.length, oppTargets.length);
    if (count > 0) {
      const oppIds = getOpponentIds(state, playerId);
      for (let i = 0; i < count; i++) {
        for (const oid of oppIds) {
          if (!ownSet[i].revealedTo.includes(oid)) ownSet[i].revealedTo.push(oid);
        }
      }
      addLog(state, `Open Information reveals ${count} of ${player.name}'s set card(s) to Scry ${count}!`, 'effect');
      for (let i = 0; i < count; i++) {
        enqueueEffect(state, {
          kind: 'SCRY_PEEK',
          playerId,
          sourceCardId: def.id,
          sourceCardName: def.name,
          keywordTag: 'Scry',
          title: `Open Information: Scry (${i + 1}/${count})!`,
          description: 'Choose a face-down opponent Ritual card to peek at.',
          options: oppTargets,
          allowSkip: true,
        });
      }
    } else {
      addLog(state, `Open Information activated, but no set cards were available to exchange.`, 'effect');
    }
  }

  if (def.id === 'recast') {
    const faceUpOpts: EffectChoiceOption[] = [];
    if (player.summonZone && player.summonZone.faceUp && player.summonZone.instanceId !== card.instanceId) {
      faceUpOpts.push({
        instanceId: player.summonZone.instanceId,
        cardId: player.summonZone.cardId,
        ownerId: playerId,
        sublabel: 'Summon Zone',
      });
    }
    player.ritualZones.forEach((s, idx) => {
      if (s && s.faceUp && s.instanceId !== card.instanceId && s.cardId !== 'recast') {
        faceUpOpts.push({
          instanceId: s.instanceId,
          cardId: s.cardId,
          ownerId: playerId,
          slotIndex: idx,
          sublabel: `Ritual Zone ${idx + 1}`,
        });
      }
    });
    if (faceUpOpts.length > 0) {
      enqueueEffect(state, {
        kind: 'RECAST_TARGET',
        playerId,
        sourceCardId: def.id,
        sourceCardName: def.name,
        title: 'Recast: Repeat an On-Summon / Activation Effect!',
        description: 'Choose a face-up card on your field to activate its on-summon or activation effect again.',
        options: faceUpOpts,
        allowSkip: true,
      });
    }
  }

  if (def.id === 'offering') {
    const myIdx = player.ritualZones.findIndex((s) => s?.instanceId === card.instanceId);
    if (myIdx >= 0) {
      const adj = [myIdx - 1, myIdx + 1].filter(
        (idx) => idx >= 0 && idx < player.ritualZones.length && player.ritualZones[idx] === null
      );
      for (const slotIdx of adj) {
        const tok = createCardInstance(playerId, 'offering-token', state.seq * 10 + slotIdx);
        tok.faceUp = true;
        tok.enteredFieldOnTurn = state.turnNumber;
        player.ritualZones[slotIdx] = tok;
      }
      if (adj.length > 0) {
        addLog(state, `Offering spawns ${adj.length} Wood Offering Token(s) in adjacent Ritual Zone(s)!`, 'effect');
      }
    }
  }

  if (def.id === 'table-flip') {
    addLog(state, `Table flip! Every card on the field is destroyed!`, 'effect');
    for (const pid of state.turnOrder) {
      const p = state.players[pid];
      if (p.summonZone) {
        const sc = p.summonZone;
        p.summonZone = null;
        resetCardForGrave(sc);
        p.cemetery.push(sc);
      }
      p.ritualZones.forEach((slot, idx) => {
        if (slot) {
          p.ritualZones[idx] = null;
          resetCardForGrave(slot);
          p.cemetery.push(slot);
        }
      });
      if (p.landZone) {
        const lc = p.landZone;
        p.landZone = null;
        resetCardForGrave(lc);
        p.cemetery.push(lc);
      }
    }
    if (state.teams) {
      for (const tid of ['teamA', 'teamB'] as const) {
        const tl = state.teams[tid].landZone;
        if (tl) {
          state.teams[tid].landZone = null;
          resetCardForGrave(tl);
          state.players[tl.ownerId]?.cemetery.push(tl);
        }
      }
    }
  }

  if (def.id === 'double-set') {
    const openSlots = player.ritualZones.filter((s) => s === null).length;
    const setCount = Math.min(2, openSlots, player.hand.length);
    if (setCount > 0) {
      const handOpts: EffectChoiceOption[] = player.hand.map((c) => ({
        instanceId: c.instanceId,
        cardId: c.cardId,
        ownerId: playerId,
        sublabel: 'Hand -> Set Face-Down',
      }));
      for (let i = 0; i < setCount; i++) {
        enqueueEffect(state, {
          kind: 'SET_FROM_HAND',
          playerId,
          sourceCardId: def.id,
          sourceCardName: def.name,
          title: `Double set (${i + 1}/${setCount}): Set a Card!`,
          description: 'Choose a card from your hand to Set face-down in an open Ritual Zone.',
          options: handOpts,
          allowSkip: true,
        });
      }
    } else {
      addLog(state, `Double set activated, but no open Ritual Zones or hand cards were available.`, 'effect');
    }
  }

  if (def.id === 'call-for-help') {
    const hasOpenSlot = !player.summonZone || player.ritualZones.some((s) => s === null);
    const humanOpts: EffectChoiceOption[] = hasOpenSlot
      ? player.hand
          .filter((c) => {
            const cDef = CARD_BY_ID[c.cardId];
            return cDef && cDef.type === 'spirit' && cDef.level <= 3 && cardHasLore(cDef, 'Human');
          })
          .map((c) => ({
            instanceId: c.instanceId,
            cardId: c.cardId,
            ownerId: playerId,
            sublabel: !player.summonZone ? 'Summon to Summon Zone' : 'Summon to Ritual Zone',
          }))
      : [];
    if (humanOpts.length > 0) {
      enqueueEffect(state, {
        kind: 'SUMMON_HUMAN_FREE',
        playerId,
        sourceCardId: def.id,
        sourceCardName: def.name,
        title: 'Call For help: Summon a Human Spirit!',
        description: 'Choose a LV.3 or lower Spirit with Human lore from your hand to summon immediately.',
        options: humanOpts,
        allowSkip: true,
      });
    } else {
      addLog(state, `Call For help found no LV.3 or lower Human Spirit in ${player.name}'s hand (or no open zone).`, 'effect');
    }
  }

  if (def.id === 'edge-of-the-abyss') {
    const top = player.deck.shift();
    if (top) {
      sendCardToAbyss(state, playerId, top);
      addLog(state, `Edge of the Abyss sends the top card of ${player.name}'s deck into the Abyss (face down).`, 'abyss');
    }
  }
}

function resolveCombat(state: GameState): void {
  const pending = state.pendingCombat;
  if (!pending) return;

  const attackerPlayer = state.players[pending.attackerPlayerId];
  const attacker = attackerPlayer.summonZone;
  if (!attacker || attacker.instanceId !== pending.attackerInstanceId) {
    state.pendingCombat = null;
    return;
  }
  const attackerDef = CARD_BY_ID[attacker.cardId];
  if (!attackerDef) {
    state.pendingCombat = null;
    return;
  }

  attacker.hasAttackedThisTurn = true;

  // If blocked / redirected to a Blocker or Varney, replace targets with that blocker
  let targets = pending.targets;
  if (pending.blockedByInstanceId) {
    for (const oppId of getOpponentIds(state, pending.attackerPlayerId)) {
      const opp = state.players[oppId];
      if (opp.summonZone?.instanceId === pending.blockedByInstanceId) {
        targets = [{ playerId: oppId, zone: 'summon', instanceId: opp.summonZone.instanceId }];
      } else {
        const rIdx = opp.ritualZones.findIndex((s) => s?.instanceId === pending.blockedByInstanceId);
        if (rIdx >= 0) {
          targets = [
            {
              playerId: oppId,
              zone: 'ritual',
              slotIndex: rIdx,
              instanceId: pending.blockedByInstanceId,
            },
          ];
        }
      }
    }
  }

  // Dissipation X: attacks done simultaneously using pre-combat attacking stats
  const preCombatBaseAtk = computeSpiritAttackBreakdown(
    state,
    pending.attackerPlayerId,
    attacker,
    'summon'
  ).finalAttack;
  let totalRetaliationDamage = 0;

  for (const targetRef of targets) {
    const defPlayer = state.players[targetRef.playerId];
    if (!defPlayer) continue;

    // Direct Attack straight at an opponent's Fortitude (when Direct Attack rule is enabled)
    if (targetRef.zone === 'player') {
      const directAtk =
        targets.length > 1
          ? preCombatBaseAtk
          : computeSpiritAttackBreakdown(state, pending.attackerPlayerId, attacker, 'summon')
              .finalAttack;
      addLog(
        state,
        `⚔️ ${attackerDef.name} strikes ${defPlayer.name} directly for ${directAtk} damage!`,
        'combat'
      );
      if (directAtk > 0) {
        applyOverflowDamage(
          state,
          pending.attackerPlayerId,
          attackerDef,
          targetRef.playerId,
          directAtk
        );
      }
      continue;
    }

    const targetCard =
      targetRef.zone === 'summon'
        ? defPlayer.summonZone
        : targetRef.zone === 'land'
          ? state.format === '2v2' && state.teams && defPlayer.teamId
            ? state.teams[defPlayer.teamId].landZone
            : defPlayer.landZone
          : targetRef.slotIndex !== undefined
            ? defPlayer.ritualZones[targetRef.slotIndex]
            : null;

    if (!targetCard) continue;
    const targetDef = CARD_BY_ID[targetCard.cardId];

    // Attacking a face-down Set card: immediately destroyed (triggers Trap!)
    if (!targetCard.faceUp) {
      addLog(
        state,
        `${attackerDef.name} strikes a face-down card in ${defPlayer.name}'s ${targetRef.zone} zone!`,
        'combat'
      );
      destroyFieldCard(state, targetRef.playerId, targetCard, targetRef.zone, targetRef.slotIndex, {
        playerId: pending.attackerPlayerId,
        card: attacker,
      });
      continue;
    }

    // Face-up Land or Magic card (no fortitude) -> immediately destroyed (no overflow: only face-up Spirits pass overflow)
    if (!targetDef || targetDef.type !== 'spirit') {
      addLog(state, `${attackerDef.name} shatters ${targetDef?.name ?? 'card'}!`, 'combat');
      destroyFieldCard(state, targetRef.playerId, targetCard, targetRef.zone, targetRef.slotIndex, {
        playerId: pending.attackerPlayerId,
        card: attacker,
      });
      continue;
    }

    // Spirit vs Spirit combat
    const atkBreakdown = computeSpiritAttackBreakdown(
      state,
      pending.attackerPlayerId,
      attacker,
      'summon',
      {
        playerId: targetRef.playerId,
        card: targetCard,
        zone: targetRef.zone,
        role: 'attacker',
      }
    );
    const atkPower = targets.length > 1 ? preCombatBaseAtk : atkBreakdown.finalAttack;

    const defBreakdown = computeSpiritAttackBreakdown(
      state,
      targetRef.playerId,
      targetCard,
      targetRef.zone === 'summon' ? 'summon' : 'ritual',
      {
        playerId: pending.attackerPlayerId,
        card: attacker,
        zone: 'summon',
        role: 'defender',
      }
    );
    const defPower = defBreakdown.finalAttack;

    addLog(
      state,
      `⚔️ ${attackerDef.name} (${atkPower} ATK) clashes with ${targetDef.name} (${defPower} ATK / ${targetCard.currentFortitude} FORT)!`,
      'combat'
    );

    // Poisoned Crab pre-strike: "When this card attacks deal 2 damage to the attack target first."
    if (attackerDef.id === 'poisoned-crab') {
      targetCard.currentFortitude -= 2;
      addLog(state, `Poisoned Crab sprays aerosol venom for 2 pre-combat damage!`, 'effect');
      if (targetCard.currentFortitude <= 0) {
        const bleedMode = state.rules?.damageBleed ?? 'summon-only';
        const poisonOverflowAllowed =
          bleedMode === 'all-faceup' || (bleedMode === 'summon-only' && targetRef.zone === 'summon');
        const overflow = poisonOverflowAllowed ? Math.max(0, atkPower) : 0;
        destroyFieldCard(state, targetRef.playerId, targetCard, targetRef.zone, targetRef.slotIndex, {
          playerId: pending.attackerPlayerId,
          card: attacker,
        });
        if (overflow > 0) {
          applyOverflowDamage(state, pending.attackerPlayerId, attackerDef, targetRef.playerId, overflow);
        }
        continue;
      }
    }

    const atkSwift = hasSwiftstrikeNow(state, pending.attackerPlayerId, attackerDef);
    const atkSlow = cardHasKeyword(attackerDef, 'Slowstrike');
    const defSwift = hasSwiftstrikeNow(state, targetRef.playerId, targetDef);
    const defSlow = cardHasKeyword(targetDef, 'Slowstrike');

    const atkSpeed = (atkSwift ? 1 : 0) - (atkSlow ? 1 : 0);
    const defSpeed = (defSwift ? 1 : 0) - (defSlow ? 1 : 0);

    // Respect match Damage Bleed rule (all face-up, summon-only, or none)
    const bleedMode = state.rules?.damageBleed ?? 'summon-only';
    const overflowAllowed =
      bleedMode === 'none'
        ? false
        : bleedMode === 'summon-only'
          ? targetCard.faceUp && targetRef.zone === 'summon'
          : targetCard.faceUp;
    const atkOverflowAllowed = bleedMode !== 'none';
    const targetFieldZone = targetRef.zone;

    const dealAttackerStrike = () => {
      const remainingFort = Math.max(0, targetCard.currentFortitude);
      const overflow = overflowAllowed && atkPower > remainingFort ? atkPower - remainingFort : 0;
      targetCard.currentFortitude = Math.max(0, targetCard.currentFortitude - atkPower);

      let defenderKilled = false;
      if (targetCard.currentFortitude <= 0) {
        defenderKilled = destroyFieldCard(
          state,
          targetRef.playerId,
          targetCard,
          targetFieldZone,
          targetRef.slotIndex,
          { playerId: pending.attackerPlayerId, card: attacker }
        );
      }
      // Immortal still passes overflow damage to controller when attacked!
      if (overflow > 0) {
        applyOverflowDamage(state, pending.attackerPlayerId, attackerDef, targetRef.playerId, overflow);
      }
      return defenderKilled;
    };

    const dealDefenderStrike = () => {
      if (targets.length > 1) {
        totalRetaliationDamage += defPower;
        return false;
      }
      const remAtkFort = Math.max(0, attacker.currentFortitude);
      const atkOverflow = atkOverflowAllowed && defPower > remAtkFort ? defPower - remAtkFort : 0;
      attacker.currentFortitude = Math.max(0, attacker.currentFortitude - defPower);
      let attackerKilled = false;
      if (attacker.currentFortitude <= 0) {
        attackerKilled = destroyFieldCard(state, pending.attackerPlayerId, attacker, 'summon', undefined, {
          playerId: targetRef.playerId,
          card: targetCard,
        });
      }
      if (atkOverflow > 0) {
        applyOverflowDamage(state, targetRef.playerId, targetDef, pending.attackerPlayerId, atkOverflow);
      }
      return attackerKilled;
    };

    if (atkSpeed > defSpeed) {
      const defDied = dealAttackerStrike();
      if (!defDied) dealDefenderStrike();
    } else if (defSpeed > atkSpeed) {
      const atkDied = dealDefenderStrike();
      if (!atkDied) dealAttackerStrike();
    } else {
      // Simultaneous combat
      dealAttackerStrike();
      dealDefenderStrike();
    }
  }

  // Apply accumulated Dissipation simultaneous retaliation damage
  if (targets.length > 1 && totalRetaliationDamage > 0 && attackerPlayer.summonZone?.instanceId === attacker.instanceId) {
    const remAtkFort = Math.max(0, attacker.currentFortitude);
    const atkOverflow = totalRetaliationDamage > remAtkFort ? totalRetaliationDamage - remAtkFort : 0;
    attacker.currentFortitude = Math.max(0, attacker.currentFortitude - totalRetaliationDamage);
    if (attacker.currentFortitude <= 0) {
      destroyFieldCard(state, pending.attackerPlayerId, attacker, 'summon');
    }
    if (atkOverflow > 0) {
      attackerPlayer.fortitude -= atkOverflow;
      addLog(state, `${attackerPlayer.name} takes ${atkOverflow} simultaneous overflow damage!`, 'combat');
    }
  }

  state.pendingCombat = null;
  checkWinConditions(state);
}

function applyOverflowDamage(
  state: GameState,
  dealerPlayerId: PlayerId,
  dealerDef: { name: string; keywords: { id: string }[] },
  victimPlayerId: PlayerId,
  amount: number
): void {
  const victim = state.players[victimPlayerId];
  victim.fortitude -= amount;
  addLog(
    state,
    `💥 ${amount} overflow damage hits ${victim.name}'s Fortitude (now ${victim.fortitude})!`,
    'combat'
  );
  if (dealerDef.keywords.some((k) => k.id === 'Lifelink')) {
    const dealer = state.players[dealerPlayerId];
    dealer.fortitude += amount;
    addLog(
      state,
      `🩸 Lifelink restores ${amount} Fortitude to ${dealer.name} (now ${dealer.fortitude}).`,
      'effect'
    );
  }
}

function runRestorationPhase(state: GameState, activeId: PlayerId): void {
  // Clear active player's temporary lore buffs that last "until your next restoration phase"
  state.players[activeId].tempLoreAtkBuffs = [];

  for (const pid of state.turnOrder) {
    const p = state.players[pid];
    const isOwner = pid === activeId;
    const allSpirits = [p.summonZone, ...p.ritualZones].filter(
      (c): c is CardInstance => c !== null && c.faceUp
    );
    for (const c of allSpirits) {
      const def = CARD_BY_ID[c.cardId];
      if (!def || def.type !== 'spirit') continue;
      if (cardHasKeyword(def, 'Unhealable')) continue;
      const hasHealing = hasHealingNow(p, def, state);
      if (isOwner || hasHealing) {
        const blessingBonus =
          cardHasLore(def, 'Vampire') && hasFaceUpCardId(p, 'the-crimson-night-s-blessing', state) ? 2 : 0;
        const maxFort = (def.fortitude ?? 0) + (c.counters.fortMod ?? 0) + blessingBonus;
        if (c.currentFortitude < maxFort) {
          c.currentFortitude = maxFort;
          addLog(state, `${def.name}'s fortitude is restored to ${maxFort}.`, 'phase');
        }
      }
    }

    // Antediluvian Ooze: add 1 time counter during owner's Restoration Phase
    if (isOwner) {
      for (const slot of p.ritualZones) {
        if (slot && slot.faceUp && slot.cardId === 'antediluvian-ooze') {
          slot.counters.time = (slot.counters.time ?? 0) + 1;
          addLog(state, `Antediluvian Ooze gains a Time counter (now ${slot.counters.time}).`, 'effect');
        }
      }
      // The Crimson Night's blessing: mill top card of deck to Cemetery during owner's Restoration Phase
      if (hasFaceUpCardId(p, 'the-crimson-night-s-blessing', state) && p.deck.length > 0) {
        const milled = p.deck.shift()!;
        resetCardForGrave(milled);
        p.cemetery.push(milled);
        addLog(
          state,
          `The Crimson Night's blessing sends ${CARD_BY_ID[milled.cardId]?.name ?? 'a card'} from ${p.name}'s deck to the Cemetery.`,
          'effect'
        );
      }
    }

    // Possessed Pot curse: cursed Items deal 5 damage to controller's Summoned Spirit during their Restoration Phase
    if (isOwner && p.summonZone && p.summonZone.faceUp) {
      const cursedItems = p.ritualZones.filter((s) => s && s.faceUp && (s.counters.potCurse ?? 0) > 0);
      for (const ci of cursedItems) {
        if (!p.summonZone) break;
        const dmg = 5 * (ci!.counters.potCurse ?? 1);
        p.summonZone.currentFortitude -= dmg;
        addLog(
          state,
          `Possessed Pot's curse on ${CARD_BY_ID[ci!.cardId]?.name} deals ${dmg} damage to ${CARD_BY_ID[p.summonZone.cardId]?.name}!`,
          'effect'
        );
        if (p.summonZone.currentFortitude <= 0) {
          destroyFieldCard(state, pid, p.summonZone, 'summon');
        }
      }
    }
  }

  // Viral Forest Land: during Restoration Phase, spawn a 1/3 Viral Forest token in an open Ritual Zone
  const activeLand = getEffectiveLandForPlayer(state, activeId);
  if (activeLand?.def.id === 'viral-forest') {
    const owner = state.players[activeId];
    let targetPlayer: PlayerState | null = null;
    let freeSlot = owner.ritualZones.findIndex((s) => s === null);
    if (freeSlot >= 0) {
      targetPlayer = owner;
    } else {
      for (const oid of getOpponentIds(state, activeId)) {
        const opp = state.players[oid];
        const idx = opp.ritualZones.findIndex((s) => s === null);
        if (idx >= 0) {
          targetPlayer = opp;
          freeSlot = idx;
          break;
        }
      }
    }
    if (targetPlayer && freeSlot >= 0) {
      const token = createCardInstance(targetPlayer.id, 'viral-forest-token', state.seq * 10 + freeSlot);
      token.faceUp = true;
      token.enteredFieldOnTurn = state.turnNumber;
      targetPlayer.ritualZones[freeSlot] = token;
      addLog(
        state,
        `Viral Forest spawns a 1/3 Viral Forest Token in ${targetPlayer.name}'s Ritual Zone ${freeSlot + 1}!`,
        'effect'
      );
    }
  }
}

function runEndPhase(state: GameState, activeId: PlayerId): void {
  const player = state.players[activeId];

  // Clear temporary turn ATK counters & Grape Box element overrides; destroy Jump'em during End Phase
  const allOwn = [player.summonZone, ...player.ritualZones].filter(
    (c): c is CardInstance => c !== null
  );
  for (const c of allOwn) {
    if (c.counters.tempAtkMod) delete c.counters.tempAtkMod;
    if (c.counters.grapeElement) delete c.counters.grapeElement;
    c.hasAttackedThisTurn = false;
    c.usedAbilityThisTurn = false;
  }
  player.ritualZones.forEach((slot, idx) => {
    if (slot && slot.faceUp && slot.cardId === 'jump-em') {
      addLog(state, `Jump'em expires and is destroyed during the End Phase.`, 'effect');
      destroyFieldCard(state, activeId, slot, 'ritual', idx);
    } else if (slot && slot.faceUp && slot.cardId === 'offering') {
      addLog(state, `Offering is destroyed during the End Phase.`, 'effect');
      destroyFieldCard(state, activeId, slot, 'ritual', idx);
    } else if (slot && slot.cardId === 'offering-token') {
      player.ritualZones[idx] = null;
      addLog(state, `Offering Token in Ritual Zone ${idx + 1} is Tributed during the End Phase.`, 'effect');
    }
  });

  // Support check: if Summon Zone spirit's effective level > ritual level, send it to Abyss!
  if (player.summonZone) {
    const def = CARD_BY_ID[player.summonZone.cardId];
    const ritualLevel = getRitualLevel(player, state);
    const reqLevel = def ? getEffectiveCardLevel(state, activeId, def) : 0;
    if (reqLevel > ritualLevel) {
      const exiled = player.summonZone;
      player.summonZone = null;
      addLog(
        state,
        `Ritual Level (${ritualLevel}) cannot support ${def?.name} (Lv.${reqLevel})!`,
        'abyss'
      );
      sendCardToAbyss(state, activeId, exiled);
    }
  }

  // Pass turn to next non-eliminated player
  let attempts = 0;
  do {
    state.activePlayerIndex = (state.activePlayerIndex + 1) % state.turnOrder.length;
    if (state.activePlayerIndex === 0) {
      state.turnNumber += 1;
    }
    attempts++;
  } while (state.players[getActivePlayerId(state)]?.eliminated && attempts < state.turnOrder.length);
  const nextId = getActivePlayerId(state);
  const nextPlayer = state.players[nextId];
  nextPlayer.turnBudgets = {
    setUsed: false,
    shiftUsed: false,
    summonUsed: false,
    landUsed: false,
  };
  state.phase = 'DRAW';
  addLog(state, `Turn ${state.turnNumber}: ${nextPlayer.name}'s Draw Phase`, 'phase');
}

function findAndRemoveCard(
  player: PlayerState,
  instanceId: string
): { card: CardInstance; fromZone: ZoneName } | null {
  const handIdx = player.hand.findIndex((c) => c.instanceId === instanceId);
  if (handIdx >= 0) return { card: player.hand.splice(handIdx, 1)[0], fromZone: 'hand' };
  const deckIdx = player.deck.findIndex((c) => c.instanceId === instanceId);
  if (deckIdx >= 0) return { card: player.deck.splice(deckIdx, 1)[0], fromZone: 'deck' };
  if (player.summonZone?.instanceId === instanceId) {
    const c = player.summonZone;
    player.summonZone = null;
    return { card: c, fromZone: 'summon' };
  }
  const rIdx = player.ritualZones.findIndex((s) => s?.instanceId === instanceId);
  if (rIdx >= 0) {
    const c = player.ritualZones[rIdx]!;
    player.ritualZones[rIdx] = null;
    return { card: c, fromZone: 'ritual' };
  }
  if (player.landZone?.instanceId === instanceId) {
    const c = player.landZone;
    player.landZone = null;
    return { card: c, fromZone: 'land' };
  }
  const cemIdx = player.cemetery.findIndex((c) => c.instanceId === instanceId);
  if (cemIdx >= 0) return { card: player.cemetery.splice(cemIdx, 1)[0], fromZone: 'cemetery' };
  const abyIdx = player.abyss.findIndex((c) => c.instanceId === instanceId);
  if (abyIdx >= 0) return { card: player.abyss.splice(abyIdx, 1)[0], fromZone: 'abyss' };
  return null;
}

function findCardAnywhere(player: PlayerState, instanceId: string): CardInstance | null {
  if (player.summonZone?.instanceId === instanceId) return player.summonZone;
  if (player.landZone?.instanceId === instanceId) return player.landZone;
  for (const s of player.ritualZones) if (s?.instanceId === instanceId) return s;
  for (const c of player.hand) if (c.instanceId === instanceId) return c;
  for (const c of player.deck) if (c.instanceId === instanceId) return c;
  for (const c of player.cemetery) if (c.instanceId === instanceId) return c;
  for (const c of player.abyss) if (c.instanceId === instanceId) return c;
  return null;
}

/**
 * Pure deterministic reducer for Ritual Duel.
 */
export function applyGameAction(
  prevState: GameState,
  actorId: PlayerId,
  action: GameAction
): ActionResult {
  if (!prevState.players[actorId]) {
    return { state: prevState, error: 'Unknown player.' };
  }

  const state = cloneState(prevState);
  state.seq += 1;

  // Handle Forfeit anytime before GAME_OVER
  if (action.type === 'FORFEIT') {
    if (isFfaFormat(state.format)) {
      state.players[actorId].fortitude = 0;
      addLog(state, `${state.players[actorId].name} conceded and left the Free-For-All.`, 'system');
      checkWinConditions(state);
      if (state.phase !== 'GAME_OVER' && getActivePlayerId(state) === actorId) {
        let attempts = 0;
        do {
          state.activePlayerIndex = (state.activePlayerIndex + 1) % state.turnOrder.length;
          if (state.activePlayerIndex === 0) state.turnNumber += 1;
          attempts++;
        } while (state.players[getActivePlayerId(state)]?.eliminated && attempts < state.turnOrder.length);
        state.phase = 'DRAW';
      }
      return { state };
    }
    const opp = getOpponentIds(state, actorId)[0];
    state.winnerId = opp ?? 'DRAW_ALL_LOSE';
    state.winReason = `${state.players[actorId].name} left the duel.`;
    state.phase = 'GAME_OVER';
    addLog(state, `${state.players[actorId].name} conceded the duel.`, 'system');
    return { state };
  }

  // Handle Pact of Unanimous Victory
  if (action.type === 'CAST_PACT_VOTE') {
    if (state.phase !== 'PACT_VOTE') {
      return { state: prevState, error: 'No unanimous pact vote is active.' };
    }
    state.players[actorId].pactVote = action.nomineePlayerId;
    addLog(
      state,
      `${state.players[actorId].name} nominates ${state.players[action.nomineePlayerId]?.name} for unanimous victory.`,
      'system'
    );
    const votes = state.turnOrder.map((pid) => state.players[pid].pactVote);
    if (votes.every((v) => v !== null)) {
      const allSame = votes.every((v) => v === votes[0]);
      if (allSame && votes[0]) {
        state.winnerId = votes[0];
        state.winReason = 'Unanimous agreement after simultaneous 0 Fortitude.';
        addLog(state, `Unanimous pact sealed! ${state.players[votes[0]].name} wins!`, 'system');
      } else {
        state.winnerId = 'DRAW_ALL_LOSE';
        state.winReason = 'Duelists could not agree unanimously, so all lose!';
        addLog(state, `The pact failed: no unanimous agreement, so everyone loses!`, 'system');
      }
      state.phase = 'GAME_OVER';
    }
    return { state };
  }

  // Handle Wizard's Table Override actions anytime (except GAME_OVER)
  if (action.type.startsWith('OVERRIDE_')) {
    return applyOverrideAction(state, prevState, actorId, action);
  }

  if (state.phase === 'GAME_OVER') {
    return { state: prevState, error: 'The duel has already ended.' };
  }

  // SETUP: Cut Opponent's Deck
  if (action.type === 'CUT_DECK') {
    if (state.phase !== 'SETUP_CUT') {
      return { state: prevState, error: 'Deck cutting is only allowed during setup.' };
    }
    const actor = state.players[actorId];
    if (actor.hasCutOpponentDeck) {
      return { state: prevState, error: 'You already cut the opponent deck.' };
    }
    const oppId = getOpponentIds(state, actorId)[0];
    if (oppId) {
      const oppDeck = state.players[oppId].deck;
      const cutAt = Math.max(0, Math.min(oppDeck.length, Math.floor(action.cutIndex)));
      state.players[oppId].deck = [...oppDeck.slice(cutAt), ...oppDeck.slice(0, cutAt)];
      addLog(state, `${actor.name} split ${state.players[oppId].name}'s deck at card #${cutAt}.`, 'phase');
    }
    actor.hasCutOpponentDeck = true;
    if (state.turnOrder.every((pid) => state.players[pid].hasCutOpponentDeck)) {
      state.phase = 'SETUP_ROLL';
      addLog(state, 'All decks split! Roll a 6-sided die to decide who goes first.', 'phase');
    }
    return { state };
  }

  // SETUP: d6 Initiative Roll
  if (action.type === 'ROLL_INITIATIVE') {
    if (state.phase !== 'SETUP_ROLL') {
      return { state: prevState, error: 'Initiative roll is only allowed during setup.' };
    }
    const actor = state.players[actorId];
    if (actor.initiativeRoll !== null) {
      return { state: prevState, error: 'You already rolled this round.' };
    }
    const roll = Math.floor(nextRand(state) * 6) + 1;
    actor.initiativeRoll = roll;
    addLog(state, `🎲 ${actor.name} rolled a ${roll}.`, 'phase');

    if (state.turnOrder.every((pid) => state.players[pid].initiativeRoll !== null)) {
      const summaryPairs = state.turnOrder
        .map((pid) => `${state.players[pid].name} rolled ${state.players[pid].initiativeRoll}`)
        .join(' vs. ');
      const maxRoll = Math.max(...state.turnOrder.map((pid) => state.players[pid].initiativeRoll!));
      const tied = state.turnOrder.filter((pid) => state.players[pid].initiativeRoll === maxRoll);
      if (tied.length > 1) {
        state.lastRollSummary = `Tie! ${summaryPairs}. Roll again to break the tie!`;
        addLog(state, `Tie at ${maxRoll}! (${summaryPairs}). Tied duelists re-roll.`, 'phase');
        for (const pid of tied) {
          state.players[pid].initiativeRoll = null;
        }
      } else {
        state.lastRollSummary = `${summaryPairs}: ${state.players[tied[0]].name} goes first!`;
        const winnerIdx = state.turnOrder.indexOf(tied[0]);
        state.activePlayerIndex = winnerIdx;
        for (const pid of state.turnOrder) {
          drawCards(state, pid, 5, false);
        }
        state.phase = 'DRAW';
        addLog(
          state,
          `${state.players[tied[0]].name} goes first! Everyone draws 5 cards. Turn 1 Draw Phase begins.`,
          'phase'
        );
      }
    }
    return { state };
  }

  // Resolve queued interactive triggered effect prompt (Call / Revenge / Recall / Dredge)
  if (action.type === 'RESOLVE_EFFECT_CHOICE') {
    const prompt = state.pendingEffects[0];
    if (!prompt || prompt.id !== action.promptId) {
      return { state: prevState, error: 'No matching effect prompt is active.' };
    }
    if (prompt.playerId !== actorId) {
      return { state: prevState, error: 'Waiting for the other duelist to resolve this effect.' };
    }

    const chooser = state.players[actorId];
    state.pendingEffects.shift();

    if (action.chosenInstanceId === null) {
      if (!prompt.allowSkip && prompt.options.length > 0) {
        return { state: prevState, error: 'You must choose a target for this effect.' };
      }
      addLog(state, `${chooser.name} skipped ${prompt.sourceCardName}'s optional choice.`, 'effect');
    } else {
      const opt = prompt.options.find((o) => o.instanceId === action.chosenInstanceId);
      if (!opt) {
        return { state: prevState, error: 'Invalid choice for this effect.' };
      }

      if (prompt.kind === 'CALL_CARD') {
        const idx = chooser.deck.findIndex((c) => c.instanceId === opt.instanceId);
        if (idx >= 0) {
          const called = chooser.deck.splice(idx, 1)[0];
          chooser.hand.push(called);
          shuffleInPlace(chooser.deck, state);
          addLog(
            state,
            `${prompt.sourceCardName}: ${chooser.name} Calls ${CARD_BY_ID[called.cardId]?.name} to hand (deck shuffled).`,
            'effect'
          );
        }
      } else if (prompt.kind === 'PLACE_COUNTERS') {
        const targetOwner = state.players[opt.ownerId];
        const targetCard = targetOwner ? findCardAnywhere(targetOwner, opt.instanceId) : null;
        if (targetCard && prompt.counterName && prompt.counterAmount) {
          targetCard.counters[prompt.counterName] =
            (targetCard.counters[prompt.counterName] ?? 0) + prompt.counterAmount;
          addLog(
            state,
            `${prompt.sourceCardName}: ${chooser.name} places +${prompt.counterAmount} ${prompt.counterName} counter(s) on ${CARD_BY_ID[targetCard.cardId]?.name}!`,
            'effect'
          );
        }
      } else if (prompt.kind === 'RECALL_CARD') {
        const idx = chooser.cemetery.findIndex((c) => c.instanceId === opt.instanceId);
        if (idx >= 0) {
          const cost = prompt.fortitudeCostByInstance?.[opt.instanceId] ?? 0;
          if (cost > 0) {
            chooser.fortitude -= cost;
            addLog(state, `${chooser.name} pays ${cost} Fortitude for ${prompt.sourceCardName}.`, 'effect');
          }
          const recalled = chooser.cemetery.splice(idx, 1)[0];
          chooser.hand.push(recalled);
          addLog(
            state,
            `${prompt.sourceCardName}: ${chooser.name} Recalls ${CARD_BY_ID[recalled.cardId]?.name} from the Cemetery.`,
            'effect'
          );
          handleFailedVampireRecall(state, actorId, recalled);
          checkWinConditions(state);
        }
      } else if (prompt.kind === 'DREDGE_CARD') {
        const idx = chooser.abyss.findIndex((c) => c.instanceId === opt.instanceId);
        if (idx >= 0) {
          const dredged = chooser.abyss.splice(idx, 1)[0];
          chooser.hand.push(dredged);
          addLog(
            state,
            `${prompt.sourceCardName}: ${chooser.name} Dredges ${CARD_BY_ID[dredged.cardId]?.name} from the Abyss.`,
            'effect'
          );
        }
      } else if (prompt.kind === 'TRANSFORM_CONFIRM' && prompt.sourceInstanceId) {
        const src = findCardAnywhere(chooser, prompt.sourceInstanceId);
        if (src) {
          attemptTransform(state, actorId, src, opt.cardId);
        }
      } else if (prompt.kind === 'TRIBUTE_SAVE' && prompt.sourceInstanceId) {
        const slotIdx = opt.slotIndex;
        if (slotIdx !== undefined && chooser.ritualZones[slotIdx]?.instanceId === opt.instanceId) {
          const tributed = chooser.ritualZones[slotIdx]!;
          chooser.ritualZones[slotIdx] = null;
          resetCardForGrave(tributed);
          chooser.cemetery.push(tributed);
          const anarch = findCardAnywhere(chooser, prompt.sourceInstanceId);
          if (anarch) anarch.currentFortitude = 1;
          addLog(
            state,
            `${prompt.sourceCardName} Tributes ${CARD_BY_ID[tributed.cardId]?.name} to negate destruction (Fortitude set to 1)!`,
            'effect'
          );
        }
      } else if (prompt.kind === 'RECALL_SUMMON' && prompt.sourceInstanceId && opt.slotIndex !== undefined) {
        const handIdx = chooser.hand.findIndex((c) => c.instanceId === prompt.sourceInstanceId);
        if (handIdx >= 0) {
          if (opt.slotIndex === -1 && chooser.summonZone === null) {
            const card = chooser.hand.splice(handIdx, 1)[0];
            card.faceUp = true;
            card.enteredFieldOnTurn = state.turnNumber;
            card.currentFortitude = CARD_BY_ID[card.cardId]?.fortitude ?? 1;
            chooser.summonZone = card;
            addLog(state, `Failed Vampire summons itself face-up into the Summon Zone!`, 'effect');
          } else if (opt.slotIndex >= 0 && chooser.ritualZones[opt.slotIndex] === null) {
            const card = chooser.hand.splice(handIdx, 1)[0];
            card.faceUp = true;
            card.enteredFieldOnTurn = state.turnNumber;
            card.currentFortitude = CARD_BY_ID[card.cardId]?.fortitude ?? 1;
            chooser.ritualZones[opt.slotIndex] = card;
            addLog(
              state,
              `Failed Vampire summons itself face-up into Ritual Zone ${opt.slotIndex + 1}!`,
              'effect'
            );
          }
        }
      } else if (prompt.kind === 'SCRY_PEEK' && opt.slotIndex !== undefined) {
        const targetOwner = state.players[opt.ownerId];
        const slot = targetOwner?.ritualZones[opt.slotIndex];
        if (slot) {
          if (!slot.revealedTo.includes(actorId)) slot.revealedTo.push(actorId);
          addLog(
            state,
            `👁️ Scry: ${chooser.name} peeks at ${targetOwner.name}'s Ritual Zone ${opt.slotIndex + 1}!`,
            'effect'
          );
        }
      } else if (prompt.kind === 'FLIP_RITUAL_SPIRIT' && opt.slotIndex !== undefined) {
        const targetCard = chooser.ritualZones[opt.slotIndex];
        if (targetCard) {
          targetCard.faceUp = !targetCard.faceUp;
          addLog(
            state,
            `Deep One Harbinger flips ${CARD_BY_ID[targetCard.cardId]?.name} ${targetCard.faceUp ? 'face-up' : 'face-down'} (does not count as summoning).`,
            'effect'
          );
        }
      } else if (prompt.kind === 'SEND_DECK_TO_CEMETERY') {
        const idx = chooser.deck.findIndex((c) => c.instanceId === opt.instanceId);
        if (idx >= 0) {
          const sent = chooser.deck.splice(idx, 1)[0];
          resetCardForGrave(sent);
          chooser.cemetery.push(sent);
          shuffleInPlace(chooser.deck, state);
          addLog(
            state,
            `${prompt.sourceCardName}: ${chooser.name} sends ${CARD_BY_ID[sent.cardId]?.name} from deck to Cemetery (deck shuffled).`,
            'effect'
          );
        }
      } else if (prompt.kind === 'DEAL_DAMAGE_TARGET') {
        const targetOwner = state.players[opt.ownerId];
        const dmg = prompt.damageAmount ?? 5;
        if (targetOwner) {
          if (targetOwner.summonZone?.instanceId === opt.instanceId) {
            const tc = targetOwner.summonZone;
            tc.currentFortitude -= dmg;
            addLog(state, `${prompt.sourceCardName} deals ${dmg} damage to ${CARD_BY_ID[tc.cardId]?.name}!`, 'effect');
            if (tc.currentFortitude <= 0) {
              destroyFieldCard(state, opt.ownerId, tc, 'summon');
            }
          } else if (opt.slotIndex !== undefined && targetOwner.ritualZones[opt.slotIndex]?.instanceId === opt.instanceId) {
            const tc = targetOwner.ritualZones[opt.slotIndex]!;
            const tDef = CARD_BY_ID[tc.cardId];
            if (tDef?.type === 'spirit') {
              tc.currentFortitude -= dmg;
              addLog(state, `${prompt.sourceCardName} deals ${dmg} damage to ${tDef.name}!`, 'effect');
              if (tc.currentFortitude <= 0) {
                destroyFieldCard(state, opt.ownerId, tc, 'ritual', opt.slotIndex);
              }
            } else {
              addLog(state, `${prompt.sourceCardName} blasts ${tDef?.name ?? 'a card'} in Ritual Zone ${opt.slotIndex + 1}!`, 'effect');
              destroyFieldCard(state, opt.ownerId, tc, 'ritual', opt.slotIndex);
            }
          }
        }
        if (prompt.destroySourceAfter && prompt.sourceInstanceId && prompt.sourceSlotIndex !== undefined) {
          const src = chooser.ritualZones[prompt.sourceSlotIndex];
          if (src?.instanceId === prompt.sourceInstanceId) {
            destroyFieldCard(state, actorId, src, 'ritual', prompt.sourceSlotIndex);
          }
        }
      } else if (prompt.kind === 'DISCARD_THEN_DREDGE') {
        const hIdx = chooser.hand.findIndex((c) => c.instanceId === opt.instanceId);
        if (hIdx >= 0) {
          const discarded = chooser.hand.splice(hIdx, 1)[0];
          resetCardForGrave(discarded);
          chooser.cemetery.push(discarded);
          addLog(state, `${prompt.sourceCardName}: ${chooser.name} discards ${CARD_BY_ID[discarded.cardId]?.name}.`, 'effect');
          const abyssSpirits = chooser.abyss
            .filter((c) => CARD_BY_ID[c.cardId]?.type === 'spirit')
            .map((c) => ({
              instanceId: c.instanceId,
              cardId: c.cardId,
              ownerId: actorId,
              sublabel: 'Spirit in Abyss',
            }));
          if (abyssSpirits.length > 0) {
            enqueueEffect(state, {
              kind: 'DREDGE_CARD',
              playerId: actorId,
              sourceCardId: prompt.sourceCardId,
              sourceCardName: prompt.sourceCardName,
              keywordTag: 'Dredge',
              title: 'Abyssal Lure: Dredge a Spirit!',
              description: 'Choose a Spirit from your Abyss to add to your hand.',
              options: abyssSpirits,
              allowSkip: true,
            });
          }
        }
      } else if (prompt.kind === 'DISCARD_FOR_ELEMENT' && prompt.sourceInstanceId) {
        const hIdx = chooser.hand.findIndex((c) => c.instanceId === opt.instanceId);
        const gear = findCardAnywhere(chooser, prompt.sourceInstanceId);
        if (hIdx >= 0 && gear) {
          const discarded = chooser.hand.splice(hIdx, 1)[0];
          const dDef = CARD_BY_ID[discarded.cardId];
          resetCardForGrave(discarded);
          chooser.cemetery.push(discarded);
          const elCode: Record<string, number> = { wood: 1, fire: 2, earth: 3, metal: 4, water: 5 };
          if (dDef && elCode[dDef.element]) {
            gear.counters.grapeElement = elCode[dDef.element];
            addLog(
              state,
              `The Grape Box discards ${dDef.name} and shifts to ${dDef.element.toUpperCase()} element for the turn!`,
              'effect'
            );
          }
        }
      } else if (prompt.kind === 'TRIBUTE_HEAL_SUMMON' && opt.slotIndex !== undefined) {
        const trib = chooser.ritualZones[opt.slotIndex];
        if (trib && trib.instanceId === opt.instanceId && chooser.summonZone) {
          chooser.ritualZones[opt.slotIndex] = null;
          resetCardForGrave(trib);
          chooser.cemetery.push(trib);
          const sDef = CARD_BY_ID[chooser.summonZone.cardId];
          const maxFort = (sDef?.fortitude ?? 0) + (chooser.summonZone.counters.fortMod ?? 0);
          chooser.summonZone.currentFortitude = maxFort;
          addLog(
            state,
            `Bath of Blood Tributes ${CARD_BY_ID[trib.cardId]?.name} to fully restore ${sDef?.name}'s Fortitude to ${maxFort}!`,
            'effect'
          );
        }
      } else if (prompt.kind === 'RECAST_TARGET') {
        const target = findCardAnywhere(chooser, opt.instanceId);
        if (target) {
          addLog(state, `Recast re-activates ${CARD_BY_ID[target.cardId]?.name}'s effect!`, 'effect');
          resolveOnEnterEffects(state, actorId, target);
        }
      } else if (prompt.kind === 'CURSE_ITEM_TARGET' && opt.slotIndex !== undefined) {
        const targetOwner = state.players[opt.ownerId];
        const item = targetOwner?.ritualZones[opt.slotIndex];
        if (item && item.instanceId === opt.instanceId) {
          item.counters.potCurse = (item.counters.potCurse ?? 0) + 1;
          addLog(
            state,
            `Possessed Pot curses ${CARD_BY_ID[item.cardId]?.name}! Every Restoration Phase it deals 5 damage to its controller's Summoned Spirit.`,
            'effect'
          );
        }
      } else if (prompt.kind === 'FETCH_LAND_ANYWHERE') {
        const dIdx = chooser.deck.findIndex((c) => c.instanceId === opt.instanceId);
        const cIdx = chooser.cemetery.findIndex((c) => c.instanceId === opt.instanceId);
        const aIdx = chooser.abyss.findIndex((c) => c.instanceId === opt.instanceId);
        if (dIdx >= 0) {
          const picked = chooser.deck.splice(dIdx, 1)[0];
          chooser.hand.push(picked);
          shuffleInPlace(chooser.deck, state);
          addLog(state, `Gift of the Three-Eyed Tribe Calls ${CARD_BY_ID[picked.cardId]?.name} from deck (shuffled)!`, 'effect');
        } else if (cIdx >= 0) {
          const picked = chooser.cemetery.splice(cIdx, 1)[0];
          chooser.hand.push(picked);
          addLog(state, `Gift of the Three-Eyed Tribe Recalls ${CARD_BY_ID[picked.cardId]?.name} from Cemetery!`, 'effect');
        } else if (aIdx >= 0) {
          const picked = chooser.abyss.splice(aIdx, 1)[0];
          chooser.hand.push(picked);
          addLog(state, `Gift of the Three-Eyed Tribe Dredges ${CARD_BY_ID[picked.cardId]?.name} from Abyss!`, 'effect');
        }
        if (prompt.destroySourceAfter && prompt.sourceInstanceId && prompt.sourceSlotIndex !== undefined) {
          const src = chooser.ritualZones[prompt.sourceSlotIndex];
          if (src?.instanceId === prompt.sourceInstanceId) {
            destroyFieldCard(state, actorId, src, 'ritual', prompt.sourceSlotIndex);
          }
        }
      } else if (prompt.kind === 'SET_FROM_HAND') {
        const hIdx = chooser.hand.findIndex((c) => c.instanceId === opt.instanceId);
        const openSlot = chooser.ritualZones.findIndex((s) => s === null);
        if (hIdx >= 0 && openSlot >= 0) {
          const picked = chooser.hand.splice(hIdx, 1)[0];
          picked.faceUp = false;
          picked.setOnTurn = state.turnNumber;
          picked.enteredFieldOnTurn = state.turnNumber;
          chooser.ritualZones[openSlot] = picked;
          addLog(state, `${chooser.name} sets a card face-down in Ritual Zone ${openSlot + 1} via Double set!`, 'effect');
        }
      } else if (prompt.kind === 'SUMMON_HUMAN_FREE') {
        const hIdx = chooser.hand.findIndex((c) => c.instanceId === opt.instanceId);
        if (hIdx >= 0) {
          const picked = chooser.hand.splice(hIdx, 1)[0];
          const pDef = CARD_BY_ID[picked.cardId];
          picked.faceUp = true;
          picked.enteredFieldOnTurn = state.turnNumber;
          if (pDef?.fortitude !== undefined) picked.currentFortitude = pDef.fortitude;
          if (!chooser.summonZone) {
            chooser.summonZone = picked;
            addLog(state, `${chooser.name} Calls For help and summons ${pDef?.name ?? picked.cardId} to the Summon Zone!`, 'effect');
            resolveOnEnterEffects(state, chooser.id, picked);
          } else {
            const openSlot = chooser.ritualZones.findIndex((s) => s === null);
            if (openSlot >= 0) {
              chooser.ritualZones[openSlot] = picked;
              addLog(state, `${chooser.name} Calls For help and places ${pDef?.name ?? picked.cardId} in Ritual Zone ${openSlot + 1}!`, 'effect');
              resolveOnEnterEffects(state, chooser.id, picked);
            }
          }
        }
      }
    }

    // If player declined TRIBUTE_SAVE, complete the destruction of Blackout Anarch
    if (prompt.kind === 'TRIBUTE_SAVE' && action.chosenInstanceId === null && prompt.sourceInstanceId) {
      const anarch = findCardAnywhere(chooser, prompt.sourceInstanceId);
      if (anarch) {
        if (prompt.fallbackZone === 'summon' && chooser.summonZone?.instanceId === anarch.instanceId) {
          chooser.summonZone = null;
        } else if (prompt.fallbackZone === 'ritual' && prompt.fallbackSlotIndex !== undefined) {
          chooser.ritualZones[prompt.fallbackSlotIndex] = null;
        }
        resetCardForGrave(anarch);
        chooser.cemetery.push(anarch);
        addLog(state, `${prompt.sourceCardName} was destroyed and sent to the Cemetery.`, 'combat');
        notifyCardDestroyedOnField(state);
      }
    }

    // Always shuffle deck if CALL_CARD skipped with a search, or resolve post-call mill (e.g. Ast-spn)
    if (prompt.kind === 'CALL_CARD' && action.chosenInstanceId === null) {
      shuffleInPlace(chooser.deck, state);
    }
    if (prompt.thenMillCount && prompt.thenMillCount > 0) {
      const milled = chooser.deck.splice(0, prompt.thenMillCount);
      for (const m of milled) {
        resetCardForGrave(m);
        chooser.cemetery.push(m);
      }
      addLog(
        state,
        `${prompt.sourceCardName} mills ${milled.length} card(s) from ${chooser.name}'s deck to the Cemetery.`,
        'effect'
      );
    }

    // Prune any queued prompts whose card options were already removed (e.g., two simultaneous Call triggers!)
    while (state.pendingEffects.length > 0) {
      const next = state.pendingEffects[0];
      const p = state.players[next.playerId];
      if (!p) break;
      if (next.kind === 'CALL_CARD' || next.kind === 'SEND_DECK_TO_CEMETERY') {
        const liveIds = new Set(p.deck.map((c) => c.instanceId));
        next.options = next.options.filter((o) => liveIds.has(o.instanceId));
      } else if (next.kind === 'RECALL_CARD') {
        const liveIds = new Set(p.cemetery.map((c) => c.instanceId));
        next.options = next.options.filter((o) => liveIds.has(o.instanceId));
      } else if (next.kind === 'DREDGE_CARD') {
        const liveIds = new Set(p.abyss.map((c) => c.instanceId));
        next.options = next.options.filter((o) => liveIds.has(o.instanceId));
      } else if (next.kind === 'FETCH_LAND_ANYWHERE') {
        const liveIds = new Set([
          ...p.deck.map((c) => c.instanceId),
          ...p.cemetery.map((c) => c.instanceId),
          ...p.abyss.map((c) => c.instanceId),
        ]);
        next.options = next.options.filter((o) => liveIds.has(o.instanceId));
      } else if (next.kind === 'SET_FROM_HAND') {
        const hasOpenSlot = p.ritualZones.some((s) => s === null);
        const liveHandIds = new Set(p.hand.map((c) => c.instanceId));
        next.options = hasOpenSlot ? next.options.filter((o) => liveHandIds.has(o.instanceId)) : [];
      } else if (next.kind === 'SUMMON_HUMAN_FREE') {
        const hasOpen = !p.summonZone || p.ritualZones.some((s) => s === null);
        const liveHandIds = new Set(p.hand.map((c) => c.instanceId));
        next.options = hasOpen ? next.options.filter((o) => liveHandIds.has(o.instanceId)) : [];
      } else if (next.kind === 'PLACE_COUNTERS' || next.kind === 'DEAL_DAMAGE_TARGET') {
        next.options = next.options.filter((o) => {
          const own = state.players[o.ownerId];
          return own && findCardAnywhere(own, o.instanceId) !== null;
        });
      }
      if (next.options.length === 0) {
        state.pendingEffects.shift();
        addLog(state, `${next.sourceCardName}: no remaining valid targets.`, 'effect');
        continue;
      }
      break;
    }

    return { state };
  }

  // Gate regular turn actions while an interactive effect prompt is open
  if (state.pendingEffects.length > 0) {
    return { state: prevState, error: 'Resolve the triggered card effect prompt first.' };
  }

  // Anytime abilities: Dyzamite & Bath of Blood can be activated in ANY live turn phase (even on opponent's turn!)
  if (
    action.type === 'USE_CARD_ABILITY' &&
    ['DRAW', 'RESTORATION', 'LAY', 'COMBAT', 'END'].includes(state.phase)
  ) {
    const actor = state.players[actorId];
    const anytimeCard =
      action.zone === 'summon'
        ? actor.summonZone
        : action.slotIndex !== undefined
          ? actor.ritualZones[action.slotIndex]
          : null;
    if (
      anytimeCard &&
      anytimeCard.faceUp &&
      (anytimeCard.cardId === 'dyzamite' || anytimeCard.cardId === 'bath-of-blood')
    ) {
      if (anytimeCard.usedAbilityThisTurn) {
        return { state: prevState, error: 'This card already used its ability this turn.' };
      }
      const def = CARD_BY_ID[anytimeCard.cardId];
      if (def?.id === 'dyzamite') {
        const targets: EffectChoiceOption[] = [];
        for (const pid of state.turnOrder) {
          const p = state.players[pid];
          if (p.summonZone) {
            targets.push({
              instanceId: p.summonZone.instanceId,
              cardId: p.summonZone.cardId,
              ownerId: pid,
              sublabel: `${p.name}'s Summon Zone`,
            });
          }
          p.ritualZones.forEach((s, idx) => {
            if (s && s.instanceId !== anytimeCard.instanceId) {
              targets.push({
                instanceId: s.instanceId,
                cardId: s.cardId,
                ownerId: pid,
                slotIndex: idx,
                sublabel: `${p.name}'s Ritual ${idx + 1}`,
                isHiddenTarget: !s.faceUp && pid !== actorId,
              });
            }
          });
        }
        if (targets.length === 0) {
          return { state: prevState, error: 'No other cards on the field to target with Dyzamite.' };
        }
        anytimeCard.usedAbilityThisTurn = true;
        enqueueEffect(state, {
          kind: 'DEAL_DAMAGE_TARGET',
          playerId: actorId,
          sourceCardId: def.id,
          sourceCardName: def.name,
          title: 'Dyzamite: Deal 5 Damage!',
          description: 'Choose any card in a Ritual or Summon Zone to deal 5 damage to, then destroy Dyzamite.',
          options: targets,
          allowSkip: true,
          damageAmount: 5,
          destroySourceAfter: true,
          sourceInstanceId: anytimeCard.instanceId,
          sourceZone: action.zone,
          sourceSlotIndex: action.slotIndex,
        });
        return { state };
      }
      if (def?.id === 'bath-of-blood') {
        const summonDef = actor.summonZone ? CARD_BY_ID[actor.summonZone.cardId] : null;
        if (!actor.summonZone || !summonDef || !cardHasLore(summonDef, 'Vampire')) {
          return { state: prevState, error: 'Bath of Blood requires a Summoned Spirit with Vampire lore.' };
        }
        const ritualSpirits: EffectChoiceOption[] = [];
        actor.ritualZones.forEach((s, idx) => {
          if (s && CARD_BY_ID[s.cardId]?.type === 'spirit') {
            ritualSpirits.push({
              instanceId: s.instanceId,
              cardId: s.cardId,
              ownerId: actorId,
              slotIndex: idx,
              sublabel: `Tribute from Ritual ${idx + 1}`,
            });
          }
        });
        if (ritualSpirits.length === 0) {
          return { state: prevState, error: 'No Spirit in your Ritual Zone to Tribute.' };
        }
        anytimeCard.usedAbilityThisTurn = true;
        enqueueEffect(state, {
          kind: 'TRIBUTE_HEAL_SUMMON',
          playerId: actorId,
          sourceCardId: def.id,
          sourceCardName: def.name,
          keywordTag: 'Tribute',
          title: 'Bath of Blood: Tribute a Ritual Spirit!',
          description: `Choose a Spirit in your Ritual Zone to Tribute and fully restore ${summonDef.name}'s Fortitude.`,
          options: ritualSpirits,
          allowSkip: true,
        });
        return { state };
      }
    }
  }

  // Defender Blocker / Varney / Sinister Table-Turn decision during Pending Combat (teammates may also respond in 2v2!)
  if (action.type === 'BLOCK_DECISION') {
    if (
      !state.pendingCombat ||
      !state.pendingCombat.awaitingBlockDecisionFrom ||
      !areAllies(state, state.pendingCombat.awaitingBlockDecisionFrom, actorId)
    ) {
      return { state: prevState, error: 'Not awaiting a block decision from you.' };
    }
    if (action.sinisterTrapInstanceId && action.redirectTarget) {
      let trapOwnerId: PlayerId | null = null;
      let trapIdx = -1;
      for (const pid of getTeamMemberIds(state, actorId)) {
        const p = state.players[pid];
        const idx = p.ritualZones.findIndex(
          (s) => s !== null && s.instanceId === action.sinisterTrapInstanceId && !s.faceUp && s.cardId === 'sinister-table-turn'
        );
        if (idx >= 0) {
          trapOwnerId = pid;
          trapIdx = idx;
          break;
        }
      }
      if (!trapOwnerId || trapIdx < 0) {
        return { state: prevState, error: 'Sinister Table-Turn is not available to activate.' };
      }
      const trapOwner = state.players[trapOwnerId];
      const trapCard = trapOwner.ritualZones[trapIdx]!;
      trapCard.faceUp = true;
      state.pendingCombat.targets = [action.redirectTarget];
      addLog(
        state,
        `🪤 TRAP ACTIVATED: ${state.players[actorId].name} flips Sinister Table-Turn and switches the attack target!`,
        'effect'
      );
      destroyFieldCard(state, trapOwnerId, trapCard, 'ritual', trapIdx);
      state.pendingCombat.awaitingBlockDecisionFrom = null;
      resolveCombat(state);
      return { state };
    }
    if (action.acceptBlock && action.blockerInstanceId) {
      const validBlockers = getAvailableBlockers(
        state,
        state.pendingCombat.attackerPlayerId,
        state.pendingCombat.targets
      );
      if (!validBlockers.some((b) => b.instanceId === action.blockerInstanceId)) {
        return { state: prevState, error: 'Selected card cannot block this attack.' };
      }
      state.pendingCombat.blockedByInstanceId = action.blockerInstanceId;
      const bCard = findCardAnywhere(state.players[actorId], action.blockerInstanceId);
      addLog(
        state,
        `🛡️ ${state.players[actorId].name} redirects the attack to ${CARD_BY_ID[bCard?.cardId ?? '']?.name}!`,
        'combat'
      );
      // Spring-Grass Field: deal 2 damage when a Summoned Spirit moves to block
      if (bCard && state.players[actorId].summonZone?.instanceId === bCard.instanceId) {
        const defLand = getEffectiveLandForPlayer(state, actorId);
        if (defLand?.def.id === 'spring-grass-field') {
          bCard.currentFortitude -= 2;
          addLog(
            state,
            `Spring-Grass Field deals 2 damage to ${CARD_BY_ID[bCard.cardId]?.name} for moving to block!`,
            'effect'
          );
          if (bCard.currentFortitude <= 0) {
            destroyFieldCard(state, actorId, bCard, 'summon');
          }
        }
      }
    } else {
      addLog(state, `${state.players[actorId].name} declines to block.`, 'combat');
    }
    state.pendingCombat.awaitingBlockDecisionFrom = null;
    resolveCombat(state);
    return { state };
  }

  // From here on, only the active player may act (and no pending block decision)
  if (state.pendingCombat?.awaitingBlockDecisionFrom) {
    return { state: prevState, error: 'Waiting for opponent block decision.' };
  }
  const activeId = getActivePlayerId(state);
  if (actorId !== activeId) {
    return { state: prevState, error: `It is currently ${state.players[activeId].name}'s turn.` };
  }
  const player = state.players[activeId];

  switch (action.type) {
    case 'ADVANCE_PHASE': {
      const order: GamePhase[] = ['DRAW', 'RESTORATION', 'LAY', 'COMBAT', 'END'];
      const curIdx = order.indexOf(state.phase);
      if (curIdx === -1) return { state: prevState, error: 'Cannot advance from this phase.' };

      if (state.phase === 'DRAW') {
        const ok = drawCards(state, activeId, 1, true);
        if (!ok) return { state }; // Deck out ended game
        player.hasCompletedFirstDraw = true;
        addLog(state, `${player.name} draws a card.`, 'phase');
        state.phase = 'RESTORATION';
        runRestorationPhase(state, activeId);
        // Auto-advance into LAY after restoration so turns feel crisp
        state.phase = 'LAY';
        addLog(state, `${player.name} enters Lay Phase.`, 'phase');
        return { state };
      }

      if (state.phase === 'RESTORATION') {
        runRestorationPhase(state, activeId);
        state.phase = 'LAY';
        addLog(state, `${player.name} enters Lay Phase.`, 'phase');
        return { state };
      }

      if (state.phase === 'LAY') {
        if (!isCombatUnlocked(state)) {
          addLog(
            state,
            'Combat skipped: combat cannot be entered until every duelist has had a Draw phase.',
            'phase'
          );
          state.phase = 'END';
          runEndPhase(state, activeId);
          return { state };
        }
        state.phase = 'COMBAT';
        addLog(state, `${player.name} enters Combat Phase.`, 'phase');
        return { state };
      }

      if (state.phase === 'COMBAT') {
        state.phase = 'END';
        runEndPhase(state, activeId);
        return { state };
      }

      if (state.phase === 'END') {
        runEndPhase(state, activeId);
        return { state };
      }
      return { state };
    }

    case 'SET_IN_RITUAL': {
      if (state.phase !== 'LAY') return { state: prevState, error: 'You may only set cards during Lay Phase.' };
      if (player.turnBudgets.setUsed) return { state: prevState, error: 'You already used your Set action this turn.' };
      if (action.slotIndex < 0 || action.slotIndex >= player.ritualZones.length) return { state: prevState, error: 'Invalid ritual slot.' };
      if (player.ritualZones[action.slotIndex] !== null) return { state: prevState, error: 'That ritual zone is occupied.' };
      const idx = player.hand.findIndex((c) => c.instanceId === action.handInstanceId);
      if (idx < 0) return { state: prevState, error: 'Card not found in hand.' };

      const card = player.hand.splice(idx, 1)[0];
      card.faceUp = false;
      card.setOnTurn = state.turnNumber;
      card.enteredFieldOnTurn = state.turnNumber;
      card.currentFortitude = CARD_BY_ID[card.cardId]?.fortitude ?? 0;
      player.ritualZones[action.slotIndex] = card;
      player.turnBudgets.setUsed = true;
      addLog(state, `${player.name} sets a card face-down in Ritual Zone ${action.slotIndex + 1}.`, 'action');
      return { state };
    }

    case 'PLAY_TO_RITUAL': {
      if (state.phase !== 'LAY') return { state: prevState, error: 'You may only play cards during Lay Phase.' };
      if (player.turnBudgets.setUsed) return { state: prevState, error: 'You already used your Set action this turn.' };
      if (action.slotIndex < 0 || action.slotIndex >= player.ritualZones.length) return { state: prevState, error: 'Invalid ritual slot.' };
      if (player.ritualZones[action.slotIndex] !== null) return { state: prevState, error: 'That ritual zone is occupied.' };
      const idx = player.hand.findIndex((c) => c.instanceId === action.handInstanceId);
      if (idx < 0) return { state: prevState, error: 'Card not found in hand.' };

      const card = player.hand[idx];
      const def = CARD_BY_ID[card.cardId];
      if (!def) return { state: prevState, error: 'Unknown card definition.' };
      if (def.type === 'trap') return { state: prevState, error: 'Trap cards must be set face-down first.' };
      if (cardHasLore(def, 'Land')) return { state: prevState, error: 'Use Land Action to play Land cards.' };

      const reqLevel = getEffectiveCardLevel(state, activeId, def);
      // Note: placing this card into the ritual zone counts toward ritual level once laid, or requires current ritual level?
      // Rule: "A card may only be activated/summoned if the ritual level is equal or greater than the card's level."
      const ritualLevel = getRitualLevel(player, state);
      if (ritualLevel < reqLevel) {
        return {
          state: prevState,
          error: `Requires Ritual Level ${reqLevel} (you have ${ritualLevel}). Set a card face-down first to build Ritual Level!`,
        };
      }
      if (!canActivateActionElement(player, def, state)) {
        return {
          state: prevState,
          error: `Action card requires a matching (${def.element}) or Summon-regenerating element on your field.`,
        };
      }

      player.hand.splice(idx, 1);
      card.faceUp = true;
      card.setOnTurn = null;
      card.enteredFieldOnTurn = state.turnNumber;
      card.currentFortitude = def.fortitude ?? 0;
      player.ritualZones[action.slotIndex] = card;
      player.turnBudgets.setUsed = true;

      addLog(state, `${player.name} plays ${def.name} face-up in Ritual Zone ${action.slotIndex + 1}.`, 'action');
      resolveOnEnterEffects(state, activeId, card);

      // Action cards are destroyed after resolving (except Jump'em which lasts until End Phase & Bath of Blood which stays face-up)
      if (
        (cardHasLore(def, 'Action') || cardHasKeyword(def, 'Action')) &&
        def.id !== 'jump-em' &&
        def.id !== 'bath-of-blood'
      ) {
        destroyFieldCard(state, activeId, card, 'ritual', action.slotIndex);
      }
      return { state };
    }

    case 'SUMMON_FROM_HAND': {
      if (state.phase !== 'LAY') return { state: prevState, error: 'You may only summon during Lay Phase.' };
      if (player.turnBudgets.summonUsed) return { state: prevState, error: 'You already used your Summon action this turn.' };
      if (player.summonZone !== null) return { state: prevState, error: 'Your Summon Zone is already occupied. Shift it first.' };
      const idx = player.hand.findIndex((c) => c.instanceId === action.handInstanceId);
      if (idx < 0) return { state: prevState, error: 'Card not found in hand.' };

      const card = player.hand[idx];
      const def = CARD_BY_ID[card.cardId];
      if (!def || def.type !== 'spirit') return { state: prevState, error: 'Only Spirit cards may enter the Summon Zone.' };

      const reqLevel = getEffectiveCardLevel(state, activeId, def);
      const ritualLevel = getRitualLevel(player, state);
      if (ritualLevel < reqLevel) {
        return {
          state: prevState,
          error: `${def.name} requires Ritual Level ${reqLevel} (current: ${ritualLevel}).`,
        };
      }

      player.hand.splice(idx, 1);
      card.faceUp = true;
      card.enteredFieldOnTurn = state.turnNumber; // Gains Fatigue
      card.currentFortitude = def.fortitude ?? 0;
      player.summonZone = card;
      player.turnBudgets.summonUsed = true;
      addLog(state, `${player.name} summons ${def.name} into the Summon Zone! (Fatigued this turn)`, 'action');
      resolveOnEnterEffects(state, activeId, card);
      return { state };
    }

    case 'ACTIVATE_RITUAL_CARD': {
      if (state.phase !== 'LAY') return { state: prevState, error: 'You may only activate ritual cards during Lay Phase.' };
      const targetOwnerId = action.targetOwnerId ?? activeId;
      if (!areAllies(state, activeId, targetOwnerId)) {
        return { state: prevState, error: 'You may only activate cards on your own Hexagram.' };
      }
      const targetOwner = state.players[targetOwnerId];
      const card = targetOwner?.ritualZones[action.slotIndex];
      if (!card) return { state: prevState, error: 'No card in that ritual zone.' };
      if (card.faceUp) return { state: prevState, error: 'That card is already face-up.' };
      if (card.setOnTurn === state.turnNumber) {
        return { state: prevState, error: 'A card cannot be activated on the same turn it was set.' };
      }

      const def = CARD_BY_ID[card.cardId];
      if (!def) return { state: prevState, error: 'Unknown card.' };
      if (def.type === 'trap') return { state: prevState, error: 'Traps only trigger when destroyed or by their condition.' };

      const reqLevel = getEffectiveCardLevel(state, activeId, def);
      const ritualLevel = getRitualLevel(player, state);
      if (ritualLevel < reqLevel) {
        return {
          state: prevState,
          error: `${def.name} requires Ritual Level ${reqLevel} (current: ${ritualLevel}).`,
        };
      }
      if (!canActivateActionElement(player, def, state)) {
        return {
          state: prevState,
          error: `Action card requires a matching (${def.element}) or Summon-regenerating element on your field.`,
        };
      }

      // Land cards move to Land Zone (shared Team Land Zone in 2v2!) when activated
      if (cardHasLore(def, 'Land')) {
        if (state.format === '2v2' && state.teams && player.teamId) {
          const team = state.teams[player.teamId];
          if (team.landZone) {
            const oldLand = team.landZone;
            resetCardForGrave(oldLand);
            state.players[oldLand.ownerId]?.cemetery.push(oldLand);
          }
          targetOwner.ritualZones[action.slotIndex] = null;
          card.faceUp = true;
          team.landZone = card;
        } else {
          if (player.landZone) {
            const oldLand = player.landZone;
            resetCardForGrave(oldLand);
            player.cemetery.push(oldLand);
          }
          targetOwner.ritualZones[action.slotIndex] = null;
          card.faceUp = true;
          player.landZone = card;
        }
        addLog(state, `${player.name} activates Land ${def.name} from the Ritual Zone!`, 'action');
        resolveOnEnterEffects(state, targetOwnerId, card);
        return { state };
      }

      card.faceUp = true;
      addLog(
        state,
        `${player.name} activates ${targetOwnerId !== activeId ? `${targetOwner.name}'s ` : ''}${def.name} in Ritual Zone ${action.slotIndex + 1}!`,
        'action'
      );
      resolveOnEnterEffects(state, targetOwnerId, card);

      // Jump'em persists until End Phase; Bath of Blood stays face-up for once-per-turn activation;
      // other Action cards are destroyed after resolving.
      if (
        (cardHasLore(def, 'Action') || cardHasKeyword(def, 'Action')) &&
        def.id !== 'jump-em' &&
        def.id !== 'bath-of-blood'
      ) {
        destroyFieldCard(state, targetOwnerId, card, 'ritual', action.slotIndex);
      }
      return { state };
    }

    case 'SHIFT_CARD': {
      if (state.phase !== 'LAY') return { state: prevState, error: 'You may only Shift during Lay Phase.' };
      if (player.turnBudgets.shiftUsed) return { state: prevState, error: 'You already used your Shift action this turn.' };
      if (action.ritualSlotIndex < 0 || action.ritualSlotIndex >= player.ritualZones.length) {
        return { state: prevState, error: 'Invalid ritual slot.' };
      }

      const ritualCard = player.ritualZones[action.ritualSlotIndex];
      const summonCard = player.summonZone;

      if (!ritualCard && !summonCard) {
        return { state: prevState, error: 'No card to shift between those zones.' };
      }
      if (ritualCard) {
        const rDef = CARD_BY_ID[ritualCard.cardId];
        if (!ritualCard.faceUp) {
          return { state: prevState, error: 'Activate a Spirit face-up before shifting it into the Summon Zone.' };
        }
        if (!rDef || rDef.type !== 'spirit') {
          return { state: prevState, error: 'Only Spirit cards may enter the Summon Zone.' };
        }
      }

      if (ritualCard?.cardId === 'viral-forest-token' || summonCard?.cardId === 'viral-forest-token') {
        return { state: prevState, error: 'Viral Forest Token cannot be moved.' };
      }

      player.summonZone = ritualCard;
      player.ritualZones[action.ritualSlotIndex] = summonCard;
      player.turnBudgets.shiftUsed = true;

      const sName = summonCard ? CARD_BY_ID[summonCard.cardId]?.name : 'empty Summon Zone';
      const rName = ritualCard ? CARD_BY_ID[ritualCard.cardId]?.name : `empty Ritual Zone ${action.ritualSlotIndex + 1}`;
      addLog(state, `${player.name} shifts ${rName} ⇄ ${sName}.`, 'action');

      // Spring-Grass Field: deal 2 damage to moved spirit(s)
      const activeLand = getEffectiveLandForPlayer(state, activeId);
      if (activeLand?.def.id === 'spring-grass-field') {
        if (ritualCard && CARD_BY_ID[ritualCard.cardId]?.type === 'spirit') {
          ritualCard.currentFortitude -= 2;
          addLog(state, `Spring-Grass Field deals 2 damage to ${CARD_BY_ID[ritualCard.cardId]?.name} for moving!`, 'effect');
          if (ritualCard.currentFortitude <= 0) {
            destroyFieldCard(state, activeId, ritualCard, 'summon');
          }
        }
        if (summonCard && CARD_BY_ID[summonCard.cardId]?.type === 'spirit') {
          summonCard.currentFortitude -= 2;
          addLog(state, `Spring-Grass Field deals 2 damage to ${CARD_BY_ID[summonCard.cardId]?.name} for moving!`, 'effect');
          if (summonCard.currentFortitude <= 0) {
            destroyFieldCard(state, activeId, summonCard, 'ritual', action.ritualSlotIndex);
          }
        }
      }
      return { state };
    }

    case 'PLAY_LAND': {
      if (state.phase !== 'LAY') return { state: prevState, error: 'You may only play Lands during Lay Phase.' };
      if (player.turnBudgets.landUsed) return { state: prevState, error: 'You already used your Land action this turn.' };
      const idx = player.hand.findIndex((c) => c.instanceId === action.handInstanceId);
      if (idx < 0) return { state: prevState, error: 'Card not found in hand.' };

      const card = player.hand[idx];
      const def = CARD_BY_ID[card.cardId];
      if (!def || !cardHasLore(def, 'Land')) {
        return { state: prevState, error: 'Only cards with Land lore can be played to the Land Zone.' };
      }
      const ritualLevel = getRitualLevel(player, state);
      if (ritualLevel < def.level) {
        return {
          state: prevState,
          error: `${def.name} requires Ritual Level ${def.level} (current: ${ritualLevel}).`,
        };
      }

      player.hand.splice(idx, 1);
      if (state.format === '2v2' && state.teams && player.teamId) {
        const team = state.teams[player.teamId];
        if (team.landZone) {
          const old = team.landZone;
          resetCardForGrave(old);
          state.players[old.ownerId]?.cemetery.push(old);
        }
        card.faceUp = true;
        team.landZone = card;
      } else {
        if (player.landZone) {
          const old = player.landZone;
          resetCardForGrave(old);
          player.cemetery.push(old);
        }
        card.faceUp = true;
        player.landZone = card;
      }
      player.turnBudgets.landUsed = true;
      addLog(state, `${player.name} activates Land: ${def.name}!`, 'action');
      resolveOnEnterEffects(state, activeId, card);
      return { state };
    }

    case 'USE_CARD_ABILITY': {
      if (state.phase !== 'LAY') return { state: prevState, error: 'Card abilities are activated during Lay Phase.' };
      const targetOwnerId = action.targetOwnerId ?? activeId;
      if (!areAllies(state, activeId, targetOwnerId)) {
        return { state: prevState, error: 'You may only activate abilities on your own Hexagram.' };
      }
      const targetOwner = state.players[targetOwnerId];
      const card =
        action.zone === 'summon'
          ? targetOwner.summonZone
          : action.slotIndex !== undefined
            ? targetOwner.ritualZones[action.slotIndex]
            : null;
      if (!card || !card.faceUp) return { state: prevState, error: 'No face-up card selected.' };
      if (card.usedAbilityThisTurn) return { state: prevState, error: 'This card already used its ability this turn.' };
      const def = CARD_BY_ID[card.cardId];
      if (!def) return { state: prevState, error: 'Unknown card.' };

      if (def.id === 'ast-spn-the-deep-one-bishop') {
        const abyssOpts: EffectChoiceOption[] = player.deck
          .filter((c) => {
            const d = CARD_BY_ID[c.cardId];
            return d && d.type === 'spirit' && (cardHasLore(d, 'Abyssal') || d.name.toLowerCase().includes('abyssal'));
          })
          .map((c) => ({
            instanceId: c.instanceId,
            cardId: c.cardId,
            ownerId: activeId,
            sublabel: 'Abyssal Spirit in Deck',
          }));
        card.usedAbilityThisTurn = true;
        if (abyssOpts.length > 0) {
          enqueueEffect(state, {
            kind: 'CALL_CARD',
            playerId: activeId,
            sourceCardId: def.id,
            sourceCardName: def.name,
            title: 'Ast-spn: Call an Abyssal Spirit!',
            description: 'Choose an Abyssal spirit from your deck to Call to hand (deck shuffles, then mills 5 cards).',
            options: abyssOpts,
            allowSkip: true,
            thenMillCount: 5,
          });
        } else {
          addLog(state, `Ast-spn searched for an Abyssal spirit, but none remained in deck.`, 'effect');
          const milled = player.deck.splice(0, 5);
          for (const m of milled) {
            resetCardForGrave(m);
            player.cemetery.push(m);
          }
          addLog(state, `Ast-spn mills ${milled.length} cards to the Cemetery.`, 'effect');
        }
        return { state };
      }

      if (def.id === 'bessel-the-home-defender') {
        const ownSetIdx =
          typeof action.payload?.ownSlotIndex === 'number'
            ? action.payload.ownSlotIndex
            : player.ritualZones.findIndex((s) => s !== null && !s.faceUp);
        if (ownSetIdx < 0 || !player.ritualZones[ownSetIdx] || player.ritualZones[ownSetIdx]!.faceUp) {
          return { state: prevState, error: 'You need a face-down set card to reveal for Bessel.' };
        }
        const oppId = getOpponentIds(state, activeId)[0];
        const opp = oppId ? state.players[oppId] : null;
        const ownSet = player.ritualZones[ownSetIdx]!;
        if (oppId && !ownSet.revealedTo.includes(oppId)) ownSet.revealedTo.push(oppId);
        card.usedAbilityThisTurn = true;

        const oppHiddenOpts: EffectChoiceOption[] = [];
        if (opp) {
          opp.ritualZones.forEach((s, idx) => {
            if (s && !s.faceUp && !s.revealedTo.includes(activeId)) {
              oppHiddenOpts.push({
                instanceId: s.instanceId,
                cardId: s.cardId,
                ownerId: oppId,
                slotIndex: idx,
                sublabel: `${opp.name} · Ritual Zone ${idx + 1}`,
                isHiddenTarget: true,
              });
            }
          });
        }
        if (oppHiddenOpts.length > 0) {
          enqueueEffect(state, {
            kind: 'SCRY_PEEK',
            playerId: activeId,
            sourceCardId: def.id,
            sourceCardName: def.name,
            keywordTag: 'Scry 1',
            title: 'Bessel the Home Defender: Scry 1!',
            description: `You revealed your set ${CARD_BY_ID[ownSet.cardId]?.name}. Choose an opponent’s face-down Ritual card to peek at.`,
            options: oppHiddenOpts,
            allowSkip: true,
          });
        } else {
          addLog(state, `Bessel reveals ${CARD_BY_ID[ownSet.cardId]?.name} (opponent had no unrevealed set cards to Scry).`, 'effect');
        }
        return { state };
      }

      if (def.id === 'deep-one-harbinger') {
        const targetSlot = typeof action.payload?.targetSlotIndex === 'number' ? action.payload.targetSlotIndex : -1;
        if (targetSlot >= 0) {
          const targetCard = player.ritualZones[targetSlot];
          if (!targetCard) return { state: prevState, error: 'Select a ritual card to flip.' };
          const tDef = CARD_BY_ID[targetCard.cardId];
          if (!tDef || tDef.type !== 'spirit') return { state: prevState, error: 'Deep One Harbinger can only flip a Spirit.' };
          targetCard.faceUp = !targetCard.faceUp;
          card.usedAbilityThisTurn = true;
          addLog(
            state,
            `Deep One Harbinger flips ${tDef.name} ${targetCard.faceUp ? 'face-up' : 'face-down'} (does not count as summoning).`,
            'effect'
          );
          return { state };
        }
        const spiritOpts: EffectChoiceOption[] = [];
        player.ritualZones.forEach((s, idx) => {
          if (s && idx !== action.slotIndex) {
            const d = CARD_BY_ID[s.cardId];
            if (d?.type === 'spirit') {
              spiritOpts.push({
                instanceId: s.instanceId,
                cardId: s.cardId,
                ownerId: activeId,
                slotIndex: idx,
                sublabel: `Ritual Zone ${idx + 1} (${s.faceUp ? 'Face-Up → Down' : 'Face-Down → Up'})`,
              });
            }
          }
        });
        if (spiritOpts.length === 0) {
          return { state: prevState, error: 'No other Spirit in your Ritual Zone to flip.' };
        }
        card.usedAbilityThisTurn = true;
        enqueueEffect(state, {
          kind: 'FLIP_RITUAL_SPIRIT',
          playerId: activeId,
          sourceCardId: def.id,
          sourceCardName: def.name,
          title: 'Deep One Harbinger: Flip a Spirit!',
          description: 'Choose a Spirit in your Ritual Zone to flip face-up or face-down (does not count as summoning).',
          options: spiritOpts,
          allowSkip: true,
        });
        return { state };
      }

      if (def.id === 'our-lady-of-the-crimson-night') {
        const cemId = typeof action.payload?.cemeteryInstanceId === 'string' ? action.payload.cemeteryInstanceId : null;
        if (cemId) {
          const cemIdx = player.cemetery.findIndex((c) => c.instanceId === cemId);
          if (cemIdx < 0) return { state: prevState, error: 'Selected spirit not found in Cemetery.' };
          const target = player.cemetery[cemIdx];
          const tDef = CARD_BY_ID[target.cardId];
          if (!tDef || tDef.type !== 'spirit') return { state: prevState, error: 'Can only recall a Spirit.' };
          const baseCost = tDef.fortitude ?? 1;
          const cost = cardHasLore(tDef, 'Vampire') ? Math.ceil(baseCost / 2) : baseCost;
          if (player.fortitude <= cost) {
            return { state: prevState, error: `Not enough Fortitude (costs ${cost}, you have ${player.fortitude}).` };
          }
          player.fortitude -= cost;
          player.cemetery.splice(cemIdx, 1);
          player.hand.push(target);
          card.usedAbilityThisTurn = true;
          addLog(state, `Our Lady pays ${cost} Fortitude to Recall ${tDef.name}!`, 'effect');
          handleFailedVampireRecall(state, activeId, target);
          return { state };
        }

        const costMap: Record<string, number> = {};
        const opts: EffectChoiceOption[] = [];
        for (const c of player.cemetery) {
          const d = CARD_BY_ID[c.cardId];
          if (!d || d.type !== 'spirit') continue;
          const baseCost = d.fortitude ?? 1;
          const cost = cardHasLore(d, 'Vampire') ? Math.ceil(baseCost / 2) : baseCost;
          if (player.fortitude > cost) {
            costMap[c.instanceId] = cost;
            opts.push({
              instanceId: c.instanceId,
              cardId: c.cardId,
              ownerId: activeId,
              sublabel: `Cost: ${cost} Fortitude`,
            });
          }
        }
        if (opts.length === 0) {
          return { state: prevState, error: 'No affordable Spirit in Cemetery to recall.' };
        }
        card.usedAbilityThisTurn = true;
        enqueueEffect(state, {
          kind: 'RECALL_CARD',
          playerId: activeId,
          sourceCardId: def.id,
          sourceCardName: def.name,
          title: 'Our Lady of the Crimson Night: Blood Recall',
          description: 'Choose a Spirit from your Cemetery to Recall by paying its Fortitude cost (half for Vampires).',
          options: opts,
          allowSkip: true,
          fortitudeCostByInstance: costMap,
        });
        return { state };
      }

      if (def.id === 'avatar-of-xibalba') {
        const dmg = typeof action.payload?.damage === 'number' ? Math.floor(action.payload.damage) : 2;
        if (dmg <= 0 || dmg >= card.currentFortitude) {
          return { state: prevState, error: `Choose X between 1 and ${card.currentFortitude - 1}.` };
        }
        const buff = Math.floor(dmg / 2);
        card.currentFortitude -= dmg;
        if (buff > 0) {
          player.tempLoreAtkBuffs.push({ lore: 'Vampire', delta: buff });
        }
        card.usedAbilityThisTurn = true;
        addLog(
          state,
          `Avatar of Xibalba takes ${dmg} self-damage and grants +${buff} ATK to all Vampires until next Restoration!`,
          'effect'
        );
        return { state };
      }

      if (def.id === 'dyzamite') {
        const targets: EffectChoiceOption[] = [];
        for (const pid of state.turnOrder) {
          const p = state.players[pid];
          if (p.summonZone) {
            targets.push({
              instanceId: p.summonZone.instanceId,
              cardId: p.summonZone.cardId,
              ownerId: pid,
              sublabel: `${p.name}'s Summon Zone`,
            });
          }
          p.ritualZones.forEach((s, idx) => {
            if (s && s.instanceId !== card.instanceId) {
              targets.push({
                instanceId: s.instanceId,
                cardId: s.cardId,
                ownerId: pid,
                slotIndex: idx,
                sublabel: `${p.name}'s Ritual ${idx + 1}`,
                isHiddenTarget: !s.faceUp && pid !== activeId,
              });
            }
          });
        }
        if (targets.length === 0) {
          return { state: prevState, error: 'No other cards on the field to target with Dyzamite.' };
        }
        card.usedAbilityThisTurn = true;
        enqueueEffect(state, {
          kind: 'DEAL_DAMAGE_TARGET',
          playerId: activeId,
          sourceCardId: def.id,
          sourceCardName: def.name,
          title: 'Dyzamite: Deal 5 Damage!',
          description: 'Choose any card in a Ritual or Summon Zone to deal 5 damage to, then destroy Dyzamite.',
          options: targets,
          allowSkip: true,
          damageAmount: 5,
          destroySourceAfter: true,
          sourceInstanceId: card.instanceId,
          sourceZone: action.zone,
          sourceSlotIndex: action.slotIndex,
        });
        return { state };
      }

      if (def.id === 'abyssal-lure') {
        if (player.hand.length === 0) {
          return { state: prevState, error: 'You need at least 1 card in hand to discard for Abyssal Lure.' };
        }
        if (!player.abyss.some((c) => CARD_BY_ID[c.cardId]?.type === 'spirit')) {
          return { state: prevState, error: 'No Spirits in your Abyss to Dredge.' };
        }
        card.usedAbilityThisTurn = true;
        enqueueEffect(state, {
          kind: 'DISCARD_THEN_DREDGE',
          playerId: activeId,
          sourceCardId: def.id,
          sourceCardName: def.name,
          keywordTag: 'Dredge',
          title: 'Abyssal Lure: Discard 1 Card!',
          description: 'Choose a card from your hand to discard, then Dredge a Spirit from your Abyss.',
          options: player.hand.map((c) => ({
            instanceId: c.instanceId,
            cardId: c.cardId,
            ownerId: activeId,
            sublabel: 'Discard from Hand',
          })),
          allowSkip: true,
        });
        return { state };
      }

      if (def.id === 'the-grape-box') {
        const elementalHand = player.hand.filter((c) => {
          const d = CARD_BY_ID[c.cardId];
          return d && d.element !== 'none';
        });
        if (elementalHand.length === 0) {
          return { state: prevState, error: 'You need an elemental card in hand to discard for The Grape Box.' };
        }
        card.usedAbilityThisTurn = true;
        enqueueEffect(state, {
          kind: 'DISCARD_FOR_ELEMENT',
          playerId: activeId,
          sourceCardId: def.id,
          sourceCardName: def.name,
          keywordTag: 'Gear',
          title: 'The Grape Box: Shift Element!',
          description: 'Discard a card from your hand to change The Grape Box to that card’s element for the turn.',
          options: elementalHand.map((c) => ({
            instanceId: c.instanceId,
            cardId: c.cardId,
            ownerId: activeId,
            sublabel: `Shift to ${CARD_BY_ID[c.cardId]?.element.toUpperCase()}`,
          })),
          allowSkip: true,
          sourceInstanceId: card.instanceId,
        });
        return { state };
      }

      if (def.id === 'bath-of-blood') {
        const summonDef = player.summonZone ? CARD_BY_ID[player.summonZone.cardId] : null;
        if (!player.summonZone || !summonDef || !cardHasLore(summonDef, 'Vampire')) {
          return { state: prevState, error: 'Bath of Blood requires a Summoned Spirit with Vampire lore.' };
        }
        const ritualSpirits: EffectChoiceOption[] = [];
        player.ritualZones.forEach((s, idx) => {
          if (s && CARD_BY_ID[s.cardId]?.type === 'spirit') {
            ritualSpirits.push({
              instanceId: s.instanceId,
              cardId: s.cardId,
              ownerId: activeId,
              slotIndex: idx,
              sublabel: `Tribute from Ritual ${idx + 1}`,
            });
          }
        });
        if (ritualSpirits.length === 0) {
          return { state: prevState, error: 'No Spirit in your Ritual Zone to Tribute.' };
        }
        card.usedAbilityThisTurn = true;
        enqueueEffect(state, {
          kind: 'TRIBUTE_HEAL_SUMMON',
          playerId: activeId,
          sourceCardId: def.id,
          sourceCardName: def.name,
          keywordTag: 'Tribute',
          title: 'Bath of Blood: Tribute a Ritual Spirit!',
          description: `Choose a Spirit in your Ritual Zone to Tribute and fully restore ${summonDef.name}'s Fortitude.`,
          options: ritualSpirits,
          allowSkip: true,
        });
        return { state };
      }

      if (def.id === 'beastial-tempo') {
        if (player.fortitude <= 1) {
          return { state: prevState, error: 'You need at least 2 Fortitude to pay 1 Fortitude for Beastial tempo.' };
        }
        player.fortitude -= 1;
        card.usedAbilityThisTurn = true;
        let cleared = 0;
        const allField = [player.summonZone, ...player.ritualZones].filter(
          (c): c is CardInstance => c !== null && c.faceUp
        );
        for (const c of allField) {
          const d = CARD_BY_ID[c.cardId];
          if (d && cardHasLore(d, 'NMB') && c.enteredFieldOnTurn === state.turnNumber) {
            c.enteredFieldOnTurn = state.turnNumber - 1;
            cleared++;
          }
        }
        addLog(
          state,
          `Beastial tempo: ${player.name} pays 1 Fortitude and removes Fatigue from ${cleared} NMB card(s)!`,
          'effect'
        );
        checkWinConditions(state);
        return { state };
      }

      if (def.id === 'recast') {
        card.usedAbilityThisTurn = true;
        resolveOnEnterEffects(state, activeId, card);
        return { state };
      }

      return { state: prevState, error: 'Use the Table Override drawer to resolve bespoke effects for this card.' };
    }

    case 'DECLARE_ATTACK': {
      if (state.phase !== 'COMBAT') return { state: prevState, error: 'You may only attack during Combat Phase.' };
      if (!isCombatUnlocked(state)) return { state: prevState, error: 'Combat is locked until every player has drawn.' };
      const attacker = player.summonZone;
      if (!attacker || !attacker.faceUp) return { state: prevState, error: 'You need a Spirit in your Summon Zone to attack.' };
      if (attacker.hasAttackedThisTurn) return { state: prevState, error: 'Your Summoned Spirit already attacked this turn.' };
      if (isFatigued(state, attacker)) return { state: prevState, error: 'That Spirit has Fatigue and cannot attack this turn.' };

      const attackerDef = CARD_BY_ID[attacker.cardId];
      if (!attackerDef) return { state: prevState, error: 'Unknown attacker.' };

      const legalTargets = getLegalAttackTargets(state, activeId);
      if (action.targets.length === 0) return { state: prevState, error: 'Choose at least one target.' };

      const dissValue = getEffectiveDissipation(player, attackerDef, state);
      const maxTargets =
        dissValue > 1 && action.targets.every((t) => t.zone === 'ritual')
          ? dissValue
          : 1;
      if (action.targets.length > maxTargets) {
        return { state: prevState, error: `This spirit can attack at most ${maxTargets} target(s).` };
      }

      for (const t of action.targets) {
        const isLegal = legalTargets.some(
          (lt) => lt.playerId === t.playerId && lt.instanceId === t.instanceId
        );
        if (!isLegal) {
          return { state: prevState, error: 'Invalid attack target (check Vendetta / Landbreaker rules).' };
        }
      }

      const blockers = getAvailableBlockers(state, activeId, action.targets);
      const attackTraps = getAvailableAttackTraps(state, action.targets);
      const hasDefenseResponse = blockers.length > 0 || attackTraps.length > 0;
      state.pendingCombat = {
        attackerPlayerId: activeId,
        attackerInstanceId: attacker.instanceId,
        targets: action.targets,
        awaitingBlockDecisionFrom: hasDefenseResponse ? action.targets[0].playerId : null,
      };

      if (hasDefenseResponse) {
        addLog(
          state,
          `${attackerDef.name} declares an attack! Waiting for ${state.players[action.targets[0].playerId].name} to respond.`,
          'combat'
        );
        return { state };
      }

      resolveCombat(state);
      return { state };
    }

    default:
      return { state: prevState, error: 'Unhandled action.' };
  }
}

function applyOverrideAction(
  state: GameState,
  prevState: GameState,
  actorId: PlayerId,
  action: GameAction
): ActionResult {
  const actorName = state.players[actorId].name;

  switch (action.type) {
    case 'OVERRIDE_ADJUST_FORTITUDE': {
      const target = state.players[action.targetPlayerId];
      if (!target) return { state: prevState, error: 'Target player not found.' };
      target.fortitude += action.delta;
      addLog(
        state,
        `[Table Override by ${actorName}] ${target.name} Fortitude ${action.delta >= 0 ? '+' : ''}${action.delta} (now ${target.fortitude})${action.note ? `: ${action.note}` : ''}`,
        'override'
      );
      checkWinConditions(state);
      return { state };
    }

    case 'OVERRIDE_MOVE_CARD': {
      const owner = state.players[action.ownerId];
      if (!owner) return { state: prevState, error: 'Owner not found.' };
      const removed = findAndRemoveCard(owner, action.instanceId);
      if (!removed) return { state: prevState, error: 'Card not found.' };
      const { card } = removed;
      const def = CARD_BY_ID[card.cardId];

      if (action.faceUp !== undefined) card.faceUp = action.faceUp;

      if (action.toZone === 'hand') {
        owner.hand.push(card);
      } else if (action.toZone === 'deck') {
        owner.deck.unshift(card);
      } else if (action.toZone === 'cemetery') {
        resetCardForGrave(card);
        owner.cemetery.push(card);
      } else if (action.toZone === 'abyss') {
        sendCardToAbyss(state, action.ownerId, card);
        return { state };
      } else if (action.toZone === 'summon') {
        if (owner.summonZone) owner.hand.push(owner.summonZone);
        card.faceUp = true;
        if (def?.type === 'spirit' && card.currentFortitude <= 0) {
          card.currentFortitude = def.fortitude ?? 0;
        }
        owner.summonZone = card;
      } else if (action.toZone === 'land') {
        if (state.format === '2v2' && state.teams && owner.teamId) {
          const team = state.teams[owner.teamId];
          if (team.landZone) state.players[team.landZone.ownerId]?.cemetery.push(team.landZone);
          card.faceUp = true;
          team.landZone = card;
        } else {
          if (owner.landZone) owner.cemetery.push(owner.landZone);
          card.faceUp = true;
          owner.landZone = card;
        }
      } else if (action.toZone === 'ritual') {
        const slot =
          action.toSlotIndex !== undefined && action.toSlotIndex >= 0 && action.toSlotIndex < owner.ritualZones.length
            ? action.toSlotIndex
            : owner.ritualZones.findIndex((s) => s === null);
        if (slot < 0) return { state: prevState, error: 'All ritual zones are full.' };
        if (owner.ritualZones[slot]) owner.hand.push(owner.ritualZones[slot]!);
        if (def?.type === 'spirit' && card.currentFortitude <= 0) {
          card.currentFortitude = def.fortitude ?? 0;
        }
        owner.ritualZones[slot] = card;
      }

      addLog(
        state,
        `[Table Override by ${actorName}] Moved ${def?.name ?? card.cardId} from ${removed.fromZone} → ${action.toZone}.`,
        'override'
      );
      if (removed.fromZone === 'cemetery' && action.toZone === 'hand') {
        handleFailedVampireRecall(state, action.ownerId, card);
      }
      return { state };
    }

    case 'OVERRIDE_FLIP_CARD': {
      const owner = state.players[action.ownerId];
      const card = owner ? findCardAnywhere(owner, action.instanceId) : null;
      if (!card) return { state: prevState, error: 'Card not found.' };
      card.faceUp = !card.faceUp;
      addLog(
        state,
        `[Table Override by ${actorName}] Flipped ${CARD_BY_ID[card.cardId]?.name} ${card.faceUp ? 'face-up' : 'face-down'}.`,
        'override'
      );
      return { state };
    }

    case 'OVERRIDE_SET_COUNTER': {
      const owner = state.players[action.ownerId];
      const card = owner ? findCardAnywhere(owner, action.instanceId) : null;
      if (!card) return { state: prevState, error: 'Card not found.' };
      const next = (card.counters[action.counter] ?? 0) + action.delta;
      if (next === 0) delete card.counters[action.counter];
      else card.counters[action.counter] = next;
      addLog(
        state,
        `[Table Override by ${actorName}] ${CARD_BY_ID[card.cardId]?.name} counter "${action.counter}" ${action.delta >= 0 ? '+' : ''}${action.delta} (now ${next}).`,
        'override'
      );
      return { state };
    }

    case 'OVERRIDE_DRAW': {
      drawCards(state, action.targetPlayerId, action.count, false);
      addLog(
        state,
        `[Table Override by ${actorName}] ${state.players[action.targetPlayerId].name} drew ${action.count} card(s).`,
        'override'
      );
      return { state };
    }

    case 'OVERRIDE_MILL': {
      const p = state.players[action.targetPlayerId];
      const milled = p.deck.splice(0, action.count);
      for (const m of milled) {
        resetCardForGrave(m);
        p.cemetery.push(m);
      }
      addLog(
        state,
        `[Table Override by ${actorName}] ${p.name} milled ${milled.length} card(s) to Cemetery.`,
        'override'
      );
      return { state };
    }

    case 'OVERRIDE_SHUFFLE_DECK': {
      shuffleInPlace(state.players[action.targetPlayerId].deck, state);
      addLog(
        state,
        `[Table Override by ${actorName}] Shuffled ${state.players[action.targetPlayerId].name}'s deck.`,
        'override'
      );
      return { state };
    }

    case 'OVERRIDE_SCRY_PEEK': {
      const targetPlayer = state.players[action.targetPlayerId];
      const slot = targetPlayer?.ritualZones[action.slotIndex];
      if (!slot) return { state: prevState, error: 'No card in that slot to Scry.' };
      if (!slot.revealedTo.includes(actorId)) slot.revealedTo.push(actorId);
      addLog(
        state,
        `[Scry] ${actorName} peeked at ${targetPlayer.name}'s Ritual Zone ${action.slotIndex + 1}.`,
        'override'
      );
      return { state };
    }

    case 'OVERRIDE_NOTE': {
      addLog(state, `[Marginalia by ${actorName}] ${action.text}`, 'override');
      return { state };
    }

    default:
      return { state: prevState, error: 'Unknown override action.' };
  }
}
