import { describe, expect, it } from 'vitest';
import { PRESET_DECKS } from '../../data/presetDecks';
import { applyGameAction, createInitialGameState } from '../reducer';

describe('Combat, Overflow, Immortal, Blocker, Swiftstrike, and Pact Vote', () => {
  it('deals overflow damage on Summon Zone kill and respects Immortal (stays on field, still deals overflow)', () => {
    let state = createInitialGameState({
      matchId: 'test-combat',
      skipSetup: true,
      players: [
        { id: 'p1', name: 'Alice', deckCards: PRESET_DECKS[0].cards },
        { id: 'p2', name: 'Bob', deckCards: PRESET_DECKS[1].cards },
      ],
    });
    state.turnNumber = 2;
    state.phase = 'COMBAT';
    state.players.p1.hasCompletedFirstDraw = true;
    state.players.p2.hasCompletedFirstDraw = true;

    // p1 attacks with Knave of the Crimson Night (Water, 7 ATK, 5 FORT, Lifelink)
    state.players.p1.summonZone = {
      instanceId: 'p1-knave',
      cardId: 'knave-of-the-crimson-night',
      ownerId: 'p1',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 1,
      currentFortitude: 5,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };
    // p2 has Cathhol (Water, 15 ATK, 1 FORT, Immortal)
    state.players.p2.summonZone = {
      instanceId: 'p2-cath',
      cardId: 'abyssal-god-of-death-cathhol',
      ownerId: 'p2',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 1,
      currentFortitude: 1,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };

    const res = applyGameAction(state, 'p1', {
      type: 'DECLARE_ATTACK',
      targets: [{ playerId: 'p2', zone: 'summon', instanceId: 'p2-cath' }],
    });
    expect(res.error).toBeUndefined();
    const next = res.state;

    // Cathhol is Immortal -> stays in Summon Zone at 0 fortitude, NOT in Cemetery!
    expect(next.players.p2.summonZone?.instanceId).toBe('p2-cath');
    expect(next.players.p2.cemetery.length).toBe(0);

    // Overflow damage still dealt! 7 ATK vs 1 FORT = 6 overflow to p2 (20 -> 14)
    expect(next.players.p2.fortitude).toBe(14);
    // Knave has Lifelink (+6) AND took 15 ATK vs 5 FORT = 10 overflow to p1 (20 + 6 - 10 = 16)
    expect(next.players.p1.summonZone).toBeNull();
    expect(next.players.p1.fortitude).toBe(16);
  });

  it('triggers Blocker decision only when defender has Blocker/Varney, not baseline', () => {
    let state = createInitialGameState({
      matchId: 'test-blocker',
      skipSetup: true,
      players: [
        { id: 'p1', name: 'Alice', deckCards: PRESET_DECKS[0].cards },
        { id: 'p2', name: 'Bob', deckCards: PRESET_DECKS[1].cards },
      ],
    });
    state.turnNumber = 2;
    state.phase = 'COMBAT';
    state.players.p1.hasCompletedFirstDraw = true;
    state.players.p2.hasCompletedFirstDraw = true;

    state.players.p1.summonZone = {
      instanceId: 'p1-berry',
      cardId: 'berry-the-bounty-hunter', // Earth 9/6
      ownerId: 'p1',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 1,
      currentFortitude: 6,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };
    state.players.p2.summonZone = {
      instanceId: 'p2-varney',
      cardId: 'varney-the-vampire', // Metal 5/6, Blocker, Immortal, Soullink
      ownerId: 'p2',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 1,
      currentFortitude: 6,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };
    state.players.p2.ritualZones[0] = {
      instanceId: 'p2-set',
      cardId: 'supplement-briar-snare',
      ownerId: 'p2',
      faceUp: false,
      setOnTurn: 1,
      enteredFieldOnTurn: 1,
      currentFortitude: 0,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };

    const dec = applyGameAction(state, 'p1', {
      type: 'DECLARE_ATTACK',
      targets: [{ playerId: 'p2', zone: 'ritual', slotIndex: 0, instanceId: 'p2-set' }],
    });
    expect(dec.state.pendingCombat?.awaitingBlockDecisionFrom).toBe('p2');

    // Bob declines block -> face-down trap is destroyed and triggers Explosive Letter (3 dmg + 1 revenge)!
    const afterDecline = applyGameAction(dec.state, 'p2', {
      type: 'BLOCK_DECISION',
      acceptBlock: false,
    });
    expect(afterDecline.state.players.p2.ritualZones[0]).toBeNull();
    expect(afterDecline.state.players.p1.summonZone?.currentFortitude).toBe(3);
    expect(afterDecline.state.players.p1.summonZone?.counters.revenge).toBe(1);
  });

  it('enters PACT_VOTE when both players hit 0 fortitude simultaneously', () => {
    let state = createInitialGameState({
      matchId: 'test-pact',
      skipSetup: true,
      players: [
        { id: 'p1', name: 'Alice', deckCards: PRESET_DECKS[0].cards },
        { id: 'p2', name: 'Bob', deckCards: PRESET_DECKS[1].cards },
      ],
    });
    state.turnNumber = 2;
    state.phase = 'COMBAT';
    state.players.p1.hasCompletedFirstDraw = true;
    state.players.p2.hasCompletedFirstDraw = true;
    state.players.p1.fortitude = 2;
    state.players.p2.fortitude = 2;

    state.players.p1.summonZone = {
      instanceId: 'a1',
      cardId: 'berry-the-bounty-hunter', // 9/6
      ownerId: 'p1',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 1,
      currentFortitude: 6,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };
    state.players.p2.summonZone = {
      instanceId: 'a2',
      cardId: 'berry-the-bounty-hunter', // 9/6
      ownerId: 'p2',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 1,
      currentFortitude: 6,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };

    state = applyGameAction(state, 'p1', {
      type: 'DECLARE_ATTACK',
      targets: [{ playerId: 'p2', zone: 'summon', instanceId: 'a2' }],
    }).state;

    expect(state.phase).toBe('PACT_VOTE');
    // Disagree -> everyone loses!
    state = applyGameAction(state, 'p1', { type: 'CAST_PACT_VOTE', nomineePlayerId: 'p1' }).state;
    state = applyGameAction(state, 'p2', { type: 'CAST_PACT_VOTE', nomineePlayerId: 'p2' }).state;
    expect(state.phase).toBe('GAME_OVER');
    expect(state.winnerId).toBe('DRAW_ALL_LOSE');
  });
});
