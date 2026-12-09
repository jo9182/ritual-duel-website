import { describe, expect, it } from 'vitest';
import { PRESET_DECKS } from '../../data/presetDecks';
import { chooseNextCpuAction } from '../cpuAi';
import {
  computeSpiritAttackBreakdown,
  getActivePlayerId,
  getEffectiveLandForPlayer,
  getRitualLevel,
  isCombatUnlocked,
} from '../queries';
import { applyGameAction, createInitialGameState } from '../reducer';
import { sanitizeStateForPlayer } from '../sanitize';
import { CardInstance, isHiddenCard } from '../state';

function makeCard(
  instanceId: string,
  cardId: string,
  ownerId: string,
  faceUp: boolean,
  currentFortitude: number
): CardInstance {
  return {
    instanceId,
    cardId,
    ownerId,
    faceUp,
    currentFortitude,
    counters: {},
    setOnTurn: 0,
    enteredFieldOnTurn: 0,
    hasAttackedThisTurn: false,
    usedAbilityThisTurn: false,
    revealedTo: [],
  };
}

function make2v2State(skipSetup = true) {
  return createInitialGameState({
    matchId: 'hex-2v2-test',
    format: '2v2',
    skipSetup,
    players: [
      { id: 'a1', name: 'Alice', deckCards: PRESET_DECKS[0].cards, teamId: 'teamA' },
      { id: 'b1', name: 'Bob', deckCards: PRESET_DECKS[1].cards, teamId: 'teamB' },
      { id: 'a2', name: 'Anya', deckCards: PRESET_DECKS[0].cards, teamId: 'teamA' },
      { id: 'b2', name: 'Bruno', deckCards: PRESET_DECKS[1].cards, teamId: 'teamB' },
    ],
    seed: 20260202,
  });
}

describe('2v2 Shared Hexagram Mode & Sandbox Setup', () => {
  it('initializes 4 players with 3 ritual slots each, skips setup in Sandbox, alternates teams, and unlocks combat in Round 2', () => {
    let state = make2v2State(true);
    expect(state.format).toBe('2v2');
    expect(state.phase).toBe('DRAW'); // Sandbox skipSetup bypasses SETUP_CUT / SETUP_ROLL
    expect(state.turnOrder).toEqual(['a1', 'b1', 'a2', 'b2']);
    for (const pid of state.turnOrder) {
      expect(state.players[pid].ritualZones.length).toBe(3);
      expect(state.players[pid].fortitude).toBe(20);
      expect(state.players[pid].hand.length).toBe(5);
    }
    expect(state.teams?.teamA.landZone).toBeNull();
    expect(state.teams?.teamB.landZone).toBeNull();

    // Turn 1: a1 draws -> combat still locked
    expect(getActivePlayerId(state)).toBe('a1');
    state = applyGameAction(state, 'a1', { type: 'ADVANCE_PHASE' }).state; // DRAW -> LAY
    expect(isCombatUnlocked(state)).toBe(false);
    state = applyGameAction(state, 'a1', { type: 'ADVANCE_PHASE' }).state; // LAY -> END -> b1 DRAW

    // Turn 2: b1
    expect(getActivePlayerId(state)).toBe('b1');
    state = applyGameAction(state, 'b1', { type: 'ADVANCE_PHASE' }).state;
    expect(isCombatUnlocked(state)).toBe(false);
    state = applyGameAction(state, 'b1', { type: 'ADVANCE_PHASE' }).state;

    // Turn 3: a2
    expect(getActivePlayerId(state)).toBe('a2');
    state = applyGameAction(state, 'a2', { type: 'ADVANCE_PHASE' }).state;
    expect(isCombatUnlocked(state)).toBe(false);
    state = applyGameAction(state, 'a2', { type: 'ADVANCE_PHASE' }).state;

    // Turn 4: b2 draws -> now all 4 players completed first draw!
    expect(getActivePlayerId(state)).toBe('b2');
    state = applyGameAction(state, 'b2', { type: 'ADVANCE_PHASE' }).state;
    expect(isCombatUnlocked(state)).toBe(true);
  });

  it('shares Ritual Level across both allies (up to 6) and enforces 3-slot personal placement limit', () => {
    let state = make2v2State(true);
    state = applyGameAction(state, 'a1', { type: 'ADVANCE_PHASE' }).state; // a1 LAY

    const a1Card = state.players.a1.hand[0];
    // Out-of-bounds slot 3 is rejected in 2v2
    const badRes = applyGameAction(state, 'a1', {
      type: 'SET_IN_RITUAL',
      handInstanceId: a1Card.instanceId,
      slotIndex: 3,
    });
    expect(badRes.error).toBeTruthy();

    // Valid slot 0 succeeds
    state = applyGameAction(state, 'a1', {
      type: 'SET_IN_RITUAL',
      handInstanceId: a1Card.instanceId,
      slotIndex: 0,
    }).state;
    expect(getRitualLevel(state.players.a1, state)).toBe(1);
    expect(getRitualLevel(state.players.a2, state)).toBe(1);

    // Place a card on ally a2's side directly -> both allies now see Ritual Level 2
    const a2Card = state.players.a2.hand.pop()!;
    state.players.a2.ritualZones[0] = { ...a2Card, faceUp: false, setOnTurn: state.turnNumber };
    expect(getRitualLevel(state.players.a1, state)).toBe(2);
    expect(getRitualLevel(state.players.a2, state)).toBe(2);
  });

  it('grants cross-ally visibility, cross-ally activation, and cross-ally Jinn Adviser / Wu Xing buffs', () => {
    let state = make2v2State(true);
    state = applyGameAction(state, 'a1', { type: 'ADVANCE_PHASE' }).state; // a1 LAY

    // Put a Lv.1 Spirit (Raider: Earth, 2 ATK) in a1's Summon Zone
    state.players.a1.summonZone = makeCard('test-a1-raider', 'raider', 'a1', true, 2);

    // Put Jinn Adviser (Fire, Lv.2, +2 ATK to summoned spirit while face-up in Ritual Zone) set face-down on ally a2's side
    state.players.a2.ritualZones[0] = makeCard('test-a2-adviser', 'jinn-adviser', 'a2', false, 3);
    // Ensure shared Ritual Level >= 3 so Jinn Adviser (Fire, Lv.3) can be activated
    state.players.a1.ritualZones[0] = makeCard('test-a1-pad1', 'raider', 'a1', false, 2);
    state.players.a1.ritualZones[1] = makeCard('test-a1-pad2', 'raider', 'a1', false, 2);

    // Teammate visibility: a1 sees a2's hand and face-down Set card, but NOT b1's hand
    const viewA1 = sanitizeStateForPlayer(state, 'a1');
    expect(viewA1.players.a2.hand.every((c) => !isHiddenCard(c))).toBe(true);
    expect(viewA1.players.a2.ritualZones[0] && !isHiddenCard(viewA1.players.a2.ritualZones[0])).toBe(true);
    expect(viewA1.players.b1.hand.every((c) => isHiddenCard(c))).toBe(true);

    // Cross-ally activation: a1 activates a2's face-down Jinn Adviser on a1's turn!
    const actRes = applyGameAction(state, 'a1', {
      type: 'ACTIVATE_RITUAL_CARD',
      slotIndex: 0,
      targetOwnerId: 'a2',
    });
    expect(actRes.error).toBeUndefined();
    state = actRes.state;
    expect(state.players.a2.ritualZones[0]?.faceUp).toBe(true);

    // Cross-ally buff: a1's Raider (Earth, base 2) gets Fire Lv.3 (+3 Wu Xing to Earth) + Jinn Adviser (+2 ATK) = 7 ATK!
    const bd = computeSpiritAttackBreakdown(state, 'a1', state.players.a1.summonZone!, 'summon');
    expect(bd.finalAttack).toBe(7);
  });

  it('shares a single Land Zone per team and returns replaced Lands to original owner Cemetery', () => {
    let state = make2v2State(true);
    state = applyGameAction(state, 'a1', { type: 'ADVANCE_PHASE' }).state; // a1 LAY

    // Give Team A Ritual Level 3 so Lands can be played
    state.players.a1.ritualZones[0] = makeCard('pad-l1', 'raider', 'a1', false, 2);
    state.players.a1.ritualZones[1] = makeCard('pad-l2', 'raider', 'a1', false, 2);
    state.players.a2.ritualZones[0] = makeCard('pad-l3', 'raider', 'a2', false, 2);

    const land1 = makeCard('test-land-1', 'edge-of-the-abyss', 'a1', false, 0);
    state.players.a1.hand.push(land1);
    const play1 = applyGameAction(state, 'a1', { type: 'PLAY_LAND', handInstanceId: land1.instanceId });
    expect(play1.error).toBeUndefined();
    state = play1.state;
    expect(state.teams?.teamA.landZone?.instanceId).toBe(land1.instanceId);
    expect(getEffectiveLandForPlayer(state, 'a2')?.card.instanceId).toBe(land1.instanceId);

    // Advance to a2's LAY phase and play a second Land
    state = applyGameAction(state, 'a1', { type: 'ADVANCE_PHASE' }).state; // -> b1 DRAW
    state = applyGameAction(state, 'b1', { type: 'ADVANCE_PHASE' }).state; // -> b1 LAY
    state = applyGameAction(state, 'b1', { type: 'ADVANCE_PHASE' }).state; // -> a2 DRAW
    state = applyGameAction(state, 'a2', { type: 'ADVANCE_PHASE' }).state; // -> a2 LAY

    const land2 = makeCard('test-land-2', 'viral-forest', 'a2', false, 0);
    state.players.a2.hand.push(land2);
    const play2 = applyGameAction(state, 'a2', { type: 'PLAY_LAND', handInstanceId: land2.instanceId });
    expect(play2.error).toBeUndefined();
    state = play2.state;
    expect(state.teams?.teamA.landZone?.instanceId).toBe(land2.instanceId);
    // Original owner a1 gets land1 in their Cemetery
    expect(state.players.a1.cemetery.some((c) => c.instanceId === land1.instanceId)).toBe(true);
  });

  it('ends the match for the entire team if either teammate reaches 0 Fortitude', () => {
    let state = make2v2State(true);
    state = applyGameAction(state, 'a1', {
      type: 'OVERRIDE_ADJUST_FORTITUDE',
      targetPlayerId: 'a2',
      delta: -20,
    }).state;
    expect(state.phase).toBe('GAME_OVER');
    expect(state.winnerId).toBe('teamB');
    expect(state.players.a1.fortitude).toBe(20);
    expect(state.players.a2.fortitude).toBe(0);
  });

  it('plays a multi-turn 4-CPU 2v2 Hexagram match cleanly without errors or stalls', () => {
    let state = make2v2State(true);
    let steps = 0;
    while (state.phase !== 'GAME_OVER' && steps < 180) {
      let actorId = getActivePlayerId(state);
      if (state.pendingEffects.length > 0) actorId = state.pendingEffects[0].playerId;
      else if (state.pendingCombat?.awaitingBlockDecisionFrom) {
        actorId = state.pendingCombat.awaitingBlockDecisionFrom;
      }

      const view = sanitizeStateForPlayer(state, actorId);
      const action = chooseNextCpuAction(view, 'tactical');
      expect(action).not.toBeNull();
      const res = applyGameAction(state, actorId, action!);
      expect(res.error).toBeUndefined();
      state = res.state;
      steps++;
    }
    expect(steps).toBeGreaterThan(20);
    expect(state.turnNumber).toBeGreaterThanOrEqual(4);
  });

  it('2v2 CPU never friendly-fires its ally on targeted damage prompts and focus-fires the lower-Fortitude enemy', () => {
    const state = make2v2State(true);
    // Unlock combat & set active player to a1 in COMBAT phase
    for (const pid of state.turnOrder) state.players[pid].hasCompletedFirstDraw = true;
    state.turnNumber = 5;
    state.phase = 'COMBAT';

    // Give a1 a strong non-fatigued Spirit (Enraged Jinn: Fire, 10 ATK / 6 FORT)
    state.players.a1.summonZone = makeCard('a1-att', 'enraged-jinn', 'a1', true, 6);
    state.players.a1.summonZone.enteredFieldOnTurn = 1;

    // Give b1 (20 Fort) and b2 (6 Fort) identical Raiders (2 ATK / 2 FORT)
    state.players.b1.fortitude = 20;
    state.players.b1.summonZone = makeCard('b1-def', 'raider', 'b1', true, 2);
    state.players.b2.fortitude = 6;
    state.players.b2.summonZone = makeCard('b2-def', 'raider', 'b2', true, 2);

    const combatView = sanitizeStateForPlayer(state, 'a1');
    const atkAction = chooseNextCpuAction(combatView, 'tactical');
    expect(atkAction?.type).toBe('DECLARE_ATTACK');
    if (atkAction?.type === 'DECLARE_ATTACK') {
      // Must focus-fire b2 (6 Fortitude) instead of b1 (20 Fortitude)!
      expect(atkAction.targets[0].playerId).toBe('b2');
    }

    // Now test pending DEAL_DAMAGE_TARGET prompt containing both ally a2's Enraged Jinn and enemy b1's Raider
    state.pendingEffects.push({
      id: 'dmg-prompt-1',
      kind: 'DEAL_DAMAGE_TARGET',
      playerId: 'a1',
      sourceCardId: 'dyzamite',
      sourceCardName: 'Dyzamite',
      title: 'Deal 3 damage',
      description: 'Pick a target',
      damageAmount: 3,
      options: [
        { instanceId: 'a2-ally-jinn', cardId: 'enraged-jinn', ownerId: 'a2', sublabel: 'Ally Summon' },
        { instanceId: 'b1-def', cardId: 'raider', ownerId: 'b1', sublabel: 'Enemy Summon' },
      ],
      allowSkip: false,
    });
    const dmgView = sanitizeStateForPlayer(state, 'a1');
    const dmgChoice = chooseNextCpuAction(dmgView, 'tactical');
    expect(dmgChoice).toEqual({
      type: 'RESOLVE_EFFECT_CHOICE',
      promptId: 'dmg-prompt-1',
      chosenInstanceId: 'b1-def',
    });
  });

  it('2v2 CPU activates a helpful face-down Jinn Adviser on its ally side of the Hexagram', () => {
    const state = make2v2State(true);
    state.turnNumber = 3;
    state.phase = 'LAY';
    state.players.a1.turnBudgets.setUsed = true;
    state.players.a1.summonZone = makeCard('a1-raider', 'raider', 'a1', true, 2);
    state.players.a1.ritualZones[0] = makeCard('a1-pad1', 'raider', 'a1', true, 2);
    state.players.a1.ritualZones[1] = makeCard('a1-pad2', 'raider', 'a1', true, 2);
    // Ally a2 has face-down Jinn Adviser set on an earlier turn
    const adv = makeCard('a2-adv', 'jinn-adviser', 'a2', false, 3);
    adv.setOnTurn = 1;
    state.players.a2.ritualZones[0] = adv;

    const view = sanitizeStateForPlayer(state, 'a1');
    const action = chooseNextCpuAction(view, 'tactical');
    expect(action).toEqual({
      type: 'ACTIVATE_RITUAL_CARD',
      slotIndex: 0,
      targetOwnerId: 'a2',
    });
  });
});
