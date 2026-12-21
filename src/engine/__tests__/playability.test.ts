import { describe, expect, it } from 'vitest';
import { PRESET_DECKS } from '../../data/presetDecks';
import { getAttackPreview, getHandPlayOptions } from '../playability';
import { createInitialGameState } from '../reducer';
import { sanitizeStateForPlayer } from '../sanitize';
import { CardInstance, GameState } from '../state';

function makeCard(instanceId: string, cardId: string, faceUp = true, fort = 0): CardInstance {
  return {
    instanceId,
    cardId,
    ownerId: 'p1',
    faceUp,
    setOnTurn: null,
    enteredFieldOnTurn: 0,
    currentFortitude: fort,
    hasAttackedThisTurn: false,
    counters: {},
    revealedTo: [],
  };
}

function newState(): GameState {
  const state = createInitialGameState({
    matchId: 'test-playability',
    skipSetup: true,
    players: [
      { id: 'p1', name: 'Alice', deckCards: PRESET_DECKS[0].cards },
      { id: 'p2', name: 'Bob', deckCards: PRESET_DECKS[1].cards },
    ],
  });
  state.phase = 'LAY';
  return state;
}

describe('Hand play options (tap-to-play + hints)', () => {
  it('allows setting but explains why a Lv.3 card cannot be played face-up or summoned at Ritual Level 0', () => {
    const state = newState();
    const card = makeCard('h1', 'supplement-silver-six-shooter');
    const view = sanitizeStateForPlayer(state, 'p1');
    const opts = getHandPlayOptions(view, 'p1', card);
    expect(opts.set.ok).toBe(true);
    expect(opts.faceUp.ok).toBe(false);
    expect(opts.faceUp.reason).toContain('Ritual Level 3');
    expect(opts.summon.ok).toBe(false);
    expect(opts.reasons[0]).toContain('Ritual Level');
  });

  it('offers both Set and Play Face-Up once the Ritual Level is high enough, and Set only for traps', () => {
    const state = newState();
    state.players.p1.ritualZones[0] = makeCard('r0', 'nine-eyed-eel', true, 1);
    state.players.p1.ritualZones[1] = makeCard('r1', 'nine-eyed-eel', true, 1);
    state.players.p1.ritualZones[2] = makeCard('r2', 'nine-eyed-eel', true, 1);
    const view = sanitizeStateForPlayer(state, 'p1');

    const gear = getHandPlayOptions(view, 'p1', makeCard('h1', 'supplement-silver-six-shooter'));
    expect(gear.set.ok).toBe(true);
    expect(gear.faceUp.ok).toBe(true);

    const trap = getHandPlayOptions(view, 'p1', makeCard('h2', 'supplement-briar-snare'));
    expect(trap.set.ok).toBe(true);
    expect(trap.faceUp.ok).toBe(false);
    expect(trap.faceUp.reason).toContain('Traps');
  });

  it('blocks everything on the opponent turn and outside the Lay phase', () => {
    const state = newState();
    const card = makeCard('h1', 'supplement-sunas-wax-candle');
    state.phase = 'COMBAT';
    const combatView = sanitizeStateForPlayer(state, 'p1');
    expect(getHandPlayOptions(combatView, 'p1', card).anyOk).toBe(false);

    state.phase = 'LAY';
    const oppView = sanitizeStateForPlayer(state, 'p2');
    expect(getHandPlayOptions(oppView, 'p2', card).anyOk).toBe(false);
  });
});

describe('Attack preview', () => {
  it('predicts overflow for a Summon Zone Spirit and no overflow for Ritual Zone cards by default', () => {
    const state = newState();
    state.players.p1.summonZone = makeCard('s1', 'berry-the-bounty-hunter', true, 6);
    state.players.p2.summonZone = makeCard('s2', 'nine-eyed-eel', true, 1);
    state.players.p2.ritualZones[0] = makeCard('t1', 'nine-eyed-eel', true, 1);
    const view = sanitizeStateForPlayer(state, 'p1');

    const summonSpirit = getAttackPreview(view, 'p1', {
      playerId: 'p2',
      zone: 'summon',
      instanceId: 's2',
    });
    expect(summonSpirit?.kind).toBe('spirit');
    expect(summonSpirit?.defenderDies).toBe(true);
    expect(summonSpirit?.overflowToOpponent).toBeGreaterThan(0);

    const ritualSpirit = getAttackPreview(view, 'p1', {
      playerId: 'p2',
      zone: 'ritual',
      slotIndex: 0,
      instanceId: 't1',
    });
    expect(ritualSpirit?.kind).toBe('spirit');
    expect(ritualSpirit?.defenderDies).toBe(true);
    expect(ritualSpirit?.overflowToOpponent).toBe(0);

    state.players.p2.ritualZones[1] = makeCard('t2', 'supplement-sunas-wax-candle', true, 0);
    const view2 = sanitizeStateForPlayer(state, 'p1');
    const magic = getAttackPreview(view2, 'p1', {
      playerId: 'p2',
      zone: 'ritual',
      slotIndex: 1,
      instanceId: 't2',
    });
    expect(magic?.kind).toBe('nonspirit');
    expect(magic?.overflowToOpponent).toBe(0);
  });

  it('shows face-down targets as an unknown card that may trigger a trap', () => {
    const state = newState();
    state.players.p1.summonZone = makeCard('s1', 'berry-the-bounty-hunter', true, 6);
    state.players.p2.ritualZones[0] = makeCard('t1', 'supplement-briar-snare', false, 0);
    const view = sanitizeStateForPlayer(state, 'p1');
    const p = getAttackPreview(view, 'p1', { playerId: 'p2', zone: 'ritual', slotIndex: 0, instanceId: 't1' });
    expect(p?.kind).toBe('facedown');
    expect(p?.notes[0]).toContain('Trap');
  });

  it('predicts no defender death or opponent overflow when defender strikes first and kills a Slowstrike attacker', () => {
    const state = newState();
    // Crusher Crab (Slowstrike, 14 ATK) damaged down to 2 FORT attacks Berry (9 ATK / 6 FORT, normal speed)
    state.players.p1.summonZone = makeCard('s1', 'crusher-crab', true, 2);
    state.players.p2.summonZone = makeCard('t1', 'berry-the-bounty-hunter', true, 6);
    const view = sanitizeStateForPlayer(state, 'p1');
    const p = getAttackPreview(view, 'p1', { playerId: 'p2', zone: 'summon', instanceId: 't1' });
    expect(p?.attackerDies).toBe(true);
    expect(p?.defenderDies).toBe(false);
    expect(p?.overflowToOpponent).toBe(0);
    expect(p?.overflowToSelf).toBeGreaterThan(0);
  });
});
