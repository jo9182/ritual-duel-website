import { create } from 'zustand';
import {
  applyLiveOfficialCards,
  clearRemotePeerCards,
  getCustomCardsUsedInDeck,
  loadSavedCustomCards,
  persistCustomCards,
  registerRemotePeerCards,
} from '../data/cardLoader';
import { fetchLiveOfficialCards, fetchMatchReplay, triggerOfficialSheetSync } from '../net/cloudApi';
import { PRESET_DECKS } from '../data/presetDecks';
import { chooseNextCpuAction, CpuDifficulty } from '../engine/cpuAi';
import { applyGameAction, createInitialGameState } from '../engine/reducer';
import { sanitizeStateForPlayer } from '../engine/sanitize';
import {
  DEFAULT_MATCH_RULES,
  GameAction,
  GameFormat,
  GameState,
  isFfaFormat,
  MatchRules,
  normalizeMatchRules,
  PlayerId,
  PlayerViewState,
  TeamId,
} from '../engine/state';
import { ConnectionStatus, RitualPeerTransport } from '../net/peerTransport';
import { ChatEntry, generateRoomCode, LobbySeatInfo, NetMessage } from '../net/protocol';
import {
  fetchPublicRooms,
  getConfiguredWorkerUrl,
  PublicRoomSummary,
  requestQuickMatch,
  RitualWsTransport,
} from '../net/wsTransport';
import { CardDefinition, DeckList } from '../types/card';

export type AppRoute = 'home' | 'lobby' | 'duel' | 'decks' | 'rulebook' | 'forge' | 'records';
export type SessionMode = 'none' | 'hotseat' | 'solo' | 'cpu' | 'online-host' | 'online-guest';
export type CardVisualStyle = 'grimoire' | 'classic';
export type HexagramStyle = 'orichalcos' | 'parchment';

const STORAGE_DECKS_KEY = 'ritual-duel-decks-v1';
const STORAGE_NAME_KEY = 'ritual-duel-player-name-v1';
const STORAGE_CARD_STYLE_KEY = 'ritual-duel-card-style-v1';
const STORAGE_SETTINGS_KEY = 'ritual-duel-settings-v1';

export interface UserSettings {
  showWizardFlavor: boolean;
  showDoodlePings: boolean;
  enableCardTilt: boolean;
  enablePrismGlaze: boolean;
  enableSfx: boolean;
  hexagramStyle: HexagramStyle;
}

const DEFAULT_SETTINGS: UserSettings = {
  showWizardFlavor: true,
  showDoodlePings: true,
  enableCardTilt: true,
  enablePrismGlaze: true,
  enableSfx: true,
  hexagramStyle: 'orichalcos',
};

function loadSavedSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<UserSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function loadSavedDecks(): DeckList[] {
  try {
    const raw = localStorage.getItem(STORAGE_DECKS_KEY);
    if (!raw) return [...PRESET_DECKS];
    const parsed = JSON.parse(raw) as DeckList[];
    if (!Array.isArray(parsed) || parsed.length === 0) return [...PRESET_DECKS];
    const presetById = new Map(PRESET_DECKS.map((d) => [d.id, d]));
    return parsed.map((d) => {
      const latestPreset = presetById.get(d.id);
      if (latestPreset && (d.updatedAt ?? 0) < latestPreset.updatedAt) {
        return latestPreset;
      }
      return d;
    });
  } catch {
    return [...PRESET_DECKS];
  }
}

function saveDecksToStorage(decks: DeckList[]): void {
  try {
    localStorage.setItem(STORAGE_DECKS_KEY, JSON.stringify(decks));
  } catch {
    // ignore storage quota errors
  }
}

function loadPlayerName(): string {
  try {
    return localStorage.getItem(STORAGE_NAME_KEY) || 'Wandering Hermit';
  } catch {
    return 'Wandering Hermit';
  }
}

let activeTransport: RitualPeerTransport | null = null;
let activeWsTransport: RitualWsTransport | null = null;
let hostCanonicalState: GameState | null = null;
const STORAGE_RECONNECT_KEY = 'ritual-duel-reconnect-token-v1';
const guestReconnectToken = (() => {
  try {
    const existing = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(STORAGE_RECONNECT_KEY) : null;
    if (existing) return existing;
    const fresh = `tok-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(STORAGE_RECONNECT_KEY, fresh);
    return fresh;
  } catch {
    return `tok-${Math.random().toString(36).slice(2, 10)}`;
  }
})();
let cpuTimerId: ReturnType<typeof setTimeout> | null = null;
const remotePeerDecks = new Map<
  string,
  { name: string; deckCards: Record<string, number>; reconnectToken: string; customCards?: CardDefinition[] }
>();

function makeInitial2v2Seats(hostName: string, hostDeckCount: number): LobbySeatInfo[] {
  return [
    { seatId: 'a1', teamId: 'teamA', kind: 'host', name: hostName, deckCount: hostDeckCount },
    { seatId: 'a2', teamId: 'teamA', kind: 'empty', name: 'Open Seat (Ally)' },
    { seatId: 'b1', teamId: 'teamB', kind: 'empty', name: 'Open Seat (Rival 1)' },
    { seatId: 'b2', teamId: 'teamB', kind: 'empty', name: 'Open Seat (Rival 2)' },
  ];
}

function makeInitialFfaSeats(count: 3 | 4, hostName: string, hostDeckCount: number): LobbySeatInfo[] {
  return Array.from({ length: count }, (_, idx) =>
    idx === 0
      ? { seatId: 'p1', kind: 'host' as const, name: hostName, deckCount: hostDeckCount }
      : { seatId: `p${idx + 1}`, kind: 'empty' as const, name: `Open Seat (Wizard ${idx + 1})` }
  );
}

function clearCpuTimer(): void {
  if (cpuTimerId !== null) {
    clearTimeout(cpuTimerId);
    cpuTimerId = null;
  }
}

export interface MarginaliaToast {
  id: string;
  text: string;
  kind: 'info' | 'error' | 'doodle';
}

interface GameStoreState {
  route: AppRoute;
  setRoute: (route: AppRoute) => void;

  playerName: string;
  setPlayerName: (name: string) => void;

  decks: DeckList[];
  selectedDeckId: string;
  setSelectedDeckId: (id: string) => void;
  saveDeck: (deck: DeckList) => void;
  deleteDeck: (id: string) => void;
  resetPresetDecks: () => void;

  // Custom Cards (Card Forge) & Live Official Sheet Sync
  customCards: CardDefinition[];
  forgeSeedCardId: string | null;
  officialSyncAt: number | null;
  officialCardsVersion: number;
  syncingOfficialCards: boolean;
  loadLiveOfficialCards: () => Promise<void>;
  syncOfficialSheetNow: () => Promise<void>;
  saveCustomCard: (card: CardDefinition) => void;
  deleteCustomCard: (cardId: string) => void;
  openInForge: (seedCardId?: string | null) => void;

  // Card Visual Style preference & User Settings modal
  cardStyle: CardVisualStyle;
  setCardStyle: (style: CardVisualStyle) => void;
  settings: UserSettings;
  updateSettings: (patch: Partial<UserSettings>) => void;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;

  // Match / Session state
  mode: SessionMode;
  cpuDifficulty: CpuDifficulty;
  cpuThinking: boolean;
  cpuPlayerIds: PlayerId[];
  setCpuDifficulty: (d: CpuDifficulty) => void;
  roomCode: string;
  onlineFormat: GameFormat;
  onlineBackend: 'cloudflare' | 'peerjs';
  roomIsPublic: boolean;
  isSpectator: boolean;
  spectatorCount: number;
  turnTimerSeconds: 0 | 60 | 90;
  turnDeadlineMs: number | null;
  matchRules: MatchRules;
  tutorialActive: boolean;
  tutorialStepIndex: number;
  replayFrames: PlayerViewState[] | null;
  replayIndex: number;
  replayTitle: string;
  publicRooms: PublicRoomSummary[];
  loadingPublicRooms: boolean;
  lobbySeats: LobbySeatInfo[];
  chatMessages: ChatEntry[];
  connectionStatus: ConnectionStatus;
  connectionDetail: string;
  remoteGuestInfo: { name: string; deckCards: Record<string, number> } | null;
  lastMatchDecks: { p1DeckId: string; p2DeckId: string } | null;
  rematchRequestedBy: string | null;

  /** In hotseat mode, lets user flip seats between p1 and p2 */
  localViewerId: PlayerId;
  hotseatPrivacyVeil: boolean;
  setHotseatPrivacyVeil: (val: boolean) => void;
  switchHotseatSeat: (pid: PlayerId) => void;

  /** Canonical sanitized view rendered by the DuelTable */
  viewState: PlayerViewState | null;

  /** Inspected card modal */
  inspectedCardId: string | null;
  setInspectedCardId: (cardId: string | null) => void;

  toasts: MarginaliaToast[];
  pushToast: (text: string, kind?: MarginaliaToast['kind']) => void;
  dismissToast: (id: string) => void;

  // Session actions
  startLocalMatch: (mode: 'hotseat' | 'solo', p1DeckId: string, p2DeckId: string, p1Name?: string, p2Name?: string) => void;
  startCpuMatch: (playerDeckId: string, cpuDeckId: string, difficulty?: CpuDifficulty) => void;
  startTutorialMatch: () => void;
  advanceTutorialStep: () => void;
  dismissTutorial: () => void;
  openMatchReplay: (matchId: string, title: string) => Promise<void>;
  setReplayIndex: (idx: number) => void;
  closeReplay: () => void;
  start2v2LocalMatch: (mode: 'hotseat' | 'solo', deckIds: [string, string, string, string]) => void;
  start2v2CpuMatch: (deckIds: [string, string, string, string], difficulty?: CpuDifficulty) => void;
  startFfaLocalMatch: (mode: 'hotseat' | 'solo', count: 3 | 4, deckIds: string[]) => void;
  startFfaCpuMatch: (count: 3 | 4, deckIds: string[], difficulty?: CpuDifficulty) => void;
  hostOnlineRoom: (format?: GameFormat, isPublic?: boolean) => void;
  joinOnlineRoom: (roomCode: string) => void;
  spectateOnlineRoom: (roomCode: string) => void;
  setRoomPublic: (isPublic: boolean) => void;
  setTurnTimer: (seconds: 0 | 60 | 90) => void;
  setMatchRules: (patch: Partial<MatchRules>) => void;
  resetMatchRules: () => void;
  refreshPublicRooms: (format?: GameFormat) => Promise<void>;
  quickMatchOnline: (format: GameFormat) => Promise<void>;
  toggleLobbySeatCpu: (seatId: PlayerId) => void;
  requestLobbySeatSwap: (targetSeatId: PlayerId) => void;
  startHostedMatch: () => void;
  dispatchGameAction: (action: GameAction, actorOverride?: PlayerId) => void;
  sendMarginaliaPing: (doodle: string) => void;
  sendChatMessage: (text: string, channel?: 'all' | 'team') => void;
  requestRematch: (swapDecks?: boolean) => void;
  leaveMatch: () => void;
}

export const useGameStore = create<GameStoreState>((set, get) => {
  const initialDecks = loadSavedDecks();
  const initialCustomCards = loadSavedCustomCards();
  const initialSettings = loadSavedSettings();
  const initialCardStyle: CardVisualStyle = (() => {
    try {
      const saved = localStorage.getItem(STORAGE_CARD_STYLE_KEY);
      return saved === 'grimoire' ? 'grimoire' : 'classic';
    } catch {
      return 'classic';
    }
  })();

  const pushToast = (text: string, kind: MarginaliaToast['kind'] = 'info') => {
    const id = `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, kind }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 4200);
  };

  const scheduleCpuStepIfNeeded = () => {
    clearCpuTimer();
    const s = get();
    if (
      (s.mode !== 'cpu' && s.mode !== 'online-host') ||
      !hostCanonicalState ||
      s.cpuPlayerIds.length === 0
    ) {
      if (s.cpuThinking) set({ cpuThinking: false });
      return;
    }

    // Find whichever CPU seat currently has a legal action (works for both 1v1 and 2v2!)
    let chosenCpuId: PlayerId | null = null;
    let nextAction: GameAction | null = null;
    for (const cid of s.cpuPlayerIds) {
      if (!hostCanonicalState.players[cid]) continue;
      const cpuView = sanitizeStateForPlayer(hostCanonicalState, cid);
      const act = chooseNextCpuAction(cpuView, s.cpuDifficulty);
      if (act) {
        chosenCpuId = cid;
        nextAction = act;
        break;
      }
    }

    if (!chosenCpuId || !nextAction) {
      if (s.cpuThinking) set({ cpuThinking: false });
      return;
    }

    const actingCpuId = chosenCpuId;
    set({ cpuThinking: true });
    const delayMs =
      nextAction.type === 'CUT_DECK' || nextAction.type === 'ROLL_INITIATIVE'
        ? 450
        : nextAction.type === 'DECLARE_ATTACK'
          ? 850
          : 640;

    cpuTimerId = setTimeout(() => {
      cpuTimerId = null;
      const cur = get();
      if ((cur.mode !== 'cpu' && cur.mode !== 'online-host') || !hostCanonicalState) {
        set({ cpuThinking: false });
        return;
      }
      const freshView = sanitizeStateForPlayer(hostCanonicalState, actingCpuId);
      const actionNow = chooseNextCpuAction(freshView, cur.cpuDifficulty);
      if (!actionNow) {
        scheduleCpuStepIfNeeded();
        return;
      }
      const res = applyGameAction(hostCanonicalState, actingCpuId, actionNow);
      if (res.error) {
        // Fallback: advance phase if an edge-case action failed so CPU never stalls
        const fallback = applyGameAction(hostCanonicalState, actingCpuId, { type: 'ADVANCE_PHASE' });
        if (!fallback.error) {
          syncHostViews(fallback.state);
        } else {
          set({ cpuThinking: false });
        }
      } else {
        syncHostViews(res.state);
      }
    }, delayMs);
  };

  const broadcastLobbySeats = (seats: LobbySeatInfo[]) => {
    const s = get();
    set({ lobbySeats: seats });
    for (const seat of seats) {
      if (seat.kind === 'guest' && seat.peerId) {
        activeTransport?.sendTo(seat.peerId, {
          type: 'LOBBY_STATE',
          format: s.onlineFormat,
          roomCode: s.roomCode,
          assignedSeatId: seat.seatId,
          seats,
          rules: s.matchRules,
        });
      }
    }
  };

  const appendChatLocal = (entry: ChatEntry) => {
    set((s) => {
      if (s.chatMessages.some((m) => m.id === entry.id)) return s;
      return { chatMessages: [...s.chatMessages.slice(-79), entry] };
    });
  };

  const routeHostChat = (entry: ChatEntry) => {
    const s = get();
    const hostSeatId = s.onlineFormat === '2v2' ? 'a1' : 'host';
    const hostTeamId: TeamId | undefined =
      hostCanonicalState?.players[hostSeatId]?.teamId ??
      s.lobbySeats.find((st) => st.seatId === hostSeatId)?.teamId;

    if (entry.channel === 'all' || (entry.teamId && entry.teamId === hostTeamId)) {
      appendChatLocal(entry);
    }
    if (s.onlineFormat === '2v2') {
      for (const seat of s.lobbySeats) {
        if (seat.kind !== 'guest' || !seat.peerId) continue;
        if (entry.channel === 'all' || (entry.teamId && seat.teamId === entry.teamId)) {
          activeTransport?.sendTo(seat.peerId, { type: 'CHAT_MESSAGE', entry });
        }
      }
    } else {
      activeTransport?.broadcast({ type: 'CHAT_MESSAGE', entry });
    }
  };

  const syncHostViews = (canonical: GameState, includeCustomCards = false) => {
    hostCanonicalState = canonical;
    const mode = get().mode;
    if (mode === 'online-host') {
      const hostDeck = get().decks.find((d) => d.id === get().selectedDeckId) ?? get().decks[0];
      const hostCustom = includeCustomCards ? getCustomCardsUsedInDeck(hostDeck.cards) : undefined;
      if (canonical.format === '2v2') {
        const hostView = sanitizeStateForPlayer(canonical, 'a1');
        set({ viewState: hostView, localViewerId: 'a1' });
        for (const seat of get().lobbySeats) {
          if (seat.kind === 'guest' && seat.peerId) {
            activeTransport?.sendTo(seat.peerId, {
              type: 'STATE_SYNC',
              seatId: seat.seatId,
              view: sanitizeStateForPlayer(canonical, seat.seatId),
              ...(hostCustom ? { customCards: hostCustom } : {}),
            });
          }
        }
        scheduleCpuStepIfNeeded();
      } else {
        const hostView = sanitizeStateForPlayer(canonical, 'host');
        const guestView = sanitizeStateForPlayer(canonical, 'guest');
        set({ viewState: hostView, localViewerId: 'host' });
        activeTransport?.broadcast({
          type: 'STATE_SYNC',
          seatId: 'guest',
          view: guestView,
          ...(hostCustom ? { customCards: hostCustom } : {}),
        });
      }
    } else if (mode === 'cpu') {
      const humanId = canonical.format === '2v2' ? 'a1' : 'p1';
      set({ viewState: sanitizeStateForPlayer(canonical, humanId), localViewerId: humanId });
      scheduleCpuStepIfNeeded();
    } else {
      const viewer = get().localViewerId;
      set({ viewState: sanitizeStateForPlayer(canonical, viewer) });
    }
  };

  const handleCloudflareMessage = (msg: NetMessage) => {
    if (msg.type === 'LOBBY_STATE') {
      const guestSeat =
        msg.format === '1v1' ? msg.seats.find((st) => st.seatId === 'guest' && st.kind === 'guest') : null;
      const isSpec = msg.assignedSeatId === '__spectator__';
      set({
        onlineFormat: msg.format,
        lobbySeats: msg.seats,
        localViewerId: msg.assignedSeatId,
        isSpectator: isSpec,
        roomIsPublic: Boolean(msg.isPublic),
        turnTimerSeconds: msg.turnTimerSeconds ?? get().turnTimerSeconds,
        ...(msg.rules ? { matchRules: normalizeMatchRules(msg.rules) } : {}),
        remoteGuestInfo: guestSeat
          ? { name: guestSeat.name, deckCards: { _count: guestSeat.deckCount ?? 40 } }
          : null,
        connectionDetail: isSpec
          ? `Spectating room ${msg.roomCode}. Waiting for host to deal...`
          : msg.format === '2v2'
            ? `Cloudflare Edge room ${msg.roomCode} · Seated as ${msg.assignedSeatId.toUpperCase()}.`
            : guestSeat
              ? `${guestSeat.name} joined the Cloudflare room!`
              : `Cloudflare Edge room ${msg.roomCode} open, awaiting challenger.`,
      });
      return;
    }

    if (msg.type === 'STATE_SYNC') {
      if (msg.customCards && msg.customCards.length > 0) {
        registerRemotePeerCards(msg.customCards);
      }
      set({
        viewState: msg.view,
        localViewerId: msg.seatId,
        isSpectator: Boolean(msg.isSpectator || msg.seatId === '__spectator__'),
        spectatorCount: msg.spectatorCount ?? 0,
        turnDeadlineMs: msg.turnDeadlineMs ?? null,
        route: 'duel',
      });
      return;
    }

    if (msg.type === 'ACTION_ERROR') {
      pushToast(msg.message, 'error');
      return;
    }

    if (msg.type === 'CHAT_MESSAGE') {
      appendChatLocal(msg.entry);
      return;
    }

    if (msg.type === 'MARGINALIA_PING') {
      pushToast(`${msg.senderName} scribbled: ${msg.doodle}`, 'doodle');
      return;
    }

    if (msg.type === 'REMATCH_REQUEST') {
      set({ rematchRequestedBy: msg.senderName });
      pushToast(`${msg.senderName} requested a Rematch!`);
    }
  };

  const handleNetMessage = (msg: NetMessage, fromPeerId: string) => {
    const state = get();
    if (msg.type === 'HELLO' && state.mode === 'online-host') {
      if (msg.customCards && msg.customCards.length > 0) {
        registerRemotePeerCards(msg.customCards);
      }
      remotePeerDecks.set(fromPeerId, {
        name: msg.playerName,
        deckCards: msg.deckCards,
        reconnectToken: msg.reconnectToken,
        customCards: msg.customCards,
      });

      if (state.onlineFormat === '2v2') {
        const deckCount = Object.values(msg.deckCards).reduce((a, b) => a + b, 0);
        const seats = state.lobbySeats.map((st) => ({ ...st }));
        // Reconnect by peerId or reconnectToken, otherwise claim first open seat (preferring a2 for co-op)
        let targetIdx = seats.findIndex(
          (st) => st.peerId === fromPeerId || (st.kind === 'guest' && st.name === msg.playerName && !activeTransport?.getOpenPeerIds().includes(st.peerId ?? ''))
        );
        if (targetIdx < 0) {
          targetIdx = seats.findIndex((st) => st.kind === 'empty');
        }
        if (targetIdx < 0) {
          activeTransport?.sendTo(fromPeerId, {
            type: 'ACTION_ERROR',
            message: 'This 2v2 room is full (all 4 seats taken).',
          });
          return;
        }
        const assignedSeat = seats[targetIdx];
        seats[targetIdx] = {
          ...assignedSeat,
          kind: 'guest',
          name: msg.playerName,
          peerId: fromPeerId,
          deckCount,
        };
        pushToast(`${msg.playerName} joined ${assignedSeat.teamId === 'teamA' ? 'Team A' : 'Team B'}!`);
        broadcastLobbySeats(seats);

        if (hostCanonicalState) {
          const hostDeck = state.decks.find((d) => d.id === state.selectedDeckId) ?? state.decks[0];
          activeTransport?.sendTo(fromPeerId, {
            type: 'STATE_SYNC',
            seatId: assignedSeat.seatId,
            view: sanitizeStateForPlayer(hostCanonicalState, assignedSeat.seatId),
            customCards: getCustomCardsUsedInDeck(hostDeck.cards),
          });
        }
        return;
      }

      set({
        remoteGuestInfo: { name: msg.playerName, deckCards: msg.deckCards },
        connectionDetail: `${msg.playerName} joined the circle!`,
      });
      pushToast(`${msg.playerName} pulled up a mossy stump and joined!`);
      activeTransport?.sendTo(fromPeerId, {
        type: 'LOBBY_READY',
        hostName: state.playerName,
        guestName: msg.playerName,
        roomCode: state.roomCode,
      });
      if (hostCanonicalState) {
        const hostDeck = state.decks.find((d) => d.id === state.selectedDeckId) ?? state.decks[0];
        activeTransport?.sendTo(fromPeerId, {
          type: 'STATE_SYNC',
          seatId: 'guest',
          view: sanitizeStateForPlayer(hostCanonicalState, 'guest'),
          customCards: getCustomCardsUsedInDeck(hostDeck.cards),
        });
      }
      return;
    }

    if (msg.type === 'LOBBY_READY' && state.mode === 'online-guest') {
      set({
        onlineFormat: '1v1',
        localViewerId: 'guest',
        connectionDetail: `Connected to ${msg.hostName}'s circle (${msg.roomCode}). Waiting for host to deal...`,
      });
      return;
    }

    if (msg.type === 'LOBBY_STATE' && state.mode === 'online-guest') {
      set({
        onlineFormat: msg.format,
        lobbySeats: msg.seats,
        localViewerId: msg.assignedSeatId,
        ...(msg.rules ? { matchRules: normalizeMatchRules(msg.rules) } : {}),
        connectionDetail: `Seated in ${msg.roomCode} (${msg.assignedSeatId.toUpperCase()}). Waiting for host to deal...`,
      });
      return;
    }

    if (msg.type === 'REQUEST_SEAT_SWAP' && state.mode === 'online-host' && state.onlineFormat === '2v2') {
      const seats = state.lobbySeats.map((st) => ({ ...st }));
      const fromIdx = seats.findIndex((st) => st.peerId === fromPeerId);
      const toIdx = seats.findIndex((st) => st.seatId === msg.targetSeatId && st.kind === 'empty');
      if (fromIdx < 0 || toIdx < 0) return;
      const mover = seats[fromIdx];
      seats[toIdx] = {
        ...seats[toIdx],
        kind: 'guest',
        name: mover.name,
        peerId: mover.peerId,
        deckCount: mover.deckCount,
      };
      seats[fromIdx] = {
        seatId: mover.seatId,
        teamId: mover.teamId,
        kind: 'empty',
        name: mover.seatId === 'a2' ? 'Open Seat (Ally)' : `Open Seat (${mover.seatId.toUpperCase()})`,
      };
      broadcastLobbySeats(seats);
      return;
    }

    if (msg.type === 'STATE_SYNC' && state.mode === 'online-guest') {
      if (msg.customCards && msg.customCards.length > 0) {
        registerRemotePeerCards(msg.customCards);
      }
      set({
        viewState: msg.view,
        localViewerId: msg.seatId ?? 'guest',
        route: 'duel',
      });
      return;
    }

    if (msg.type === 'GAME_INTENT' && state.mode === 'online-host') {
      if (!hostCanonicalState) return;
      const senderSeatId =
        state.onlineFormat === '2v2'
          ? state.lobbySeats.find((st) => st.peerId === fromPeerId)?.seatId ?? null
          : 'guest';
      if (!senderSeatId) {
        activeTransport?.sendTo(fromPeerId, { type: 'ACTION_ERROR', message: 'Unrecognized seat.' });
        return;
      }
      const result = applyGameAction(hostCanonicalState, senderSeatId, msg.action);
      if (result.error) {
        activeTransport?.sendTo(fromPeerId, { type: 'ACTION_ERROR', message: result.error });
      } else {
        syncHostViews(result.state);
      }
      return;
    }

    if (msg.type === 'ACTION_ERROR') {
      pushToast(msg.message, 'error');
      return;
    }

    if (msg.type === 'MARGINALIA_PING') {
      pushToast(`${msg.senderName} scribbled: ${msg.doodle}`, 'doodle');
      if (state.mode === 'online-host') {
        activeTransport?.broadcast(msg, fromPeerId);
      }
      return;
    }

    if (msg.type === 'CHAT_MESSAGE') {
      if (state.mode === 'online-host') {
        const senderSeat =
          state.onlineFormat === '2v2'
            ? state.lobbySeats.find((st) => st.peerId === fromPeerId)
            : { seatId: 'guest', name: state.remoteGuestInfo?.name ?? msg.entry.senderName, teamId: undefined };
        if (!senderSeat) return;
        const verifiedEntry: ChatEntry = {
          ...msg.entry,
          senderId: senderSeat.seatId,
          senderName: senderSeat.name,
          teamId: senderSeat.teamId,
        };
        routeHostChat(verifiedEntry);
      } else {
        appendChatLocal(msg.entry);
      }
      return;
    }

    if (msg.type === 'REMATCH_REQUEST') {
      set({ rematchRequestedBy: msg.senderName });
      pushToast(`${msg.senderName} requested a Rematch!`);
    }
  };

  return {
    route: 'home',
    setRoute: (route) => set({ route }),

    playerName: loadPlayerName(),
    setPlayerName: (name) => {
      try {
        localStorage.setItem(STORAGE_NAME_KEY, name);
      } catch {
        // ignore
      }
      set({ playerName: name });
    },

    decks: initialDecks,
    selectedDeckId: initialDecks[0]?.id ?? PRESET_DECKS[0].id,
    setSelectedDeckId: (id) => {
      set({ selectedDeckId: id });
      const s = get();
      if (activeWsTransport && (s.mode === 'online-host' || s.mode === 'online-guest') && s.route === 'lobby') {
        const deck = s.decks.find((d) => d.id === id) ?? s.decks[0];
        activeWsTransport.send({
          type: 'UPDATE_DECK',
          playerName: s.playerName || 'Wandering Hermit',
          deckCards: deck.cards,
          customCards: getCustomCardsUsedInDeck(deck.cards),
        });
      }
    },

    saveDeck: (deck) => {
      set((s) => {
        const exists = s.decks.some((d) => d.id === deck.id);
        const next = exists
          ? s.decks.map((d) => (d.id === deck.id ? deck : d))
          : [...s.decks, deck];
        saveDecksToStorage(next);
        return { decks: next, selectedDeckId: deck.id };
      });
    },

    deleteDeck: (id) => {
      set((s) => {
        if (s.decks.length <= 1) return s;
        const next = s.decks.filter((d) => d.id !== id);
        saveDecksToStorage(next);
        return {
          decks: next,
          selectedDeckId: s.selectedDeckId === id ? next[0].id : s.selectedDeckId,
        };
      });
    },

    resetPresetDecks: () => {
      const merged = [...PRESET_DECKS];
      saveDecksToStorage(merged);
      set({ decks: merged, selectedDeckId: merged[0].id });
      pushToast('Restored the 3 starter grimoire decks.');
    },

    customCards: initialCustomCards,
    forgeSeedCardId: null,
    officialSyncAt: null,
    officialCardsVersion: 0,
    syncingOfficialCards: false,

    loadLiveOfficialCards: async () => {
      try {
        const { cards, syncedAt } = await fetchLiveOfficialCards();
        if (cards && cards.length > 0) {
          applyLiveOfficialCards(cards);
          set((s) => ({
            officialSyncAt: syncedAt,
            officialCardsVersion: s.officialCardsVersion + 1,
          }));
        }
      } catch {
        // Offline or unreachable: stay on bundled cards.json
      }
    },

    syncOfficialSheetNow: async () => {
      set({ syncingOfficialCards: true });
      try {
        const res = await triggerOfficialSheetSync();
        applyLiveOfficialCards(res.cards);
        set((s) => ({
          officialSyncAt: res.syncedAt,
          officialCardsVersion: s.officialCardsVersion + 1,
          syncingOfficialCards: false,
        }));
        pushToast(
          `Synced ${res.totalParsed} cards from Card list RD (${res.addedIds.length} new, ${res.updatedIds.length} updated)!`
        );
      } catch (err) {
        set({ syncingOfficialCards: false });
        pushToast(err instanceof Error ? err.message : 'Google Sheet sync failed.', 'error');
      }
    },

    saveCustomCard: (card) => {
      const tagged: CardDefinition = { ...card, isCustom: true };
      set((s) => {
        const exists = s.customCards.some((c) => c.id === tagged.id);
        const next = exists
          ? s.customCards.map((c) => (c.id === tagged.id ? tagged : c))
          : [...s.customCards, tagged];
        persistCustomCards(next);
        return { customCards: next };
      });
    },

    deleteCustomCard: (cardId) => {
      set((s) => {
        const next = s.customCards.filter((c) => c.id !== cardId);
        persistCustomCards(next);
        return { customCards: next };
      });
    },

    openInForge: (seedCardId = null) => {
      set({ forgeSeedCardId: seedCardId, route: 'forge', inspectedCardId: null });
    },

    cardStyle: initialCardStyle,
    setCardStyle: (cardStyle) => {
      try {
        localStorage.setItem(STORAGE_CARD_STYLE_KEY, cardStyle);
      } catch {
        // ignore
      }
      set({ cardStyle });
    },

    settings: initialSettings,
    updateSettings: (patch) => {
      set((s) => {
        const next = { ...s.settings, ...patch };
        try {
          localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return { settings: next };
      });
    },
    settingsOpen: false,
    setSettingsOpen: (settingsOpen) => set({ settingsOpen }),

    mode: 'none',
    cpuDifficulty: 'tactical',
    cpuThinking: false,
    cpuPlayerIds: [],
    setCpuDifficulty: (cpuDifficulty) => {
      set({ cpuDifficulty });
      if (activeWsTransport && get().mode === 'online-host') {
        activeWsTransport.send({ type: 'SET_CPU_DIFFICULTY', difficulty: cpuDifficulty });
      }
    },
    roomCode: '',
    onlineFormat: '1v1',
    onlineBackend: getConfiguredWorkerUrl() ? 'cloudflare' : 'peerjs',
    roomIsPublic: false,
    isSpectator: false,
    spectatorCount: 0,
    turnTimerSeconds: 0,
    turnDeadlineMs: null,
    matchRules: { ...DEFAULT_MATCH_RULES },
    tutorialActive: false,
    tutorialStepIndex: 0,
    replayFrames: null,
    replayIndex: 0,
    replayTitle: '',
    publicRooms: [],
    loadingPublicRooms: false,
    lobbySeats: [],
    chatMessages: [],
    connectionStatus: 'idle',
    connectionDetail: '',
    remoteGuestInfo: null,
    lastMatchDecks: null,
    rematchRequestedBy: null,
    localViewerId: 'p1',
    hotseatPrivacyVeil: false,
    setHotseatPrivacyVeil: (val) => set({ hotseatPrivacyVeil: val }),

    switchHotseatSeat: (pid) => {
      if (!hostCanonicalState) return;
      set({
        localViewerId: pid,
        viewState: sanitizeStateForPlayer(hostCanonicalState, pid),
      });
    },

    viewState: null,
    inspectedCardId: null,
    setInspectedCardId: (cardId) => set({ inspectedCardId: cardId }),

    toasts: [],
    pushToast,
    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

    startLocalMatch: (mode, p1DeckId, p2DeckId, p1Name, p2Name) => {
      clearCpuTimer();
      activeTransport?.dispose();
      activeTransport = null;
      const decks = get().decks;
      const d1 = decks.find((d) => d.id === p1DeckId) ?? decks[0];
      const d2 = decks.find((d) => d.id === p2DeckId) ?? decks[1] ?? decks[0];

      const canonical = createInitialGameState({
        matchId: `local-${Date.now()}`,
        format: '1v1',
        rules: get().matchRules,
        // Sandbox (solo) skips setup cut/roll so you never get stuck waiting on an opponent!
        skipSetup: mode === 'solo',
        players: [
          { id: 'p1', name: p1Name || get().playerName || 'Wizard I', deckCards: d1.cards },
          {
            id: 'p2',
            name: p2Name || (mode === 'solo' ? 'Forest Dummy (Test Board)' : 'Wizard II'),
            deckCards: d2.cards,
          },
        ],
      });
      hostCanonicalState = canonical;
      set({
        mode,
        cpuThinking: false,
        cpuPlayerIds: [],
        lastMatchDecks: { p1DeckId: d1.id, p2DeckId: d2.id },
        rematchRequestedBy: null,
        localViewerId: 'p1',
        viewState: sanitizeStateForPlayer(canonical, 'p1'),
        route: 'duel',
        connectionStatus: 'idle',
        connectionDetail: '',
      });
    },

    startCpuMatch: (playerDeckId, cpuDeckId, difficulty) => {
      clearCpuTimer();
      activeTransport?.dispose();
      activeTransport = null;
      const diff = difficulty ?? get().cpuDifficulty;
      const decks = get().decks;
      const d1 = decks.find((d) => d.id === playerDeckId) ?? decks[0];
      const d2 = decks.find((d) => d.id === cpuDeckId) ?? decks[1] ?? decks[0];

      const cpuName =
        diff === 'casual' ? 'Tipsy Hermit (CPU)' : 'Woods Archmage (CPU)';

      const canonical = createInitialGameState({
        matchId: `cpu-${Date.now()}`,
        format: '1v1',
        rules: get().matchRules,
        players: [
          { id: 'p1', name: get().playerName || 'Wandering Hermit', deckCards: d1.cards },
          { id: 'cpu', name: cpuName, deckCards: d2.cards },
        ],
      });
      hostCanonicalState = canonical;
      set({
        mode: 'cpu',
        cpuDifficulty: diff,
        cpuThinking: false,
        cpuPlayerIds: ['cpu'],
        tutorialActive: false,
        tutorialStepIndex: 0,
        lastMatchDecks: { p1DeckId: d1.id, p2DeckId: d2.id },
        rematchRequestedBy: null,
        localViewerId: 'p1',
        viewState: sanitizeStateForPlayer(canonical, 'p1'),
        route: 'duel',
        connectionStatus: 'idle',
        connectionDetail: '',
      });
      scheduleCpuStepIfNeeded();
    },

    startTutorialMatch: () => {
      clearCpuTimer();
      activeTransport?.dispose();
      activeTransport = null;
      activeWsTransport?.dispose();
      activeWsTransport = null;
      const decks = get().decks;
      const p1Deck = decks[0] ?? PRESET_DECKS[0];
      const cpuDeck = decks[1] ?? PRESET_DECKS[1] ?? p1Deck;
      const canonical = createInitialGameState({
        matchId: `tutorial-${Date.now()}`,
        format: '1v1',
        rules: { ...DEFAULT_MATCH_RULES },
        skipSetup: true,
        players: [
          { id: 'p1', name: get().playerName || 'Apprentice Wizard', deckCards: p1Deck.cards },
          { id: 'cpu', name: 'Apprentice Dummy (Guide CPU)', deckCards: cpuDeck.cards },
        ],
      });
      hostCanonicalState = canonical;
      set({
        mode: 'cpu',
        cpuDifficulty: 'casual',
        cpuThinking: false,
        cpuPlayerIds: ['cpu'],
        tutorialActive: true,
        tutorialStepIndex: 0,
        lastMatchDecks: { p1DeckId: p1Deck.id, p2DeckId: cpuDeck.id },
        rematchRequestedBy: null,
        localViewerId: 'p1',
        viewState: sanitizeStateForPlayer(canonical, 'p1'),
        route: 'duel',
        connectionStatus: 'idle',
        connectionDetail: '',
      });
      scheduleCpuStepIfNeeded();
    },

    advanceTutorialStep: () =>
      set((s) => ({ tutorialStepIndex: Math.min(6, s.tutorialStepIndex + 1) })),

    dismissTutorial: () => set({ tutorialActive: false }),

    openMatchReplay: async (matchId, title) => {
      try {
        const frames = await fetchMatchReplay(matchId);
        if (frames.length === 0) {
          pushToast('No replay frames stored for this match.', 'error');
          return;
        }
        clearCpuTimer();
        activeTransport?.dispose();
        activeTransport = null;
        activeWsTransport?.dispose();
        activeWsTransport = null;
        set({
          mode: 'none',
          isSpectator: true,
          spectatorCount: 0,
          turnDeadlineMs: null,
          tutorialActive: false,
          replayFrames: frames,
          replayIndex: 0,
          replayTitle: title,
          localViewerId: '__spectator__',
          viewState: frames[0],
          route: 'duel',
        });
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Could not load replay.', 'error');
      }
    },

    setReplayIndex: (idx) => {
      const frames = get().replayFrames;
      if (!frames || frames.length === 0) return;
      const clamped = Math.max(0, Math.min(frames.length - 1, idx));
      set({ replayIndex: clamped, viewState: frames[clamped] });
    },

    closeReplay: () => {
      set({
        replayFrames: null,
        replayIndex: 0,
        replayTitle: '',
        isSpectator: false,
        viewState: null,
        route: 'records',
      });
    },

    start2v2LocalMatch: (mode, deckIds) => {
      clearCpuTimer();
      activeTransport?.dispose();
      activeTransport = null;
      const decks = get().decks;
      const resolve = (id: string, fallbackIdx: number) =>
        decks.find((d) => d.id === id) ?? decks[fallbackIdx % decks.length] ?? decks[0];
      const [dA1, dB1, dA2, dB2] = [
        resolve(deckIds[0], 0),
        resolve(deckIds[1], 1),
        resolve(deckIds[2], 2),
        resolve(deckIds[3], 0),
      ];

      const canonical = createInitialGameState({
        matchId: `local-2v2-${Date.now()}`,
        format: '2v2',
        rules: get().matchRules,
        skipSetup: mode === 'solo',
        players: [
          { id: 'a1', name: get().playerName || 'Team A · Wizard 1', teamId: 'teamA', deckCards: dA1.cards },
          { id: 'b1', name: 'Team B · Wizard 1', teamId: 'teamB', deckCards: dB1.cards },
          { id: 'a2', name: 'Team A · Wizard 2', teamId: 'teamA', deckCards: dA2.cards },
          { id: 'b2', name: 'Team B · Wizard 2', teamId: 'teamB', deckCards: dB2.cards },
        ],
      });
      hostCanonicalState = canonical;
      set({
        mode,
        cpuThinking: false,
        cpuPlayerIds: [],
        lastMatchDecks: { p1DeckId: dA1.id, p2DeckId: dB1.id },
        rematchRequestedBy: null,
        localViewerId: 'a1',
        viewState: sanitizeStateForPlayer(canonical, 'a1'),
        route: 'duel',
        connectionStatus: 'idle',
        connectionDetail: '',
      });
    },

    start2v2CpuMatch: (deckIds, difficulty) => {
      clearCpuTimer();
      activeTransport?.dispose();
      activeTransport = null;
      const diff = difficulty ?? get().cpuDifficulty;
      const decks = get().decks;
      const resolve = (id: string, fallbackIdx: number) =>
        decks.find((d) => d.id === id) ?? decks[fallbackIdx % decks.length] ?? decks[0];
      const [dA1, dB1, dA2, dB2] = [
        resolve(deckIds[0], 0),
        resolve(deckIds[1], 1),
        resolve(deckIds[2], 2),
        resolve(deckIds[3], 0),
      ];
      const tag = diff === 'casual' ? 'Hermit' : 'Archmage';

      const canonical = createInitialGameState({
        matchId: `cpu-2v2-${Date.now()}`,
        format: '2v2',
        rules: get().matchRules,
        skipSetup: true,
        players: [
          { id: 'a1', name: get().playerName || 'Wandering Hermit', teamId: 'teamA', deckCards: dA1.cards },
          { id: 'b1', name: `Rival ${tag} I (CPU)`, teamId: 'teamB', deckCards: dB1.cards },
          { id: 'a2', name: `Ally ${tag} (CPU)`, teamId: 'teamA', deckCards: dA2.cards },
          { id: 'b2', name: `Rival ${tag} II (CPU)`, teamId: 'teamB', deckCards: dB2.cards },
        ],
      });
      hostCanonicalState = canonical;
      set({
        mode: 'cpu',
        cpuDifficulty: diff,
        cpuThinking: false,
        cpuPlayerIds: ['a2', 'b1', 'b2'],
        lastMatchDecks: { p1DeckId: dA1.id, p2DeckId: dB1.id },
        rematchRequestedBy: null,
        localViewerId: 'a1',
        viewState: sanitizeStateForPlayer(canonical, 'a1'),
        route: 'duel',
        connectionStatus: 'idle',
        connectionDetail: '',
      });
      scheduleCpuStepIfNeeded();
    },

    startFfaLocalMatch: (mode, count, deckIds) => {
      clearCpuTimer();
      activeTransport?.dispose();
      activeTransport = null;
      const decks = get().decks;
      const resolve = (id: string | undefined, fallbackIdx: number) =>
        decks.find((d) => d.id === id) ?? decks[fallbackIdx % decks.length] ?? decks[0];
      const format: GameFormat = count === 4 ? 'ffa4' : 'ffa3';
      const players = Array.from({ length: count }, (_, idx) => {
        const d = resolve(deckIds[idx], idx);
        return {
          id: `p${idx + 1}`,
          name: idx === 0 ? get().playerName || 'Wizard 1' : `Wizard ${idx + 1}`,
          deckCards: d.cards,
        };
      });
      const canonical = createInitialGameState({
        matchId: `local-${format}-${Date.now()}`,
        format,
        rules: get().matchRules,
        skipSetup: mode === 'solo',
        players,
      });
      hostCanonicalState = canonical;
      set({
        mode,
        cpuThinking: false,
        cpuPlayerIds: [],
        tutorialActive: false,
        lastMatchDecks: { p1DeckId: resolve(deckIds[0], 0).id, p2DeckId: resolve(deckIds[1], 1).id },
        rematchRequestedBy: null,
        localViewerId: 'p1',
        viewState: sanitizeStateForPlayer(canonical, 'p1'),
        route: 'duel',
        connectionStatus: 'idle',
        connectionDetail: '',
      });
    },

    startFfaCpuMatch: (count, deckIds, difficulty) => {
      clearCpuTimer();
      activeTransport?.dispose();
      activeTransport = null;
      const diff = difficulty ?? get().cpuDifficulty;
      const decks = get().decks;
      const resolve = (id: string | undefined, fallbackIdx: number) =>
        decks.find((d) => d.id === id) ?? decks[fallbackIdx % decks.length] ?? decks[0];
      const format: GameFormat = count === 4 ? 'ffa4' : 'ffa3';
      const tag = diff === 'casual' ? 'Hermit' : 'Archmage';
      const players = Array.from({ length: count }, (_, idx) => {
        const d = resolve(deckIds[idx], idx);
        return {
          id: `p${idx + 1}`,
          name: idx === 0 ? get().playerName || 'Wandering Hermit' : `Rival ${tag} ${idx} (CPU)`,
          deckCards: d.cards,
        };
      });
      const cpuIds = players.slice(1).map((p) => p.id);
      const canonical = createInitialGameState({
        matchId: `cpu-${format}-${Date.now()}`,
        format,
        rules: get().matchRules,
        skipSetup: true,
        players,
      });
      hostCanonicalState = canonical;
      set({
        mode: 'cpu',
        cpuDifficulty: diff,
        cpuThinking: false,
        cpuPlayerIds: cpuIds,
        tutorialActive: false,
        lastMatchDecks: { p1DeckId: resolve(deckIds[0], 0).id, p2DeckId: resolve(deckIds[1], 1).id },
        rematchRequestedBy: null,
        localViewerId: 'p1',
        viewState: sanitizeStateForPlayer(canonical, 'p1'),
        route: 'duel',
        connectionStatus: 'idle',
        connectionDetail: '',
      });
      scheduleCpuStepIfNeeded();
    },

    hostOnlineRoom: (format: GameFormat = '1v1', isPublic = false) => {
      clearCpuTimer();
      activeTransport?.dispose();
      activeTransport = null;
      activeWsTransport?.dispose();
      activeWsTransport = null;
      hostCanonicalState = null;
      remotePeerDecks.clear();
      const roomCode = generateRoomCode();
      const hostDeck = get().decks.find((d) => d.id === get().selectedDeckId) ?? get().decks[0];
      const hostDeckCount = Object.values(hostDeck.cards).reduce((a, b) => a + b, 0);
      const initialSeats =
        format === '2v2'
          ? makeInitial2v2Seats(get().playerName || 'Host Wizard', hostDeckCount)
          : format === 'ffa3' || format === 'ffa4'
            ? makeInitialFfaSeats(format === 'ffa4' ? 4 : 3, get().playerName || 'Host Wizard', hostDeckCount)
            : [];
      const hostSeatId = format === '2v2' ? 'a1' : isFfaFormat(format) ? 'p1' : 'host';
      const workerUrl = getConfiguredWorkerUrl();

      if (workerUrl) {
        const initialHostRules = get().matchRules;
        const ws = new RitualWsTransport({
          onStatusChange: (status, detail) => {
            set({ connectionStatus: status, connectionDetail: detail ?? '' });
            if (status === 'connected') {
              ws.send({ type: 'SET_MATCH_RULES', rules: get().matchRules });
            }
          },
          onMessage: handleCloudflareMessage,
        });
        activeWsTransport = ws;
        set({
          mode: 'online-host',
          onlineBackend: 'cloudflare',
          onlineFormat: format,
          roomIsPublic: isPublic,
          isSpectator: false,
          spectatorCount: 0,
          turnTimerSeconds: isPublic ? 90 : 0,
          turnDeadlineMs: null,
          matchRules: initialHostRules,
          lobbySeats: initialSeats,
          chatMessages: [],
          cpuPlayerIds: [],
          roomCode,
          remoteGuestInfo: null,
          viewState: null,
          localViewerId: hostSeatId,
          route: 'lobby',
        });
        ws.connect(
          workerUrl,
          roomCode,
          'host',
          format,
          {
            type: 'HELLO',
            playerName: get().playerName || 'Host Wizard',
            deckCards: hostDeck.cards,
            customCards: getCustomCardsUsedInDeck(hostDeck.cards),
            reconnectToken: guestReconnectToken,
          },
          isPublic
        );
        return;
      }

      const transport = new RitualPeerTransport({
        onStatusChange: (status, detail) =>
          set({ connectionStatus: status, connectionDetail: detail ?? '' }),
        onMessage: handleNetMessage,
        onPeerDisconnect: (peerId) => {
          const cur = get();
          if (cur.mode === 'online-host' && cur.onlineFormat === '2v2' && !hostCanonicalState) {
            const seats = cur.lobbySeats.map((st) =>
              st.peerId === peerId
                ? {
                    seatId: st.seatId,
                    teamId: st.teamId,
                    kind: 'empty' as const,
                    name: st.seatId === 'a2' ? 'Open Seat (Ally)' : `Open Seat (${st.seatId.toUpperCase()})`,
                  }
                : st
            );
            broadcastLobbySeats(seats);
          }
        },
      });
      activeTransport = transport;
      set({
        mode: 'online-host',
        onlineBackend: 'peerjs',
        onlineFormat: format,
        lobbySeats: initialSeats,
        chatMessages: [],
        cpuPlayerIds: [],
        roomCode,
        remoteGuestInfo: null,
        viewState: null,
        localViewerId: format === '2v2' ? 'a1' : 'host',
        route: 'lobby',
      });
      transport.hostRoom(roomCode, format === '2v2' ? 3 : 1);
    },

    joinOnlineRoom: (rawCode) => {
      const code = rawCode.trim().toUpperCase();
      if (!code) {
        pushToast('Enter a room code first.', 'error');
        return;
      }
      clearCpuTimer();
      activeTransport?.dispose();
      activeTransport = null;
      activeWsTransport?.dispose();
      activeWsTransport = null;
      hostCanonicalState = null;
      const deck = get().decks.find((d) => d.id === get().selectedDeckId) ?? get().decks[0];
      const workerUrl = getConfiguredWorkerUrl();

      if (workerUrl) {
        const ws = new RitualWsTransport({
          onStatusChange: (status, detail) =>
            set({ connectionStatus: status, connectionDetail: detail ?? '' }),
          onMessage: handleCloudflareMessage,
        });
        activeWsTransport = ws;
        set({
          mode: 'online-guest',
          onlineBackend: 'cloudflare',
          onlineFormat: '1v1',
          isSpectator: false,
          spectatorCount: 0,
          turnDeadlineMs: null,
          lobbySeats: [],
          chatMessages: [],
          roomCode: code,
          remoteGuestInfo: null,
          viewState: null,
          localViewerId: 'guest',
          route: 'lobby',
        });
        ws.connect(workerUrl, code, 'guest', '1v1', {
          type: 'HELLO',
          playerName: get().playerName || 'Wandering Hermit',
          deckCards: deck.cards,
          customCards: getCustomCardsUsedInDeck(deck.cards),
          reconnectToken: guestReconnectToken,
        });
        return;
      }

      const transport = new RitualPeerTransport({
        onStatusChange: (status, detail) =>
          set({ connectionStatus: status, connectionDetail: detail ?? '' }),
        onMessage: handleNetMessage,
      });
      activeTransport = transport;
      set({
        mode: 'online-guest',
        onlineBackend: 'peerjs',
        onlineFormat: '1v1',
        lobbySeats: [],
        chatMessages: [],
        roomCode: code,
        remoteGuestInfo: null,
        viewState: null,
        localViewerId: 'guest',
        route: 'lobby',
      });
      transport.joinRoom(code, {
        type: 'HELLO',
        playerName: get().playerName || 'Wandering Hermit',
        deckCards: deck.cards,
        customCards: getCustomCardsUsedInDeck(deck.cards),
        reconnectToken: guestReconnectToken,
      });
    },

    spectateOnlineRoom: (rawCode) => {
      const code = rawCode.trim().toUpperCase();
      if (!code) {
        pushToast('Enter a room code to watch.', 'error');
        return;
      }
      const workerUrl = getConfiguredWorkerUrl();
      if (!workerUrl) {
        pushToast('Live Spectating requires the Cloudflare backend.', 'error');
        return;
      }
      clearCpuTimer();
      activeTransport?.dispose();
      activeTransport = null;
      activeWsTransport?.dispose();
      activeWsTransport = null;
      hostCanonicalState = null;

      const ws = new RitualWsTransport({
        onStatusChange: (status, detail) =>
          set({ connectionStatus: status, connectionDetail: detail ?? '' }),
        onMessage: handleCloudflareMessage,
      });
      activeWsTransport = ws;
      set({
        mode: 'online-guest',
        onlineBackend: 'cloudflare',
        onlineFormat: '1v1',
        isSpectator: true,
        spectatorCount: 0,
        turnDeadlineMs: null,
        lobbySeats: [],
        chatMessages: [],
        roomCode: code,
        remoteGuestInfo: null,
        viewState: null,
        localViewerId: '__spectator__',
        route: 'lobby',
      });
      ws.connect(workerUrl, code, 'spectator', '1v1', {
        type: 'HELLO',
        playerName: get().playerName || 'Spectator',
        deckCards: {},
        reconnectToken: guestReconnectToken,
      });
    },

    setRoomPublic: (isPublic) => {
      set({ roomIsPublic: isPublic });
      if (activeWsTransport && get().mode === 'online-host') {
        activeWsTransport.send({ type: 'SET_ROOM_PUBLIC', isPublic });
      }
    },

    setTurnTimer: (seconds) => {
      set({ turnTimerSeconds: seconds });
      if (activeWsTransport && get().mode === 'online-host') {
        activeWsTransport.send({ type: 'SET_TURN_TIMER', seconds });
      }
    },

    setMatchRules: (patch) => {
      const next = normalizeMatchRules({ ...get().matchRules, ...patch });
      set({ matchRules: next });
      const s = get();
      if (s.mode === 'online-host') {
        if (activeWsTransport) {
          activeWsTransport.send({ type: 'SET_MATCH_RULES', rules: next });
        } else if (s.onlineFormat === '2v2') {
          broadcastLobbySeats(s.lobbySeats);
        }
      }
    },

    resetMatchRules: () => {
      get().setMatchRules({ ...DEFAULT_MATCH_RULES });
    },

    refreshPublicRooms: async (format) => {
      set({ loadingPublicRooms: true });
      try {
        const rooms = await fetchPublicRooms(format);
        set({ publicRooms: rooms, loadingPublicRooms: false });
      } catch {
        set({ loadingPublicRooms: false });
      }
    },

    quickMatchOnline: async (format) => {
      try {
        const res = await requestQuickMatch(format);
        if (res.matched && res.roomCode) {
          pushToast(`Quick Match found! Joining ${res.roomCode}...`);
          get().joinOnlineRoom(res.roomCode);
          return;
        }
      } catch {
        // fall through to hosting a public room
      }
      pushToast(`No open ${format} rooms yet, opening a public room for challengers!`);
      get().hostOnlineRoom(format, true);
    },

    toggleLobbySeatCpu: (seatId) => {
      const s = get();
      if (s.mode !== 'online-host' || s.onlineFormat === '1v1') return;
      if (activeWsTransport) {
        activeWsTransport.send({ type: 'TOGGLE_CPU_SEAT', seatId });
        return;
      }
      const tag = s.cpuDifficulty === 'casual' ? 'Hermit' : 'Archmage';
      const defaultCpuDeck = s.decks[1] ?? s.decks[0];
      const deckCount = Object.values(defaultCpuDeck.cards).reduce((a, b) => a + b, 0);
      const seats = s.lobbySeats.map((st) => {
        if (st.seatId !== seatId || st.kind === 'host' || st.kind === 'guest') return st;
        if (st.kind === 'empty') {
          return {
            ...st,
            kind: 'cpu' as const,
            name: st.seatId === 'a2' ? `Ally ${tag} (CPU)` : `Rival ${tag} (${st.seatId.toUpperCase()} CPU)`,
            deckId: defaultCpuDeck.id,
            deckCount,
          };
        }
        return {
          seatId: st.seatId,
          teamId: st.teamId,
          kind: 'empty' as const,
          name: st.seatId === 'a2' ? 'Open Seat (Ally)' : `Open Seat (${st.seatId.toUpperCase()})`,
        };
      });
      broadcastLobbySeats(seats);
    },

    requestLobbySeatSwap: (targetSeatId) => {
      const s = get();
      if (s.mode === 'online-guest' && s.onlineFormat !== '1v1') {
        if (activeWsTransport) {
          activeWsTransport.send({ type: 'REQUEST_SEAT_SWAP', targetSeatId });
        } else {
          activeTransport?.send({ type: 'REQUEST_SEAT_SWAP', targetSeatId });
        }
      }
    },

    startHostedMatch: () => {
      const s = get();
      if (s.mode !== 'online-host') return;
      if (activeWsTransport) {
        activeWsTransport.send({ type: 'START_MATCH' });
        return;
      }
      const hostDeck = s.decks.find((d) => d.id === s.selectedDeckId) ?? s.decks[0];

      if (s.onlineFormat === '2v2') {
        const emptySeats = s.lobbySeats.filter((st) => st.kind === 'empty');
        if (emptySeats.length > 0) {
          pushToast('Fill all 4 seats (with players or CPUs) before starting the 2v2 Hexagram.', 'error');
          return;
        }
        const fallbackDeck = s.decks[1] ?? s.decks[0];
        const cpuIds: PlayerId[] = [];
        // Seat order in turnOrder MUST alternate teams: a1 -> b1 -> a2 -> b2
        const orderedIds: PlayerId[] = ['a1', 'b1', 'a2', 'b2'];
        const players = orderedIds.map((sid) => {
          const seat = s.lobbySeats.find((st) => st.seatId === sid)!;
          if (seat.kind === 'host') {
            return {
              id: sid,
              name: s.playerName || 'Host Wizard',
              teamId: seat.teamId ?? 'teamA',
              deckCards: hostDeck.cards,
            };
          }
          if (seat.kind === 'guest' && seat.peerId) {
            const peerDeck = remotePeerDecks.get(seat.peerId);
            return {
              id: sid,
              name: seat.name,
              teamId: seat.teamId ?? 'teamB',
              deckCards: peerDeck?.deckCards ?? fallbackDeck.cards,
            };
          }
          cpuIds.push(sid);
          const cpuDeck = s.decks.find((d) => d.id === seat.deckId) ?? fallbackDeck;
          return {
            id: sid,
            name: seat.name,
            teamId: seat.teamId ?? 'teamB',
            deckCards: cpuDeck.cards,
          };
        });

        const canonical = createInitialGameState({
          matchId: `online-2v2-${s.roomCode}-${Date.now()}`,
          format: '2v2',
          rules: s.matchRules,
          skipSetup: cpuIds.length > 0,
          players,
        });
        set({ route: 'duel', cpuPlayerIds: cpuIds, chatMessages: [] });
        syncHostViews(canonical, true);
        return;
      }

      if (!s.remoteGuestInfo) {
        pushToast('Wait for your opponent to connect before dealing.', 'error');
        return;
      }
      const canonical = createInitialGameState({
        matchId: `online-${s.roomCode}-${Date.now()}`,
        rules: s.matchRules,
        players: [
          { id: 'host', name: s.playerName || 'Host Wizard', deckCards: hostDeck.cards },
          { id: 'guest', name: s.remoteGuestInfo.name, deckCards: s.remoteGuestInfo.deckCards },
        ],
      });
      set({ route: 'duel', cpuPlayerIds: [], chatMessages: [] });
      syncHostViews(canonical, true);
    },

    dispatchGameAction: (action, actorOverride) => {
      const s = get();
      if (s.isSpectator) return;
      if (activeWsTransport && (s.mode === 'online-host' || s.mode === 'online-guest')) {
        const sent = activeWsTransport.send({ type: 'GAME_INTENT', action });
        if (!sent) pushToast('Reconnecting to Cloudflare room...', 'error');
        return;
      }
      if (s.mode === 'online-guest') {
        const sent = activeTransport?.send({ type: 'GAME_INTENT', action });
        if (!sent) pushToast('Not connected to host right now.', 'error');
        return;
      }
      if (!hostCanonicalState) return;
      const actor = actorOverride ?? s.localViewerId;
      const res = applyGameAction(hostCanonicalState, actor, action);
      if (res.error) {
        pushToast(res.error, 'error');
      } else {
        syncHostViews(res.state);
      }
    },

    sendMarginaliaPing: (doodle) => {
      const s = get();
      pushToast(`You scribbled: ${doodle}`, 'doodle');
      const msg: NetMessage = {
        type: 'MARGINALIA_PING',
        senderName: s.playerName,
        doodle,
      };
      if (activeWsTransport) activeWsTransport.send(msg);
      else activeTransport?.send(msg);
    },

    sendChatMessage: (rawText, channel = 'all') => {
      const text = rawText.trim();
      if (!text) return;
      const s = get();
      const senderId = s.localViewerId;
      const senderPlayer = s.viewState?.players[senderId];
      const teamId =
        senderPlayer?.teamId ?? s.lobbySeats.find((st) => st.seatId === senderId)?.teamId;
      const entry: ChatEntry = {
        id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        channel: s.viewState?.format === '2v2' || s.onlineFormat === '2v2' ? channel : 'all',
        senderId,
        senderName: senderPlayer?.name || s.playerName || 'Duelist',
        teamId,
        text,
        timestamp: Date.now(),
      };

      if (activeWsTransport && (s.mode === 'online-host' || s.mode === 'online-guest')) {
        activeWsTransport.send({ type: 'CHAT_MESSAGE', entry });
      } else if (s.mode === 'online-host') {
        routeHostChat(entry);
      } else if (s.mode === 'online-guest') {
        activeTransport?.send({ type: 'CHAT_MESSAGE', entry });
      } else {
        appendChatLocal(entry);
      }
    },

    requestRematch: (swapDecks = false) => {
      const s = get();
      const is2v2 = s.viewState?.format === '2v2';
      if (s.mode === 'cpu') {
        const p1Id = s.lastMatchDecks?.p1DeckId ?? s.selectedDeckId;
        const p2Id = s.lastMatchDecks?.p2DeckId ?? s.decks[1]?.id ?? s.decks[0].id;
        if (is2v2) {
          const p3Id = s.decks[2]?.id ?? p1Id;
          s.start2v2CpuMatch(swapDecks ? [p2Id, p1Id, p3Id, p2Id] : [p1Id, p2Id, p3Id, p1Id], s.cpuDifficulty);
        } else {
          s.startCpuMatch(swapDecks ? p2Id : p1Id, swapDecks ? p1Id : p2Id, s.cpuDifficulty);
        }
        pushToast(swapDecks ? 'Decks swapped, new duel dealt!' : 'Fresh duel dealt!');
        return;
      }
      if (s.mode === 'hotseat' || s.mode === 'solo') {
        const p1Id = s.lastMatchDecks?.p1DeckId ?? s.selectedDeckId;
        const p2Id = s.lastMatchDecks?.p2DeckId ?? s.decks[1]?.id ?? s.decks[0].id;
        if (is2v2) {
          const p3Id = s.decks[2]?.id ?? p1Id;
          s.start2v2LocalMatch(s.mode, swapDecks ? [p2Id, p1Id, p3Id, p2Id] : [p1Id, p2Id, p3Id, p1Id]);
        } else {
          s.startLocalMatch(s.mode, swapDecks ? p2Id : p1Id, swapDecks ? p1Id : p2Id);
        }
        pushToast(swapDecks ? 'Decks swapped, new duel dealt!' : 'Fresh duel dealt!');
        return;
      }
      if (s.mode === 'online-host') {
        set({ rematchRequestedBy: null });
        s.startHostedMatch();
        pushToast('Rematch dealt to both duelists!');
        return;
      }
      if (s.mode === 'online-guest') {
        const msg: NetMessage = { type: 'REMATCH_REQUEST', senderName: s.playerName || 'Guest' };
        if (activeWsTransport) activeWsTransport.send(msg);
        else activeTransport?.send(msg);
        pushToast('Rematch request sent to host!');
      }
    },

    leaveMatch: () => {
      clearCpuTimer();
      activeTransport?.dispose();
      activeTransport = null;
      activeWsTransport?.dispose();
      activeWsTransport = null;
      hostCanonicalState = null;
      remotePeerDecks.clear();
      clearRemotePeerCards();
      set({
        mode: 'none',
        onlineFormat: '1v1',
        isSpectator: false,
        spectatorCount: 0,
        turnTimerSeconds: 0,
        turnDeadlineMs: null,
        tutorialActive: false,
        tutorialStepIndex: 0,
        replayFrames: null,
        replayIndex: 0,
        replayTitle: '',
        lobbySeats: [],
        chatMessages: [],
        cpuPlayerIds: [],
        cpuThinking: false,
        viewState: null,
        roomCode: '',
        remoteGuestInfo: null,
        lastMatchDecks: null,
        rematchRequestedBy: null,
        connectionStatus: 'idle',
        connectionDetail: '',
        route: 'home',
      });
    },
  };
});
