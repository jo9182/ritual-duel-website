import React, { useEffect } from 'react';
import { CheckCircle2, ChevronRight, GraduationCap, X } from 'lucide-react';
import { getActivePlayerId } from '../../engine/queries';
import { isHiddenCard, PlayerId, PlayerViewState } from '../../engine/state';

interface TutorialStep {
  title: string;
  body: string;
  hint: string;
  isComplete: (view: PlayerViewState, selfId: PlayerId) => boolean;
}

const TUTORIAL_STEPS: TutorialStep[] = [
  {
    title: 'Step 1 of 7: Draw Your Opening Card',
    body: 'Each turn begins in the Draw Phase. Click your Deck pile on the left or press the red Advance Phase button (or Spacebar) to draw 1 card and move forward.',
    hint: 'Goal: Draw a card to leave Draw Phase.',
    isComplete: (view, selfId) =>
      getActivePlayerId(view) === selfId && view.phase !== 'DRAW' && view.phase !== 'SETUP_CUT' && view.phase !== 'SETUP_ROLL',
  },
  {
    title: 'Step 2 of 7: Build Your Ritual Level',
    body: 'Every card in your 5-point Pentagram raises your Ritual Level by +1. Click a card in your hand, then click an empty dashed Ritual Zone to Set it face-down (free, 1 per turn) or play a LV.1 card face-up.',
    hint: 'Goal: Place at least 1 card into any Ritual Zone on your Pentagram.',
    isComplete: (view, selfId) =>
      (view.players[selfId]?.ritualZones.filter((s) => s !== null).length ?? 0) >= 1,
  },
  {
    title: 'Step 3 of 7: Summon a Spirit',
    body: 'Spirits enter the center Summon Zone once your Ritual Level is at least equal to their Level. Click a Spirit in your hand and choose Summon to place it in the center!',
    hint: 'Goal: Summon a Spirit into your center Summon Zone.',
    isComplete: (view, selfId) => Boolean(view.players[selfId]?.summonZone),
  },
  {
    title: 'Step 4 of 7: Five Elements & End Turn 1',
    body: 'Face-up cards in your Pentagram buff or weaken your Summoned Spirit via the Five Elements cycle (Wood -> Fire -> Earth -> Metal -> Water -> Wood adds +Level ATK). Combat is locked on Turn 1, so advance to end your first turn!',
    hint: 'Goal: End Turn 1 and wait for your next turn to begin.',
    isComplete: (view, selfId) =>
      view.turnNumber >= 2 && getActivePlayerId(view) === selfId,
  },
  {
    title: 'Step 5 of 7: Enter Combat Phase',
    body: 'Combat is now unlocked! Advance through Draw, Restoration (heals Healing spirits), and Lay Phase (set or summon more cards) into Combat Phase.',
    hint: 'Goal: Reach Combat Phase on your turn.',
    isComplete: (view, selfId) =>
      getActivePlayerId(view) === selfId && view.phase === 'COMBAT',
  },
  {
    title: 'Step 6 of 7: Attack & Overflow Damage',
    body: 'Click a pulsing enemy card to attack with your Summoned Spirit! Any ATK above a face-up Spirit\'s Fortitude bleeds directly onto the opponent\'s 20 Fortitude. Careful: face-down cards can be Traps!',
    hint: 'Goal: Declare an attack during Combat Phase.',
    isComplete: (view, selfId) => {
      const self = view.players[selfId];
      const oppId = view.turnOrder.find((id) => id !== selfId);
      const opp = oppId ? view.players[oppId] : null;
      const attacked = Boolean(
        self?.summonZone && !isHiddenCard(self.summonZone) && self.summonZone.hasAttackedThisTurn
      );
      return attacked || (opp ? opp.fortitude < view.rules.startingFortitude : false);
    },
  },
  {
    title: 'Step 7 of 7: You\'re Ready to Ritual Duel!',
    body: 'You\'ve learned Draw, Ritual Level, Summoning, Five Elements math, and Combat overflow. Finish off the Apprentice Dummy or leave anytime to build decks and duel friends online!',
    hint: 'Tip: Hover or right-click any card anytime to inspect its live ATK breakdown and keywords.',
    isComplete: () => false,
  },
];

export const TutorialCoachBanner: React.FC<{
  viewState: PlayerViewState;
  selfId: PlayerId;
  stepIndex: number;
  onAdvanceStep: () => void;
  onDismiss: () => void;
}> = ({ viewState, selfId, stepIndex, onAdvanceStep, onDismiss }) => {
  const clampedIdx = Math.min(stepIndex, TUTORIAL_STEPS.length - 1);
  const step = TUTORIAL_STEPS[clampedIdx];
  const isLast = clampedIdx >= TUTORIAL_STEPS.length - 1;

  useEffect(() => {
    if (!isLast && step.isComplete(viewState, selfId)) {
      onAdvanceStep();
    }
  }, [viewState, selfId, clampedIdx, isLast, step, onAdvanceStep]);

  return (
    <div
      style={{
        padding: '0.65rem 0.9rem',
        background: 'linear-gradient(135deg, #fbf4df 0%, #f4e6c6 100%)',
        border: '2px solid var(--wax-crimson)',
        borderRadius: 5,
        boxShadow: '3px 3px 0 rgba(25, 21, 17, 0.35)',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: '0.75rem',
        flexWrap: 'wrap',
      }}
    >
      <div style={{ display: 'flex', gap: '0.6rem', flex: '1 1 260px', minWidth: 0 }}>
        <div style={{ paddingTop: 2, flexShrink: 0 }}>
          {isLast ? (
            <CheckCircle2 size={20} color="var(--herb-green)" />
          ) : (
            <GraduationCap size={20} color="var(--wax-crimson)" />
          )}
        </div>
        <div style={{ minWidth: 0 }}>
          <div
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: '0.88rem',
              fontWeight: 700,
              color: 'var(--wax-crimson)',
              letterSpacing: '0.03em',
            }}
          >
            {step.title}
          </div>
          <div style={{ fontSize: '0.88rem', marginTop: 2, lineHeight: 1.35 }}>{step.body}</div>
          <div
            className="marginalia"
            style={{ fontSize: '0.8rem', marginTop: 3, color: 'var(--ink-sepia)', fontWeight: 700 }}
          >
            {step.hint}
          </div>
        </div>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
        {!isLast && (
          <button
            type="button"
            className="ink-btn ink-btn-ghost"
            style={{ fontSize: '0.76rem', padding: '0.25rem 0.55rem' }}
            onClick={onAdvanceStep}
            title="Skip to next tutorial tip"
          >
            Next Tip <ChevronRight size={13} />
          </button>
        )}
        <button
          type="button"
          className={`ink-btn ${isLast ? 'ink-btn-primary' : 'ink-btn-ghost'}`}
          style={{ fontSize: '0.76rem', padding: '0.25rem 0.55rem' }}
          onClick={onDismiss}
        >
          <X size={13} /> {isLast ? 'Finish Guide' : 'Hide'}
        </button>
      </div>
    </div>
  );
};
