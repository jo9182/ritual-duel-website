import { describe, expect, it } from 'vitest';
import {
  CORE_ELEMENTS,
  DEGEN_NEXT,
  degenerates,
  elementalModifierValue,
  REGEN_NEXT,
  regenerates,
} from '../elements';
import { computeSpiritAttackBreakdown } from '../queries';
import { createInitialGameState } from '../reducer';
import { PRESET_DECKS } from '../../data/presetDecks';

describe('Five Elements (Wu Xing) Engine', () => {
  it('follows the Regenerative cycle: Wood -> Fire -> Earth -> Metal -> Water -> Wood', () => {
    expect(REGEN_NEXT.wood).toBe('fire');
    expect(REGEN_NEXT.fire).toBe('earth');
    expect(REGEN_NEXT.earth).toBe('metal');
    expect(REGEN_NEXT.metal).toBe('water');
    expect(REGEN_NEXT.water).toBe('wood');

    for (const el of CORE_ELEMENTS) {
      expect(regenerates(el, REGEN_NEXT[el])).toBe(true);
      expect(elementalModifierValue(el, 3, REGEN_NEXT[el])).toBe(3);
    }
  });

  it('follows the Degenerative cycle: Wood -> Earth -> Water -> Fire -> Metal -> Wood', () => {
    expect(DEGEN_NEXT.wood).toBe('earth');
    expect(DEGEN_NEXT.earth).toBe('water');
    expect(DEGEN_NEXT.water).toBe('fire');
    expect(DEGEN_NEXT.fire).toBe('metal');
    expect(DEGEN_NEXT.metal).toBe('wood');

    for (const el of CORE_ELEMENTS) {
      expect(degenerates(el, DEGEN_NEXT[el])).toBe(true);
      expect(elementalModifierValue(el, 4, DEGEN_NEXT[el])).toBe(-4);
    }
  });

  it('stacks Ritual Zone regen/degen, adjacent Land inheritance, Jinn Adviser, and Swarming', () => {
    const state = createInitialGameState({
      matchId: 'test-el',
      skipSetup: true,
      players: [
        { id: 'p1', name: 'Wizard A', deckCards: PRESET_DECKS[0].cards },
        { id: 'p2', name: 'Wizard B', deckCards: PRESET_DECKS[1].cards },
      ],
    });

    // Summon Mature Shining Griffin (Fire, Lv3, 6 ATK, Swarming Lychinus)
    state.players.p1.summonZone = {
      instanceId: 'p1-msg',
      cardId: 'mature-shining-griffin',
      ownerId: 'p1',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 0,
      currentFortitude: 7,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };
    // Ritual slot 0: Young Shining Griffin (Wood Lv1, 2 ATK, Lychinus) -> +2 Swarming, +1 Wood->Fire regen
    state.players.p1.ritualZones[0] = {
      instanceId: 'p1-ysg',
      cardId: 'young-shining-griffin',
      ownerId: 'p1',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 0,
      currentFortitude: 2,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };
    // Ritual slot 1: Jinn Adviser (Fire Lv3) -> +2 ATK to Summoned Spirit
    state.players.p1.ritualZones[1] = {
      instanceId: 'p1-adv',
      cardId: 'jinn-adviser',
      ownerId: 'p1',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 0,
      currentFortitude: 4,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };
    // Opponent has Water Land (Lv2) and p1 has NO Land -> Water degenerates Fire by -2!
    state.players.p2.landZone = {
      instanceId: 'p2-land',
      cardId: 'supplement-sunken-mire',
      ownerId: 'p2',
      faceUp: true,
      setOnTurn: null,
      enteredFieldOnTurn: 0,
      currentFortitude: 0,
      hasAttackedThisTurn: false,
      counters: {},
      revealedTo: [],
    };

    const bd = computeSpiritAttackBreakdown(state, 'p1', state.players.p1.summonZone, 'summon');
    // Base 6 + Swarming 2 + Wood Lv1 (+1) + Jinn Adviser (+2) - Inherited Water Land Lv2 (-2) = 9
    expect(bd.finalAttack).toBe(9);
  });
});
