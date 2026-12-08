import { create } from 'zustand';
import {
  clearRemotePeerCards,
  getCustomCardsUsedInDeck,
  loadSavedCustomCards,
  persistCustomCards,
  registerRemotePeerCards,
} from '../data/cardLoader';
import { PRESET_DECKS } from '../data/presetDecks';
import { chooseNextCpuAction, CpuDifficulty } from '../engine/cpuAi';
import { applyGameAction, createInitialGameState } from '../engine/reducer';
import { sanitizeStateForPlayer } from '../engine/sanitize';
import { GameAction, GameState, PlayerId, PlayerViewState } from '../engine/state';
import { ConnectionStatus, RitualPeerTransport } from '../net/peerTransport';
import { generateRoomCode, NetMessage } from '../net/protocol';
import { CardDefinition, DeckList } from '../types/card';

export type AppRoute = 'home' | 'lobby' | 'duel' | 'decks' | 'rulebook' | 'forge';
export type SessionMode = 'none' | 'hotseat' | 'solo' | 'cpu' | 'online-host' | 'online-guest';
export type CardVisualStyle = 'grimoire' | 'classic';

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
}

const DEFAULT_SETTINGS: UserSettings = {
  showWizardFlavor: true,
  showDoodlePings: true,
  enableCardTilt: true,
  enablePrismGlaze: true,
  enableSfx: true,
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
let hostCanonicalState: GameState | null = null;
let guestReconnectToken = `tok-${Math.random().toString(36).slice(2, 10)}`;
let cpuTimerId: ReturnType<typeof setTimeout> | null = null;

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

  // Custom Cards (Card Forge)
  customCards: CardDefinition[];
  forgeSeedCardId: string | null;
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
  setCpuDifficulty: (d: CpuDifficulty) => void;
  roomCode: string;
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
  hostOnlineRoom: () => void;
  joinOnlineRoom: (roomCode: string) => void;
  startHostedMatch: () => void;
  dispatchGameAction: (action: GameAction, actorOverride?: PlayerId) => void;
  sendMarginaliaPing: (doodle: string) => void;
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
    if (s.mode !== 'cpu' || !hostCanonicalState) {
      if (s.cpuThinking) set({ cpuThinking: false });
      return;
    }
    const cpuView = sanitizeStateForPlayer(hostCanonicalState, 'cpu');
    const nextAction = chooseNextCpuAction(cpuView, s.cpuDifficulty);
    if (!nextAction) {
      if (s.cpuThinking) set({ cpuThinking: false });
      return;
    }

    set({ cpuThinking: true });
    const delayMs =
      nextAction.type === 'CUT_DECK' || nextAction.type === 'ROLL_INITIATIVE'
        ? 550
        : nextAction.type === 'DECLARE_ATTACK'
          ? 850
          : 680;

    cpuTimerId = setTimeout(() => {
      cpuTimerId = null;
      const cur = get();
      if (cur.mode !== 'cpu' || !hostCanonicalState) {
        set({ cpuThinking: false });
        return;
      }
      const freshView = sanitizeStateForPlayer(hostCanonicalState, 'cpu');
      const actionNow = chooseNextCpuAction(freshView, cur.cpuDifficulty);
      if (!actionNow) {
        set({ cpuThinking: false });
        return;
      }
      const res = applyGameAction(hostCanonicalState, 'cpu', actionNow);
      if (res.error) {
        // Fallback: advance phase if an edge-case action failed so CPU never stalls
        const fallback = applyGameAction(hostCanonicalState, 'cpu', { type: 'ADVANCE_PHASE' });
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

  const syncHostViews = (canonical: GameState, includeCustomCards = false) => {
    hostCanonicalState = canonical;
    const mode = get().mode;
    if (mode === 'online-host') {
      const hostView = sanitizeStateForPlayer(canonical, 'host');
      const guestView = sanitizeStateForPlayer(canonical, 'guest');
      set({ viewState: hostView, localViewerId: 'host' });
      const hostDeck = get().decks.find((d) => d.id === get().selectedDeckId) ?? get().decks[0];
      activeTransport?.send({
        type: 'STATE_SYNC',
        view: guestView,
        ...(includeCustomCards ? { customCards: getCustomCardsUsedInDeck(hostDeck.cards) } : {}),
      });
    } else if (mode === 'cpu') {
      set({ viewState: sanitizeStateForPlayer(canonical, 'p1'), localViewerId: 'p1' });
      scheduleCpuStepIfNeeded();
    } else {
      const viewer = get().localViewerId;
      set({ viewState: sanitizeStateForPlayer(canonical, viewer) });
    }
  };

  const handleNetMessage = (msg: NetMessage) => {
    const state = get();
    if (msg.type === 'HELLO' && state.mode === 'online-host') {
      if (msg.customCards && msg.customCards.length > 0) {
        registerRemotePeerCards(msg.customCards);
      }
      set({
        remoteGuestInfo: { name: msg.playerName, deckCards: msg.deckCards },
        connectionDetail: `${msg.playerName} joined the circle!`,
      });
      pushToast(`${msg.playerName} pulled up a mossy stump and joined!`);
      activeTransport?.send({
        type: 'LOBBY_READY',
        hostName: state.playerName,
        guestName: msg.playerName,
        roomCode: state.roomCode,
      });
      // If match already running (reconnect!), immediately re-sync state!
      if (hostCanonicalState) {
        const hostDeck = state.decks.find((d) => d.id === state.selectedDeckId) ?? state.decks[0];
        activeTransport?.send({
          type: 'STATE_SYNC',
          view: sanitizeStateForPlayer(hostCanonicalState, 'guest'),
          customCards: getCustomCardsUsedInDeck(hostDeck.cards),
        });
      }
      return;
    }

    if (msg.type === 'LOBBY_READY' && state.mode === 'online-guest') {
      set({
        connectionDetail: `Connected to ${msg.hostName}'s circle (${msg.roomCode}). Waiting for host to deal...`,
      });
      return;
    }

    if (msg.type === 'STATE_SYNC' && state.mode === 'online-guest') {
      if (msg.customCards && msg.customCards.length > 0) {
        registerRemotePeerCards(msg.customCards);
      }
      set({
        viewState: msg.view,
        localViewerId: 'guest',
        route: 'duel',
      });
      return;
    }

    if (msg.type === 'GAME_INTENT' && state.mode === 'online-host') {
      if (!hostCanonicalState) return;
      const result = applyGameAction(hostCanonicalState, 'guest', msg.action);
      if (result.error) {
        activeTransport?.send({ type: 'ACTION_ERROR', message: result.error });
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
    setSelectedDeckId: (id) => set({ selectedDeckId: id }),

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
    setCpuDifficulty: (cpuDifficulty) => set({ cpuDifficulty }),
    roomCode: '',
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

    hostOnlineRoom: () => {
      activeTransport?.dispose();
      hostCanonicalState = null;
      const roomCode = generateRoomCode();
      const transport = new RitualPeerTransport({
        onStatusChange: (status, detail) =>
          set({ connectionStatus: status, connectionDetail: detail ?? '' }),
        onMessage: handleNetMessage,
      });
      activeTransport = transport;
      set({
        mode: 'online-host',
        roomCode,
        remoteGuestInfo: null,
        viewState: null,
        localViewerId: 'host',
        route: 'lobby',
      });
      transport.hostRoom(roomCode);
    },

    joinOnlineRoom: (rawCode) => {
      const code = rawCode.trim().toUpperCase();
      if (!code) {
        pushToast('Enter a room code first.', 'error');
        return;
      }
      activeTransport?.dispose();
      hostCanonicalState = null;
      const deck = get().decks.find((d) => d.id === get().selectedDeckId) ?? get().decks[0];

      const transport = new RitualPeerTransport({
        onStatusChange: (status, detail) =>
          set({ connectionStatus: status, connectionDetail: detail ?? '' }),
        onMessage: handleNetMessage,
      });
      activeTransport = transport;
      set({
        mode: 'online-guest',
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

    startHostedMatch: () => {
      const s = get();
      if (s.mode !== 'online-host' || !s.remoteGuestInfo) {
        pushToast('Wait for your opponent to connect before dealing.', 'error');
        return;
      }
      const hostDeck = s.decks.find((d) => d.id === s.selectedDeckId) ?? s.decks[0];
      const canonical = createInitialGameState({
        matchId: `online-${s.roomCode}-${Date.now()}`,
        players: [
          { id: 'host', name: s.playerName || 'Host Wizard', deckCards: hostDeck.cards },
          { id: 'guest', name: s.remoteGuestInfo.name, deckCards: s.remoteGuestInfo.deckCards },
        ],
      });
      set({ route: 'duel' });
      syncHostViews(canonical, true);
    },

    dispatchGameAction: (action, actorOverride) => {
      const s = get();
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
      activeTransport?.send({
        type: 'MARGINALIA_PING',
        senderName: s.playerName,
        doodle,
      });
    },

    requestRematch: (swapDecks = false) => {
      const s = get();
      if (s.mode === 'cpu') {
        const p1Id = s.lastMatchDecks?.p1DeckId ?? s.selectedDeckId;
        const p2Id = s.lastMatchDecks?.p2DeckId ?? s.decks[1]?.id ?? s.decks[0].id;
        s.startCpuMatch(swapDecks ? p2Id : p1Id, swapDecks ? p1Id : p2Id, s.cpuDifficulty);
        pushToast(swapDecks ? 'Decks swapped — new duel dealt!' : 'Fresh duel dealt!');
        return;
      }
      if (s.mode === 'hotseat' || s.mode === 'solo') {
        const p1Id = s.lastMatchDecks?.p1DeckId ?? s.selectedDeckId;
        const p2Id = s.lastMatchDecks?.p2DeckId ?? s.decks[1]?.id ?? s.decks[0].id;
        s.startLocalMatch(s.mode, swapDecks ? p2Id : p1Id, swapDecks ? p1Id : p2Id);
        pushToast(swapDecks ? 'Decks swapped — new duel dealt!' : 'Fresh duel dealt!');
        return;
      }
      if (s.mode === 'online-host') {
        set({ rematchRequestedBy: null });
        s.startHostedMatch();
        pushToast('Rematch dealt to both duelists!');
        return;
      }
      if (s.mode === 'online-guest') {
        activeTransport?.send({ type: 'REMATCH_REQUEST', senderName: s.playerName || 'Guest' });
        pushToast('Rematch request sent to host!');
      }
    },

    leaveMatch: () => {
      clearCpuTimer();
      activeTransport?.dispose();
      activeTransport = null;
      hostCanonicalState = null;
      clearRemotePeerCards();
      set({
        mode: 'none',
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
