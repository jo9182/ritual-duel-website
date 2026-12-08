/**
 * Lightweight, zero-asset Web Audio tabletop SFX synthesizer for Ritual Duel.
 * Designed around warm paper-and-wood transients (no harsh sine beeps, click-free envelopes).
 */

export type SfxKind = 'cardSlide' | 'cardFlip' | 'diceRoll' | 'combatHit' | 'trapSnap' | 'phaseStamp';

let sharedCtx: AudioContext | null = null;
let noiseBuffer: AudioBuffer | null = null;
const decodedBankBuffers = new Map<SfxKind, AudioBuffer>();
const loadingBankBuffers = new Set<SfxKind>();

const SFX_URLS: Record<SfxKind, string> = {
  cardSlide: './sfx/cardSlide.mp3',
  cardFlip: './sfx/cardFlip.mp3',
  diceRoll: './sfx/diceRoll.mp3',
  combatHit: './sfx/combatHit.mp3',
  trapSnap: './sfx/trapSnap.mp3',
  phaseStamp: './sfx/phaseStamp.mp3',
};

function ensureBankBufferLoaded(ctx: AudioContext, kind: SfxKind): void {
  if (decodedBankBuffers.has(kind) || loadingBankBuffers.has(kind)) return;
  loadingBankBuffers.add(kind);
  fetch(SFX_URLS[kind])
    .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error('not ok'))))
    .then((arr) => ctx.decodeAudioData(arr))
    .then((buf) => {
      decodedBankBuffers.set(kind, buf);
    })
    .catch(() => {
      // Fallback synth will handle playback if sample unavailable
    })
    .finally(() => {
      loadingBankBuffers.delete(kind);
    });
}

function preloadAllBankSfx(ctx: AudioContext): void {
  (Object.keys(SFX_URLS) as SfxKind[]).forEach((k) => ensureBankBufferLoaded(ctx, k));
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedCtx) {
    sharedCtx = new AudioCtx();
  }
  if (sharedCtx.state === 'suspended') {
    void sharedCtx.resume();
  }
  return sharedCtx;
}

/** 1-second warm pink-tilted noise buffer for paper/cardstock friction */
function getWarmNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noiseBuffer && noiseBuffer.sampleRate === ctx.sampleRate) return noiseBuffer;
  const length = ctx.sampleRate;
  const buf = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buf.getChannelData(0);
  // Paul Kellet's pink-noise filter approximation for softer paper texture
  let b0 = 0, b1 = 0, b2 = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99765 * b0 + white * 0.099046;
    b1 = 0.96300 * b1 + white * 0.2965164;
    b2 = 0.57000 * b2 + white * 1.0526913;
    data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.1848) * 0.18));
  }
  noiseBuffer = buf;
  return buf;
}

function playFilteredNoise(
  ctx: AudioContext,
  start: number,
  dur: number,
  freqStart: number,
  freqEnd: number,
  q: number,
  gainPeak: number,
  attack = 0.006
): void {
  const src = ctx.createBufferSource();
  src.buffer = getWarmNoiseBuffer(ctx);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.setValueAtTime(q, start);
  filter.frequency.setValueAtTime(freqStart, start);
  if (freqEnd !== freqStart) {
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), start + dur);
  }
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(gainPeak, start + Math.min(attack, dur * 0.4));
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);
  src.start(start, Math.random() * 0.5, dur + 0.02);
}

function playWoodBody(
  ctx: AudioContext,
  start: number,
  dur: number,
  freqStart: number,
  freqEnd: number,
  gainPeak: number,
  type: OscillatorType = 'triangle'
): void {
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(freqStart, start);
  if (freqEnd !== freqStart) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), start + dur);
  }
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(900, start);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(gainPeak, start + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

  osc.connect(lp);
  lp.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + dur + 0.02);
}

function playDecodedBuffer(ctx: AudioContext, buf: AudioBuffer): void {
  const src = ctx.createBufferSource();
  src.buffer = buf;
  // Subtle ±3% pitch variation so repeated card plays never feel robotic
  src.playbackRate.value = 0.97 + Math.random() * 0.06;
  const gain = ctx.createGain();
  gain.gain.value = 0.85;
  src.connect(gain);
  gain.connect(ctx.destination);
  src.start();
}

export function playTableSfx(kind: SfxKind, enabled = true): void {
  if (!enabled) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    preloadAllBankSfx(ctx);

    // Prefer rendered earshot CC0-fitted sample buffer for crisp tabletop realism
    const bankBuf = decodedBankBuffers.get(kind);
    if (bankBuf) {
      playDecodedBuffer(ctx, bankBuf);
      return;
    }

    // First-play fast path: fetch & play immediately so the first click uses the bank sample
    fetch(SFX_URLS[kind])
      .then((res) => (res.ok ? res.arrayBuffer() : Promise.reject(new Error('not ok'))))
      .then((arr) => ctx.decodeAudioData(arr))
      .then((buf) => {
        decodedBankBuffers.set(kind, buf);
        playDecodedBuffer(ctx, buf);
      })
      .catch(() => {
        playSynthFallback(ctx, kind);
      });
    return;
  } catch {
    // Ignore autoplay/context errors in restricted environments
  }
}

function playSynthFallback(ctx: AudioContext, kind: SfxKind): void {
  try {
    const now = ctx.currentTime + 0.005;

    switch (kind) {
      case 'cardSlide': {
        // Soft cardstock brush across parchment + subtle table set-down
        playFilteredNoise(ctx, now, 0.095, 900, 1750, 1.4, 0.44, 0.012);
        playWoodBody(ctx, now + 0.028, 0.045, 145, 92, 0.22);
        break;
      }
      case 'cardFlip': {
        // Crisp parchment snap + light wooden tap
        playFilteredNoise(ctx, now, 0.068, 1700, 1150, 1.9, 0.48, 0.005);
        playWoodBody(ctx, now + 0.014, 0.038, 225, 130, 0.24);
        break;
      }
      case 'diceRoll': {
        // Four damped wooden die bounces
        const hits = [0, 0.062, 0.118, 0.182];
        const freqs = [430, 510, 385, 455];
        const amps = [0.22, 0.17, 0.13, 0.09];
        hits.forEach((offset, i) => {
          playWoodBody(ctx, now + offset, 0.042, freqs[i], freqs[i] * 0.62, amps[i]);
          playFilteredNoise(ctx, now + offset, 0.028, 1300 + i * 160, 850, 2.2, amps[i] * 0.7, 0.003);
        });
        break;
      }
      case 'combatHit': {
        // Damped heavy wood thump + sharp ink/paper impact
        playWoodBody(ctx, now, 0.145, 128, 52, 0.34, 'sine');
        playFilteredNoise(ctx, now, 0.062, 1150, 520, 1.3, 0.30, 0.004);
        break;
      }
      case 'trapSnap': {
        // Wax-seal crack + secondary wooden snap
        playFilteredNoise(ctx, now, 0.045, 2200, 900, 2.4, 0.34, 0.003);
        playWoodBody(ctx, now, 0.065, 310, 140, 0.22);
        playFilteredNoise(ctx, now + 0.052, 0.075, 1400, 620, 1.8, 0.24, 0.004);
        playWoodBody(ctx, now + 0.052, 0.095, 175, 82, 0.24);
        break;
      }
      case 'phaseStamp': {
        // Soft ink-pad stamp thud
        playWoodBody(ctx, now, 0.092, 168, 86, 0.22, 'triangle');
        playFilteredNoise(ctx, now, 0.048, 720, 420, 1.6, 0.14, 0.006);
        break;
      }
    }
  } catch {
    // Ignore autoplay/context errors in restricted environments
  }
}
