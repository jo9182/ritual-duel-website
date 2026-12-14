import { describe, expect, it } from 'vitest';
import { PRESET_DECKS } from '../../data/presetDecks';
import { chooseNextCpuAction } from '../cpuAi';
import { getActivePlayerId, getOpponentIds, isCombatUnlocked } from '../queries';
import { applyGameAction, createInitialGameState } from '../reducer';
import { sanitizeStateForPlayer } from '../sanitize';

describe('Free-For-All (1v1v1 & 1v1v1v1)', () => {
  const deck = PRESET_DECKS[0].cards;

  it('gives each player 5 ritual slots and eliminates players until last wizard standing', () => {
    let state = createInitialGameState({
      matchId: 'ffa-elim-1',
      format: 'ffa3',
      skipSetup: true,
      players: [
        { id: 'p1', name: 'Wizard 1', deckCards: deck },
        { id: 'p2', name: 'Wizard 2', deckCards: deck },
        { id: 'p3', name: 'Wizard 3', deckCards: deck },
      ],
    });

    expect(state.players.p1.ritualZones.length).toBe(5);
    expect(state.players.p2.ritualZones.length).toBe(5);
    expect(state.players.p3.ritualZones.length).toBe(5);
    expect(isCombatUnlocked(state)).toBe(false);

    // P2 forfeits -> eliminated, match continues with P1 and P3!
    const f1 = applyGameAction(state, 'p2', { type: 'FORFEIT' });
    expect(f1.error).toBeUndefined();
    state = f1.state;
    expect(state.players.p2.eliminated).toBe(true);
    expect(state.phase).not.toBe('GAME_OVER');
    expect(getOpponentIds(state, 'p1')).toEqual(['p3']);

    // Advancing P1's turn skips eliminated P2 and goes straight to P3!
    for (let i = 0; i < 6 && getActivePlayerId(state) === 'p1'; i++) {
      state = applyGameAction(state, 'p1', { type: 'ADVANCE_PHASE' }).state;
    }
    expect(getActivePlayerId(state)).toBe('p3');

    // P3 forfeits -> P1 is last wizard standing!
    const f2 = applyGameAction(state, 'p3', { type: 'FORFEIT' });
    state = f2.state;
    expect(state.phase).toBe('GAME_OVER');
    expect(state.winnerId).toBe('p1');
  });

  it('runs a multi-turn 4-player FFA CPU match cleanly without errors or stalls', () => {
    let state = createInitialGameState({
      matchId: 'ffa4-cpu-sim',
      format: 'ffa4',
      skipSetup: true,
      players: [
        { id: 'p1', name: 'CPU 1', deckCards: PRESET_DECKS[0].cards },
        { id: 'p2', name: 'CPU 2', deckCards: PRESET_DECKS[1].cards },
        { id: 'p3', name: 'CPU 3', deckCards: PRESET_DECKS[2].cards },
        { id: 'p4', name: 'CPU 4', deckCards: PRESET_DECKS[0].cards },
      ],
    });

    let steps = 0;
    while (state.phase !== 'GAME_OVER' && steps < 90) {
      let acted = false;
      for (const pid of state.turnOrder) {
        if (state.players[pid].eliminated) continue;
        const view = sanitizeStateForPlayer(state, pid);
        const action = chooseNextCpuAction(view, 'tactical');
        if (action) {
          const res = applyGameAction(state, pid, action);
          expect(res.error).toBeUndefined();
          state = res.state;
          acted = true;
          break;
        }
      }
      expect(acted).toBe(true);
      steps++;
    }
    expect(steps).toBeGreaterThan(20);
  });
});
