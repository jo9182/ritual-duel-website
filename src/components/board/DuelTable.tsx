import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight, Clock, Dices, Eye, Flag, LogOut, Pause, Play, RefreshCw, Scissors, ScrollText, Settings, Shield, Swords, X } from 'lucide-react';
import { playTableSfx } from '../../audio/tableSfx';
import { CARD_BY_ID } from '../../data/cardLoader';
import { KEYWORD_GLOSSARY } from '../../data/keywords';
import { cardHasLore, elementalModifierValue, ELEMENT_META } from '../../engine/elements';
import {
  areAllies,
  computeSpiritAttackBreakdown,
  getActivePlayerId,
  getAvailableAttackTraps,
  getAvailableBlockers,
  getEffectiveCardLevel,
  getEffectiveDissipation,
  getEffectiveElement,
  getLegalAttackTargets,
  getOpponentIds,
  getRitualLevel,
  getTeamMemberIds,
  isCombatUnlocked,
} from '../../engine/queries';
import { getAttackPreview, getHandPlayOptions } from '../../engine/playability';
import { CombatTargetRef, formatLabel, GamePhase, isFfaFormat, isHiddenCard, PlayerId, summarizeCustomRules, TeamId } from '../../engine/state';
import { useGameStore } from '../../store/gameStore';
import { CardBack, RitualCard } from '../card/RitualCard';
import { HexagramField } from './HexagramField';
import { PentagramField } from './PentagramField';
import { TableOverrideDrawer } from './TableOverrideDrawer';
import { TutorialCoachBanner } from './TutorialCoachBanner';
import './DuelTable.css';

const PHASES: GamePhase[] = ['DRAW', 'RESTORATION', 'LAY', 'COMBAT', 'END'];

export const DuelTable: React.FC = () => {
  const {
    viewState,
    mode,
    cpuThinking,
    roomCode,
    isSpectator,
    spectatorCount,
    turnDeadlineMs,
    chatMessages,
    tutorialActive,
    tutorialStepIndex,
    advanceTutorialStep,
    dismissTutorial,
    replayFrames,
    replayIndex,
    replayTitle,
    setReplayIndex,
    closeReplay,
    localViewerId,
    switchHotseatSeat,
    dispatchGameAction,
    sendMarginaliaPing,
    setInspectedCardId,
    setSettingsOpen,
    settings,
    rematchRequestedBy,
    requestRematch,
    leaveMatch,
    pushToast,
  } = useGameStore();

  const [selectedHandId, setSelectedHandId] = useState<string | null>(null);
  const [pendingHandIntent, setPendingHandIntent] = useState<'set' | 'play-ritual' | null>(null);
  const [selectedRitualSlot, setSelectedRitualSlot] = useState<number | null>(null);
  const [selectedRitualOwnerId, setSelectedRitualOwnerId] = useState<PlayerId | null>(null);
  const [selectedSummon, setSelectedSummon] = useState(false);
  const [selectedSummonOwnerId, setSelectedSummonOwnerId] = useState<PlayerId | null>(null);
  const [dissipationSelection, setDissipationSelection] = useState<CombatTargetRef[]>([]);
  const [cutIndex, setCutIndex] = useState(12);
  const [openPile, setOpenPile] = useState<{ ownerId: string; pile: 'cemetery' | 'abyss' | 'deck' } | null>(null);
  const [xibalbaDmg, setXibalbaDmg] = useState(2);
  const [oppPentagramMode, setOppPentagramMode] = useState(true);
  const [confirmConcede, setConfirmConcede] = useState(false);
  const [hover, setHover] = useState<{ instanceId?: string; cardId?: string } | null>(null);
  const [slotChoice, setSlotChoice] = useState<number | null>(null);
  const [phaseStamp, setPhaseStamp] = useState<{ id: number; text: string } | null>(null);
  const [callouts, setCallouts] = useState<{ id: string; text: string; kind: 'damage' | 'trap' }[]>([]);
  const [arenaJuice, setArenaJuice] = useState<'none' | 'shake' | 'lunge'>('none');
  const [trapFlashText, setTrapFlashText] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [mobileFolioOpen, setMobileFolioOpen] = useState(false);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [focusedFfaOppId, setFocusedFfaOppId] = useState<PlayerId | null>(null);
  const [seenChatCount, setSeenChatCount] = useState(0);

  useEffect(() => {
    if (!replayPlaying || !replayFrames) return;
    if (replayIndex >= replayFrames.length - 1) {
      setReplayPlaying(false);
      return;
    }
    const id = setTimeout(() => setReplayIndex(replayIndex + 1), 1100);
    return () => clearTimeout(id);
  }, [replayPlaying, replayFrames, replayIndex, setReplayIndex]);
  const unreadChatCount = mobileFolioOpen ? 0 : Math.max(0, chatMessages.length - seenChatCount);

  useEffect(() => {
    if (mobileFolioOpen) {
      setSeenChatCount(chatMessages.length);
    }
  }, [mobileFolioOpen, chatMessages.length]);

  useEffect(() => {
    if (!turnDeadlineMs) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(id);
  }, [turnDeadlineMs]);

  const lastLogIdRef = useRef<string | null>(null);
  const lastPhaseKeyRef = useRef<string | null>(null);

  // Watch match log for tabletop SFX + floating overflow / trap callouts
  useEffect(() => {
    if (!viewState) return;
    const logs = viewState.log;
    if (logs.length === 0) return;
    if (lastLogIdRef.current === null) {
      lastLogIdRef.current = logs[logs.length - 1].id;
      return;
    }
    const prevIdx = logs.findIndex((l) => l.id === lastLogIdRef.current);
    const fresh = prevIdx >= 0 ? logs.slice(prevIdx + 1) : logs.slice(-2);
    lastLogIdRef.current = logs[logs.length - 1].id;
    if (fresh.length === 0) return;

    const sfxOn = settings.enableSfx;
    const newCallouts: { id: string; text: string; kind: 'damage' | 'trap' }[] = [];
    let playedSfx = false;
    let triggerShake = false;
    let triggerLunge = false;
    let trapBanner: string | null = null;

    for (const entry of fresh) {
      if (entry.text.includes('💥')) {
        newCallouts.push({ id: `${entry.id}-ov`, text: entry.text, kind: 'damage' });
        triggerShake = true;
        if (!playedSfx) {
          playTableSfx('combatHit', sfxOn);
          playedSfx = true;
        }
      } else if (entry.text.includes('🪤 TRAP')) {
        newCallouts.push({ id: `${entry.id}-tr`, text: entry.text, kind: 'trap' });
        triggerShake = true;
        trapBanner = '🪤 TRAP TRIGGERED!';
        if (!playedSfx) {
          playTableSfx('trapSnap', sfxOn);
          playedSfx = true;
        }
      } else if (!playedSfx) {
        if (entry.text.includes('⚔️') || entry.text.includes('shatters')) {
          triggerLunge = true;
          playTableSfx('combatHit', sfxOn);
          playedSfx = true;
        } else if (entry.text.includes('🎲')) {
          playTableSfx('diceRoll', sfxOn);
          playedSfx = true;
        } else if (entry.text.includes('activates') || entry.text.includes('flips')) {
          playTableSfx('cardFlip', sfxOn);
          playedSfx = true;
        } else if (
          entry.text.includes('draws') ||
          entry.text.includes('sets a card') ||
          entry.text.includes('summons') ||
          entry.text.includes('plays ')
        ) {
          playTableSfx('cardSlide', sfxOn);
          playedSfx = true;
        }
      }
    }

    if (triggerShake || triggerLunge) {
      setArenaJuice(triggerShake ? 'shake' : 'lunge');
      setTimeout(() => setArenaJuice('none'), 400);
    }
    if (trapBanner) {
      setTrapFlashText(trapBanner);
      setTimeout(() => setTrapFlashText(null), 1550);
    }

    if (newCallouts.length > 0) {
      setCallouts((prev) => [...prev.slice(-2), ...newCallouts]);
      const ids = new Set(newCallouts.map((c) => c.id));
      setTimeout(() => {
        setCallouts((prev) => prev.filter((c) => !ids.has(c.id)));
      }, 2050);
    }
  }, [viewState?.seq, settings.enableSfx]);

  // Brief ink-stamp banner on turn/phase transitions
  useEffect(() => {
    if (!viewState) return;
    if (!PHASES.includes(viewState.phase)) return;
    const active = getActivePlayerId(viewState);
    const key = `${viewState.turnNumber}-${active}-${viewState.phase}`;
    if (lastPhaseKeyRef.current === null) {
      lastPhaseKeyRef.current = key;
      return;
    }
    if (lastPhaseKeyRef.current === key) return;
    lastPhaseKeyRef.current = key;

    const who = active === localViewerId ? 'YOUR TURN' : `${viewState.players[active]?.name ?? 'OPPONENT'}'S TURN`;
    const stampText = viewState.phase === 'DRAW' ? `${who} · TURN ${viewState.turnNumber}` : `${who} · ${viewState.phase} PHASE`;
    const id = Date.now();
    setPhaseStamp({ id, text: stampText });
    playTableSfx('phaseStamp', settings.enableSfx);
    const t = setTimeout(() => {
      setPhaseStamp((cur) => (cur?.id === id ? null : cur));
    }, 1250);
    return () => clearTimeout(t);
  }, [viewState?.turnNumber, viewState?.phase, viewState?.activePlayerIndex, localViewerId, settings.enableSfx]);

  // Keyboard shortcuts: Space advances phase, Esc clears selection / closes modals
  useEffect(() => {
    if (!viewState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        setOpenPile(null);
        setConfirmConcede(false);
        setSlotChoice(null);
        setSelectedHandId(null);
        setPendingHandIntent(null);
        setSelectedRitualSlot(null);
        setSelectedRitualOwnerId(null);
        setSelectedSummon(false);
        setSelectedSummonOwnerId(null);
        setDissipationSelection([]);
      } else if (e.key === ' ') {
        const myTurnNow = !isSpectator && getActivePlayerId(viewState) === localViewerId;
        const canAdvNow =
          myTurnNow &&
          !viewState.pendingCombat &&
          !viewState.pendingEffect &&
          PHASES.includes(viewState.phase) &&
          !openPile;
        if (canAdvNow) {
          e.preventDefault();
          setSelectedHandId(null);
          setPendingHandIntent(null);
          setSelectedRitualSlot(null);
          setSelectedRitualOwnerId(null);
          setSelectedSummon(false);
          setSelectedSummonOwnerId(null);
          setSlotChoice(null);
          setDissipationSelection([]);
          dispatchGameAction({ type: 'ADVANCE_PHASE' });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [viewState, localViewerId, isSpectator, openPile, dispatchGameAction]);

  if (!viewState) return null;

  const selfId = viewState.players[viewState.viewerId]
    ? viewState.viewerId
    : viewState.turnOrder[0];
  const is2v2 = viewState.format === '2v2';
  const isFfa = isFfaFormat(viewState.format);
  const self = viewState.players[selfId];
  const selfTeamId: TeamId = self.teamId ?? 'teamA';
  const oppTeamId: TeamId = selfTeamId === 'teamA' ? 'teamB' : 'teamA';
  const allyId = is2v2
    ? getTeamMemberIds(viewState, selfId).find((id) => id !== selfId) ?? null
    : null;
  const ally = allyId ? viewState.players[allyId] : null;
  const opponentIds = getOpponentIds(viewState, selfId);
  const allOtherIds = viewState.turnOrder.filter((id) => id !== selfId);
  const oppId = isFfa
    ? (focusedFfaOppId && allOtherIds.includes(focusedFfaOppId) ? focusedFfaOppId : opponentIds[0] ?? allOtherIds[0] ?? selfId)
    : opponentIds[0] ?? selfId;
  const opp = viewState.players[oppId];
  const opp2 = is2v2 && opponentIds[1] ? viewState.players[opponentIds[1]] : null;

  const activePlayerId = getActivePlayerId(viewState);
  const isMyTurn = !isSpectator && activePlayerId === selfId;
  const selfRitualLevel = getRitualLevel(self, viewState);
  const oppRitualLevel = getRitualLevel(opp, viewState);

  const selectedHandCard = useMemo(
    () => self.hand.find((c) => c.instanceId === selectedHandId && !isHiddenCard(c)),
    [self.hand, selectedHandId]
  );
  const selectedHandDef =
    selectedHandCard && !isHiddenCard(selectedHandCard) ? CARD_BY_ID[selectedHandCard.cardId] : null;
  const handOptions =
    selectedHandCard && !isHiddenCard(selectedHandCard)
      ? getHandPlayOptions(viewState, selfId, selectedHandCard)
      : null;

  const legalAttackTargets = useMemo(() => {
    if (!isMyTurn || viewState.phase !== 'COMBAT' || viewState.pendingCombat) return [];
    return getLegalAttackTargets(viewState, selfId);
  }, [viewState, selfId, isMyTurn]);

  const selfSummonDef =
    self.summonZone && !isHiddenCard(self.summonZone) ? CARD_BY_ID[self.summonZone.cardId] : null;
  const dissipationMax = selfSummonDef ? getEffectiveDissipation(self, selfSummonDef, viewState) : 1;

  const awaitingMyBlock = !isSpectator && Boolean(
    viewState.pendingCombat?.awaitingBlockDecisionFrom &&
      areAllies(viewState, viewState.pendingCombat.awaitingBlockDecisionFrom, selfId)
  );
  const myBlockers = useMemo(() => {
    if (!awaitingMyBlock || !viewState.pendingCombat) return [];
    return getAvailableBlockers(viewState, viewState.pendingCombat.attackerPlayerId, viewState.pendingCombat.targets);
  }, [awaitingMyBlock, viewState]);
  const myAttackTraps = useMemo(() => {
    if (!awaitingMyBlock || !viewState.pendingCombat) return [];
    return getAvailableAttackTraps(viewState, viewState.pendingCombat.targets);
  }, [awaitingMyBlock, viewState]);
  const [sinisterTrapId, setSinisterTrapId] = useState<string | null>(null);

  const clearSelection = () => {
    setSelectedHandId(null);
    setPendingHandIntent(null);
    setSelectedRitualSlot(null);
    setSelectedRitualOwnerId(null);
    setSelectedSummon(false);
    setSelectedSummonOwnerId(null);
    setSlotChoice(null);
  };

  const handleClickOwnRitualSlot = (slotIdx: number, ownerId: PlayerId = selfId) => {
    const ownerPlayer = viewState.players[ownerId] ?? self;
    const slot = ownerPlayer.ritualZones[slotIdx];
    const isOwnSide = ownerId === selfId;

    // Players can only Set/Play/Shift into their own side of the Hexagram
    if (isOwnSide) {
      if (selectedHandId && slot === null && !pendingHandIntent && handOptions) {
        if (handOptions.set.ok && handOptions.faceUp.ok) {
          setSlotChoice(slotIdx);
        } else if (handOptions.set.ok) {
          dispatchGameAction({ type: 'SET_IN_RITUAL', handInstanceId: selectedHandId, slotIndex: slotIdx });
          clearSelection();
        } else {
          pushToast(handOptions.set.reason ?? "You can't play that card right now.", 'error');
        }
        return;
      }
      if (pendingHandIntent && selectedHandId && slot === null) {
        dispatchGameAction({
          type: pendingHandIntent === 'set' ? 'SET_IN_RITUAL' : 'PLAY_TO_RITUAL',
          handInstanceId: selectedHandId,
          slotIndex: slotIdx,
        });
        clearSelection();
        return;
      }
      if (selectedSummon && selectedSummonOwnerId === selfId && isMyTurn && viewState.phase === 'LAY' && !self.turnBudgets.shiftUsed) {
        dispatchGameAction({ type: 'SHIFT_CARD', ritualSlotIndex: slotIdx });
        clearSelection();
        return;
      }
    } else if (selectedHandId && slot === null) {
      pushToast("You can only set or play cards into your own 3 Ritual Zones.", 'error');
      return;
    }

    setSelectedHandId(null);
    setPendingHandIntent(null);
    setSelectedSummon(false);
    setSelectedSummonOwnerId(null);
    const samePick = selectedRitualSlot === slotIdx && selectedRitualOwnerId === ownerId;
    setSelectedRitualSlot(samePick ? null : slotIdx);
    setSelectedRitualOwnerId(samePick ? null : ownerId);
  };

  const handleClickOwnSummon = (ownerId: PlayerId = selfId) => {
    if (ownerId === selfId) {
      if (selectedHandId && selectedHandDef && self.summonZone === null && handOptions) {
        if (handOptions.summon.ok) {
          dispatchGameAction({ type: 'SUMMON_FROM_HAND', handInstanceId: selectedHandId });
          clearSelection();
        } else {
          pushToast(handOptions.summon.reason ?? "You can't summon that right now.", 'error');
        }
        return;
      }
      if (
        selectedRitualSlot !== null &&
        selectedRitualOwnerId === selfId &&
        isMyTurn &&
        viewState.phase === 'LAY' &&
        !self.turnBudgets.shiftUsed
      ) {
        dispatchGameAction({ type: 'SHIFT_CARD', ritualSlotIndex: selectedRitualSlot });
        clearSelection();
        return;
      }
    }
    setSelectedHandId(null);
    setPendingHandIntent(null);
    setSelectedRitualSlot(null);
    setSelectedRitualOwnerId(null);
    const same = selectedSummon && selectedSummonOwnerId === ownerId;
    setSelectedSummon(!same);
    setSelectedSummonOwnerId(same ? null : ownerId);
  };

  const handleClickOwnLand = () => {
    const activeLand = is2v2 ? viewState.teams?.[selfTeamId]?.landZone ?? null : self.landZone;
    if (selectedHandId && selectedHandDef && handOptions && cardHasLore(selectedHandDef, 'Land')) {
      if (handOptions.land.ok) {
        dispatchGameAction({ type: 'PLAY_LAND', handInstanceId: selectedHandId });
        clearSelection();
      } else {
        pushToast(handOptions.land.reason ?? "You can't play that Land right now.", 'error');
      }
    } else if (activeLand && !isHiddenCard(activeLand)) {
      setInspectedCardId(activeLand.cardId);
    }
  };

  const handleClickOpponentTarget = (ref: CombatTargetRef) => {
    const isLegal = legalAttackTargets.some((t) => t.instanceId === ref.instanceId);
    if (!isLegal) {
      const targetPlayer = viewState.players[ref.playerId] ?? opp;
      const targetCard =
        ref.zone === 'summon'
          ? targetPlayer.summonZone
          : ref.zone === 'land'
            ? (is2v2 ? viewState.teams?.[oppTeamId]?.landZone ?? targetPlayer.landZone : targetPlayer.landZone)
            : ref.slotIndex !== undefined
              ? targetPlayer.ritualZones[ref.slotIndex]
              : null;
      if (targetCard && !isHiddenCard(targetCard)) setInspectedCardId(targetCard.cardId);
      return;
    }

    if (dissipationMax > 1 && ref.zone === 'ritual') {
      setDissipationSelection((prev) => {
        const exists = prev.some((p) => p.instanceId === ref.instanceId);
        if (exists) return prev.filter((p) => p.instanceId !== ref.instanceId);
        if (prev.length >= dissipationMax) return [...prev.slice(1), ref];
        return [...prev, ref];
      });
      return;
    }

    dispatchGameAction({ type: 'DECLARE_ATTACK', targets: [ref] });
    setDissipationSelection([]);
  };

  const resolvedRitualOwnerId = selectedRitualOwnerId ?? selfId;
  const resolvedRitualOwner = viewState.players[resolvedRitualOwnerId] ?? self;
  const selectedRitualCard =
    selectedRitualSlot !== null ? resolvedRitualOwner.ritualZones[selectedRitualSlot] : null;
  const selectedRitualDef =
    selectedRitualCard && !isHiddenCard(selectedRitualCard) ? CARD_BY_ID[selectedRitualCard.cardId] : null;

  const resolvedSummonOwnerId = selectedSummonOwnerId ?? selfId;
  const resolvedSummonOwner = viewState.players[resolvedSummonOwnerId] ?? self;

  const activeFieldCardForAbility =
    selectedSummon && resolvedSummonOwner.summonZone && !isHiddenCard(resolvedSummonOwner.summonZone)
      ? {
          ownerId: resolvedSummonOwnerId,
          zone: 'summon' as const,
          card: resolvedSummonOwner.summonZone,
          def: CARD_BY_ID[resolvedSummonOwner.summonZone.cardId],
        }
      : selectedRitualSlot !== null && selectedRitualCard && !isHiddenCard(selectedRitualCard) && selectedRitualCard.faceUp
        ? {
            ownerId: resolvedRitualOwnerId,
            zone: 'ritual' as const,
            slotIndex: selectedRitualSlot,
            card: selectedRitualCard,
            def: selectedRitualDef!,
          }
        : null;

  const ABILITY_IDS = new Set([
    'ast-spn-the-deep-one-bishop',
    'bessel-the-home-defender',
    'deep-one-harbinger',
    'our-lady-of-the-crimson-night',
    'avatar-of-xibalba',
    'dyzamite',
    'abyssal-lure',
    'the-grape-box',
    'bath-of-blood',
    'recast',
    'beastial-tempo',
  ]);

  const canAdvance =
    isMyTurn &&
    !viewState.pendingCombat &&
    !viewState.pendingEffect &&
    PHASES.includes(viewState.phase);

  const canDrawFromDeck =
    isMyTurn &&
    viewState.phase === 'DRAW' &&
    !viewState.pendingCombat &&
    !viewState.pendingEffect;

  const advanceLabel = () => {
    if (viewState.phase === 'DRAW') return 'Draw & Restore to Lay';
    if (viewState.phase === 'LAY') {
      return isCombatUnlocked(viewState) ? 'Enter Combat Phase' : 'End Turn (Combat locked Turn 1)';
    }
    if (viewState.phase === 'COMBAT') return 'End Phase (Abyss Check)';
    return 'Next Phase';
  };

  // Hover preview (large card + LIVE field stats + combat prediction) driven by event delegation
  const hoverCardDef = hover?.cardId ? CARD_BY_ID[hover.cardId] : undefined;
  const hoverFieldMatch = useMemo(() => {
    if (!hover?.instanceId) return null;
    for (const pid of viewState.turnOrder) {
      const p = viewState.players[pid];
      if (p.summonZone && !isHiddenCard(p.summonZone) && p.summonZone.instanceId === hover.instanceId) {
        return { ownerId: pid, zone: 'summon' as const, card: p.summonZone };
      }
      for (const s of p.ritualZones) {
        if (s && !isHiddenCard(s) && s.instanceId === hover.instanceId) {
          return { ownerId: pid, zone: 'ritual' as const, card: s };
        }
      }
      if (p.landZone && !isHiddenCard(p.landZone) && p.landZone.instanceId === hover.instanceId) {
        return { ownerId: pid, zone: 'land' as const, card: p.landZone };
      }
    }
    return null;
  }, [hover?.instanceId, viewState]);

  const hoverLiveBreakdown =
    hoverFieldMatch &&
    hoverFieldMatch.zone !== 'land' &&
    hoverFieldMatch.card.faceUp &&
    hoverCardDef?.type === 'spirit'
      ? computeSpiritAttackBreakdown(viewState, hoverFieldMatch.ownerId, hoverFieldMatch.card, hoverFieldMatch.zone)
      : undefined;

  const hoverLiveElement =
    hoverFieldMatch && hoverCardDef
      ? getEffectiveElement(viewState.players[hoverFieldMatch.ownerId], hoverFieldMatch.card, hoverFieldMatch.zone)
      : undefined;

  const hoverAttackRef = hover?.instanceId
    ? legalAttackTargets.find((t) => t.instanceId === hover.instanceId)
    : undefined;
  const attackPreview = hoverAttackRef ? getAttackPreview(viewState, selfId, hoverAttackRef) : null;

  // Pre-play Wu Xing resonance preview when selecting a hand card during Lay Phase
  const selectedHandWuXingDelta = useMemo(() => {
    if (!selectedHandDef || selectedHandDef.type === 'trap' || selectedHandDef.element === 'none') return null;
    if (!self.summonZone || isHiddenCard(self.summonZone) || !self.summonZone.faceUp) return null;
    const summonDef = CARD_BY_ID[self.summonZone.cardId];
    if (!summonDef) return null;
    const summonEl = getEffectiveElement(self, self.summonZone, 'summon');
    const delta = elementalModifierValue(selectedHandDef.element, selectedHandDef.level, summonEl);
    if (delta === 0) return null;
    return { delta, summonName: summonDef.name, sourceEl: selectedHandDef.element };
  }, [selectedHandDef, self]);

  const onArenaMouseOver = (e: React.MouseEvent) => {
    const el = (e.target as HTMLElement).closest?.('[data-instance-id], [data-card-id]') as HTMLElement | null;
    const next = el
      ? { instanceId: el.dataset.instanceId || undefined, cardId: el.dataset.cardId || undefined }
      : null;
    setHover((prev) =>
      prev?.instanceId === next?.instanceId && prev?.cardId === next?.cardId ? prev : next
    );
  };

  return (
    <div className="duel-shell" onMouseOver={onArenaMouseOver} onMouseLeave={() => setHover(null)}>
      {(hoverCardDef || attackPreview) && !openPile && (
        <aside className="hover-preview" aria-hidden="true">
          {hoverCardDef && (
            <RitualCard
              card={hoverCardDef}
              scale="gallery"
              instance={hoverFieldMatch?.card}
              attackBreakdown={hoverLiveBreakdown}
              effectiveElement={hoverLiveElement}
              effectiveLevel={
                hoverFieldMatch
                  ? getEffectiveCardLevel(viewState, hoverFieldMatch.ownerId, hoverCardDef)
                  : hoverAttackRef
                    ? getEffectiveCardLevel(viewState, hoverAttackRef.playerId, hoverCardDef)
                    : getEffectiveCardLevel(viewState, selfId, hoverCardDef)
              }
            />
          )}
          {hoverLiveBreakdown && hoverLiveBreakdown.modifiers.length > 0 && (
            <div className="hover-stats-strip">
              <strong>
                Live ATK {hoverLiveBreakdown.finalAttack}
              </strong>{' '}
              (base {hoverLiveBreakdown.baseAttack})
              {hoverLiveBreakdown.modifiers.slice(0, 3).map((m, i) => (
                <div key={i} style={{ color: m.delta >= 0 ? 'var(--herb-green)' : 'var(--wax-crimson)' }}>
                  {m.delta >= 0 ? `+${m.delta}` : m.delta} {m.label}
                </div>
              ))}
            </div>
          )}
          {attackPreview && (
            <div className="attack-preview">
              <strong>
                <Swords size={13} /> Attack {attackPreview.targetName}?
              </strong>
              {attackPreview.kind === 'spirit' && (
                <>
                  <div>
                    Your {attackPreview.atk} ATK vs {attackPreview.targetFort} FORT:{' '}
                    <b className={attackPreview.defenderDies ? 'good' : ''}>
                      {attackPreview.defenderDies ? 'it is destroyed' : 'it survives'}
                    </b>
                  </div>
                  <div>
                    Counter-strike {attackPreview.defenderAtk} ATK:{' '}
                    <b className={attackPreview.attackerDies ? 'bad' : 'good'}>
                      {attackPreview.attackerDies
                        ? `${attackPreview.attackerName} is destroyed`
                        : `${attackPreview.attackerName} survives`}
                    </b>
                  </div>
                  <div>
                    Overflow to them:{' '}
                    <b className={attackPreview.overflowToOpponent > 0 ? 'good' : ''}>
                      {attackPreview.overflowToOpponent > 0 ? `-${attackPreview.overflowToOpponent}` : '0'}
                    </b>
                    {attackPreview.lethalToOpponent && <b className="good"> LETHAL!</b>}
                  </div>
                  <div>
                    Overflow to you:{' '}
                    <b className={attackPreview.overflowToSelf > 0 ? 'bad' : ''}>
                      {attackPreview.overflowToSelf > 0 ? `-${attackPreview.overflowToSelf}` : '0'}
                    </b>
                    {attackPreview.lethalToSelf && <b className="bad"> LETHAL!</b>}
                  </div>
                </>
              )}
              {attackPreview.kind === 'nonspirit' && <div>Your {attackPreview.atk} ATK shatters it.</div>}
              {attackPreview.notes.map((n) => (
                <div key={n} className="marginalia">
                  {n}
                </div>
              ))}
              <div className="marginalia">Estimate: ignores traps and blockers.</div>
            </div>
          )}
        </aside>
      )}
      {/* Top Bar */}
      <header className="parchment-sheet duel-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
          <button className="ink-btn ink-btn-ghost" style={{ padding: '0.3rem 0.65rem' }} onClick={leaveMatch}>
            <LogOut size={15} /> Leave
          </button>
          <strong style={{ fontFamily: 'var(--font-display)', fontSize: '1.15rem' }}>
            {viewState.format === '1v1' ? 'RITUAL DUEL' : `RITUAL DUEL · ${formatLabel(viewState.format)}`}
          </strong>
          <span className="marginalia">
            Turn {viewState.turnNumber} · {mode.startsWith('online') ? `Room ${roomCode}` : mode.toUpperCase()}
          </span>
          {(() => {
            const customRuleTags = summarizeCustomRules(viewState.rules);
            if (customRuleTags.length === 0) return null;
            return (
              <span
                title={`Custom Match Rules: ${customRuleTags.join(', ')}`}
                style={{
                  padding: '2px 7px',
                  borderRadius: 4,
                  border: '1px solid var(--wax-crimson)',
                  background: 'rgba(139, 30, 30, 0.09)',
                  color: 'var(--wax-crimson)',
                  fontFamily: 'var(--font-display)',
                  fontSize: '0.72rem',
                }}
              >
                Rules: {customRuleTags.join(' · ')}
              </span>
            );
          })()}
          {isSpectator && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                padding: '2px 7px',
                borderRadius: 4,
                background: 'var(--wax-crimson)',
                color: '#fff',
                fontFamily: 'var(--font-display)',
                fontSize: '0.72rem',
                letterSpacing: '0.04em',
              }}
            >
              <Eye size={12} /> SPECTATING LIVE
            </span>
          )}
          {spectatorCount > 0 && (
            <span
              className="marginalia"
              title={`${spectatorCount} live spectator${spectatorCount === 1 ? '' : 's'} watching`}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: '0.8rem' }}
            >
              <Eye size={13} /> {spectatorCount}
            </span>
          )}
          {turnDeadlineMs && viewState.phase !== 'GAME_OVER' && (() => {
            const remSec = Math.max(0, Math.ceil((turnDeadlineMs - nowMs) / 1000));
            const mins = Math.floor(remSec / 60);
            const secs = String(remSec % 60).padStart(2, '0');
            const urgent = remSec <= 15;
            return (
              <span
                title="Turn timer: auto-passes when it reaches 0:00"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '2px 7px',
                  borderRadius: 4,
                  border: `1.5px solid ${urgent ? 'var(--wax-crimson)' : 'var(--ink-iron)'}`,
                  background: urgent ? 'rgba(139, 30, 30, 0.14)' : 'rgba(255, 250, 238, 0.85)',
                  color: urgent ? 'var(--wax-crimson)' : 'var(--ink-black)',
                  fontFamily: 'var(--font-display)',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                }}
              >
                <Clock size={12} /> {mins}:{secs}
              </span>
            );
          })()}
        </div>

        {/* Wax-seal Phase Rail */}
        <div className="phase-rail">
          {PHASES.map((p) => (
            <span key={p} className={`phase-stamp ${viewState.phase === p ? 'active' : ''}`}>
              {p}
            </span>
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
          <button
            type="button"
            className="ink-btn mobile-folio-toggle"
            style={{ padding: '0.3rem 0.6rem', fontSize: '0.82rem', position: 'relative' }}
            onClick={() => setMobileFolioOpen((v) => !v)}
            title="Open Chronicle, Chat, Elements & Table Override"
          >
            <ScrollText size={15} /> Log &amp; Chat
            {unreadChatCount > 0 && (
              <span
                style={{
                  marginLeft: 4,
                  padding: '0 5px',
                  borderRadius: 999,
                  background: 'var(--wax-crimson)',
                  color: '#fff',
                  fontSize: '0.7rem',
                  fontWeight: 700,
                }}
              >
                {unreadChatCount}
              </span>
            )}
          </button>
          <button
            className="ink-btn ink-btn-ghost"
            style={{ padding: '0.3rem 0.55rem' }}
            title="Settings & Card Style"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={15} />
          </button>
          {(mode === 'hotseat' || mode === 'solo') && (
            is2v2 || isFfa ? (
              <div className="seat-switcher-bar" title="Switch active viewer seat">
                {viewState.turnOrder.map((pid) => {
                  const p = viewState.players[pid];
                  const isViewer = pid === selfId;
                  const isAct = pid === activePlayerId;
                  return (
                    <button
                      key={pid}
                      className={`ink-btn ${isViewer ? 'ink-btn-primary' : 'ink-btn-ghost'}`}
                      style={{
                        padding: '0.25rem 0.5rem',
                        fontSize: '0.76rem',
                        borderColor: isAct ? 'var(--wax-crimson)' : undefined,
                      }}
                      onClick={() => {
                        clearSelection();
                        switchHotseatSeat(pid);
                      }}
                    >
                      {isAct ? '★ ' : ''}
                      {p.name}
                    </button>
                  );
                })}
              </div>
            ) : (
              <button
                className="ink-btn"
                style={{ padding: '0.32rem 0.7rem', fontSize: '0.84rem' }}
                onClick={() => {
                  clearSelection();
                  switchHotseatSeat(oppId);
                }}
                title="Switch perspective to the other duelist"
              >
                <RefreshCw size={14} /> View as {opp.name}
              </button>
            )
          )}

          {canAdvance && (
            <button
              className="ink-btn ink-btn-crimson"
              style={{ padding: '0.36rem 0.85rem', fontSize: '0.88rem' }}
              onClick={() => {
                clearSelection();
                setDissipationSelection([]);
                dispatchGameAction({ type: 'ADVANCE_PHASE' });
              }}
            >
              {advanceLabel()} <ArrowRight size={15} />
            </button>
          )}

          {!isSpectator && viewState.phase !== 'GAME_OVER' &&
            (confirmConcede ? (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <span className="marginalia" style={{ color: 'var(--wax-crimson)', fontWeight: 700 }}>
                  Concede?
                </span>
                <button
                  className="ink-btn ink-btn-crimson"
                  style={{ padding: '0.3rem 0.55rem', fontSize: '0.82rem' }}
                  onClick={() => {
                    setConfirmConcede(false);
                    dispatchGameAction({ type: 'FORFEIT' });
                  }}
                >
                  Yes, concede
                </button>
                <button
                  className="ink-btn ink-btn-ghost"
                  style={{ padding: '0.3rem 0.55rem', fontSize: '0.82rem' }}
                  onClick={() => setConfirmConcede(false)}
                >
                  Keep playing
                </button>
              </span>
            ) : (
              <button
                className="ink-btn ink-btn-ghost"
                style={{ padding: '0.3rem 0.55rem' }}
                title="Concede Duel"
                onClick={() => setConfirmConcede(true)}
              >
                <Flag size={14} />
              </button>
            ))}
        </div>
      </header>

      {/* Main Grid: Playmat + Side Folio */}
      <div className="duel-main-grid">
        <main
          className={`parchment-sheet playmat-arena${
            arenaJuice === 'shake' ? ' hit-shake' : arenaJuice === 'lunge' ? ' attack-lunge' : ''
          }`}
        >
          {trapFlashText && <div className="trap-flash-banner">{trapFlashText}</div>}
          {replayFrames && (
            <div
              style={{
                padding: '0.55rem 0.85rem',
                background: 'linear-gradient(135deg, #fbf4df 0%, #f1e3c0 100%)',
                border: '2px solid var(--ink-black)',
                borderRadius: 5,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '0.6rem',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.86rem', color: 'var(--wax-crimson)' }}>
                  REPLAY: {replayTitle}
                </strong>
                <span className="marginalia" style={{ fontSize: '0.8rem' }}>
                  Step {replayIndex + 1} / {replayFrames.length} · Turn {viewState.turnNumber} ({viewState.phase})
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="ink-btn ink-btn-ghost"
                  style={{ padding: '0.25rem 0.5rem', fontSize: '0.78rem' }}
                  disabled={replayIndex <= 0}
                  onClick={() => {
                    setReplayPlaying(false);
                    setReplayIndex(replayIndex - 1);
                  }}
                >
                  <ChevronLeft size={14} /> Prev
                </button>
                <button
                  type="button"
                  className="ink-btn ink-btn-primary"
                  style={{ padding: '0.25rem 0.6rem', fontSize: '0.78rem' }}
                  onClick={() => {
                    if (replayIndex >= replayFrames.length - 1) setReplayIndex(0);
                    setReplayPlaying((p) => !p);
                  }}
                >
                  {replayPlaying ? <Pause size={13} /> : <Play size={13} />} {replayPlaying ? 'Pause' : 'Play'}
                </button>
                <button
                  type="button"
                  className="ink-btn ink-btn-ghost"
                  style={{ padding: '0.25rem 0.5rem', fontSize: '0.78rem' }}
                  disabled={replayIndex >= replayFrames.length - 1}
                  onClick={() => {
                    setReplayPlaying(false);
                    setReplayIndex(replayIndex + 1);
                  }}
                >
                  Next <ChevronRight size={14} />
                </button>
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, replayFrames.length - 1)}
                  value={replayIndex}
                  onChange={(e) => {
                    setReplayPlaying(false);
                    setReplayIndex(Number(e.target.value));
                  }}
                  style={{ width: 120 }}
                  aria-label="Replay timeline"
                />
                <button
                  type="button"
                  className="ink-btn"
                  style={{ padding: '0.25rem 0.55rem', fontSize: '0.78rem' }}
                  onClick={() => {
                    setReplayPlaying(false);
                    closeReplay();
                  }}
                >
                  <X size={13} /> Exit Replay
                </button>
              </div>
            </div>
          )}
          {tutorialActive && (
            <TutorialCoachBanner
              viewState={viewState}
              selfId={selfId}
              stepIndex={tutorialStepIndex}
              onAdvanceStep={advanceTutorialStep}
              onDismiss={dismissTutorial}
            />
          )}
          {/* Waiting on Opponent Effect Resolution Banner */}
          {viewState.pendingEffect && viewState.pendingEffect.playerId !== selfId && (
            <div className="context-action-bar" style={{ background: '#f5efe0' }}>
              <span>
                <strong>⚡ Effect Triggered:</strong> {viewState.players[viewState.pendingEffect.playerId]?.name} is resolving{' '}
                <strong>{viewState.pendingEffect.sourceCardName}</strong>...
              </span>
              {(mode === 'hotseat' || mode === 'solo') && (
                <button
                  className="ink-btn ink-btn-primary"
                  onClick={() => switchHotseatSeat(viewState.pendingEffect!.playerId)}
                >
                  Switch to {viewState.players[viewState.pendingEffect.playerId]?.name} to Choose
                </button>
              )}
            </div>
          )}

          {/* Blocker Decision Banner */}
          {awaitingMyBlock && (
            <div className="context-action-bar" style={{ background: '#fceee8', flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Shield size={18} color="var(--wax-crimson)" />
                  <strong>Opponent is attacking! Respond with a Blocker or Trap?</strong>
                </div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {myBlockers.map((b) => (
                    <button
                      key={b.instanceId}
                      className="ink-btn ink-btn-crimson"
                      onClick={() => {
                        setSinisterTrapId(null);
                        dispatchGameAction({
                          type: 'BLOCK_DECISION',
                          acceptBlock: true,
                          blockerInstanceId: b.instanceId,
                        });
                      }}
                    >
                      Block with {CARD_BY_ID[b.cardId]?.name}
                    </button>
                  ))}
                  {myAttackTraps.map((t) => (
                    <button
                      key={t.card.instanceId}
                      className="ink-btn ink-btn-primary"
                      onClick={() =>
                        setSinisterTrapId(sinisterTrapId === t.card.instanceId ? null : t.card.instanceId)
                      }
                    >
                      🪤 Activate Sinister Table-Turn (R{t.slotIndex + 1})
                    </button>
                  ))}
                  <button
                    className="ink-btn"
                    onClick={() => {
                      setSinisterTrapId(null);
                      dispatchGameAction({ type: 'BLOCK_DECISION', acceptBlock: false });
                    }}
                  >
                    Decline
                  </button>
                </div>
              </div>

              {sinisterTrapId && (
                <div style={{ borderTop: '1px dashed var(--wax-crimson)', paddingTop: 6, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <span className="marginalia" style={{ color: 'var(--wax-crimson)', fontWeight: 700 }}>
                    Choose new attack target:
                  </span>
                  {self.summonZone && !isHiddenCard(self.summonZone) && (
                    <button
                      className="ink-btn"
                      style={{ fontSize: '0.8rem', padding: '3px 8px' }}
                      onClick={() => {
                        dispatchGameAction({
                          type: 'BLOCK_DECISION',
                          acceptBlock: false,
                          sinisterTrapInstanceId: sinisterTrapId,
                          redirectTarget: {
                            playerId: selfId,
                            zone: 'summon',
                            instanceId: self.summonZone!.instanceId,
                          },
                        });
                        setSinisterTrapId(null);
                      }}
                    >
                      Your Summon ({CARD_BY_ID[self.summonZone.cardId]?.name})
                    </button>
                  )}
                  {self.ritualZones.map((slot, idx) =>
                    slot && slot.instanceId !== sinisterTrapId ? (
                      <button
                        key={slot.instanceId}
                        className="ink-btn"
                        style={{ fontSize: '0.8rem', padding: '3px 8px' }}
                        onClick={() => {
                          dispatchGameAction({
                            type: 'BLOCK_DECISION',
                            acceptBlock: false,
                            sinisterTrapInstanceId: sinisterTrapId,
                            redirectTarget: {
                              playerId: selfId,
                              zone: 'ritual',
                              slotIndex: idx,
                              instanceId: slot.instanceId,
                            },
                          });
                          setSinisterTrapId(null);
                        }}
                      >
                        Your R{idx + 1} ({!isHiddenCard(slot) ? CARD_BY_ID[slot.cardId]?.name : 'Set Card'})
                      </button>
                    ) : null
                  )}
                  {opp.ritualZones.map((slot, idx) =>
                    slot ? (
                      <button
                        key={slot.instanceId}
                        className="ink-btn"
                        style={{ fontSize: '0.8rem', padding: '3px 8px' }}
                        onClick={() => {
                          dispatchGameAction({
                            type: 'BLOCK_DECISION',
                            acceptBlock: false,
                            sinisterTrapInstanceId: sinisterTrapId,
                            redirectTarget: {
                              playerId: oppId,
                              zone: 'ritual',
                              slotIndex: idx,
                              instanceId: slot.instanceId,
                            },
                          });
                          setSinisterTrapId(null);
                        }}
                      >
                        {opp.name} R{idx + 1} ({!isHiddenCard(slot) ? CARD_BY_ID[slot.cardId]?.name : 'Set Card'})
                      </button>
                    ) : null
                  )}
                  {opp2?.ritualZones.map((slot, idx) =>
                    slot ? (
                      <button
                        key={slot.instanceId}
                        className="ink-btn"
                        style={{ fontSize: '0.8rem', padding: '3px 8px' }}
                        onClick={() => {
                          dispatchGameAction({
                            type: 'BLOCK_DECISION',
                            acceptBlock: false,
                            sinisterTrapInstanceId: sinisterTrapId,
                            redirectTarget: {
                              playerId: opp2.id,
                              zone: 'ritual',
                              slotIndex: idx,
                              instanceId: slot.instanceId,
                            },
                          });
                          setSinisterTrapId(null);
                        }}
                      >
                        {opp2.name} R{idx + 1} ({!isHiddenCard(slot) ? CARD_BY_ID[slot.cardId]?.name : 'Set Card'})
                      </button>
                    ) : null
                  )}
                  {ally?.ritualZones.map((slot, idx) =>
                    slot && slot.instanceId !== sinisterTrapId ? (
                      <button
                        key={slot.instanceId}
                        className="ink-btn"
                        style={{ fontSize: '0.8rem', padding: '3px 8px' }}
                        onClick={() => {
                          dispatchGameAction({
                            type: 'BLOCK_DECISION',
                            acceptBlock: false,
                            sinisterTrapInstanceId: sinisterTrapId,
                            redirectTarget: {
                              playerId: ally.id,
                              zone: 'ritual',
                              slotIndex: idx,
                              instanceId: slot.instanceId,
                            },
                          });
                          setSinisterTrapId(null);
                        }}
                      >
                        {ally.name} R{idx + 1} ({!isHiddenCard(slot) ? CARD_BY_ID[slot.cardId]?.name : 'Set Card'})
                      </button>
                    ) : null
                  )}
                </div>
              )}
            </div>
          )}

          {/* Free-For-All Rival Switcher Strip (1v1v1 & 1v1v1v1) */}
          {isFfa && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                flexWrap: 'wrap',
                padding: '0.45rem 0.65rem',
                background: 'rgba(255, 250, 238, 0.78)',
                border: '1.5px solid var(--ink-iron)',
                borderRadius: 4,
              }}
            >
              <span style={{ fontFamily: 'var(--font-display)', fontSize: '0.76rem', color: 'var(--ink-sepia)' }}>
                RIVALS (CLICK TO VIEW/ATTACK):
              </span>
              {allOtherIds.map((rid) => {
                const rp = viewState.players[rid];
                if (!rp) return null;
                const isFocused = rid === oppId;
                const isTurnNow = rid === activePlayerId;
                const rLv = getRitualLevel(rp, viewState);
                return (
                  <button
                    key={rid}
                    type="button"
                    className={`ink-btn ${isFocused ? 'ink-btn-primary' : 'ink-btn-ghost'}`}
                    style={{
                      fontSize: '0.78rem',
                      padding: '0.25rem 0.6rem',
                      opacity: rp.eliminated ? 0.52 : 1,
                      borderColor: isTurnNow ? 'var(--wax-crimson)' : undefined,
                      textDecoration: rp.eliminated ? 'line-through' : 'none',
                    }}
                    onClick={() => setFocusedFfaOppId(rid)}
                  >
                    {isTurnNow ? '★ ' : ''}
                    {rp.name} · {rp.eliminated ? '💀 OUT' : `${rp.fortitude} HP · R${rLv}`}
                  </button>
                );
              })}
            </div>
          )}

          {/* Opponent's Board: 2v2 Shared Hexagram OR 1v1/FFA Pentagram/Compact Strip */}
          {is2v2 && opp2 ? (
            <HexagramField
              viewState={viewState}
              teamId={oppTeamId}
              leftPlayer={opp}
              rightPlayer={opp2}
              isOpponentSide={true}
              activePlayerId={activePlayerId}
              legalAttackTargets={legalAttackTargets}
              dissipationSelection={dissipationSelection}
              onClickOpponentTarget={handleClickOpponentTarget}
              onOpenPile={(ownerId, pile) => setOpenPile({ ownerId, pile })}
              onInspect={setInspectedCardId}
            />
          ) : (
          <section className="opponent-board-strip">
            <div className="player-hud-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                <strong style={{ fontFamily: 'var(--font-display)', fontSize: '1.08rem' }}>
                  {opp.name} {activePlayerId === oppId ? '★ ACTIVE' : ''}
                </strong>
                {mode === 'cpu' && cpuThinking && (
                  <span
                    className="marginalia"
                    style={{
                      padding: '1px 8px',
                      border: '1px dashed var(--wax-crimson)',
                      borderRadius: 3,
                      background: 'rgba(255, 250, 238, 0.85)',
                      color: 'var(--wax-crimson)',
                      fontSize: '0.92rem',
                    }}
                  >
                    pondering the pentagram...
                  </span>
                )}
                <span className="fortitude-badge">♥ {opp.fortitude} Fortitude</span>
                <span className="ritual-lv-badge">Ritual Lv. {oppRitualLevel}</span>
                <span className="marginalia">
                  Hand: {opp.hand.length} · Deck: {opp.deckCount}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  className="ink-btn ink-btn-ghost"
                  style={{ padding: '2px 8px', fontSize: '0.8rem' }}
                  onClick={() => setOppPentagramMode((v) => !v)}
                >
                  {oppPentagramMode ? 'Compact Row' : 'Pentagram View'}
                </button>
                <button
                  className="ink-btn ink-btn-ghost"
                  style={{ padding: '2px 8px', fontSize: '0.8rem' }}
                  onClick={() => setOpenPile({ ownerId: oppId, pile: 'cemetery' })}
                >
                  Cemetery ({opp.cemetery.length})
                </button>
                <button
                  className="ink-btn ink-btn-ghost"
                  style={{ padding: '2px 8px', fontSize: '0.8rem' }}
                  onClick={() => setOpenPile({ ownerId: oppId, pile: 'abyss' })}
                >
                  Abyss ({opp.abyss.length})
                </button>
              </div>
            </div>

            {/* Opponent Zones: Mirrored Pentagram or Compact Strip */}
            {oppPentagramMode ? (
              <div className="pentagram-stage opp-pentagram">
                <svg className="pentagram-svg-bg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                  <circle cx="50" cy="50" r="43" fill="rgba(160,113,36,0.03)" stroke="rgba(43,35,27,0.42)" strokeWidth="0.6" />
                  <polygon
                    points="50,15 73,83 15,39 85,39 27,83"
                    fill="rgba(143,35,27,0.035)"
                    stroke="rgba(43,35,27,0.58)"
                    strokeWidth="0.85"
                    strokeLinejoin="round"
                  />
                  <polygon
                    points="50,15 85,39 73,83 27,83 15,39"
                    fill="none"
                    stroke="rgba(43,35,27,0.24)"
                    strokeWidth="0.45"
                  />
                </svg>

                {/* Opponent Land in upper-right corner */}
                {opp.landZone && !isHiddenCard(opp.landZone) && (
                <div className="pentagram-node" data-instance-id={opp.landZone.instanceId} style={{ left: '94%', top: '18%' }}>
                    <RitualCard
                      card={CARD_BY_ID[opp.landZone.cardId]}
                      scale="board"
                      instance={opp.landZone}
                      targetable={legalAttackTargets.some((t) => t.instanceId === opp.landZone?.instanceId)}
                      onClick={() =>
                        handleClickOpponentTarget({
                          playerId: oppId,
                          zone: 'land',
                          instanceId: opp.landZone!.instanceId,
                        })
                      }
                      onInspect={setInspectedCardId}
                    />
                  </div>
                )}

                {/* Opponent Center Summon Zone */}
                <div className="pentagram-node" style={{ left: '50%', top: '50%', zIndex: 5 }}>
                  <div className="zone-slot-box summon-slot" data-instance-id={opp.summonZone?.instanceId}>
                    {opp.summonZone && !isHiddenCard(opp.summonZone) ? (
                      <RitualCard
                        card={CARD_BY_ID[opp.summonZone.cardId]}
                        scale="board"
                        instance={opp.summonZone}
                        attackBreakdown={computeSpiritAttackBreakdown(viewState, oppId, opp.summonZone, 'summon')}
                        effectiveElement={getEffectiveElement(opp, opp.summonZone, 'summon')}
                        targetable={legalAttackTargets.some((t) => t.instanceId === opp.summonZone?.instanceId)}
                        onClick={() =>
                          handleClickOpponentTarget({
                            playerId: oppId,
                            zone: 'summon',
                            instanceId: opp.summonZone!.instanceId,
                          })
                        }
                        onInspect={setInspectedCardId}
                      />
                    ) : (
                      <span className="zone-slot-label">OPP SUMMON</span>
                    )}
                  </div>
                </div>

                {/* Opponent 5 Pentagram Ritual Zones (flipped opposite to local player) */}
                {[
                  { x: 50, y: 15, label: 'R1' },
                  { x: 85, y: 39, label: 'R2' },
                  { x: 73, y: 83, label: 'R3' },
                  { x: 27, y: 83, label: 'R4' },
                  { x: 15, y: 39, label: 'R5' },
                ].map((pt, idx) => {
                  const slot = opp.ritualZones[idx];
                  const isTarget = slot ? legalAttackTargets.some((t) => t.instanceId === slot.instanceId) : false;
                  const isDissPicked = slot ? dissipationSelection.some((d) => d.instanceId === slot.instanceId) : false;
                  const ref: CombatTargetRef | null = slot
                    ? { playerId: oppId, zone: 'ritual', slotIndex: idx, instanceId: slot.instanceId }
                    : null;
                  return (
                    <div key={pt.label} className="pentagram-node" style={{ left: `${pt.x}%`, top: `${pt.y}%` }}>
                      <div className="zone-slot-box" data-instance-id={slot?.instanceId}>
                        {slot === null ? (
                          <span className="zone-slot-label">{pt.label}</span>
                        ) : !isHiddenCard(slot) ? (
                          <RitualCard
                            card={CARD_BY_ID[slot.cardId]}
                            scale="board"
                            instance={slot}
                            attackBreakdown={
                              slot.faceUp && CARD_BY_ID[slot.cardId]?.type === 'spirit'
                                ? computeSpiritAttackBreakdown(viewState, oppId, slot, 'ritual')
                                : undefined
                            }
                            scried={!slot.faceUp}
                            selected={isDissPicked}
                            targetable={isTarget}
                            onClick={() => ref && handleClickOpponentTarget(ref)}
                            onInspect={setInspectedCardId}
                          />
                        ) : (
                          <CardBack
                            scale="board"
                            label="SET"
                            counters={slot.counters}
                            selected={isDissPicked}
                            targetable={isTarget}
                            onClick={() => ref && handleClickOpponentTarget(ref)}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
            <div className="opp-zones-row">
              {/* Opponent Land */}
              {opp.landZone && !isHiddenCard(opp.landZone) && (
                <div data-instance-id={opp.landZone.instanceId} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                  <span style={{ fontSize: '0.68rem', fontFamily: 'var(--font-display)' }}>LAND</span>
                  <RitualCard
                    card={CARD_BY_ID[opp.landZone.cardId]}
                    scale="board"
                    instance={opp.landZone}
                    targetable={legalAttackTargets.some((t) => t.instanceId === opp.landZone?.instanceId)}
                    onClick={() =>
                      handleClickOpponentTarget({
                        playerId: oppId,
                        zone: 'land',
                        instanceId: opp.landZone!.instanceId,
                      })
                    }
                    onInspect={setInspectedCardId}
                  />
                </div>
              )}

              {/* Opponent Summon Zone */}
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                <span style={{ fontSize: '0.68rem', fontFamily: 'var(--font-display)', color: 'var(--wax-crimson)' }}>
                  SUMMON ZONE
                </span>
                <div className="zone-slot-box summon-slot" data-instance-id={opp.summonZone?.instanceId}>
                  {opp.summonZone && !isHiddenCard(opp.summonZone) ? (
                    <RitualCard
                      card={CARD_BY_ID[opp.summonZone.cardId]}
                      scale="board"
                      instance={opp.summonZone}
                      attackBreakdown={computeSpiritAttackBreakdown(viewState, oppId, opp.summonZone, 'summon')}
                      effectiveElement={getEffectiveElement(opp, opp.summonZone, 'summon')}
                      targetable={legalAttackTargets.some((t) => t.instanceId === opp.summonZone?.instanceId)}
                      onClick={() =>
                        handleClickOpponentTarget({
                          playerId: oppId,
                          zone: 'summon',
                          instanceId: opp.summonZone!.instanceId,
                        })
                      }
                      onInspect={setInspectedCardId}
                    />
                  ) : (
                    <span className="zone-slot-label">Empty</span>
                  )}
                </div>
              </div>

              {/* Opponent 5 Ritual Zones */}
              {opp.ritualZones.map((slot, idx) => {
                const isTarget = slot ? legalAttackTargets.some((t) => t.instanceId === slot.instanceId) : false;
                const isDissPicked = slot ? dissipationSelection.some((d) => d.instanceId === slot.instanceId) : false;
                const ref: CombatTargetRef | null = slot
                  ? { playerId: oppId, zone: 'ritual', slotIndex: idx, instanceId: slot.instanceId }
                  : null;
                return (
                  <div key={idx} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                    <span style={{ fontSize: '0.68rem', fontFamily: 'var(--font-display)', color: 'var(--ink-faded)' }}>
                      R{idx + 1}
                    </span>
                    <div className="zone-slot-box" data-instance-id={slot?.instanceId}>
                      {slot === null ? (
                        <span className="zone-slot-label">-</span>
                      ) : !isHiddenCard(slot) ? (
                        <RitualCard
                          card={CARD_BY_ID[slot.cardId]}
                          scale="board"
                          instance={slot}
                          attackBreakdown={
                            slot.faceUp && CARD_BY_ID[slot.cardId]?.type === 'spirit'
                              ? computeSpiritAttackBreakdown(viewState, oppId, slot, 'ritual')
                              : undefined
                          }
                          scried={!slot.faceUp}
                          selected={isDissPicked}
                          targetable={isTarget}
                          onClick={() => ref && handleClickOpponentTarget(ref)}
                          onInspect={setInspectedCardId}
                        />
                      ) : (
                        <CardBack
                          scale="board"
                          label="SET"
                          counters={slot.counters}
                          selected={isDissPicked}
                          targetable={isTarget}
                          onClick={() => ref && handleClickOpponentTarget(ref)}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            )}
          </section>
          )}

          {/* Combat Prompt Bar + Duel Links Active Keyword Walkthrough */}
          {isMyTurn && viewState.phase === 'COMBAT' && (
            <div className="context-action-bar" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Swords size={18} color="var(--wax-crimson)" />
                  <span>
                    {legalAttackTargets.length > 0
                      ? dissipationMax > 1
                        ? `Dissipation ${dissipationMax}: Click up to ${dissipationMax} opponent Ritual Zone targets (or 1 Summon target) to strike simultaneously!`
                        : 'Combat Phase: Click a pulsing opponent card to attack with your Summoned Spirit.'
                      : 'No available attacks (either Summon Zone is empty, Fatigued, already attacked, or opponent has no cards on field).'}
                  </span>
                </div>
                {dissipationSelection.length > 0 && (
                  <button
                    className="ink-btn ink-btn-crimson"
                    onClick={() => {
                      dispatchGameAction({ type: 'DECLARE_ATTACK', targets: dissipationSelection });
                      setDissipationSelection([]);
                    }}
                  >
                    Strike {dissipationSelection.length} Target(s)
                  </button>
                )}
                {legalAttackTargets
                  .filter((t) => t.zone === 'player')
                  .map((directRef) => {
                    const targetPlayer = viewState.players[directRef.playerId];
                    return (
                      <button
                        key={directRef.instanceId}
                        className="ink-btn ink-btn-crimson"
                        onClick={() => {
                          setDissipationSelection([]);
                          dispatchGameAction({ type: 'DECLARE_ATTACK', targets: [directRef] });
                        }}
                      >
                        <Swords size={15} /> Direct Attack {targetPlayer?.name ?? 'Opponent'}!
                      </button>
                    );
                  })}
              </div>

              {selfSummonDef && selfSummonDef.keywords.length > 0 && (
                <div
                  style={{
                    borderTop: '1px dotted var(--ink-hairline)',
                    paddingTop: 5,
                    fontSize: '0.84rem',
                    color: 'var(--ink-sepia)',
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '0.45rem 1rem',
                  }}
                >
                  {selfSummonDef.keywords.map((kw, i) => (
                    <span key={`${kw.id}-${i}`}>
                      <strong>
                        {kw.id}
                        {kw.value !== undefined ? ` ${kw.value}` : ''}:
                      </strong>{' '}
                      {KEYWORD_GLOSSARY[kw.id]?.summary}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Own Player HUD & Turn Budgets */}
          <div className="budget-strip">
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
              <strong style={{ fontFamily: 'var(--font-display)', fontSize: '1.08rem' }}>
                {self.name} {isMyTurn ? '★ YOUR TURN' : `(${viewState.players[activePlayerId]?.name ?? 'Waiting'}'s turn)`}
              </strong>
              {mode === 'cpu' && cpuThinking && (
                <span
                  className="marginalia"
                  style={{
                    padding: '1px 8px',
                    border: '1px dashed var(--wax-crimson)',
                    borderRadius: 3,
                    background: 'rgba(255, 250, 238, 0.85)',
                    color: 'var(--wax-crimson)',
                    fontSize: '0.88rem',
                  }}
                >
                  {viewState.players[activePlayerId]?.name ?? 'CPU'} is pondering...
                </span>
              )}
              <span className="fortitude-badge">♥ {self.fortitude} Fortitude</span>
              <span className="ritual-lv-badge">
                Ritual Lv. {selfRitualLevel} / {is2v2 ? 6 : 5}
              </span>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', flexWrap: 'wrap' }}>
              <span className={`budget-pill ${self.turnBudgets.setUsed ? 'used' : ''}`}>Set (1/t)</span>
              <span className={`budget-pill ${self.turnBudgets.summonUsed ? 'used' : ''}`}>Summon (1/t)</span>
              <span className={`budget-pill ${self.turnBudgets.shiftUsed ? 'used' : ''}`}>Shift (1/t)</span>
              <span className={`budget-pill ${self.turnBudgets.landUsed ? 'used' : ''}`}>Land (1/t)</span>
            </div>
          </div>

          {/* Own Team Board: 2v2 Shared Hexagram OR 1v1 Pentagram */}
          {is2v2 && ally ? (
            <HexagramField
              viewState={viewState}
              teamId={selfTeamId}
              leftPlayer={self}
              rightPlayer={ally}
              isOpponentSide={false}
              activePlayerId={activePlayerId}
              selectedRitualTarget={
                selectedRitualSlot !== null && selectedRitualOwnerId
                  ? { ownerId: selectedRitualOwnerId, slotIndex: selectedRitualSlot }
                  : null
              }
              selectedSummonOwnerId={selectedSummon ? selectedSummonOwnerId : null}
              canDropToLeftRitual={
                Boolean((selectedHandId && handOptions?.set.ok) || (pendingHandIntent && selectedHandId)) ||
                (selectedSummon && selectedSummonOwnerId === selfId && isMyTurn && viewState.phase === 'LAY' && !self.turnBudgets.shiftUsed)
              }
              canDropToLeftSummon={
                Boolean(selectedHandId && handOptions?.summon.ok && self.summonZone === null) ||
                Boolean(
                  selectedRitualSlot !== null &&
                    selectedRitualOwnerId === selfId &&
                    isMyTurn &&
                    viewState.phase === 'LAY' &&
                    !self.turnBudgets.shiftUsed
                )
              }
              canDropToLand={Boolean(selectedHandId && handOptions?.land.ok)}
              canDrawFromDeck={canDrawFromDeck}
              onClickOwnRitualSlot={(ownerId, slotIdx) => handleClickOwnRitualSlot(slotIdx, ownerId)}
              onClickOwnSummonSlot={(ownerId) => handleClickOwnSummon(ownerId)}
              onClickLandSlot={handleClickOwnLand}
              onDrawFromDeck={() => {
                clearSelection();
                dispatchGameAction({ type: 'ADVANCE_PHASE' });
              }}
              onOpenPile={(ownerId, pile) => setOpenPile({ ownerId, pile })}
              onInspect={setInspectedCardId}
            />
          ) : (
            <PentagramField
              viewState={viewState}
              player={self}
              playerId={selfId}
              selectedRitualSlot={selectedRitualSlot}
              selectedSummon={selectedSummon}
              canDropToRitual={Boolean((selectedHandId && handOptions?.set.ok) || (pendingHandIntent && selectedHandId)) || (selectedSummon && isMyTurn && viewState.phase === 'LAY' && !self.turnBudgets.shiftUsed)}
              canDropToSummon={
                Boolean(selectedHandId && handOptions?.summon.ok && self.summonZone === null) ||
                Boolean(
                  selectedRitualSlot !== null &&
                    isMyTurn &&
                    viewState.phase === 'LAY' &&
                    !self.turnBudgets.shiftUsed
                )
              }
              canDropToLand={Boolean(selectedHandId && handOptions?.land.ok)}
              canDrawFromDeck={canDrawFromDeck}
              onClickRitualSlot={(slotIdx) => handleClickOwnRitualSlot(slotIdx, selfId)}
              onClickSummonSlot={() => handleClickOwnSummon(selfId)}
              onClickLandSlot={handleClickOwnLand}
              onDrawFromDeck={() => {
                clearSelection();
                dispatchGameAction({ type: 'ADVANCE_PHASE' });
              }}
              onOpenPile={(pile) => setOpenPile({ ownerId: selfId, pile })}
              onInspect={setInspectedCardId}
            />
          )}

          {/* Tap-to-play chooser: shown when both Set and Play Face-Up are possible for the tapped zone */}
          {slotChoice !== null && selectedHandDef && selectedHandId && handOptions && (
            <div className="context-action-bar" style={{ background: '#eef6ea' }}>
              <span>
                <strong>Ritual Zone {slotChoice + 1}:</strong> how do you want to place{' '}
                <strong>{selectedHandDef.name}</strong>?
              </span>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  className="ink-btn ink-btn-primary"
                  onClick={() => {
                    dispatchGameAction({ type: 'PLAY_TO_RITUAL', handInstanceId: selectedHandId, slotIndex: slotChoice });
                    clearSelection();
                  }}
                >
                  Play Face-Up
                </button>
                <button
                  className="ink-btn"
                  onClick={() => {
                    dispatchGameAction({ type: 'SET_IN_RITUAL', handInstanceId: selectedHandId, slotIndex: slotChoice });
                    clearSelection();
                  }}
                >
                  Set Face-Down
                </button>
                <button className="ink-btn ink-btn-ghost" onClick={() => setSlotChoice(null)}>
                  <X size={14} />
                </button>
              </div>
            </div>
          )}

          {/* Contextual Action Bar for Selected Hand or Field Card */}
          {(selectedHandDef || selectedRitualDef || activeFieldCardForAbility) && (
            <div className="context-action-bar">
              {selectedHandDef && selectedHandId && (
                <>
                  <div>
                    <strong style={{ fontFamily: 'var(--font-display)' }}>{selectedHandDef.name}</strong>{' '}
                    <span className="marginalia">
                      (Lv.{getEffectiveCardLevel(viewState, selfId, selectedHandDef)} · Ritual Lv.{selfRitualLevel})
                    </span>
                    {pendingHandIntent && (
                      <span style={{ marginLeft: 8, color: 'var(--herb-green)', fontWeight: 700 }}>
                        → Click any glowing Ritual Zone slot on the pentagram!
                      </span>
                    )}
                    {selectedHandWuXingDelta && (
                      <div
                        className="marginalia"
                        style={{
                          marginTop: 2,
                          fontWeight: 700,
                          color: selectedHandWuXingDelta.delta > 0 ? 'var(--herb-green)' : 'var(--wax-crimson)',
                        }}
                      >
                        Wu Xing Preview ({ELEMENT_META[selectedHandWuXingDelta.sourceEl].label} Lv.{selectedHandDef.level}):{' '}
                        {selectedHandWuXingDelta.delta > 0
                          ? `+${selectedHandWuXingDelta.delta} ATK`
                          : `${selectedHandWuXingDelta.delta} ATK`}{' '}
                        to {selectedHandWuXingDelta.summonName} if played face-up
                      </div>
                    )}
                    {isMyTurn && viewState.phase === 'LAY' && !pendingHandIntent && handOptions && handOptions.reasons.length > 0 && (
                      <div className="marginalia" style={{ color: 'var(--wax-crimson)', marginTop: 2 }}>
                        {handOptions.reasons.join(' · ')}
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {isMyTurn && viewState.phase === 'LAY' && !self.turnBudgets.setUsed && (
                      <>
                        <button
                          className="ink-btn ink-btn-primary"
                          onClick={() => setPendingHandIntent('set')}
                        >
                          Set Face-Down
                        </button>
                        {selectedHandDef.type !== 'trap' && !cardHasLore(selectedHandDef, 'Land') && (
                          <button
                            className="ink-btn"
                            onClick={() => setPendingHandIntent('play-ritual')}
                          >
                            Play Face-Up (Ritual)
                          </button>
                        )}
                      </>
                    )}
                    {isMyTurn &&
                      viewState.phase === 'LAY' &&
                      selectedHandDef.type === 'spirit' &&
                      !self.turnBudgets.summonUsed &&
                      self.summonZone === null && (
                        <button
                          className="ink-btn ink-btn-crimson"
                          onClick={() => {
                            dispatchGameAction({ type: 'SUMMON_FROM_HAND', handInstanceId: selectedHandId });
                            clearSelection();
                          }}
                        >
                          Summon to Center
                        </button>
                      )}
                    {isMyTurn &&
                      viewState.phase === 'LAY' &&
                      cardHasLore(selectedHandDef, 'Land') &&
                      !self.turnBudgets.landUsed && (
                        <button
                          className="ink-btn ink-btn-primary"
                          onClick={() => {
                            dispatchGameAction({ type: 'PLAY_LAND', handInstanceId: selectedHandId });
                            clearSelection();
                          }}
                        >
                          Activate Land
                        </button>
                      )}
                    <button className="ink-btn" onClick={() => setInspectedCardId(selectedHandDef.id)}>
                      <Eye size={14} /> Inspect
                    </button>
                    <button className="ink-btn ink-btn-ghost" onClick={clearSelection}>
                      <X size={14} />
                    </button>
                  </div>
                </>
              )}

              {!selectedHandDef && selectedRitualSlot !== null && selectedRitualCard && !isHiddenCard(selectedRitualCard) && selectedRitualDef && (
                <>
                  <div>
                    <strong style={{ fontFamily: 'var(--font-display)' }}>
                      {resolvedRitualOwnerId !== selfId ? `${resolvedRitualOwner.name}'s ` : ''}
                      Ritual Zone {selectedRitualSlot + 1}: {selectedRitualDef.name}
                    </strong>{' '}
                    <span className="marginalia">
                      ({selectedRitualCard.faceUp ? 'Face-Up' : 'Set Face-Down'})
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {isMyTurn && viewState.phase === 'LAY' && !selectedRitualCard.faceUp && (
                      <button
                        className="ink-btn ink-btn-primary"
                        onClick={() => {
                          dispatchGameAction({
                            type: 'ACTIVATE_RITUAL_CARD',
                            slotIndex: selectedRitualSlot,
                            targetOwnerId: resolvedRitualOwnerId,
                          });
                          clearSelection();
                        }}
                      >
                        {resolvedRitualOwnerId !== selfId ? "Activate Ally's Card" : 'Activate / Flip Face-Up'}
                      </button>
                    )}
                    {isMyTurn &&
                      resolvedRitualOwnerId === selfId &&
                      viewState.phase === 'LAY' &&
                      selectedRitualCard.faceUp &&
                      selectedRitualDef.type === 'spirit' &&
                      !self.turnBudgets.shiftUsed && (
                        <button
                          className="ink-btn ink-btn-crimson"
                          onClick={() => {
                            dispatchGameAction({ type: 'SHIFT_CARD', ritualSlotIndex: selectedRitualSlot });
                            clearSelection();
                          }}
                        >
                          Shift ⇄ Summon Zone
                        </button>
                      )}
                    <button className="ink-btn" onClick={() => setInspectedCardId(selectedRitualDef.id)}>
                      <Eye size={14} /> Inspect
                    </button>
                    <button className="ink-btn ink-btn-ghost" onClick={clearSelection}>
                      <X size={14} />
                    </button>
                  </div>
                </>
              )}

              {/* Card Activated Ability Controls (Dyzamite & Bath of Blood usable at ANY time!) */}
              {activeFieldCardForAbility &&
                ABILITY_IDS.has(activeFieldCardForAbility.def.id) &&
                !activeFieldCardForAbility.card.usedAbilityThisTurn &&
                (activeFieldCardForAbility.def.id === 'dyzamite' ||
                activeFieldCardForAbility.def.id === 'bath-of-blood'
                  ? PHASES.includes(viewState.phase)
                  : isMyTurn && viewState.phase === 'LAY') && (
                  <div style={{ width: '100%', borderTop: '1px dashed var(--ink-hairline)', paddingTop: 6, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span className="marginalia">Card Ability:</span>
                    {activeFieldCardForAbility.def.id === 'avatar-of-xibalba' ? (
                      <>
                        <label style={{ fontSize: '0.85rem' }}>
                          Self-damage X:{' '}
                          <input
                            type="number"
                            className="ink-input"
                            style={{ width: 62, padding: '2px 5px' }}
                            min={1}
                            max={Math.max(1, activeFieldCardForAbility.card.currentFortitude - 1)}
                            value={xibalbaDmg}
                            onChange={(e) => setXibalbaDmg(Number(e.target.value))}
                          />
                        </label>
                        <button
                          className="ink-btn ink-btn-primary"
                          onClick={() =>
                            dispatchGameAction({
                              type: 'USE_CARD_ABILITY',
                              zone: activeFieldCardForAbility.zone,
                              slotIndex: activeFieldCardForAbility.slotIndex,
                              targetOwnerId: activeFieldCardForAbility.ownerId,
                              payload: { damage: xibalbaDmg },
                            })
                          }
                        >
                          Buff Vampires (+{Math.floor(xibalbaDmg / 2)} ATK)
                        </button>
                      </>
                    ) : activeFieldCardForAbility.def.id === 'deep-one-harbinger' ? (
                      self.ritualZones.map((s, idx) =>
                        s && idx !== activeFieldCardForAbility.slotIndex ? (
                          <button
                            key={idx}
                            className="ink-btn"
                            onClick={() =>
                              dispatchGameAction({
                                type: 'USE_CARD_ABILITY',
                                zone: activeFieldCardForAbility.zone,
                                slotIndex: activeFieldCardForAbility.slotIndex,
                                targetOwnerId: activeFieldCardForAbility.ownerId,
                                payload: { targetSlotIndex: idx },
                              })
                            }
                          >
                            Flip Ritual Zone {idx + 1}
                          </button>
                        ) : null
                      )
                    ) : (
                      <button
                        className="ink-btn ink-btn-primary"
                        onClick={() =>
                          dispatchGameAction({
                            type: 'USE_CARD_ABILITY',
                            zone: activeFieldCardForAbility.zone,
                            slotIndex: activeFieldCardForAbility.slotIndex,
                            targetOwnerId: activeFieldCardForAbility.ownerId,
                          })
                        }
                      >
                        Trigger {activeFieldCardForAbility.def.name}&apos;s Ability
                      </button>
                    )}
                  </div>
                )}

              {/* Duel Links Keyword Walkthrough for the currently selected card */}
              {(() => {
                const guideDef = selectedHandDef ?? selectedRitualDef ?? activeFieldCardForAbility?.def ?? null;
                if (!guideDef || guideDef.keywords.length === 0) return null;
                return (
                  <div
                    style={{
                      width: '100%',
                      borderTop: '1px dotted var(--ink-hairline)',
                      paddingTop: 5,
                      fontSize: '0.84rem',
                      color: 'var(--ink-sepia)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 2,
                    }}
                  >
                    {guideDef.keywords.map((kw, i) => (
                      <div key={`${kw.id}-${i}`}>
                        <strong style={{ color: 'var(--ink-black)' }}>
                          {kw.id}
                          {kw.value !== undefined ? ` ${kw.value}` : ''}:
                        </strong>{' '}
                        {KEYWORD_GLOSSARY[kw.id]?.summary}
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
          )}

          {/* Player's Hand Tray (hidden in Spectator Mode) */}
          {!isSpectator && (
          <section className="hand-tray">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.92rem' }}>
                YOUR HAND ({self.hand.length})
              </strong>
              <span className="marginalia">Click a card to play/set · Right-click any card to inspect</span>
            </div>
            <div className="hand-cards-scroll">
            <div className="hand-cards-row">
              {self.hand.length === 0 ? (
                <div className="marginalia" style={{ padding: '1rem' }}>
                  Your hand is empty.
                </div>
              ) : (
                self.hand.map((c) => {
                  if (isHiddenCard(c)) return <CardBack key={c.instanceId} scale="hand" />;
                  const def = CARD_BY_ID[c.cardId];
                  const effLv = getEffectiveCardLevel(viewState, selfId, def);
                  const opts = getHandPlayOptions(viewState, selfId, c);
                  const canPlay = opts.summon.ok || opts.land.ok || opts.faceUp.ok;
                  const showHint = isMyTurn && viewState.phase === 'LAY' && !canPlay;
                  const fullHint = showHint
                    ? `${opts.set.ok ? 'Can only be Set: ' : ''}${opts.reasons[0] ?? ''}`
                    : '';
                  const shortHint = fullHint.split('. ')[0];
                  return (
                    <div
                      key={c.instanceId}
                      className="hand-card-slot"
                      style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3 }}
                    >
                    <RitualCard
                      card={def}
                      scale="hand"
                      instance={c}
                      effectiveLevel={effLv}
                      playable={canPlay}
                      selected={selectedHandId === c.instanceId}
                      onClick={() => {
                        setSelectedRitualSlot(null);
                        setSelectedSummon(false);
                        setPendingHandIntent(null);
                        setSlotChoice(null);
                        setSelectedHandId(selectedHandId === c.instanceId ? null : c.instanceId);
                      }}
                      onInspect={setInspectedCardId}
                    />
                    {showHint && shortHint && (
                      <span
                        className="marginalia"
                        title={fullHint}
                        style={{ maxWidth: 154, textAlign: 'center', fontSize: '0.72rem', lineHeight: 1.15, color: 'var(--ink-faded)' }}
                      >
                        {shortHint}
                      </span>
                    )}
                    </div>
                  );
                })
              )}
            </div>
            </div>
          </section>
          )}

          {/* 2v2 Ally Hand Peek Strip (teammates can see each other's hand!) */}
          {!isSpectator && is2v2 && ally && (
            <section className="ally-hand-strip">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
                <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.84rem', color: '#1a5e63' }}>
                  ⬡ ALLY HAND: {ally.name} ({ally.hand.length})
                </strong>
                <span className="marginalia" style={{ fontSize: '0.78rem' }}>
                  Teammate visibility · Click any card on {ally.name}&apos;s side of the Hexagram to activate it
                </span>
              </div>
              <div className="ally-hand-row">
                {ally.hand.length === 0 ? (
                  <span className="marginalia">Ally&apos;s hand is empty.</span>
                ) : (
                  ally.hand.map((c) => {
                    if (isHiddenCard(c)) return <CardBack key={c.instanceId} scale="board" />;
                    const def = CARD_BY_ID[c.cardId];
                    if (!def) return null;
                    return (
                      <div key={c.instanceId} style={{ flexShrink: 0 }}>
                        <RitualCard
                          card={def}
                          scale="board"
                          instance={c}
                          effectiveLevel={getEffectiveCardLevel(viewState, ally.id, def)}
                          onClick={() => setInspectedCardId(def.id)}
                          onInspect={setInspectedCardId}
                        />
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          )}
        </main>

        {/* Right Side Folio: Chronicle Log, Live Wu Xing Breakdown, Wizard's Table Override (collapsible slide-over drawer on <=1120px) */}
        <div className={`mobile-folio-shell ${mobileFolioOpen ? 'open' : ''}`}>
          <div className="mobile-folio-backdrop" onClick={() => setMobileFolioOpen(false)} />
          <div className="mobile-folio-panel">
            <div className="mobile-folio-close-bar">
              <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.92rem' }}>
                CHRONICLE &amp; TABLE FOLIO
              </strong>
              <button
                type="button"
                className="ink-btn ink-btn-ghost"
                style={{ padding: '0.25rem 0.55rem', fontSize: '0.8rem' }}
                onClick={() => setMobileFolioOpen(false)}
              >
                <X size={15} /> Close
              </button>
            </div>
            <TableOverrideDrawer
              viewState={viewState}
              selfId={selfId}
              oppId={oppId}
              dispatch={(a) => dispatchGameAction(a)}
              sendPing={sendMarginaliaPing}
            />
          </div>
        </div>
      </div>

      {/* SETUP MODAL: Cut Opponent's Deck */}
      {viewState.phase === 'SETUP_CUT' && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(18, 13, 9, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
            zIndex: 900,
          }}
        >
          <div className="parchment-sheet" style={{ maxWidth: 460, width: '100%', padding: '1.5rem', textAlign: 'center' }}>
            <Scissors size={30} color="var(--wax-crimson)" />
            <h2 style={{ fontSize: '1.6rem', margin: '0.4rem 0' }}>Split Opponent&apos;s Deck</h2>
            {!self.hasCutOpponentDeck ? (
              <>
                <p style={{ margin: '0.4rem 0 1rem' }}>
                  Choose where to cut <strong>{opp.name}&apos;s</strong> deck ({opp.deckCount} cards):
                </p>
                <input
                  type="range"
                  min={1}
                  max={Math.max(2, opp.deckCount - 1)}
                  value={Math.min(cutIndex, Math.max(1, opp.deckCount - 1))}
                  onChange={(e) => setCutIndex(Number(e.target.value))}
                  style={{ width: '100%' }}
                />
                <div className="marginalia" style={{ margin: '0.4rem 0 1rem' }}>
                  Cut at card #{cutIndex}
                </div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
                  <button
                    className="ink-btn ink-btn-crimson"
                    onClick={() => dispatchGameAction({ type: 'CUT_DECK', cutIndex })}
                  >
                    Split Deck Here
                  </button>
                  {(mode === 'hotseat' || mode === 'solo') && (
                    <button
                      className="ink-btn"
                      onClick={() => {
                        for (const pid of viewState.turnOrder) {
                          if (!viewState.players[pid].hasCutOpponentDeck) {
                            dispatchGameAction({ type: 'CUT_DECK', cutIndex: Math.max(1, Math.floor(self.deckCount / 2)) }, pid);
                          }
                        }
                      }}
                    >
                      Split All (Quick Setup)
                    </button>
                  )}
                </div>
              </>
            ) : (
              <p className="marginalia">You split the deck! Waiting for {opp.name} to cut yours...</p>
            )}
          </div>
        </div>
      )}

      {/* SETUP MODAL: d6 Initiative Roll */}
      {viewState.phase === 'SETUP_ROLL' && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(18, 13, 9, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
            zIndex: 900,
          }}
        >
          <div className="parchment-sheet" style={{ maxWidth: 480, width: '100%', padding: '1.5rem', textAlign: 'center' }}>
            <Dices size={32} color="var(--wax-crimson)" />
            <h2 style={{ fontSize: '1.6rem', margin: '0.4rem 0' }}>Roll 6-Sided Die for First Turn</h2>
            <p style={{ margin: '0.4rem 0 0.85rem' }}>
              Highest roll goes first (still gets a Draw phase; Combat unlocks after both duelists draw). Ties re-roll!
            </p>
            {viewState.lastRollSummary && (
              <div
                style={{
                  marginBottom: '0.9rem',
                  padding: '0.5rem 0.75rem',
                  background: '#fbe9e6',
                  border: '1.5px solid var(--wax-crimson)',
                  borderRadius: 4,
                  color: 'var(--wax-crimson)',
                  fontWeight: 700,
                  fontSize: '0.95rem',
                }}
              >
                {viewState.lastRollSummary}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'space-around', flexWrap: 'wrap', gap: '0.5rem 1rem', marginBottom: '1rem', fontFamily: 'var(--font-display)', fontSize: '1.05rem' }}>
              {viewState.turnOrder.map((pid) => {
                const p = viewState.players[pid];
                return (
                  <div key={pid}>
                    {p.name}:{' '}
                    <strong>
                      {p.initiativeRoll ? `${['⚀', '⚁', '⚂', '⚃', '⚄', '⚅'][p.initiativeRoll - 1]} (${p.initiativeRoll})` : '-'}
                    </strong>
                  </div>
                );
              })}
            </div>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
              {self.initiativeRoll === null ? (
                <button
                  className="ink-btn ink-btn-crimson"
                  onClick={() => dispatchGameAction({ type: 'ROLL_INITIATIVE' })}
                >
                  Roll d6
                </button>
              ) : (
                <span className="marginalia">Waiting for other duelists to roll...</span>
              )}
              {(mode === 'hotseat' || mode === 'solo') && (
                <button
                  className="ink-btn ink-btn-primary"
                  onClick={() => {
                    for (const pid of viewState.turnOrder) {
                      if (viewState.players[pid].initiativeRoll === null) {
                        dispatchGameAction({ type: 'ROLL_INITIATIVE' }, pid);
                      }
                    }
                  }}
                >
                  {is2v2 ? 'Roll All 4 Dice' : 'Roll Both Dice'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* INTERACTIVE TRIGGERED EFFECT POPUP (Call / Revenge / Recall / Dredge) */}
      {viewState.pendingEffect && viewState.pendingEffect.playerId === selfId && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(18, 13, 9, 0.78)',
            backdropFilter: 'blur(2px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
            zIndex: 940,
          }}
        >
          <div
            className="parchment-sheet"
            style={{
              maxWidth: 820,
              width: '100%',
              maxHeight: '88vh',
              overflowY: 'auto',
              padding: '1.4rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.9rem',
            }}
          >
            <div style={{ borderBottom: '2px solid var(--wax-crimson)', paddingBottom: '0.55rem' }}>
              <div style={{ fontFamily: 'var(--font-display)', fontSize: '0.82rem', color: 'var(--wax-crimson)', letterSpacing: '0.06em' }}>
                ⚡ {viewState.pendingEffect.keywordTag ? `KEYWORD WALKTHROUGH · ${viewState.pendingEffect.keywordTag.toUpperCase()}` : 'EFFECT TRIGGERED'}
              </div>
              <h2 style={{ fontSize: '1.5rem', marginTop: 2 }}>{viewState.pendingEffect.title}</h2>
              <p style={{ margin: '0.35rem 0 0', color: 'var(--ink-iron)' }}>
                {viewState.pendingEffect.description}
              </p>
            </div>

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '0.9rem',
                justifyContent: 'center',
                padding: '0.35rem 0',
              }}
            >
              {viewState.pendingEffect.options.map((opt) => {
                const def = opt.cardId ? CARD_BY_ID[opt.cardId] : null;
                if (!def && !opt.isHiddenTarget) return null;
                return (
                  <div
                    key={opt.instanceId}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 6,
                    }}
                  >
                    {opt.isHiddenTarget ? (
                      <CardBack
                        scale="hand"
                        label={opt.sublabel ?? 'SET CARD'}
                        targetable
                        onClick={() =>
                          dispatchGameAction({
                            type: 'RESOLVE_EFFECT_CHOICE',
                            promptId: viewState.pendingEffect!.id,
                            chosenInstanceId: opt.instanceId,
                          })
                        }
                      />
                    ) : (
                      <RitualCard
                        card={def!}
                        scale="hand"
                        effectiveLevel={getEffectiveCardLevel(viewState, opt.ownerId, def!)}
                        playable
                        onClick={() =>
                          dispatchGameAction({
                            type: 'RESOLVE_EFFECT_CHOICE',
                            promptId: viewState.pendingEffect!.id,
                            chosenInstanceId: opt.instanceId,
                          })
                        }
                        onInspect={setInspectedCardId}
                      />
                    )}
                    {opt.sublabel && (
                      <span className="marginalia" style={{ fontSize: '0.9rem' }}>
                        {opt.sublabel}
                      </span>
                    )}
                    <button
                      className="ink-btn ink-btn-primary"
                      style={{ fontSize: '0.8rem', padding: '3px 10px' }}
                      onClick={() =>
                        dispatchGameAction({
                          type: 'RESOLVE_EFFECT_CHOICE',
                          promptId: viewState.pendingEffect!.id,
                          chosenInstanceId: opt.instanceId,
                        })
                      }
                    >
                      {opt.isHiddenTarget ? 'Scry This Card' : 'Select'}
                    </button>
                  </div>
                );
              })}
            </div>

            {viewState.pendingEffect.allowSkip && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', borderTop: '1px dashed var(--ink-hairline)', paddingTop: '0.7rem' }}>
                <button
                  className="ink-btn ink-btn-ghost"
                  onClick={() =>
                    dispatchGameAction({
                      type: 'RESOLVE_EFFECT_CHOICE',
                      promptId: viewState.pendingEffect!.id,
                      chosenInstanceId: null,
                    })
                  }
                >
                  Skip Optional Effect
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* PACT OF UNANIMOUS VICTORY MODAL */}
      {viewState.phase === 'PACT_VOTE' && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(18, 13, 9, 0.78)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
            zIndex: 950,
          }}
        >
          <div className="parchment-sheet" style={{ maxWidth: 480, width: '100%', padding: '1.6rem', textAlign: 'center' }}>
            <h2 style={{ fontSize: '1.7rem', color: 'var(--wax-crimson)' }}>Pact of Unanimous Victory</h2>
            <p>
              All duelists reached 0 Fortitude simultaneously! Per the sacred rules of Ritual Duel, you must{' '}
              <strong>unanimously agree on a winner</strong>, or everyone loses!
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: '1rem' }}>
              {viewState.turnOrder.map((pid) => (
                <button
                  key={pid}
                  className="ink-btn ink-btn-primary"
                  onClick={() => dispatchGameAction({ type: 'CAST_PACT_VOTE', nomineePlayerId: pid })}
                >
                  Vote: {viewState.players[pid].name}
                </button>
              ))}
            </div>
            {self.pactVote && (
              <div className="marginalia" style={{ marginTop: 10 }}>
                Your vote is sealed for {viewState.players[self.pactVote]?.name}. Waiting on {opp.name}...
              </div>
            )}
          </div>
        </div>
      )}

      {/* GAME OVER MODAL */}
      {viewState.phase === 'GAME_OVER' && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(18, 13, 9, 0.8)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
            zIndex: 960,
          }}
        >
          <div className="parchment-sheet" style={{ maxWidth: 480, width: '100%', padding: '1.8rem', textAlign: 'center' }}>
            <h1 style={{ fontSize: '2.1rem', color: 'var(--wax-crimson)' }}>
              {viewState.winnerId === 'DRAW_ALL_LOSE'
                ? 'EVERYONE LOSES!'
                : viewState.winnerId === selfId || (is2v2 && viewState.winnerId === selfTeamId)
                  ? 'VICTORY!'
                  : viewState.winnerId === 'teamA' || viewState.winnerId === 'teamB'
                    ? `${viewState.teams?.[viewState.winnerId]?.name ?? 'Opposing Team'} WINS`
                    : `${viewState.players[viewState.winnerId ?? '']?.name ?? 'Opponent'} WINS`}
            </h1>
            <p style={{ fontSize: '1.08rem', margin: '0.6rem 0 1.25rem' }}>{viewState.winReason}</p>
            {rematchRequestedBy && (
              <div className="marginalia" style={{ color: 'var(--herb-green)', fontWeight: 700, marginBottom: '0.75rem' }}>
                {rematchRequestedBy} wants a Rematch!
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button className="ink-btn ink-btn-crimson" onClick={() => requestRematch(false)}>
                <RefreshCw size={15} /> {mode === 'online-guest' ? 'Request Rematch' : 'Rematch'}
              </button>
              {(mode === 'cpu' || mode === 'hotseat' || mode === 'solo') && (
                <button className="ink-btn" onClick={() => requestRematch(true)}>
                  Swap Decks &amp; Rematch
                </button>
              )}
              <button className="ink-btn ink-btn-primary" onClick={leaveMatch}>
                Fold Up Playmat &amp; Return
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PILE VIEWER MODAL (Cemetery / Abyss / Own Deck) */}
      {openPile && (
        <div
          onClick={() => setOpenPile(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(18, 13, 9, 0.78)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1.25rem',
            zIndex: 920,
          }}
        >
          <div
            className="parchment-sheet"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: 860, width: '100%', maxHeight: '85vh', overflowY: 'auto', padding: '1.25rem' }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
              <h2 style={{ fontSize: '1.45rem' }}>
                {viewState.players[openPile.ownerId]?.name}&apos;s {openPile.pile.toUpperCase()}
              </h2>
              <button className="ink-btn" onClick={() => setOpenPile(null)}>
                <X size={16} />
              </button>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.85rem', justifyContent: 'center' }}>
              {(() => {
                const p = viewState.players[openPile.ownerId];
                const list =
                  openPile.pile === 'cemetery' ? p.cemetery : openPile.pile === 'abyss' ? p.abyss : p.deck;
                if (list.length === 0) {
                  return <div className="marginalia" style={{ padding: '2rem' }}>Empty.</div>;
                }
                return list.map((c) => {
                  const def = CARD_BY_ID[c.cardId];
                  return (
                    <div key={c.instanceId} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5 }}>
                      <RitualCard
                        card={def}
                        scale="hand"
                        instance={c}
                        onClick={() => setInspectedCardId(def.id)}
                        onInspect={setInspectedCardId}
                      />
                      {openPile.ownerId === selfId && (
                        <button
                          className="ink-btn"
                          style={{ fontSize: '0.76rem', padding: '2px 8px' }}
                          onClick={() => {
                            dispatchGameAction({
                              type: 'OVERRIDE_MOVE_CARD',
                              ownerId: selfId,
                              instanceId: c.instanceId,
                              toZone: 'hand',
                            });
                            setOpenPile(null);
                          }}
                        >
                          {openPile.pile === 'cemetery'
                            ? 'Recall → Hand'
                            : openPile.pile === 'abyss'
                              ? 'Dredge → Hand'
                              : 'Call → Hand'}
                        </button>
                      )}
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      )}
      {/* Phase / Turn Ink Stamp */}
      {phaseStamp && (
        <div key={phaseStamp.id} className="phase-stamp-banner no-print" aria-live="polite">
          {phaseStamp.text}
        </div>
      )}

      {/* Floating Overflow / Trap Callouts */}
      {callouts.length > 0 && (
        <div className="table-callout-stack no-print" aria-live="polite">
          {callouts.map((c) => (
            <div key={c.id} className={`table-callout-pill ${c.kind}`}>
              {c.text}
            </div>
          ))}
        </div>
      )}

      {/* Bottom-Right Floating Phase Advance Button (always easy to reach! Shortcut: Space) */}
      {canAdvance && (
        <div className="floating-phase-dock no-print">
          <button
            className="ink-btn ink-btn-crimson floating-phase-btn"
            title="Shortcut: Spacebar"
            onClick={() => {
              clearSelection();
              setDissipationSelection([]);
              dispatchGameAction({ type: 'ADVANCE_PHASE' });
            }}
          >
            {advanceLabel()} <ArrowRight size={17} />
          </button>
        </div>
      )}
    </div>
  );
};
