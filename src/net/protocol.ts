import { GameAction, PlayerViewState } from '../engine/state';
import { CardDefinition } from '../types/card';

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
      type: 'STATE_SYNC';
      view: PlayerViewState;
      customCards?: CardDefinition[];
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
  const base = `${window.location.origin}${window.location.pathname}`;
  return `${base}#join=${encodeURIComponent(roomCode.trim().toUpperCase())}`;
}

export function parseJoinCodeFromHash(): string | null {
  const hash = window.location.hash;
  const match = hash.match(/join=([A-Za-z0-9-]+)/i);
  return match ? decodeURIComponent(match[1]).toUpperCase() : null;
}
