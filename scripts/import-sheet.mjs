#!/usr/bin/env node
/**
 * Converts a TSV exported from Jonah Barlow's "Card list RD" Google Sheet
 * into Ritual Duel's validated JSON format.
 *
 * Usage:
 *   node scripts/import-sheet.mjs path/to/card_list_rd.tsv [--merge-supplements]
 */
import fs from 'node:fs';
import path from 'node:path';

const inputPath = process.argv[2];
if (!inputPath) {
  console.error('Usage: node scripts/import-sheet.mjs <path-to-tsv> [--write]');
  process.exit(1);
}

const raw = fs.readFileSync(inputPath, 'utf8');
const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);

const headerIdx = lines.findIndex((l) => l.toLowerCase().includes('\tname\t'));
if (headerIdx === -1) {
  console.error('Could not find header row containing "name" column.');
  process.exit(1);
}

const headers = lines[headerIdx].split('\t').map((h) => h.trim().toLowerCase());
const col = (row, name) => {
  const idx = headers.indexOf(name);
  return idx >= 0 ? (row[idx] ?? '').trim() : '';
};

function slugify(str) {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function parseElement(rawEl) {
  const lower = rawEl.toLowerCase();
  for (const el of ['fire', 'wood', 'earth', 'metal', 'water']) {
    if (lower.startsWith(el)) return el;
  }
  return 'none';
}

function parseLevel(rawLv) {
  const m = rawLv.match(/(\d)/);
  const n = m ? Number(m[1]) : 1;
  return Math.min(5, Math.max(1, n));
}

function parseArt(rawArt) {
  if (!rawArt || rawArt.toLowerCase() === 's') return undefined;
  const parts = rawArt.split(',').map((p) => p.trim());
  const filename = parts[0];
  if (!filename || !/\.(jpg|jpeg|png|webp)$/i.test(filename)) return undefined;
  const art = { filename };
  if (parts[1] && !Number.isNaN(Number(parts[1]))) art.focalX = Number(parts[1]);
  if (parts[2] && !Number.isNaN(Number(parts[2]))) art.focalY = Number(parts[2]);
  if (parts[3] && !Number.isNaN(Number(parts[3]))) art.zoom = Number(parts[3]);
  return art;
}

function detectKeywords(text) {
  const found = [];
  const add = (id, value) => {
    if (!found.some((k) => k.id === id)) found.push(value !== undefined ? { id, value } : { id });
  };
  const checks = [
    ['Landbreaker', /\blandbreaker\b/i],
    ['Recall', /\brecall\b/i],
    ['Dredge', /\bdredge\b/i],
    ['Call', /\bcall\b/i],
    ['Healing', /\bhealing\b/i],
    ['Blocker', /\bblocker\b/i],
    ['Slowstrike', /\bslowstrike\b/i],
    ['Swiftstrike', /\bswiftstrike\b/i],
    ['Vendetta', /\bvendetta\b/i],
    ['Unblockable', /\bunblockable\b/i],
    ['Tribute', /\btribute\b/i],
    ['Lifelink', /\blifelink\b/i],
    ['Soullink', /\bsoullink\b/i],
    ['Unhealable', /\bunheal(able|ing)\b/i],
    ['Immortal', /\bimmortal\b/i],
    ['Transform', /\btransform\b/i],
  ];
  for (const [id, re] of checks) {
    if (re.test(text)) add(id);
  }
  const diss = text.match(/dissipation\s+(\d+)/i);
  if (diss) add('Dissipation', Number(diss[1]));
  const scry = text.match(/scry\s+(\d+)/i);
  if (scry) add('Scry', Number(scry[1]));
  const swarm = text.match(/swarming\s*[*_\s]*([a-z0-9-]+)/i);
  if (swarm) add('Swarming', swarm[1]);
  const trans = text.match(/transformation\s*\(([^)]+)\)/i);
  if (trans) add('Transformation', trans[1].trim());
  const gear = text.match(/gear\s*\[([^\]]+)\]/i);
  if (gear) add('Gear', gear[1].trim());
  return found;
}

function splitEffectAndQuote(rawEffect) {
  const parts = rawEffect
    .split(/\s*\/\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  let quote;
  let quoteAuthor;
  const effectParts = [];

  for (const part of parts) {
    const cleaned = part.replace(/^\*+|\*+$/g, '').trim();
    const qm = cleaned.match(/^"([^"]+)"\s*(?:-\s*(.+))?$/);
    if (qm) {
      quote = qm[1].trim();
      if (qm[2]) quoteAuthor = qm[2].replace(/\*+$/g, '').trim();
    } else {
      effectParts.push(part.replace(/\*/g, '').replace(/__/g, '').trim());
    }
  }
  return { effectText: effectParts.join(' '), quote, quoteAuthor };
}

const cards = [];
for (let i = headerIdx + 1; i < lines.length; i++) {
  const row = lines[i].split('\t');
  const name = col(row, 'name');
  if (!name) continue;
  const rawEffect = col(row, 'effect');
  const { effectText, quote, quoteAuthor } = splitEffectAndQuote(rawEffect);
  const lore = col(row, 'family')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const attack = Number(col(row, 'attack'));
  const fortitude = Number(col(row, 'fortitude'));
  const type = Number.isFinite(attack) && col(row, 'attack') !== '' ? 'spirit' : 'magic';

  const card = {
    id: slugify(name),
    name,
    type,
    level: parseLevel(col(row, 'level')),
    element: parseElement(col(row, 'element')),
    ...(type === 'spirit' ? { attack, fortitude } : {}),
    keywords: detectKeywords(rawEffect),
    effectText,
    ...(quote ? { quote } : {}),
    ...(quoteAuthor ? { quoteAuthor } : {}),
    lore,
    ...(parseArt(col(row, 'card image')) ? { art: parseArt(col(row, 'card image')) } : {}),
  };
  cards.push(card);
}

console.log(`Parsed ${cards.length} cards from ${path.basename(inputPath)}.`);
if (process.argv.includes('--write')) {
  const outPath = path.resolve(process.cwd(), 'src/data/cards.json');
  fs.writeFileSync(outPath, JSON.stringify(cards, null, 2) + '\n', 'utf8');
  console.log(`Wrote ${outPath}`);
} else {
  console.log(JSON.stringify(cards.slice(0, 3), null, 2));
}
