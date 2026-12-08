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

    // Attacking Protective Candle destroys it cleanly
    const res = applyGameAction(state, 'p1', {
      type: 'DECLARE_ATTACK',
      targets: [targets[0]],
    });
    expect(res.error).toBeUndefined();
    expect(res.state.players.p2.ritualZones[0]).toBeNull();
  });
});
