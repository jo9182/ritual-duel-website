import React, { useMemo, useState } from 'react';
import { ArrowLeft, Cloud, CloudDownload, Copy, Download, Hammer, Plus, Printer, RefreshCw, RotateCcw, Shuffle, Trash2, Upload, X } from 'lucide-react';
import {
  ALL_CARDS,
  CARD_BY_ID,
  decodeDeckCode,
  encodeDeckCode,
  expandDeckToCardIds,
  getCustomCardsUsedInDeck,
  maxCopiesForLevel,
  validateDeck,
} from '../data/cardLoader';
import { CORE_ELEMENTS, ELEMENT_META } from '../engine/elements';
import {
  fetchSharedDeck,
  listSharedDecks,
  publishSharedDeck,
  SharedDeckSummary,
} from '../net/cloudApi';
import { useGameStore } from '../store/gameStore';
import { CardType, DeckList, Element } from '../types/card';
import { RitualCard } from '../components/card/RitualCard';
import { CardStyleToggle } from '../components/card/CardStyleToggle';
import { PrintSheetModal } from '../components/card/PrintSheetView';
import { ElementSigil } from '../components/ink/InkFilters';

export const DeckBuilder: React.FC = () => {
  const {
    decks,
    customCards,
    playerName,
    selectedDeckId,
    setSelectedDeckId,
    saveDeck,
    saveCustomCard,
    deleteDeck,
    resetPresetDecks,
    setRoute,
    openInForge,
    setInspectedCardId,
    pushToast,
  } = useGameStore();

  const activeDeck = decks.find((d) => d.id === selectedDeckId) ?? decks[0];
  const [deckName, setDeckName] = useState(activeDeck.name);
  const [cardsMap, setCardsMap] = useState<Record<string, number>>({ ...activeDeck.cards });

  const [search, setSearch] = useState('');
  const [elFilter, setElFilter] = useState<Element | 'all'>('all');
  const [typeFilter, setTypeFilter] = useState<CardType | 'all'>('all');
  const [lvFilter, setLvFilter] = useState<number | 'all'>('all');
  const [relaxedRules, setRelaxedRules] = useState(false);
  const [importCode, setImportCode] = useState('');
  const [showPrint, setShowPrint] = useState(false);
  const [sampleDeck, setSampleDeck] = useState<string[]>([]);
  const [sampleHand, setSampleHand] = useState<string[]>([]);
  const [showSampleHand, setShowSampleHand] = useState(false);
  const [cloudSharing, setCloudSharing] = useState(false);
  const [lastCloudCode, setLastCloudCode] = useState<string | null>(null);
  const [showCommunity, setShowCommunity] = useState(false);
  const [communityDecks, setCommunityDecks] = useState<SharedDeckSummary[]>([]);
  const [loadingCommunity, setLoadingCommunity] = useState(false);

  const selectDeck = (deck: DeckList) => {
    setSelectedDeckId(deck.id);
    setDeckName(deck.name);
    setCardsMap({ ...deck.cards });
  };

  const validation = useMemo(
    () => validateDeck(cardsMap, { relaxed: relaxedRules }),
    [cardsMap, relaxedRules]
  );

  const filteredCards = useMemo(() => {
    const q = search.trim().toLowerCase();
    return ALL_CARDS.filter((c) => {
      if (elFilter !== 'all' && c.element !== elFilter) return false;
      if (typeFilter !== 'all' && c.type !== typeFilter) return false;
      if (lvFilter !== 'all' && c.level !== lvFilter) return false;
      if (q) {
        const hay = `${c.name} ${c.effectText} ${c.lore.join(' ')} ${c.keywords.map((k) => k.id).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [search, elFilter, typeFilter, lvFilter, customCards]);

  const adjustQty = (cardId: string, delta: number) => {
    const def = CARD_BY_ID[cardId];
    if (!def) return;
    setCardsMap((prev) => {
      const cur = prev[cardId] ?? 0;
      const limit = relaxedRules ? 10 : maxCopiesForLevel(def.level);
      const next = Math.max(0, Math.min(limit, cur + delta));
      const copy = { ...prev };
      if (next === 0) delete copy[cardId];
      else copy[cardId] = next;
      return copy;
    });
  };

  const handleSave = () => {
    saveDeck({
      id: activeDeck.id,
      name: deckName.trim() || 'Untitled Grimoire',
      cards: cardsMap,
      updatedAt: Date.now(),
    });
    pushToast(`Saved deck "${deckName.trim() || 'Untitled Grimoire'}"!`);
  };

  const handleNewDeck = () => {
    const fresh: DeckList = {
      id: `deck-${Date.now()}`,
      name: `New Grimoire ${decks.length + 1}`,
      cards: {},
      updatedAt: Date.now(),
    };
    saveDeck(fresh);
    selectDeck(fresh);
  };

  const handleCopyCode = async () => {
    const code = encodeDeckCode({ name: deckName, cards: cardsMap });
    try {
      await navigator.clipboard.writeText(code);
      pushToast('Copied shareable Deck Code (RD1-...)!');
    } catch {
      pushToast(code);
    }
  };

  const handleCloudShare = async () => {
    setCloudSharing(true);
    try {
      const usedCustom = getCustomCardsUsedInDeck(cardsMap);
      const { code, shareUrl } = await publishSharedDeck(
        { id: activeDeck.id, name: deckName.trim() || 'Untitled Grimoire', cards: cardsMap, updatedAt: Date.now() },
        playerName,
        usedCustom
      );
      setLastCloudCode(code);
      try {
        await navigator.clipboard.writeText(shareUrl);
        pushToast(`Published deck ${code} & copied share link!`);
      } catch {
        pushToast(`Published deck ${code}! Share code: ${code}`);
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Cloud share failed.', 'error');
    } finally {
      setCloudSharing(false);
    }
  };

  const loadCommunityDecks = async () => {
    setLoadingCommunity(true);
    try {
      const list = await listSharedDecks();
      setCommunityDecks(list);
    } finally {
      setLoadingCommunity(false);
    }
  };

  const handleImportCloudCode = async (rawCode: string) => {
    const trimmed = rawCode.trim();
    if (!trimmed) return;
    if (trimmed.toUpperCase().startsWith('RD1-')) {
      const decoded = decodeDeckCode(trimmed);
      if (!decoded) {
        pushToast('Invalid RD1- deck code.', 'error');
        return;
      }
      const fresh: DeckList = {
        id: `deck-${Date.now()}`,
        name: decoded.name,
        cards: decoded.cards,
        updatedAt: Date.now(),
      };
      saveDeck(fresh);
      selectDeck(fresh);
      setImportCode('');
      pushToast(`Imported deck "${decoded.name}"!`);
      return;
    }
    try {
      const shared = await fetchSharedDeck(trimmed);
      for (const c of shared.customCards ?? []) {
        saveCustomCard(c);
      }
      const fresh: DeckList = {
        id: `deck-${Date.now()}`,
        name: `${shared.name} (${shared.code})`,
        cards: shared.cards,
        updatedAt: Date.now(),
      };
      saveDeck(fresh);
      selectDeck(fresh);
      setImportCode('');
      pushToast(`Imported cloud deck "${shared.name}" by ${shared.author}!`);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Deck code not found.', 'error');
    }
  };

  const handleDrawSampleHand = () => {
    const pool = expandDeckToCardIds(cardsMap);
    if (pool.length === 0) return;
    // Fisher-Yates shuffle
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    setSampleHand(pool.slice(0, 5));
    setSampleDeck(pool.slice(5));
    setShowSampleHand(true);
  };

  const handleDrawOneMore = () => {
    if (sampleDeck.length === 0) return;
    setSampleHand((prev) => [...prev, sampleDeck[0]]);
    setSampleDeck((prev) => prev.slice(1));
  };

  const deckEntries = Object.entries(cardsMap)
    .filter(([, q]) => q > 0)
    .map(([id, qty]) => ({ card: CARD_BY_ID[id], qty }))
    .filter((e) => Boolean(e.card))
    .sort((a, b) => a.card.level - b.card.level || a.card.name.localeCompare(b.card.name));

  return (
    <div style={{ minHeight: '100vh', padding: '1rem', display: 'flex', justifyContent: 'center' }}>
      <div className="parchment-sheet" style={{ maxWidth: 1380, width: '100%', padding: '1.25rem' }}>
        {/* Top Bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.75rem',
            borderBottom: '2px solid var(--ink-black)',
            paddingBottom: '0.75rem',
            marginBottom: '1rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <button className="ink-btn ink-btn-ghost" onClick={() => setRoute('home')}>
              <ArrowLeft size={16} /> Back
            </button>
            <h1 style={{ fontSize: '1.75rem' }}>Grimoire &amp; Deck Builder</h1>
            <span className="marginalia">
              Lv.1 → 5 copies · Lv.2 → 4 · Lv.3 → 3 · Lv.4 → 2 · Lv.5 → 1 (Spirits, Magic &amp; Traps)
            </span>
          </div>

          <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <CardStyleToggle compact />
            <button className="ink-btn ink-btn-primary" onClick={() => openInForge(null)}>
              <Hammer size={15} /> Card Forge ({customCards.length} Custom)
            </button>
            <button className="ink-btn" onClick={handleDrawSampleHand} disabled={validation.totalCards === 0}>
              <Shuffle size={15} /> Test Hand
            </button>
            <button className="ink-btn" onClick={() => setShowPrint(true)} disabled={validation.totalCards === 0}>
              <Printer size={15} /> Print-and-Play ({validation.totalCards})
            </button>
            <button className="ink-btn ink-btn-ghost" onClick={resetPresetDecks} title="Restore starter decks">
              <RotateCcw size={15} /> Reset Presets
            </button>
          </div>
        </div>

        {/* Main 2-column responsive layout */}
        <div className="deck-builder-grid">
          {/* Left: Filterable High-Res Card Gallery */}
          <div>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '0.5rem',
                padding: '0.7rem',
                background: 'rgba(255, 250, 238, 0.72)',
                border: '1.5px solid var(--ink-iron)',
                borderRadius: 4,
                marginBottom: '1rem',
                alignItems: 'center',
              }}
            >
              <input
                className="ink-input"
                style={{ flex: '1 1 200px' }}
                placeholder="Search name, keyword, lore, quote..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />

              <select
                className="ink-input"
                value={elFilter}
                onChange={(e) => setElFilter(e.target.value as Element | 'all')}
              >
                <option value="all">All Elements</option>
                {CORE_ELEMENTS.map((el) => (
                  <option key={el} value={el}>
                    {ELEMENT_META[el].label}
                  </option>
                ))}
              </select>

              <select
                className="ink-input"
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value as CardType | 'all')}
              >
                <option value="all">All Types</option>
                <option value="spirit">Spirits</option>
                <option value="magic">Magic</option>
                <option value="trap">Traps</option>
              </select>

              <select
                className="ink-input"
                value={lvFilter}
                onChange={(e) => setLvFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))}
              >
                <option value="all">All Levels</option>
                {[1, 2, 3, 4, 5].map((lv) => (
                  <option key={lv} value={lv}>
                    Lv.{lv} (max {maxCopiesForLevel(lv)})
                  </option>
                ))}
              </select>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(215px, 1fr))',
                gap: '1rem',
                justifyItems: 'center',
              }}
            >
              {filteredCards.map((card) => {
                const qty = cardsMap[card.id] ?? 0;
                const max = maxCopiesForLevel(card.level);
                return (
                  <div
                    key={card.id}
                    style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}
                  >
                    <RitualCard
                      card={card}
                      scale="gallery"
                      onClick={() => setInspectedCardId(card.id)}
                      onInspect={setInspectedCardId}
                    />
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        background: 'rgba(255, 250, 238, 0.85)',
                        border: '1.5px solid var(--ink-iron)',
                        borderRadius: 4,
                        padding: '2px 8px',
                      }}
                    >
                      <button
                        className="ink-btn ink-btn-ghost"
                        style={{ padding: '1px 8px' }}
                        onClick={() => adjustQty(card.id, -1)}
                        disabled={qty <= 0}
                      >
                        −
                      </button>
                      <span style={{ fontFamily: 'var(--font-display)', minWidth: 42, textAlign: 'center' }}>
                        {qty} / {relaxedRules ? '∞' : max}
                      </span>
                      <button
                        className="ink-btn ink-btn-ghost"
                        style={{ padding: '1px 8px' }}
                        onClick={() => adjustQty(card.id, 1)}
                        disabled={!relaxedRules && qty >= max}
                      >
                        +
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Active Deck Folio */}
          <div
            style={{
              position: 'sticky',
              top: 12,
              padding: '1rem',
              background: 'rgba(255, 250, 238, 0.85)',
              border: '2px solid var(--ink-black)',
              borderRadius: 4,
              display: 'flex',
              flexDirection: 'column',
              gap: '0.75rem',
            }}
          >
            <div style={{ display: 'flex', gap: 6 }}>
              <select
                className="ink-input"
                style={{ flex: 1, minWidth: 0 }}
                value={activeDeck.id}
                onChange={(e) => {
                  const found = decks.find((d) => d.id === e.target.value);
                  if (found) selectDeck(found);
                }}
              >
                {decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <button className="ink-btn" onClick={handleNewDeck} title="Create new deck" style={{ padding: '0.4rem 0.6rem' }}>
                <Plus size={16} />
              </button>
              <button
                className="ink-btn"
                onClick={() => deleteDeck(activeDeck.id)}
                disabled={decks.length <= 1}
                title="Delete deck"
                style={{ padding: '0.4rem 0.6rem' }}
              >
                <Trash2 size={16} />
              </button>
            </div>

            <input
              className="ink-input"
              value={deckName}
              onChange={(e) => setDeckName(e.target.value)}
              placeholder="Deck Name"
            />

            {/* Validation Status */}
            <div
              style={{
                padding: '0.5rem 0.65rem',
                borderRadius: 4,
                border: `1.5px solid ${validation.valid ? 'var(--herb-green)' : 'var(--wax-crimson)'}`,
                background: validation.valid ? 'rgba(35, 88, 52, 0.08)' : 'rgba(166, 40, 28, 0.08)',
                fontSize: '0.88rem',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: 'var(--font-display)' }}>
                <span>TOTAL CARDS: {validation.totalCards}</span>
                <span>{validation.valid ? '✓ LEGAL' : '✕ NEEDS FIXES'}</span>
              </div>
              {validation.errors.map((err, i) => (
                <div key={i} style={{ color: 'var(--wax-crimson)', marginTop: 2 }}>
                  • {err}
                </div>
              ))}
              {validation.warnings.map((w, i) => (
                <div key={i} style={{ color: 'var(--ink-sepia)', marginTop: 2 }}>
                  • {w}
                </div>
              ))}
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={relaxedRules}
                  onChange={(e) => setRelaxedRules(e.target.checked)}
                />
                Relaxed Playtest Rules
              </label>
            </div>

            {/* Compact Deck Stats: Type Ratio, Average Level, Level Curve & Wu Xing Element Mix */}
            {deckEntries.length > 0 && (() => {
              const totalCount = deckEntries.reduce((sum, e) => sum + e.qty, 0);
              const spiritCount = deckEntries.reduce((sum, e) => sum + (e.card.type === 'spirit' ? e.qty : 0), 0);
              const magicCount = deckEntries.reduce((sum, e) => sum + (e.card.type === 'magic' ? e.qty : 0), 0);
              const trapCount = deckEntries.reduce((sum, e) => sum + (e.card.type === 'trap' ? e.qty : 0), 0);
              const landCount = deckEntries.reduce(
                (sum, e) => sum + (e.card.keywords.some((k) => k.id === 'Land') ? e.qty : 0),
                0
              );
              const avgLevel = totalCount > 0
                ? (deckEntries.reduce((sum, e) => sum + e.card.level * e.qty, 0) / totalCount).toFixed(1)
                : '0.0';
              const lvCounts = [1, 2, 3, 4, 5].map((lv) =>
                deckEntries.reduce((sum, e) => sum + (e.card.level === lv ? e.qty : 0), 0)
              );
              const maxLvCount = Math.max(1, ...lvCounts);
              const elCounts = ([...CORE_ELEMENTS, 'none'] as Element[]).map((el) => ({
                el,
                count: deckEntries.reduce((sum, e) => sum + (e.card.element === el ? e.qty : 0), 0),
              })).filter((x) => x.count > 0);
              return (
                <div
                  style={{
                    padding: '0.55rem 0.65rem',
                    border: '1px dashed var(--ink-sepia)',
                    borderRadius: 4,
                    background: 'rgba(255, 250, 238, 0.7)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                    <div style={{ fontFamily: 'var(--font-display)', fontSize: '0.76rem', color: 'var(--ink-sepia)' }}>
                      DECK STATS &amp; LEVEL CURVE
                    </div>
                    <span className="marginalia" style={{ fontSize: '0.74rem' }}>
                      Avg Lv. {avgLevel}
                    </span>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, fontSize: '0.74rem', fontWeight: 600 }}>
                    <span>Spirits: {spiritCount}</span>
                    <span>· Magic: {magicCount}</span>
                    <span>· Traps: {trapCount}</span>
                    {landCount > 0 && <span>· Lands: {landCount}</span>}
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6, alignItems: 'end', height: 52 }}>
                    {lvCounts.map((cnt, i) => (
                      <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                        <span style={{ fontSize: '0.72rem', fontWeight: 700, color: 'var(--ink-iron)' }}>{cnt}</span>
                        <div
                          style={{
                            width: '100%',
                            height: Math.max(4, Math.round((cnt / maxLvCount) * 28)),
                            background: 'var(--ink-iron)',
                            borderRadius: '2px 2px 0 0',
                            opacity: cnt > 0 ? 0.85 : 0.2,
                          }}
                        />
                        <span style={{ fontSize: '0.68rem', fontFamily: 'var(--font-display)', color: 'var(--ink-faded)' }}>
                          L{i + 1}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {elCounts.map(({ el, count }) => (
                      <span
                        key={el}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 3,
                          fontSize: '0.74rem',
                          padding: '1px 6px',
                          borderRadius: 3,
                          border: `1px solid ${ELEMENT_META[el].color}`,
                          color: ELEMENT_META[el].color,
                          background: 'rgba(255, 250, 238, 0.9)',
                          fontWeight: 600,
                        }}
                      >
                        <ElementSigil element={el} size={11} /> {ELEMENT_META[el].label}: {count}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Card List */}
            <div style={{ maxHeight: 330, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
              {deckEntries.length === 0 ? (
                <div className="marginalia" style={{ padding: '1rem 0', textAlign: 'center' }}>
                  Empty grimoire. Click + beneath cards to add them.
                </div>
              ) : (
                deckEntries.map(({ card, qty }) => (
                  <div
                    key={card.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 6,
                      padding: '4px 6px',
                      borderBottom: '1px dotted var(--ink-hairline)',
                      fontSize: '0.92rem',
                    }}
                  >
                    <span
                      style={{
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        minWidth: 0,
                        flex: 1,
                      }}
                      onClick={() => setInspectedCardId(card.id)}
                    >
                      <span
                        style={{
                          width: 9,
                          height: 9,
                          borderRadius: '50%',
                          background: ELEMENT_META[card.element].color,
                          flexShrink: 0,
                        }}
                      />
                      <span style={{ fontFamily: 'var(--font-display)', fontSize: '0.78rem', color: 'var(--ink-sepia)' }}>
                        L{card.level}
                      </span>
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {card.name}
                      </span>
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <button
                        className="ink-btn ink-btn-ghost"
                        style={{ padding: '0 5px', fontSize: '0.8rem' }}
                        onClick={() => adjustQty(card.id, -1)}
                      >
                        −
                      </button>
                      <strong style={{ minWidth: 16, textAlign: 'center' }}>{qty}</strong>
                      <button
                        className="ink-btn ink-btn-ghost"
                        style={{ padding: '0 5px', fontSize: '0.8rem' }}
                        onClick={() => adjustQty(card.id, 1)}
                      >
                        +
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
              <button className="ink-btn ink-btn-primary" style={{ flex: 1 }} onClick={handleSave}>
                <Download size={15} /> Save Deck
              </button>
              <button
                className="ink-btn ink-btn-crimson"
                disabled={cloudSharing || validation.totalCards === 0}
                onClick={handleCloudShare}
                title="Publish deck to Cloudflare D1 and copy short share link"
              >
                <Cloud size={15} /> {cloudSharing ? 'Sharing...' : 'Cloud Link'}
              </button>
              <button className="ink-btn" onClick={handleCopyCode} title="Copy offline RD1-... code">
                <Copy size={15} />
              </button>
            </div>

            {lastCloudCode && (
              <div className="marginalia" style={{ fontSize: '0.82rem', color: 'var(--herb-green)', fontWeight: 700 }}>
                ☁️ Shared Code: {lastCloudCode} (link copied!)
              </div>
            )}

            <div style={{ borderTop: '1px dashed var(--ink-hairline)', paddingTop: '0.6rem', display: 'flex', gap: 5 }}>
              <input
                className="ink-input"
                style={{ flex: 1, minWidth: 0, fontSize: '0.85rem' }}
                placeholder="Cloud code (JINN-4821) or RD1-..."
                value={importCode}
                onChange={(e) => setImportCode(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleImportCloudCode(importCode);
                }}
              />
              <button
                className="ink-btn"
                style={{ padding: '0.35rem 0.65rem' }}
                onClick={() => handleImportCloudCode(importCode)}
                title="Import Cloud or RD1 deck code"
              >
                <Upload size={14} />
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <button
                type="button"
                className="ink-btn ink-btn-ghost"
                style={{ fontSize: '0.8rem', padding: '0.3rem 0.6rem' }}
                onClick={() => {
                  const next = !showCommunity;
                  setShowCommunity(next);
                  if (next) loadCommunityDecks();
                }}
              >
                <CloudDownload size={14} /> {showCommunity ? 'Hide Community Decks' : 'Browse Cloud Decks'}
              </button>
              {showCommunity && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 165, overflowY: 'auto' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="marginalia" style={{ fontSize: '0.76rem' }}>
                      Shared Decks ({communityDecks.length})
                    </span>
                    <button
                      type="button"
                      className="ink-btn ink-btn-ghost"
                      style={{ fontSize: '0.72rem', padding: '1px 6px' }}
                      onClick={loadCommunityDecks}
                    >
                      <RefreshCw size={11} /> {loadingCommunity ? '...' : 'Refresh'}
                    </button>
                  </div>
                  {communityDecks.length === 0 ? (
                    <span className="marginalia" style={{ fontSize: '0.78rem' }}>
                      No shared cloud decks yet. Hit Cloud Link to share yours!
                    </span>
                  ) : (
                    communityDecks.map((d) => (
                      <div
                        key={d.code}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 6,
                          padding: '3px 6px',
                          border: '1px solid var(--ink-hairline)',
                          borderRadius: 4,
                          fontSize: '0.8rem',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <strong>{d.name}</strong>{' '}
                          <span className="marginalia">
                            by {d.author} ({d.cardCount})
                          </span>
                        </div>
                        <button
                          className="ink-btn ink-btn-primary"
                          style={{ fontSize: '0.72rem', padding: '2px 7px', flexShrink: 0 }}
                          onClick={() => handleImportCloudCode(d.code)}
                        >
                          Import
                        </button>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {showSampleHand && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(25, 21, 17, 0.72)',
            zIndex: 1150,
            display: 'flex',
            justifyContent: 'center',
            alignItems: 'center',
            padding: '1rem',
          }}
          onClick={() => setShowSampleHand(false)}
        >
          <div
            className="parchment-sheet"
            style={{
              maxWidth: 960,
              width: '100%',
              maxHeight: '90vh',
              overflowY: 'auto',
              padding: '1.15rem 1.25rem',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 8,
                borderBottom: '2px solid var(--ink-black)',
                paddingBottom: 8,
                marginBottom: 12,
              }}
            >
              <div>
                <h2 style={{ margin: 0, fontSize: '1.3rem' }}>
                  Sample Hand Simulator: {deckName}
                </h2>
                <span className="marginalia" style={{ fontSize: '0.84rem' }}>
                  {(() => {
                    const defs = sampleHand.map((id) => CARD_BY_ID[id]).filter(Boolean);
                    const sp = defs.filter((c) => c.type === 'spirit').length;
                    const mg = defs.filter((c) => c.type === 'magic').length;
                    const tr = defs.filter((c) => c.type === 'trap').length;
                    const lv12 = defs.filter((c) => c.level <= 2).length;
                    return `${defs.length} cards in hand (${sp} Spirits, ${mg} Magic, ${tr} Traps · ${lv12} Lv.1-2 plays) · ${sampleDeck.length} left in deck`;
                  })()}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button
                  className="ink-btn ink-btn-primary"
                  onClick={handleDrawOneMore}
                  disabled={sampleDeck.length === 0}
                >
                  <Plus size={14} /> Draw 1
                </button>
                <button className="ink-btn" onClick={handleDrawSampleHand}>
                  <Shuffle size={14} /> Redraw 5
                </button>
                <button className="ink-btn ink-btn-ghost" onClick={() => setShowSampleHand(false)}>
                  <X size={15} /> Close
                </button>
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                gap: '0.75rem',
                justifyContent: 'center',
                padding: '0.4rem 0',
              }}
            >
              {sampleHand.map((id, idx) => {
                const def = CARD_BY_ID[id];
                if (!def) return null;
                return (
                  <div key={`${id}-${idx}`} onClick={() => setInspectedCardId(def.id)}>
                    <RitualCard card={def} scale="hand" onInspect={setInspectedCardId} />
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {showPrint && (
        <PrintSheetModal
          deckName={deckName}
          cardIds={expandDeckToCardIds(cardsMap)}
          onClose={() => setShowPrint(false)}
        />
      )}
    </div>
  );
};
