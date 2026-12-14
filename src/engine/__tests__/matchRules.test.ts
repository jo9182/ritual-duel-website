import { describe, expect, it } from 'vitest';
import { PRESET_DECKS } from '../../data/presetDecks';
import { getLegalAttackTargets, isCombatUnlocked, isFatigued } from '../queries';
import { applyGameAction, createInitialGameState } from '../reducer';
import { CardInstance } from '../state';

function makeSpirit(ownerId: string, cardId: string, fort = 1): CardInstance {
  return {
    instanceId: `${ownerId}-${cardId}-${Math.random().toString(36).slice(2, 6)}`,
    cardId,
    ownerId,
    faceUp: true,
    setOnTurn: null,
    enteredFieldOnTurn: 1,
    currentFortitude: fort,
    hasAttackedThisTurn: false,
    counters: {},
    revealedTo: [],
  };
}

describe('Custom Match Rules', () => {
  const deck = PRESET_DECKS[0].cards;

  it('applies startingFortitude up to 40, summoningFatigue: false, and roundOneCombatLock: false', () => {
    const state = createInitialGameState({
      matchId: 'rules-1',
      skipSetup: true,
      rules: {
        startingFortitude: 40,
        summoningFatigue: false,
        roundOneCombatLock: false,
      },
      players: [
        { id: 'p1', name: 'P1', deckCards: deck },
        { id: 'p2', name: 'P2', deckCards: deck },
      ],
    });

    expect(state.players.p1.fortitude).toBe(40);
    expect(state.players.p2.fortitude).toBe(40);
    expect(isCombatUnlocked(state)).toBe(true);

    const freshSpirit = makeSpirit('p1', 'young-shining-griffin', 1);
    expect(isFatigued(state, freshSpirit)).toBe(false);
  });

  it('respects damageBleed: none and summon-only', () => {
    for (const mode of ['none', 'summon-only', 'all-faceup'] as const) {
      const state = createInitialGameState({
        matchId: `bleed-${mode}`,
        skipSetup: true,
        rules: { damageBleed: mode, summoningFatigue: false, roundOneCombatLock: false },
        players: [
          { id: 'p1', name: 'P1', deckCards: deck },
          { id: 'p2', name: 'P2', deckCards: deck },
        ],
      });
      state.phase = 'COMBAT';
      state.turnNumber = 2;
      // Bruiser Crab (10 ATK) vs Young Shining Griffin (1 FORT) in Ritual Zone
      state.players.p1.summonZone = makeSpirit('p1', 'bruiser-crab', 15);
      const ritualTarget = makeSpirit('p2', 'young-shining-griffin', 1);
      state.players.p2.ritualZones[0] = ritualTarget;

      const res = applyGameAction(state, 'p1', {
        type: 'DECLARE_ATTACK',
        targets: [{ playerId: 'p2', zone: 'ritual', slotIndex: 0, instanceId: ritualTarget.instanceId }],
      });
      expect(res.error).toBeUndefined();
      if (mode === 'all-faceup') {
        expect(res.state.players.p2.fortitude).toBeLessThan(20);
      } else {
        // Both 'none' and 'summon-only' prevent overflow from a Ritual Zone spirit
        expect(res.state.players.p2.fortitude).toBe(20);
      }
    }
  });

  it('enables direct attacks when Summon Zone is clear even if Ritual Zone has cards', () => {
    const state = createInitialGameState({
      matchId: 'direct-1',
      skipSetup: true,
      rules: { directAttack: 'empty-board', summoningFatigue: false, roundOneCombatLock: false },
      players: [
        { id: 'p1', name: 'P1', deckCards: deck },
        { id: 'p2', name: 'P2', deckCards: deck },
      ],
    });
    state.phase = 'COMBAT';
    state.turnNumber = 2;
    state.players.p1.summonZone = makeSpirit('p1', 'bruiser-crab', 15);
    // Opponent has a normal spirit in Ritual Zone, but empty Summon Zone -> direct attack is STILL legal!
    state.players.p2.ritualZones[0] = makeSpirit('p2', 'young-shining-griffin', 1);

    const targetsOpenSummon = getLegalAttackTargets(state, 'p1');
    const directRef = targetsOpenSummon.find((t) => t.zone === 'player');
    expect(directRef).toBeDefined();

    // If opponent has a Spirit in Summon Zone, direct attack is NOT legal in empty-board mode
    state.players.p2.summonZone = makeSpirit('p2', 'young-shining-griffin', 1);
    expect(getLegalAttackTargets(state, 'p1').some((t) => t.zone === 'player')).toBe(false);
    state.players.p2.summonZone = null;

    // Execute direct attack
    const res = applyGameAction(state, 'p1', {
      type: 'DECLARE_ATTACK',
      targets: [directRef!],
    });
    expect(res.error).toBeUndefined();
    expect(res.state.players.p2.fortitude).toBe(14); // 20 - 6 ATK (Bruiser Crab)
  });
});
