import { describe, expect, it } from 'vitest';
import { PRESET_DECKS } from '../../data/presetDecks';
import { chooseNextCpuAction } from '../cpuAi';
import { getRitualLevel } from '../queries';
import { applyGameAction, createInitialGameState } from '../reducer';
import { sanitizeStateForPlayer } from '../sanitize';

describe('Woods Wizard CPU AI (Non-Cheating)', () => {
  it('completes a full multi-turn CPU vs CPU match legally with zero errors or stalls', () => {
    let state = createInitialGameState({
      matchId: 'cpu-sim-1',
      seed: 1337,
      players: [
        { id: 'cpu1', name: 'Woods Archmage', deckCards: PRESET_DECKS[0].cards },
        { id: 'cpu2', name: 'Tipsy Hermit', deckCards: PRESET_DECKS[1].cards },
      ],
    });

    let steps = 0;
    let totalAttacks = 0;
    let maxRitualReached = 0;

    while (state.phase !== 'GAME_OVER' && steps < 300) {
      steps++;
      let progressed = false;

      for (const pid of state.turnOrder) {
        const view = sanitizeStateForPlayer(state, pid);
        const diff = pid === 'cpu1' ? 'tactical' : 'casual';
        const action = chooseNextCpuAction(view, diff);
        if (action) {
          const res = applyGameAction(state, pid, action);
          expect(res.error).toBeUndefined();
          state = res.state;
          if (action.type === 'DECLARE_ATTACK') totalAttacks++;
          maxRitualReached = Math.max(
            maxRitualReached,
            getRitualLevel(state.players.cpu1),
            getRitualLevel(state.players.cpu2)
          );
          progressed = true;
          break;
        }
      }

      expect(progressed).toBe(true);
    }

    // Confirm both AIs actually built Ritual Levels, played past Turn 3, and entered Combat!
    expect(state.turnNumber).toBeGreaterThanOrEqual(3);
    expect(maxRitualReached).toBeGreaterThanOrEqual(2);
    expect(totalAttacks).toBeGreaterThan(0);
  });

  it('rescues an unsupported Summoned Spirit from End-Phase Abyss via Shift', () => {
    let state = createInitialGameState({
      matchId: 'cpu-abyss-rescue',
      skipSetup: true,
      players: [
        { id: 'cpu', name: 'Woods Archmage', deckCards: PRESET_DECKS[0].cards },
        { id: 'p1', name: 'Human', deckCards: PRESET_DECKS[1].cards },
      ],
    });
    state.phase = 'LAY';
    state.players.cpu.turnBudgets.setUsed = true;
    state.players.cpu.turnBudgets.summonUsed = true;
    state.players.cpu.turnBudgets.landUsed = true;
    state.players.cpu.hand = [];
    // Lv.4 Enraged Jinn in Summon Zone with Ritual Level 0 -> would die to Abyss unless shifted!
    state.players.cpu.summonZone = {
      instanceId: 'cpu-ej',
      cardId: 'enraged-jinn',
      ownerId: 'cpu',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 0,
      currentFortitude: 8,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };

    const view = sanitizeStateForPlayer(state, 'cpu');
    const action = chooseNextCpuAction(view, 'tactical');
    expect(action?.type).toBe('SHIFT_CARD');
  });

  it('activates Sinister Table-Turn reactively to redirect an attack into a face-down Blackpowder Trap', () => {
    const state = createInitialGameState({
      matchId: 'cpu-sinister-trap',
      skipSetup: true,
      players: [
        { id: 'p1', name: 'Human', deckCards: PRESET_DECKS[0].cards },
        { id: 'cpu', name: 'Woods Archmage', deckCards: PRESET_DECKS[1].cards },
      ],
    });
    state.turnNumber = 4;
    state.phase = 'COMBAT';
    state.players.p1.summonZone = {
      instanceId: 'p1-att',
      cardId: 'enraged-jinn',
      ownerId: 'p1',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 1,
      currentFortitude: 8,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };
    state.players.cpu.summonZone = {
      instanceId: 'cpu-def',
      cardId: 'raider',
      ownerId: 'cpu',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 1,
      currentFortitude: 2,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };
    state.players.cpu.ritualZones[0] = {
      instanceId: 'cpu-sinister',
      cardId: 'sinister-table-turn',
      ownerId: 'cpu',
      faceUp: false,
      setOnTurn: 1,
      enteredFieldOnTurn: 1,
      currentFortitude: 0,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };
    state.players.cpu.ritualZones[1] = {
      instanceId: 'cpu-blackpowder',
      cardId: 'blackpowder-trap',
      ownerId: 'cpu',
      faceUp: false,
      setOnTurn: 1,
      enteredFieldOnTurn: 1,
      currentFortitude: 0,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };
    state.pendingCombat = {
      attackerPlayerId: 'p1',
      attackerInstanceId: 'p1-att',
      targets: [{ playerId: 'cpu', zone: 'summon', instanceId: 'cpu-def' }],
      awaitingBlockDecisionFrom: 'cpu',
      blockedByInstanceId: null,
    };

    const view = sanitizeStateForPlayer(state, 'cpu');
    const action = chooseNextCpuAction(view, 'tactical');
    expect(action).toEqual({
      type: 'BLOCK_DECISION',
      acceptBlock: false,
      sinisterTrapInstanceId: 'cpu-sinister',
      redirectTarget: {
        playerId: 'cpu',
        zone: 'ritual',
        slotIndex: 1,
        instanceId: 'cpu-blackpowder',
      },
    });
  });

  it('activates Dyzamite to destroy an opposing Spirit with 5 or less Fortitude', () => {
    const state = createInitialGameState({
      matchId: 'cpu-dyzamite',
      skipSetup: true,
      players: [
        { id: 'cpu', name: 'Woods Archmage', deckCards: PRESET_DECKS[0].cards },
        { id: 'p1', name: 'Human', deckCards: PRESET_DECKS[1].cards },
      ],
    });
    state.turnNumber = 3;
    state.phase = 'LAY';
    state.players.cpu.turnBudgets.setUsed = true;
    state.players.cpu.turnBudgets.summonUsed = true;
    state.players.cpu.turnBudgets.landUsed = true;
    state.players.cpu.turnBudgets.shiftUsed = true;
    state.players.cpu.ritualZones[0] = {
      instanceId: 'cpu-dyz',
      cardId: 'dyzamite',
      ownerId: 'cpu',
      faceUp: true,
      setOnTurn: 1,
      enteredFieldOnTurn: 1,
      currentFortitude: 0,
      hasAttackedThisTurn: false,
      usedAbilityThisTurn: false,
      counters: {},
      revealedTo: [],
    };
    state.players.p1.summonZone = {
      instanceId: 'p1-suna',
      cardId: 'suna-the-merchant',
      ownerId: 'p1',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 1,
      currentFortitude: 3,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };

    const view = sanitizeStateForPlayer(state, 'cpu');
    const action = chooseNextCpuAction(view, 'tactical');
    expect(action).toEqual({
      type: 'USE_CARD_ABILITY',
      zone: 'ritual',
      slotIndex: 0,
    });
  });
});
