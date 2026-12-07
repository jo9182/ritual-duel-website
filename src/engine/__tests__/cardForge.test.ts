import { describe, expect, it } from 'vitest';
import {
  CARD_BY_ID,
  clearRemotePeerCards,
  decodeCardCode,
  encodeCardCode,
  formatCardAsSheetTsvRow,
  registerRemotePeerCards,
} from '../../data/cardLoader';
import { CardDefinition } from '../../types/card';

describe('Card Forge Registry, Share Codes, and Sheet TSV Export', () => {
  const sampleCustom: CardDefinition = {
    id: 'custom-spore-stalker-test',
    name: 'Spore Stalker',
    type: 'spirit',
    level: 3,
    element: 'wood',
    attack: 8,
    fortitude: 5,
    keywords: [{ id: 'Dissipation', value: 2 }, { id: 'Immortal' }],
    effectText: 'When summoned, Mill 2.',
    quote: 'Do not inhale near the stump.',
    quoteAuthor: 'Hermit',
    lore: ['NMB', 'Fungi'],
    isCustom: true,
  };

  it('round-trips RDC1 shareable card codes cleanly', () => {
    const code = encodeCardCode(sampleCustom);
    expect(code.startsWith('RDC1-')).toBe(true);
    const decoded = decodeCardCode(code);
    expect(decoded).not.toBeNull();
    expect(decoded?.name).toBe('Spore Stalker');
    expect(decoded?.level).toBe(3);
    expect(decoded?.keywords).toEqual([{ id: 'Dissipation', value: 2 }, { id: 'Immortal' }]);
  });

  it('formats a TSV row matching Card list RD columns', () => {
    const tsv = formatCardAsSheetTsvRow(sampleCustom);
    const cols = tsv.split('\t');
    expect(cols.length).toBe(12);
    expect(cols[1]).toBe('Spore Stalker');
    expect(cols[3]).toBe('NMB, Fungi');
    expect(cols[4]).toBe('8');
    expect(cols[5]).toBe('5');
    expect(cols[6]).toBe('LV.3');
    expect(cols[11]).toBe('Wood.jpg');
  });

  it('registers and clears remote P2P custom cards in CARD_BY_ID', () => {
    registerRemotePeerCards([sampleCustom]);
    expect(CARD_BY_ID[sampleCustom.id]?.name).toBe('Spore Stalker');
    clearRemotePeerCards();
    expect(CARD_BY_ID[sampleCustom.id]).toBeUndefined();
  });
});
