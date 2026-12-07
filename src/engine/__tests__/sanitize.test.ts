import { describe, expect, it } from 'vitest';
import { PRESET_DECKS } from '../../data/presetDecks';
import { applyGameAction, createInitialGameState } from '../reducer';
import { sanitizeStateForPlayer } from '../sanitize';
import { isHiddenCard } from '../state';

describe('Multiplayer Hidden-State Sanitization', () => {
  it('masks opponent hand, deck, and face-down set cards while revealing Scry targets', () => {
    let state = createInitialGameState({
      matchId: 'test-sanitize',
      skipSetup: true,
      players: [
        { id: 'host', name: 'Host', deckCards: PRESET_DECKS[0].cards },
        { id: 'guest', name: 'Guest', deckCards: PRESET_DECKS[1].cards },
      ],
    });
    state.phase = 'LAY';
    const hostCardId = state.players.host.hand[0].instanceId;
    state = applyGameAction(state, 'host', {
      type: 'SET_IN_RITUAL',
      handInstanceId: hostCardId,
      slotIndex: 0,
    }).state;

    const guestView = sanitizeStateForPlayer(state, 'guest');
    // Opponent deck is empty array (only deckCount exposed)
    expect(guestView.players.host.deck.length).toBe(0);
    expect(guestView.players.host.deckCount).toBeGreaterThan(0);
    // Opponent hand cards are masked
    expect(guestView.players.host.hand.every((c) => isHiddenCard(c))).toBe(true);
    // Opponent face-down ritual card is masked
    expect(guestView.players.host.ritualZones[0]).not.toBeNull();
    expect(isHiddenCard(guestView.players.host.ritualZones[0]!)).toBe(true);

    // After Guest Scrys host's Ritual Zone 0, it becomes visible to Guest!
    state = applyGameAction(state, 'guest', {
      type: 'OVERRIDE_SCRY_PEEK',
      targetPlayerId: 'host',
      slotIndex: 0,
    }).state;
    const guestViewAfterScry = sanitizeStateForPlayer(state, 'guest');
    expect(isHiddenCard(guestViewAfterScry.players.host.ritualZones[0]!)).toBe(false);
  });
});
