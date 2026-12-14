import { GameAction, GameFormat, MatchRules, PlayerId, PlayerViewState, TeamId } from '../engine/state';
import { CardDefinition } from '../types/card';

export interface LobbySeatInfo {
  seatId: PlayerId;
  teamId?: TeamId;
  kind: 'host' | 'guest' | 'cpu' | 'empty';
  name: string;
  peerId?: string;
  deckId?: string;
  deckCount?: number;
}

export interface ChatEntry {
  id: string;
  channel: 'all' | 'team';
  senderId: PlayerId;
  senderName: string;
  teamId?: TeamId;
  text: string;
  timestamp: number;
}

export type NetMessage =
  | {
      type: 'HELLO';
      playerName: string;
      deckCards: Record<string, number>;
      customCards?: CardDefinition[];
      reconnectToken: string;
    }
  | {
      type: 'LOBBY_READY';
      hostName: string;
      guestName: string;
      roomCode: string;
    }
  | {
      type: 'LOBBY_STATE';
      format: GameFormat;
      roomCode: string;
      assignedSeatId: PlayerId;
      seats: LobbySeatInfo[];
      isPublic?: boolean;
      turnTimerSeconds?: 0 | 60 | 90;
      rules?: MatchRules;
    }
  | {
      type: 'REQUEST_SEAT_SWAP';
      targetSeatId: PlayerId;
    }
  | {
      type: 'TOGGLE_CPU_SEAT';
      seatId: PlayerId;
    }
  | {
      type: 'SET_CPU_DIFFICULTY';
      difficulty: 'casual' | 'tactical';
    }
  | {
      type: 'UPDATE_DECK';
      playerName: string;
      deckCards: Record<string, number>;
      customCards?: CardDefinition[];
    }
  | {
      type: 'START_MATCH';
    }
  | {
      type: 'SET_ROOM_PUBLIC';
      isPublic: boolean;
    }
  | {
      type: 'SET_TURN_TIMER';
      seconds: 0 | 60 | 90;
    }
  | {
      type: 'SET_MATCH_RULES';
      rules: MatchRules;
    }
  | {
      type: 'STATE_SYNC';
      seatId: PlayerId;
      view: PlayerViewState;
      customCards?: CardDefinition[];
      isSpectator?: boolean;
      spectatorCount?: number;
      turnDeadlineMs?: number | null;
    }
  | {
      type: 'GAME_INTENT';
      action: GameAction;
    }
  | {
      type: 'ACTION_ERROR';
      message: string;
    }
  | {
      type: 'MARGINALIA_PING';
      senderName: string;
      doodle: string;
    }
  | {
      type: 'CHAT_MESSAGE';
      entry: ChatEntry;
    }
  | {
      type: 'REMATCH_REQUEST';
      senderName: string;
    };

const WOODS_WORDS = [
  'MOSS',
  'FERN',
  'TOAD',
  'MIST',
  'BARK',
  'RUNE',
  'SPORE',
  'PINE',
  'OWL',
  'ASH',
  'INK',
  'WAX',
];

export function generateRoomCode(): string {
  const word = WOODS_WORDS[Math.floor(Math.random() * WOODS_WORDS.length)];
  const num = Math.floor(1000 + Math.random() * 9000);
  return `${word}-${num}`;
}

export function roomCodeToPeerId(roomCode: string): string {
  const clean = roomCode.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  return `ritual-duel-v1-${clean}`;
}

export function buildInviteUrl(roomCode: string): string {
  const loc = (globalThis as { location?: { origin: string; pathname: string } }).location;
  const base = loc ? `${loc.origin}${loc.pathname}` : '';
  return `${base}#join=${encodeURIComponent(roomCode.trim().toUpperCase())}`;
}

export function parseJoinCodeFromHash(): string | null {
  const loc = (globalThis as { location?: { hash: string } }).location;
  const hash = loc?.hash ?? '';
  const match = hash.match(/join=([A-Za-z0-9-]+)/i);
  return match ? decodeURIComponent(match[1]).toUpperCase() : null;
}
