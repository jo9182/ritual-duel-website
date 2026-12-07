import {
  CardInstance,
  GameState,
  HiddenCardInstance,
  PlayerId,
  PlayerViewState,
  SanitizedPlayerState,
  VisibleCardInstance,
} from './state';

function maskCard(card: CardInstance): HiddenCardInstance {
  return {
    instanceId: card.instanceId,
    ownerId: card.ownerId,
    hidden: true,
    faceUp: false,
    counters: { ...card.counters },
  };
}

function sanitizeFieldSlot(
  card: CardInstance | null,
  viewerId: PlayerId
): VisibleCardInstance | null {
  if (!card) return null;
  if (card.ownerId === viewerId || card.faceUp || card.revealedTo.includes(viewerId)) {
    return { ...card, counters: { ...card.counters }, revealedTo: [...card.revealedTo] };
  }
  return maskCard(card);
}

/**
 * Produces a player-specific view of the canonical GameState with hidden
 * opponent hand, deck, and unrevealed face-down Set cards masked out.
 */
export function sanitizeStateForPlayer(state: GameState, viewerId: PlayerId): PlayerViewState {
  const sanitizedPlayers: Record<PlayerId, SanitizedPlayerState> = {};

  for (const [pid, p] of Object.entries(state.players)) {
    const isSelf = pid === viewerId;
    sanitizedPlayers[pid] = {
      id: p.id,
      name: p.name,
      fortitude: p.fortitude,
      deckCount: p.deck.length,
      deck: isSelf ? p.deck.map((c) => ({ ...c, counters: { ...c.counters } })) : [],
      hand: isSelf
        ? p.hand.map((c) => ({ ...c, counters: { ...c.counters } }))
        : p.hand.map((c) => maskCard(c)),
      ritualZones: p.ritualZones.map((slot) => sanitizeFieldSlot(slot, viewerId)),
      summonZone: sanitizeFieldSlot(p.summonZone, viewerId),
      landZone: sanitizeFieldSlot(p.landZone, viewerId),
      cemetery: p.cemetery.map((c) => ({ ...c, counters: { ...c.counters } })),
      abyss: p.abyss.map((c) => ({ ...c, counters: { ...c.counters } })),
      turnBudgets: { ...p.turnBudgets },
      hasCompletedFirstDraw: p.hasCompletedFirstDraw,
      hasCutOpponentDeck: p.hasCutOpponentDeck,
      initiativeRoll: p.initiativeRoll,
      pactVote: p.pactVote,
      tempLoreAtkBuffs: p.tempLoreAtkBuffs.map((b) => ({ ...b })),
    };
  }

  const headEffect = state.pendingEffects[0] ?? null;
  // Mask CALL_CARD deck options from the non-acting player, and mask SCRY_PEEK cardIds from everyone!
  const sanitizedEffect = headEffect
    ? headEffect.playerId !== viewerId && headEffect.kind === 'CALL_CARD'
      ? { ...headEffect, options: [] }
      : {
          ...headEffect,
          options: headEffect.options.map((o) =>
            o.isHiddenTarget ? { ...o, cardId: '' } : { ...o }
          ),
        }
    : null;

  return {
    viewerId,
    matchId: state.matchId,
    seq: state.seq,
    turnNumber: state.turnNumber,
    phase: state.phase,
    turnOrder: [...state.turnOrder],
    activePlayerIndex: state.activePlayerIndex,
    players: sanitizedPlayers,
    pendingCombat: state.pendingCombat ? { ...state.pendingCombat } : null,
    pendingEffect: sanitizedEffect,
    lastRollSummary: state.lastRollSummary,
    winnerId: state.winnerId,
    winReason: state.winReason,
    log: [...state.log],
  };
}
