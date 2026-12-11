import React from 'react';
import { CardDefinition } from '../types/card';
import { getConfiguredWorkerUrl } from './wsTransport';

const CREATOR_KEY = 'ritual-duel-creator-passcode-v1';
const CREATOR_EVENT = 'ritual-duel-creator-change';

export function getStoredPasscode(): string {
  try {
    return localStorage.getItem(CREATOR_KEY) ?? '';
  } catch {
    return '';
  }
}

function setStoredPasscode(code: string): void {
  try {
    if (code) localStorage.setItem(CREATOR_KEY, code);
    else localStorage.removeItem(CREATOR_KEY);
  } catch {
    // ignore
  }
  window.dispatchEvent(new Event(CREATOR_EVENT));
}

/** Reactive passcode: non-empty means Creator Mode was verified on this device. */
export function useCreatorPasscode(): string {
  const [code, setCode] = React.useState(getStoredPasscode);
  React.useEffect(() => {
    const sync = () => setCode(getStoredPasscode());
    window.addEventListener(CREATOR_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(CREATOR_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  return code;
}

function base(): string {
  const b = getConfiguredWorkerUrl();
  if (!b) throw new Error('Cloudflare backend URL is not configured.');
  return b;
}

async function readError(res: Response, fallback: string): Promise<Error> {
  const err = (await res.json().catch(() => ({}))) as { error?: string };
  return new Error(err.error || `${fallback} (${res.status})`);
}

/** Returns true when valid; stores the passcode on success. */
export async function verifyCreatorPasscode(passcode: string): Promise<boolean> {
  const res = await fetch(`${base()}/api/creator/verify`, {
    method: 'POST',
    headers: { 'X-Creator-Passcode': passcode },
  });
  if (res.status === 401) return false;
  if (!res.ok) throw await readError(res, 'Could not verify passcode');
  setStoredPasscode(passcode);
  return true;
}

export function lockCreatorMode(): void {
  setStoredPasscode('');
}

/** Resizes to max 1024px on the long edge and re-encodes as WebP (JPEG fallback). */
export async function compressArt(file: File, maxDim = 1024): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Could not read "${file.name}".`));
      el.src = url;
    });
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is not available.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const toBlob = (type: string, q: number) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, q));
    const webp = await toBlob('image/webp', 0.85);
    if (webp && webp.type === 'image/webp') return webp;
    const jpg = await toBlob('image/jpeg', 0.86);
    if (!jpg) throw new Error('Could not compress image.');
    return jpg;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function uploadCardArt(blob: Blob, cardId: string, passcode: string): Promise<string> {
  const res = await fetch(`${base()}/api/creator/art`, {
    method: 'POST',
    headers: {
      'Content-Type': blob.type || 'image/webp',
      'X-Creator-Passcode': passcode,
      'X-Card-Id': cardId,
    },
    body: blob,
  });
  if (!res.ok) throw await readError(res, 'Art upload failed');
  const data = (await res.json()) as { url: string };
  return data.url;
}

export async function publishOfficialCards(
  entries: (CardDefinition | { id: string; artUrl: string })[],
  passcode: string
): Promise<string[]> {
  const res = await fetch(`${base()}/api/creator/cards`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Creator-Passcode': passcode },
    body: JSON.stringify({ cards: entries }),
  });
  if (!res.ok) throw await readError(res, 'Publish failed');
  const data = (await res.json()) as { savedIds: string[] };
  return data.savedIds;
}

export async function revertOfficialCard(id: string, passcode: string): Promise<void> {
  const res = await fetch(`${base()}/api/creator/cards/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { 'X-Creator-Passcode': passcode },
  });
  if (!res.ok) throw await readError(res, 'Revert failed');
}
