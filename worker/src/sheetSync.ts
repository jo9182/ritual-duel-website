import { BUILTIN_CARDS, CardDefinitionSchema } from '../../src/data/cardLoader';
import { CardDefinition, CardKeyword, Element, KeywordId } from '../../src/types/card';

export const OFFICIAL_SHEET_ID = '15Wy79UBei-aBJg5jzYeuuy3_TGANhfGaBTKvKq5V3pY';
export const OFFICIAL_SHEET_CSV_URL = `https://docs.google.com/spreadsheets/d/${OFFICIAL_SHEET_ID}/gviz/tq?tqx=out:csv&gid=0`;

/** RFC-4180 compliant CSV parser that properly handles quoted multi-line fields and escaped quotes */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function slugify(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

function parseElement(rawEl: string): Element {
  const lower = rawEl.toLowerCase();
  for (const el of ['fire', 'wood', 'earth', 'metal', 'water'] as const) {
    if (lower.startsWith(el)) return el;
  }
  return 'none';
}

function parseLevel(rawLv: string): 1 | 2 | 3 | 4 | 5 {
  const m = rawLv.match(/(\d)/);
  const n = m ? Number(m[1]) : 1;
  return Math.min(5, Math.max(1, n)) as 1 | 2 | 3 | 4 | 5;
}

function detectKeywords(text: string, lore: string[]): CardKeyword[] {
  const found: CardKeyword[] = [];
  const add = (id: KeywordId, value?: string | number) => {
    if (!found.some((k) => k.id === id)) {
      found.push(value !== undefined ? { id, value } : { id });
    }
  };
  const checks: [KeywordId, RegExp][] = [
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
    ['Destruction', /\bdestruction\b/i],
  ];
  for (const [id, re] of checks) {
    if (re.test(text)) add(id);
  }
  // Match Dissipation (including Jonah's common sheet spelling "dissepastion") & parameterized X values
  const plainText = text.replace(/[*_]/g, '');
  const diss = plainText.match(/\bdiss[ie]pa[st]\w*\s+(\d+|x)\b/i);
  if (diss) add('Dissipation', /^\d+$/.test(diss[1]) ? Number(diss[1]) : 'X');
  const scry = plainText.match(/\bscry\s+(\d+|x)\b/i);
  if (scry) add('Scry', /^\d+$/.test(scry[1]) ? Number(scry[1]) : 'X');
  const mill = plainText.match(/\bmill\s+(\d+|x)\b/i);
  if (mill) add('Mill', /^\d+$/.test(mill[1]) ? Number(mill[1]) : 'X');
  const swarm = plainText.match(/\bswarming\s+([a-z0-9-]+)/i);
  if (swarm) add('Swarming', swarm[1]);
  const trans = plainText.match(/\btransformation\s*\(([^)]+)\)/i);
  if (trans) add('Transformation', trans[1].trim());
  const gear = plainText.match(/\bgear\s*[\[(]([^\]\)]+)[\])]/i);
  if (gear) add('Gear', gear[1].trim());
  if (lore.some((l) => l.toLowerCase() === 'land')) add('Land');
  if (lore.some((l) => l.toLowerCase() === 'action')) add('Action');
  return found;
}

function splitEffectAndQuote(rawEffect: string): {
  effectText: string;
  quote?: string;
  quoteAuthor?: string;
} {
  // Split on "/" dividers OR blank lines so quotes separated by newlines or "/" both separate cleanly
  const chunks = rawEffect
    .split(/\s*\/\s*|\r?\n\s*\r?\n/)
    .flatMap((chunk) => {
      // Also split if a trailing line inside a chunk starts with a quoted flavor line (*"..." or "...")
      const lines = chunk.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const out: string[] = [];
      let buf: string[] = [];
      for (const line of lines) {
        const plain = line.replace(/[*_]/g, '').trim();
        if (/^["“][^"”]+["”]/.test(plain)) {
          if (buf.length > 0) {
            out.push(buf.join(' '));
            buf = [];
          }
          out.push(line);
        } else {
          buf.push(line);
        }
      }
      if (buf.length > 0) out.push(buf.join(' '));
      return out;
    })
    .map((p) => p.trim())
    .filter(Boolean);

  let quote: string | undefined;
  let quoteAuthor: string | undefined;
  const effectParts: string[] = [];

  for (const part of chunks) {
    const cleaned = part.replace(/\*/g, '').replace(/__/g, '').trim();
    const qm = cleaned.match(/^["“]([^"”]+)["”]\s*(?:[-–—~]\s*(.+))?$/);
    if (qm) {
      quote = qm[1].trim();
      if (qm[2]) quoteAuthor = qm[2].trim();
    } else {
      effectParts.push(cleaned);
    }
  }
  return { effectText: effectParts.join(' '), quote, quoteAuthor };
}

export interface SheetSyncResult {
  cards: CardDefinition[];
  totalParsed: number;
  addedIds: string[];
  updatedIds: string[];
}

/**
 * Fetches Jonah's live "Card list RD" Google Sheet CSV, parses Spirits/Magic/Traps/Lands,
 * preserves local curated artwork and hidden tokens, and returns the merged official card list.
 */
export async function syncCardsFromGoogleSheet(): Promise<SheetSyncResult> {
  const res = await fetch(OFFICIAL_SHEET_CSV_URL, {
    headers: { 'User-Agent': 'RitualDuelSync/1.0' },
  });
  if (!res.ok) {
    throw new Error(`Google Sheet fetch failed (${res.status}).`);
  }
  const csvText = await res.text();
  const rows = parseCsv(csvText);

  const headerIdx = rows.findIndex((r) =>
    r.some((cell) => cell.trim().toLowerCase() === 'name') &&
    r.some((cell) => cell.trim().toLowerCase() === 'effect')
  );
  if (headerIdx < 0) {
    throw new Error('Could not find header row ("name" & "effect") in Card list RD.');
  }

  const headers = rows[headerIdx].map((h) => h.trim().toLowerCase());
  const col = (row: string[], key: string): string => {
    const idx = headers.indexOf(key);
    return idx >= 0 ? (row[idx] ?? '').trim() : '';
  };

  const builtinById = new Map(BUILTIN_CARDS.map((c) => [c.id, c]));
  const parsedMap = new Map<string, CardDefinition>();
  const addedIds: string[] = [];
  const updatedIds: string[] = [];

  let currentSection: 'spirit' | 'magic' | 'trap' = 'spirit';

  for (let i = headerIdx + 1; i < rows.length; i++) {
    const row = rows[i];
    const nameRaw = col(row, 'name');
    if (!nameRaw) continue;

    const lowerName = nameRaw.toLowerCase();
    // Skip section divider rows while tracking card type section
    if (lowerName === 'traps' || lowerName === 'trap cards') {
      currentSection = 'trap';
      continue;
    }
    if (lowerName === 'magic' || lowerName === 'magic cards' || lowerName === 'lands') {
      currentSection = 'magic';
      continue;
    }
    if (lowerName === 'spirits' || lowerName === 'name') {
      currentSection = 'spirit';
      continue;
    }

    const rawEffect = col(row, 'effect');
    const rawLevel = col(row, 'level');
    if (!rawEffect && !rawLevel) continue;

    // Preserve curated ID aliases (e.g. Explosive Letter rename & minor sheet typos)
    const ID_ALIASES: Record<string, string> = {
      'pipe-bomb': 'explosive-letter',
      'deep-one-harbenger': 'deep-one-harbinger',
    };
    const rawSlug = slugify(nameRaw);
    const id = ID_ALIASES[rawSlug] ?? rawSlug;
    const displayName = id === 'explosive-letter' ? 'Explosive Letter' : nameRaw;
    const existing = builtinById.get(id);

    const { effectText, quote, quoteAuthor } = splitEffectAndQuote(rawEffect);
    const lore = col(row, 'family')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const rawAtk = col(row, 'attack');
    const rawFort = col(row, 'fortitude');
    const rawEl = col(row, 'element');
    const atkNum = Number(rawAtk);
    const fortNum = Number(rawFort);
    const isLandRow = lore.some((l) => l.toLowerCase() === 'land');
    const isEventRow = lore.some((l) => l.toLowerCase() === 'event');
    const isTrapRow =
      currentSection === 'trap' ||
      existing?.type === 'trap' ||
      lore.some((l) => l.toLowerCase() === 'trap') ||
      /\btrap\b/i.test(col(row, 'card_background')) ||
      // On Jonah's sheet, Traps are non-Land, non-Event cards with no Attack and no Element
      (!isLandRow && !isEventRow && rawAtk === '' && parseElement(rawEl) === 'none');
    const isSpiritRow = !isTrapRow && rawAtk !== '' && Number.isFinite(atkNum);
    const type: 'spirit' | 'magic' | 'trap' = isTrapRow ? 'trap' : isSpiritRow ? 'spirit' : 'magic';

    const element: Element = type === 'trap' ? 'none' : parseElement(rawEl);
    const level = id === 'explosive-letter' ? 3 : parseLevel(rawLevel);
    const keywords = detectKeywords(rawEffect, lore);

    const candidate: CardDefinition = {
      id,
      name: displayName,
      type,
      level,
      element,
      ...(type === 'spirit'
        ? {
            attack: Math.max(0, Math.round(atkNum)),
            fortitude: Number.isFinite(fortNum) && rawFort !== '' ? Math.max(0, Math.round(fortNum)) : 1,
          }
        : {}),
      keywords,
      effectText: effectText || existing?.effectText || '',
      ...(quote ? { quote } : existing?.quote ? { quote: existing.quote } : {}),
      ...(quoteAuthor ? { quoteAuthor } : existing?.quoteAuthor ? { quoteAuthor: existing.quoteAuthor } : {}),
      lore: lore.length > 0 ? lore : existing?.lore ?? [],
      // Always preserve curated local artwork if present
      ...(existing?.art ? { art: existing.art } : {}),
    };

    const validated = CardDefinitionSchema.safeParse(candidate);
    if (!validated.success) continue;

    parsedMap.set(id, validated.data);
    if (!existing) {
      addedIds.push(id);
    } else if (
      existing.effectText !== validated.data.effectText ||
      existing.attack !== validated.data.attack ||
      existing.fortitude !== validated.data.fortitude ||
      existing.level !== validated.data.level ||
      existing.element !== validated.data.element
    ) {
      updatedIds.push(id);
    }
  }

  // Merge: keep all existing builtin cards (preserving hidden tokens & cards not on Sheet1),
  // overlaying any updated cards from the sheet and appending any brand-new cards!
  const merged: CardDefinition[] = BUILTIN_CARDS.map((b) => {
    if (b.hidden) return b;
    return parsedMap.get(b.id) ?? b;
  });
  for (const [id, card] of parsedMap.entries()) {
    if (!builtinById.has(id)) {
      merged.push(card);
    }
  }

  return {
    cards: merged,
    totalParsed: parsedMap.size,
    addedIds,
    updatedIds,
  };
}
