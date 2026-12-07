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
});
