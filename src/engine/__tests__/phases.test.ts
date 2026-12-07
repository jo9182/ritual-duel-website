import { describe, expect, it } from 'vitest';
import { PRESET_DECKS } from '../../data/presetDecks';
import { getRitualLevel, isCombatUnlocked } from '../queries';
import { applyGameAction, createInitialGameState } from '../reducer';

describe('Setup, Phases, Ritual Level, Action Element, and Abyss Support Check', () => {
  it('runs deck cut and d6 initiative setup cleanly and locks combat until both players draw', () => {
    let state = createInitialGameState({
      matchId: 'test-setup',
      seed: 42,
      players: [
        { id: 'p1', name: 'Alice', deckCards: PRESET_DECKS[0].cards },
        { id: 'p2', name: 'Bob', deckCards: PRESET_DECKS[1].cards },
      ],
    });
    expect(state.phase).toBe('SETUP_CUT');

    state = applyGameAction(state, 'p1', { type: 'CUT_DECK', cutIndex: 10 }).state;
    state = applyGameAction(state, 'p2', { type: 'CUT_DECK', cutIndex: 12 }).state;
    expect(state.phase).toBe('SETUP_ROLL');

    // Keep rolling until ties break
    let safety = 0;
    while (state.phase === 'SETUP_ROLL' && safety < 20) {
      safety++;
      if (state.players.p1.initiativeRoll === null) {
        state = applyGameAction(state, 'p1', { type: 'ROLL_INITIATIVE' }).state;
      }
      if (state.phase === 'SETUP_ROLL' && state.players.p2.initiativeRoll === null) {
        state = applyGameAction(state, 'p2', { type: 'ROLL_INITIATIVE' }).state;
      }
    }

    expect(state.phase).toBe('DRAW');
    expect(state.players.p1.hand.length).toBe(5);
    expect(state.players.p2.hand.length).toBe(5);
    expect(isCombatUnlocked(state)).toBe(false);

    const firstId = state.turnOrder[state.activePlayerIndex];
    state = applyGameAction(state, firstId, { type: 'ADVANCE_PHASE' }).state; // DRAW -> LAY
    expect(state.phase).toBe('LAY');
    expect(state.players[firstId].hand.length).toBe(6);

    // Advancing from LAY skips COMBAT on Turn 1 since opponent hasn't drawn yet
    state = applyGameAction(state, firstId, { type: 'ADVANCE_PHASE' }).state;
    expect(state.phase).toBe('DRAW');
    const secondId = state.turnOrder[state.activePlayerIndex];
    expect(secondId).not.toBe(firstId);

    // Second player draws -> combat is now unlocked!
    state = applyGameAction(state, secondId, { type: 'ADVANCE_PHASE' }).state;
    expect(isCombatUnlocked(state)).toBe(true);
    state = applyGameAction(state, secondId, { type: 'ADVANCE_PHASE' }).state;
    expect(state.phase).toBe('COMBAT');
  });

  it('enforces Ritual Level, set-turn lock, and sends unsupported Summoned Spirit to the Abyss at End Phase', () => {
    let state = createInitialGameState({
      matchId: 'test-abyss',
      skipSetup: true,
      players: [
        { id: 'p1', name: 'Alice', deckCards: PRESET_DECKS[0].cards },
        { id: 'p2', name: 'Bob', deckCards: PRESET_DECKS[1].cards },
      ],
    });
    // Put a Lv.2 Jinn Child and a Lv.5 Cathhol in p1 hand
    state.players.p1.hand = [
      {
        instanceId: 'h-1',
        cardId: 'jinn-child',
        ownerId: 'p1',
        faceUp: false,
        setOnTurn: null,
        enteredFieldOnTurn: null,
        currentFortitude: 1,
        hasAttackedThisTurn: false,
        counters: {},
        revealedTo: [],
      },
      {
        instanceId: 'h-2',
        cardId: 'abyssal-god-of-death-cathhol',
        ownerId: 'p1',
        faceUp: false,
        setOnTurn: null,
        enteredFieldOnTurn: null,
        currentFortitude: 1,
        hasAttackedThisTurn: false,
        counters: {},
        revealedTo: [],
      },
    ];
    state.phase = 'LAY';
    state.players.p1.hasCompletedFirstDraw = true;
    state.players.p2.hasCompletedFirstDraw = true;

    // Cannot summon Lv.2 Jinn Child with Ritual Level 0
    const failSummon = applyGameAction(state, 'p1', { type: 'SUMMON_FROM_HAND', handInstanceId: 'h-1' });
    expect(failSummon.error).toContain('Ritual Level');

    // Set Jinn Child in Ritual Zone 0
    const setRes = applyGameAction(state, 'p1', {
      type: 'SET_IN_RITUAL',
      handInstanceId: 'h-1',
      slotIndex: 0,
    });
    expect(setRes.error).toBeUndefined();
    state = setRes.state;
    expect(getRitualLevel(state.players.p1)).toBe(1);

    // Cannot activate card set on the same turn
    const failAct = applyGameAction(state, 'p1', { type: 'ACTIVATE_RITUAL_CARD', slotIndex: 0 });
    expect(failAct.error).toContain('same turn');

    // Put Cathhol (Lv.5) into Summon Zone + 1 card in Cemetery to verify Cathhol's Abyss Recall trigger!
    state.players.p1.summonZone = state.players.p1.hand.pop()!;
    state.players.p1.summonZone.faceUp = true;
    state.players.p1.cemetery.push({
      instanceId: 'cem-1',
      cardId: 'raider',
      ownerId: 'p1',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: null,
      currentFortitude: 2,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    });

    // Advance LAY -> COMBAT -> END (Ritual Level 1 < Cathhol Lv.5 => Abyss!)
    state = applyGameAction(state, 'p1', { type: 'ADVANCE_PHASE' }).state;
    state = applyGameAction(state, 'p1', { type: 'ADVANCE_PHASE' }).state;
    expect(state.players.p1.summonZone).toBeNull();
    expect(state.players.p1.abyss.some((c) => c.cardId === 'abyssal-god-of-death-cathhol')).toBe(true);
    // Cathhol queues interactive RECALL_CARD popup prompt!
    expect(state.pendingEffects.length).toBe(1);
    expect(state.pendingEffects[0].kind).toBe('RECALL_CARD');
    const recallPrompt = state.pendingEffects[0];
    state = applyGameAction(state, 'p1', {
      type: 'RESOLVE_EFFECT_CHOICE',
      promptId: recallPrompt.id,
      chosenInstanceId: 'cem-1',
    }).state;
    expect(state.players.p1.hand.some((c) => c.cardId === 'raider')).toBe(true);
  });

  it('queues Call (with deck shuffle) + Revenge counter popups when Jinn Child is destroyed face-up', () => {
    let state = createInitialGameState({
      matchId: 'test-jinn-popups',
      skipSetup: true,
      seed: 99,
      players: [
        { id: 'p1', name: 'Alice', deckCards: PRESET_DECKS[0].cards },
        { id: 'p2', name: 'Bob', deckCards: PRESET_DECKS[2].cards },
      ],
    });
    state.turnNumber = 2;
    state.phase = 'COMBAT';
    state.players.p1.hasCompletedFirstDraw = true;
    state.players.p2.hasCompletedFirstDraw = true;
    state.activePlayerIndex = 1; // Bob attacks Alice's face-up Jinn Child

    state.players.p2.summonZone = {
      instanceId: 'bob-berry',
      cardId: 'berry-the-bounty-hunter',
      ownerId: 'p2',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 1,
      currentFortitude: 6,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };
    state.players.p1.summonZone = {
      instanceId: 'alice-jc',
      cardId: 'jinn-child',
      ownerId: 'p1',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 1,
      currentFortitude: 1,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };

    const deckOrderBefore = state.players.p1.deck.map((c) => c.instanceId).join(',');
    state = applyGameAction(state, 'p2', {
      type: 'DECLARE_ATTACK',
      targets: [{ playerId: 'p1', zone: 'summon', instanceId: 'alice-jc' }],
    }).state;

    // Two prompts queued for Alice: 1) CALL_CARD (Jinn Lv<=3), 2) PLACE_COUNTERS (+2 revenge)
    expect(state.pendingEffects.length).toBe(2);
    expect(state.pendingEffects[0].kind).toBe('CALL_CARD');
    expect(state.pendingEffects[1].kind).toBe('PLACE_COUNTERS');

    const callPrompt = state.pendingEffects[0];
    const pickedJinn = callPrompt.options[0];
    state = applyGameAction(state, 'p1', {
      type: 'RESOLVE_EFFECT_CHOICE',
      promptId: callPrompt.id,
      chosenInstanceId: pickedJinn.instanceId,
    }).state;
    expect(state.players.p1.hand.some((c) => c.instanceId === pickedJinn.instanceId)).toBe(true);
    expect(state.players.p1.deck.map((c) => c.instanceId).join(',')).not.toBe(deckOrderBefore);
    expect(state.log.some((l) => l.text.includes('deck shuffled'))).toBe(true);

    const revPrompt = state.pendingEffects[0];
    state = applyGameAction(state, 'p1', {
      type: 'RESOLVE_EFFECT_CHOICE',
      promptId: revPrompt.id,
      chosenInstanceId: 'bob-berry',
    }).state;
    expect(state.pendingEffects.length).toBe(0);
    expect(state.players.p2.summonZone?.counters.revenge).toBe(2);
  });

  it('requires matching or Summon-regenerating element for Action cards and destroys them after resolving', () => {
    let state = createInitialGameState({
      matchId: 'test-action',
      skipSetup: true,
      players: [
        { id: 'p1', name: 'Alice', deckCards: PRESET_DECKS[0].cards },
        { id: 'p2', name: 'Bob', deckCards: PRESET_DECKS[1].cards },
      ],
    });
    state.phase = 'LAY';
    const filler = (slot: number) => ({
      instanceId: 'r-fill-' + slot,
      cardId: 'nine-eyed-eel',
      ownerId: 'p1' as const,
      faceUp: true,
      setOnTurn: 0,
      enteredFieldOnTurn: 0,
      currentFortitude: 1,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    });
    // Lv.3 Candle needs Ritual Level 3: fill slots 2 and 3 with Water filler
    state.players.p1.ritualZones[2] = filler(2);
    state.players.p1.ritualZones[3] = filler(3);
    // Ritual slot 0 has a Water Lv.1 spirit (neither Fire nor regenerating Fire)
    state.players.p1.ritualZones[0] = {
      instanceId: 'r-0',
      cardId: 'nine-eyed-eel',
      ownerId: 'p1',
      faceUp: true,
      setOnTurn: 0,
      enteredFieldOnTurn: 0,
      currentFortitude: 1,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };
    state.players.p1.hand = [
      {
        instanceId: 'act-1',
        cardId: 'supplement-sunas-wax-candle', // Fire Action Lv.3
        ownerId: 'p1',
        faceUp: false,
        setOnTurn: null,
        enteredFieldOnTurn: null,
        currentFortitude: 0,
        hasAttackedThisTurn: false,
        counters: {},
        revealedTo: [],
      },
    ];

    const failAction = applyGameAction(state, 'p1', {
      type: 'PLAY_TO_RITUAL',
      handInstanceId: 'act-1',
      slotIndex: 1,
    });
    expect(failAction.error).toContain('Action card requires');

    // Now put a Fire spirit in Ritual Zone 0 -> succeeds and destroys Action after resolving!
    state.players.p1.ritualZones[0] = {
      instanceId: 'r-fire',
      cardId: 'jinn-child',
      ownerId: 'p1',
      faceUp: true,
      setOnTurn: 0,
      enteredFieldOnTurn: 0,
      currentFortitude: 1,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };
    const okAction = applyGameAction(state, 'p1', {
      type: 'PLAY_TO_RITUAL',
      handInstanceId: 'act-1',
      slotIndex: 1,
    });
    expect(okAction.error).toBeUndefined();
    expect(okAction.state.players.p1.ritualZones[1]).toBeNull();
    expect(okAction.state.players.p1.cemetery.some((c) => c.cardId === 'supplement-sunas-wax-candle')).toBe(true);
  });
});
