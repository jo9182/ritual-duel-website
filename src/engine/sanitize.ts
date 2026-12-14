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
  viewerId: PlayerId,
  allyVisible: boolean
): VisibleCardInstance | null {
  if (!card) return null;
  if (allyVisible || card.ownerId === viewerId || card.faceUp || card.revealedTo.includes(viewerId)) {
    return { ...card, counters: { ...card.counters }, revealedTo: [...card.revealedTo] };
  }
  return maskCard(card);
}

/**
 * Produces a player-specific view of the canonical GameState with hidden
 * opponent hand, deck, and unrevealed face-down Set cards masked out.
 * In 2v2 Shared Hexagram mode, teammates can see each other's Hand and Set cards.
 */
export function sanitizeStateForPlayer(state: GameState, viewerId: PlayerId): PlayerViewState {
  const sanitizedPlayers: Record<PlayerId, SanitizedPlayerState> = {};
  const isSpectator = viewerId === '__spectator__' || !state.players[viewerId];
  const viewerTeamId = isSpectator ? undefined : state.players[viewerId]?.teamId;

  for (const [pid, p] of Object.entries(state.players)) {
    const isSelf = !isSpectator && pid === viewerId;
    const isAlly = isSelf || (!isSpectator && viewerTeamId !== undefined && p.teamId === viewerTeamId);
    sanitizedPlayers[pid] = {
      id: p.id,
      name: p.name,
      teamId: p.teamId,
      eliminated: Boolean(p.eliminated),
      fortitude: p.fortitude,
      deckCount: p.deck.length,
      deck: isSelf ? p.deck.map((c) => ({ ...c, counters: { ...c.counters } })) : [],
      hand: isAlly
        ? p.hand.map((c) => ({ ...c, counters: { ...c.counters } }))
        : p.hand.map((c) => maskCard(c)),
      ritualZones: p.ritualZones.map((slot) => sanitizeFieldSlot(slot, viewerId, isAlly)),
      summonZone: sanitizeFieldSlot(p.summonZone, viewerId, isAlly),
      landZone: sanitizeFieldSlot(p.landZone, viewerId, isAlly),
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

  const sanitizedTeams = state.teams
    ? {
        teamA: {
          ...state.teams.teamA,
          memberIds: [...state.teams.teamA.memberIds],
          landZone: state.teams.teamA.landZone
            ? { ...state.teams.teamA.landZone, counters: { ...state.teams.teamA.landZone.counters } }
            : null,
        },
        teamB: {
          ...state.teams.teamB,
          memberIds: [...state.teams.teamB.memberIds],
          landZone: state.teams.teamB.landZone
            ? { ...state.teams.teamB.landZone, counters: { ...state.teams.teamB.landZone.counters } }
            : null,
        },
      }
    : undefined;

  return {
    viewerId,
    matchId: state.matchId,
    format: state.format,
    rules: { ...state.rules },
    teams: sanitizedTeams,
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
