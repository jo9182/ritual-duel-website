import { describe, expect, it } from 'vitest';
import { ALL_CARDS, CARD_BY_ID, validateDeck } from '../../data/cardLoader';
import { PRESET_DECKS } from '../../data/presetDecks';
import {
  computeSpiritAttackBreakdown,
  getEffectiveDissipation,
  getLegalAttackTargets,
} from '../queries';
import { applyGameAction, createInitialGameState } from '../reducer';

describe('Official 24 Lands/Traps/Magic + Hidden Supplements', () => {
  it('exposes 52 playable built-in cards (51 official + Explosive Letter) and hides the other 9 supplements', () => {
    expect(ALL_CARDS.some((c) => c.id === 'supplement-briar-snare' && c.name === 'Explosive Letter')).toBe(true);
    expect(ALL_CARDS.some((c) => c.hidden)).toBe(false);
    expect(ALL_CARDS.some((c) => c.id === 'supplement-grove-of-roots')).toBe(false);
    // Archived supplements and tokens remain in CARD_BY_ID for code/legacy compatibility
    expect(CARD_BY_ID['supplement-grove-of-roots']?.hidden).toBe(true);
    expect(CARD_BY_ID['viral-forest-token']?.hidden).toBe(true);
    expect(ALL_CARDS.length).toBeGreaterThanOrEqual(52);
  });

  it('validates all 3 official preset decks with zero errors and no hidden cards', () => {
    for (const deck of PRESET_DECKS) {
      const res = validateDeck(deck.cards);
      expect(res.errors, `${deck.name}: ${res.errors.join('; ')}`).toEqual([]);
      expect(res.valid).toBe(true);
      for (const cardId of Object.keys(deck.cards)) {
        expect(CARD_BY_ID[cardId]?.hidden, `${deck.name} contains hidden card ${cardId}`).not.toBe(true);
      }
    }
  });

  it('enforces Protective Candle targeting lock, Pole Cannon +2 ATK, and Uzi Dissipation 2', () => {
    const state = createInitialGameState({
      matchId: 'test-official',
      players: [
        { id: 'p1', name: 'P1', deckCards: PRESET_DECKS[0].cards },
        { id: 'p2', name: 'P2', deckCards: PRESET_DECKS[1].cards },
      ],
      seed: 123,
      skipSetup: true,
    });
    state.players.p1.hasCompletedFirstDraw = true;
    state.players.p2.hasCompletedFirstDraw = true;
    state.phase = 'COMBAT';

    // Put Berry (Gunman) in p1 summon zone, Pole Cannon + Uzi in p1 ritual zones
    state.players.p1.summonZone = {
      instanceId: 'p1-berry',
      cardId: 'berry-the-bounty-hunter',
      ownerId: 'p1',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 0,
      currentFortitude: 6,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
      usedAbilityThisTurn: false,
    };
    state.players.p1.ritualZones[0] = {
      instanceId: 'p1-pole',
      cardId: 'pole-cannon',
      ownerId: 'p1',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 0,
      currentFortitude: 0,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
      usedAbilityThisTurn: false,
    };
    state.players.p1.ritualZones[1] = {
      instanceId: 'p1-uzi',
      cardId: 'uzi',
      ownerId: 'p1',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 0,
      currentFortitude: 0,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
      usedAbilityThisTurn: false,
    };

    const bd = computeSpiritAttackBreakdown(state, 'p1', state.players.p1.summonZone, 'summon');
    expect(bd.modifiers.some((m) => m.label.includes('Pole Cannon') && m.delta === 2)).toBe(true);
    expect(getEffectiveDissipation(state.players.p1, CARD_BY_ID['berry-the-bounty-hunter'])).toBe(2);

    // Put Young Shining Griffin in p2 summon zone and Protective Candle in p2 ritual zone 0
    state.players.p2.summonZone = {
      instanceId: 'p2-ysg',
      cardId: 'young-shining-griffin',
      ownerId: 'p2',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 0,
      currentFortitude: 2,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
      usedAbilityThisTurn: false,
    };
    state.players.p2.ritualZones[0] = {
      instanceId: 'p2-candle',
      cardId: 'protective-candle',
      ownerId: 'p2',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 0,
      currentFortitude: 0,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
      usedAbilityThisTurn: false,
    };

    const targets = getLegalAttackTargets(state, 'p1');
    expect(targets).toHaveLength(1);
    expect(targets[0].instanceId).toBe('p2-candle');

    // Attacking face-up Protective Candle (non-Spirit) destroys it cleanly with NO overflow damage
    const fortBefore = state.players.p2.fortitude;
    const res = applyGameAction(state, 'p1', {
      type: 'DECLARE_ATTACK',
      targets: [targets[0]],
    });
    expect(res.error).toBeUndefined();
    expect(res.state.players.p2.ritualZones[0]).toBeNull();
    expect(res.state.players.p2.fortitude).toBe(fortBefore);
  });

  it('keeps all Traps elementless, triggers face-down Jinn Child, prunes duplicate Calls, lets Enraged Jinn enter at Ritual Lv.2, and allows anytime Dyzamite + Sinister Table-Turn', () => {
    // 1. All traps are elementless
    for (const c of ALL_CARDS) {
      if (c.type === 'trap') {
        expect(c.element, `${c.name} should be elementless`).toBe('none');
      }
    }

    let state = createInitialGameState({
      matchId: 'test-playtest-fixes',
      players: [
        { id: 'p1', name: 'P1', deckCards: PRESET_DECKS[0].cards },
        { id: 'p2', name: 'P2', deckCards: PRESET_DECKS[1].cards },
      ],
      seed: 42,
      skipSetup: true,
    });
    state.turnNumber = 3;
    state.players.p1.hasCompletedFirstDraw = true;
    state.players.p2.hasCompletedFirstDraw = true;

    // 2. Face-down Jinn Child destroyed by opponent triggers BOTH Call and +2 Revenge counters
    state.phase = 'COMBAT';
    state.activePlayerIndex = 1; // p2's turn
    state.players.p2.summonZone = {
      instanceId: 'p2-attacker',
      cardId: 'chainsaw-bird',
      ownerId: 'p2',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 1,
      currentFortitude: 3,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
      usedAbilityThisTurn: false,
    };
    state.players.p1.ritualZones[0] = {
      instanceId: 'p1-jc-1',
      cardId: 'jinn-child',
      ownerId: 'p1',
      faceUp: false,
      setOnTurn: 1,
      enteredFieldOnTurn: 1,
      currentFortitude: 1,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
      usedAbilityThisTurn: false,
    };
    state.players.p1.ritualZones[1] = {
      instanceId: 'p1-jc-2',
      cardId: 'jinn-child',
      ownerId: 'p1',
      faceUp: false,
      setOnTurn: 1,
      enteredFieldOnTurn: 1,
      currentFortitude: 1,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
      usedAbilityThisTurn: false,
    };

    // Chainsaw Bird (Dissipation 2) destroys BOTH face-down Jinn Childs simultaneously
    const atkRes = applyGameAction(state, 'p2', {
      type: 'DECLARE_ATTACK',
      targets: [
        { playerId: 'p1', zone: 'ritual', slotIndex: 0, instanceId: 'p1-jc-1' },
        { playerId: 'p1', zone: 'ritual', slotIndex: 1, instanceId: 'p1-jc-2' },
      ],
    });
    expect(atkRes.error).toBeUndefined();
    state = atkRes.state;
    // Should have queued Call + Revenge + Call + Revenge
    expect(state.pendingEffects.length).toBe(4);
    const firstCall = state.pendingEffects[0];
    expect(firstCall.kind).toBe('CALL_CARD');
    const pickedId = firstCall.options[0].instanceId;

    // Resolve Call #1 and Revenge #1
    state = applyGameAction(state, 'p1', {
      type: 'RESOLVE_EFFECT_CHOICE',
      promptId: firstCall.id,
      chosenInstanceId: pickedId,
    }).state;
    const firstRevenge = state.pendingEffects[0];
    expect(firstRevenge.kind).toBe('PLACE_COUNTERS');
    state = applyGameAction(state, 'p1', {
      type: 'RESOLVE_EFFECT_CHOICE',
      promptId: firstRevenge.id,
      chosenInstanceId: 'p2-attacker',
    }).state;

    // Call #2 must NOT still offer `pickedId`!
    const secondCall = state.pendingEffects[0];
    expect(secondCall.kind).toBe('CALL_CARD');
    expect(secondCall.options.some((o) => o.instanceId === pickedId)).toBe(false);

    // Drain remaining 2 prompts
    state = applyGameAction(state, 'p1', {
      type: 'RESOLVE_EFFECT_CHOICE',
      promptId: secondCall.id,
      chosenInstanceId: null,
    }).state;
    state = applyGameAction(state, 'p1', {
      type: 'RESOLVE_EFFECT_CHOICE',
      promptId: state.pendingEffects[0].id,
      chosenInstanceId: 'p2-attacker',
    }).state;

    // 3. Dyzamite usable anytime (even during opponent's Combat Phase!)
    state.players.p1.ritualZones[2] = {
      instanceId: 'p1-dyz',
      cardId: 'dyzamite',
      ownerId: 'p1',
      faceUp: true,
      setOnTurn: 1,
      enteredFieldOnTurn: 1,
      currentFortitude: 0,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
      usedAbilityThisTurn: false,
    };
    const dyzRes = applyGameAction(state, 'p1', {
      type: 'USE_CARD_ABILITY',
      zone: 'ritual',
      slotIndex: 2,
    });
    expect(dyzRes.error).toBeUndefined();
    expect(dyzRes.state.pendingEffects[0]?.kind).toBe('DEAL_DAMAGE_TARGET');

    // 4. Enraged Jinn summonable at Ritual Level 2 when opponent has 2 Revenge counters
    state.activePlayerIndex = 0;
    state.phase = 'LAY';
    state.players.p1.turnBudgets.summonUsed = false;
    state.players.p2.summonZone!.counters.revenge = 2;
    state.players.p1.ritualZones[0] = {
      instanceId: 'p1-r0',
      cardId: 'raider',
      ownerId: 'p1',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 1,
      currentFortitude: 2,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
      usedAbilityThisTurn: false,
    };
    // p1 now has 2 cards in ritualZones (slot 0 + slot 2) -> Ritual Level 2
    const ejCard = {
      instanceId: 'p1-enraged',
      cardId: 'enraged-jinn',
      ownerId: 'p1',
      faceUp: false,
      setOnTurn: null,
      enteredFieldOnTurn: null,
      currentFortitude: 8,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
      usedAbilityThisTurn: false,
    };
    state.players.p1.hand.push(ejCard);
    const summonEj = applyGameAction(state, 'p1', {
      type: 'SUMMON_FROM_HAND',
      handInstanceId: 'p1-enraged',
    });
    expect(summonEj.error).toBeUndefined();
    expect(summonEj.state.players.p1.summonZone?.cardId).toBe('enraged-jinn');

    // 5. Jinn Adviser does NOT self-buff in Summon Zone, only buffs from Ritual Zone
    state.players.p1.summonZone = {
      instanceId: 'p1-adv-summon',
      cardId: 'jinn-adviser',
      ownerId: 'p1',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 1,
      currentFortitude: 4,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
      usedAbilityThisTurn: false,
    };
    const advBd = computeSpiritAttackBreakdown(state, 'p1', state.players.p1.summonZone, 'summon');
    expect(advBd.modifiers.some((m) => m.label.includes('Jinn Adviser'))).toBe(false);
  });

  it('resolves Enraged Jinn level reduction while in the deck so Jinn Child can Call it when Revenge counters are on opponent field', () => {
    const makeState = (oppRevenge: number) => {
      const s = createInitialGameState({
        matchId: `test-enraged-in-deck-${oppRevenge}`,
        players: [
          { id: 'p1', name: 'P1', deckCards: PRESET_DECKS[0].cards },
          { id: 'p2', name: 'P2', deckCards: PRESET_DECKS[1].cards },
        ],
        seed: 99,
        skipSetup: true,
      });
      s.turnNumber = 2;
      s.activePlayerIndex = 1;
      s.phase = 'COMBAT';
      s.players.p1.hasCompletedFirstDraw = true;
      s.players.p2.hasCompletedFirstDraw = true;
      // Ensure Enraged Jinn is in p1's deck
      if (!s.players.p1.deck.some((c) => c.cardId === 'enraged-jinn')) {
        s.players.p1.deck.push({
          instanceId: 'p1-enraged-deck',
          cardId: 'enraged-jinn',
          ownerId: 'p1',
          faceUp: false,
          setOnTurn: null,
          enteredFieldOnTurn: null,
          currentFortitude: 8,
          hasAttackedThisTurn: false,
          counters: {},
          revealedTo: [],
          usedAbilityThisTurn: false,
        });
      }
      s.players.p2.summonZone = {
        instanceId: 'p2-atk',
        cardId: 'berry-the-bounty-hunter',
        ownerId: 'p2',
        faceUp: true,
        setOnTurn: null,
        enteredFieldOnTurn: 1,
        currentFortitude: 6,
        hasAttackedThisTurn: false,
        counters: oppRevenge > 0 ? { revenge: oppRevenge } : {},
        revealedTo: [],
        usedAbilityThisTurn: false,
      };
      s.players.p1.ritualZones[0] = {
        instanceId: 'p1-jc',
        cardId: 'jinn-child',
        ownerId: 'p1',
        faceUp: false,
        setOnTurn: 1,
        enteredFieldOnTurn: 1,
        currentFortitude: 1,
        hasAttackedThisTurn: false,
        counters: {},
        revealedTo: [],
        usedAbilityThisTurn: false,
      };
      return s;
    };

    // With 0 Revenge counters: Enraged Jinn is LV.4 -> NOT callable by Jinn Child
    const res0 = applyGameAction(makeState(0), 'p2', {
      type: 'DECLARE_ATTACK',
      targets: [{ playerId: 'p1', zone: 'ritual', slotIndex: 0, instanceId: 'p1-jc' }],
    });
    const call0 = res0.state.pendingEffects.find((e) => e.kind === 'CALL_CARD');
    expect(call0).toBeDefined();
    expect(call0!.options.some((o) => o.cardId === 'enraged-jinn')).toBe(false);

    // With 1+ Revenge counter on opponent's field: Enraged Jinn is LV.3 or lower in deck -> CALLABLE by Jinn Child!
    const res1 = applyGameAction(makeState(1), 'p2', {
      type: 'DECLARE_ATTACK',
      targets: [{ playerId: 'p1', zone: 'ritual', slotIndex: 0, instanceId: 'p1-jc' }],
    });
    const call1 = res1.state.pendingEffects.find((e) => e.kind === 'CALL_CARD');
    expect(call1).toBeDefined();
    const enragedOpt = call1!.options.find((o) => o.cardId === 'enraged-jinn');
    expect(enragedOpt).toBeDefined();
    expect(enragedOpt?.sublabel).toBe('Lv.3 in Deck');
  });
});
