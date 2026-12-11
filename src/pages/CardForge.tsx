import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Cloud,
  CloudDownload,
  Copy,
  Download,
  FileSpreadsheet,
  ImagePlus,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  ALL_CARDS,
  CARD_BY_ID,
  decodeCardCode,
  encodeCardCode,
  formatCardAsSheetTsvRow,
  LEVEL_STAT_GUIDE,
  maxCopiesForLevel,
} from '../data/cardLoader';
import { KEYWORD_LIST } from '../data/keywords';
import { CORE_ELEMENTS, ELEMENT_META } from '../engine/elements';
import { listSharedCards, publishSharedCard, SharedCardEntry } from '../net/cloudApi';
import { useGameStore } from '../store/gameStore';
import { CreatorBatchArt } from '../components/card/CreatorBatchArt';
import { compressArt, publishOfficialCards, uploadCardArt, useCreatorPasscode } from '../net/creatorApi';
import { CardDefinition, CardKeyword, CardType, Element, KeywordId } from '../types/card';
import { CardScale, RitualCard } from '../components/card/RitualCard';
import { CardStyleToggle } from '../components/card/CardStyleToggle';
import { PrintSheetModal } from '../components/card/PrintSheetView';
import { ElementSigil } from '../components/ink/InkFilters';

const PARAMETERIZED_KEYWORDS: Partial<Record<KeywordId, { placeholder: string; numeric?: boolean }>> = {
  Dissipation: { placeholder: '2', numeric: true },
  Scry: { placeholder: '1', numeric: true },
  Mill: { placeholder: '3', numeric: true },
  Swarming: { placeholder: 'Lychinus' },
  Gear: { placeholder: 'Gunman' },
  Transformation: { placeholder: 'Blackout' },
};

const QUICK_LORE_TAGS = [
  'Living spirit',
  'Jinn',
  'Ghoul',
  'Vampire',
  'NMB',
  'Human',
  'Deep-one',
  'Fighter',
  'Gunman',
  'Land',
  'Action',
  'Item',
  'Firearm',
];

function slugifyId(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `custom-${base || 'card'}-${Math.random().toString(36).slice(2, 6)}`;
}

function makeBlankCard(): CardDefinition {
  return {
    id: slugifyId('New Spirit'),
    name: 'Mossbound Imp',
    type: 'spirit',
    level: 2,
    element: 'wood',
    attack: 4,
    fortitude: 3,
    keywords: [],
    effectText: '',
    quote: '',
    quoteAuthor: '',
    lore: ['Living spirit'],
    isCustom: true,
  };
}

/** Downscales uploaded artwork cleanly in-browser so localStorage & WebRTC stay snappy */
function resizeImageToDataUrl(file: File, maxDim = 560): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.84));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export const CardForge: React.FC = () => {
  const {
    customCards,
    playerName,
    forgeSeedCardId,
    saveCustomCard,
    deleteCustomCard,
    setRoute,
    pushToast,
    loadLiveOfficialCards,
  } = useGameStore();
  const creatorCode = useCreatorPasscode();
  const [creatorBusy, setCreatorBusy] = useState(false);

  const [draft, setDraft] = useState<CardDefinition>(() => makeBlankCard());
  const [loreInput, setLoreInput] = useState('Living spirit');
  const [previewScale, setPreviewScale] = useState<CardScale>('inspect');
  const [selectedKwId, setSelectedKwId] = useState<KeywordId>('Blocker');
  const [selectedKwVal, setSelectedKwVal] = useState('');
  const [importCode, setImportCode] = useState('');
  const [printOpen, setPrintOpen] = useState(false);
  const [publishingCloud, setPublishingCloud] = useState(false);
  const [showCloudCards, setShowCloudCards] = useState(false);
  const [cloudCards, setCloudCards] = useState<SharedCardEntry[]>([]);
  const [loadingCloudCards, setLoadingCloudCards] = useState(false);

  const handlePublishCardToCloud = async () => {
    setPublishingCloud(true);
    try {
      saveCustomCard(draft);
      await publishSharedCard(draft, playerName);
      pushToast(`Published "${draft.name}" to Cloudflare Cloud Library!`);
      if (showCloudCards) {
        setCloudCards(await listSharedCards());
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to publish card.', 'error');
    } finally {
      setPublishingCloud(false);
    }
  };

  const loadCloudCards = async () => {
    setLoadingCloudCards(true);
    try {
      setCloudCards(await listSharedCards());
    } finally {
      setLoadingCloudCards(false);
    }
  };

  // If opened via "Edit / Remix in Forge" from Card Inspector
  useEffect(() => {
    if (!forgeSeedCardId) return;
    const seed = CARD_BY_ID[forgeSeedCardId];
    if (!seed) return;
    const next: CardDefinition = seed.isCustom
      ? structuredClone(seed)
      : {
          ...structuredClone(seed),
          id: slugifyId(seed.name),
          name: `${seed.name} (Remix)`,
          isPlaytestSupplement: false,
          isCustom: true,
        };
    setDraft(next);
    setLoreInput(next.lore.join(', '));
  }, [forgeSeedCardId]);

  const updateDraft = <K extends keyof CardDefinition>(key: K, value: CardDefinition[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const handleTypeChange = (nextType: CardType) => {
    setDraft((prev) => ({
      ...prev,
      type: nextType,
      element: nextType === 'trap' ? 'none' : prev.element,
      attack: nextType === 'spirit' ? prev.attack ?? 3 : undefined,
      fortitude: nextType === 'spirit' ? prev.fortitude ?? 2 : undefined,
    }));
  };

  const handleLoreChange = (raw: string) => {
    setLoreInput(raw);
    const parsed = raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    updateDraft('lore', parsed);
  };

  const toggleQuickLore = (tag: string) => {
    const exists = draft.lore.some((l) => l.toLowerCase() === tag.toLowerCase());
    const next = exists
      ? draft.lore.filter((l) => l.toLowerCase() !== tag.toLowerCase())
      : [...draft.lore, tag];
    updateDraft('lore', next);
    setLoreInput(next.join(', '));
  };

  const addKeyword = () => {
    const paramMeta = PARAMETERIZED_KEYWORDS[selectedKwId];
    let val: string | number | undefined;
    if (paramMeta) {
      const trimmed = selectedKwVal.trim() || paramMeta.placeholder;
      val = paramMeta.numeric ? Math.max(1, Number(trimmed) || 1) : trimmed;
    }
    const nextKw: CardKeyword = val !== undefined ? { id: selectedKwId, value: val } : { id: selectedKwId };
    const filtered = draft.keywords.filter((k) => k.id !== selectedKwId);
    updateDraft('keywords', [...filtered, nextKw]);
    setSelectedKwVal('');
  };

  const removeKeyword = (id: KeywordId) => {
    updateDraft(
      'keywords',
      draft.keywords.filter((k) => k.id !== id)
    );
  };

  const handleArtUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      updateDraft('art', {
        filename: file.name,
        dataUrl,
        focalX: draft.art?.focalX ?? 50,
        focalY: draft.art?.focalY ?? 50,
        zoom: draft.art?.zoom ?? 100,
      });
      pushToast(`Loaded artwork "${file.name}"!`);
    } catch {
      pushToast('Could not load that image file.', 'error');
    }
  };

  /** Creator Mode: compress, upload to Cloudflare, and use the hosted URL as the card art. */
  const handleCreatorArtUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCreatorBusy(true);
    try {
      const blob = await compressArt(file);
      const url = await uploadCardArt(blob, draft.id, creatorCode);
      updateDraft('art', {
        filename: file.name,
        dataUrl: url,
        focalX: draft.art?.focalX ?? 50,
        focalY: draft.art?.focalY ?? 50,
        zoom: draft.art?.zoom ?? 100,
      });
      pushToast(`Uploaded full-res art for "${draft.name || draft.id}".`);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Art upload failed.', 'error');
    } finally {
      setCreatorBusy(false);
    }
  };

  const handlePublishOfficial = async () => {
    if (!draft.name.trim()) {
      pushToast('Give your card a name before publishing.', 'error');
      return;
    }
    setCreatorBusy(true);
    try {
      let art = draft.art;
      // Inline base64 art is swapped for a hosted URL before going live
      if (art?.dataUrl?.startsWith('data:')) {
        const blob = await (await fetch(art.dataUrl)).blob();
        const url = await uploadCardArt(blob, draft.id, creatorCode);
        art = { ...art, dataUrl: url };
      }
      const clean: CardDefinition = {
        ...draft,
        name: draft.name.trim(),
        effectText: draft.effectText.trim(),
        art,
        isCustom: false,
      };
      await publishOfficialCards([clean], creatorCode);
      setDraft({ ...draft, art });
      await loadLiveOfficialCards();
      pushToast(`"${clean.name}" is now live as an official card for all players!`);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Publish failed.', 'error');
    } finally {
      setCreatorBusy(false);
    }
  };

  const handleSave = () => {
    if (!draft.name.trim()) {
      pushToast('Give your card a name before saving.', 'error');
      return;
    }
    const clean: CardDefinition = {
      ...draft,
      name: draft.name.trim(),
      effectText: draft.effectText.trim(),
      quote: draft.quote?.trim() || undefined,
      quoteAuthor: draft.quoteAuthor?.trim() || undefined,
      isCustom: true,
    };
    saveCustomCard(clean);
    setDraft(clean);
    pushToast(`Saved "${clean.name}"! It is now playable in the Deck Builder & Duels.`);
  };

  const handleNewBlank = () => {
    const blank = makeBlankCard();
    setDraft(blank);
    setLoreInput(blank.lore.join(', '));
  };

  const handleCloneCard = (sourceId: string) => {
    const src = CARD_BY_ID[sourceId];
    if (!src) return;
    const copy: CardDefinition = {
      ...structuredClone(src),
      id: slugifyId(src.name),
      name: `${src.name} (Copy)`,
      isPlaytestSupplement: false,
      isCustom: true,
    };
    setDraft(copy);
    setLoreInput(copy.lore.join(', '));
    pushToast(`Loaded a copy of ${src.name} into the forge.`);
  };

  const copyText = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      pushToast(`Copied ${label} to clipboard!`);
    } catch {
      pushToast(text);
    }
  };

  const handleImportCardCode = () => {
    const decoded = decodeCardCode(importCode);
    if (!decoded) {
      pushToast('Invalid card code (must start with RDC1-).', 'error');
      return;
    }
    saveCustomCard(decoded);
    setDraft(decoded);
    setLoreInput(decoded.lore.join(', '));
    setImportCode('');
    pushToast(`Imported custom card "${decoded.name}"!`);
  };

  const statGuide = LEVEL_STAT_GUIDE[draft.level];
  const overStatGuide =
    draft.type === 'spirit' &&
    ((draft.attack ?? 0) > statGuide.maxAtk || (draft.fortitude ?? 0) > statGuide.maxFort);

  const isEditingSaved = customCards.some((c) => c.id === draft.id);

  return (
    <div style={{ minHeight: '100vh', padding: '1rem', display: 'flex', justifyContent: 'center' }}>
      <div className="parchment-sheet" style={{ maxWidth: 1320, width: '100%', padding: '1.25rem' }}>
        {/* Header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: '0.75rem',
            borderBottom: '2px solid var(--ink-black)',
            paddingBottom: '0.75rem',
            marginBottom: '1.1rem',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <button className="ink-btn ink-btn-ghost" onClick={() => setRoute('home')}>
              <ArrowLeft size={16} /> Back
            </button>
            <h1 style={{ fontSize: '1.8rem' }}>The Card Forge</h1>
            <span className="marginalia">
              Design custom Spirits, Magic &amp; Traps, playable immediately in Deck Builder, Hotseat &amp; Online P2P
            </span>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button className="ink-btn" onClick={handleNewBlank}>
              <Plus size={15} /> New Blank Card
            </button>
            <button className="ink-btn ink-btn-primary" onClick={handleSave}>
              <Save size={15} /> {isEditingSaved ? 'Update Card' : 'Save to Grimoire'}
            </button>
          </div>
        </div>

        {creatorCode && <CreatorBatchArt passcode={creatorCode} />}

        {/* Two-column responsive Forge Layout */}
        <div className="card-forge-grid">
          {/* LEFT: Form Controls */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {/* Quick Clone Existing Card */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.6rem',
                flexWrap: 'wrap',
                padding: '0.6rem 0.8rem',
                background: 'rgba(255, 250, 238, 0.72)',
                border: '1px dashed var(--ink-sepia)',
                borderRadius: 4,
              }}
            >
              <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.85rem' }}>
                REMIX / CLONE EXISTING:
              </strong>
              <select
                className="ink-input"
                style={{ flex: '1 1 220px', fontSize: '0.9rem' }}
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) {
                    handleCloneCard(e.target.value);
                    e.target.value = '';
                  }
                }}
              >
                <option value="">Choose any card to start from...</option>
                {ALL_CARDS.map((c) => (
                  <option key={c.id} value={c.id}>
                    [Lv.{c.level} {c.type}] {c.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Identity: Name, Type, Level */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                gap: '0.75rem',
                padding: '0.85rem',
                background: 'rgba(255, 250, 238, 0.72)',
                border: '1.5px solid var(--ink-iron)',
                borderRadius: 4,
              }}
            >
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.84rem' }}>CARD NAME</strong>
                <input
                  className="ink-input"
                  value={draft.name}
                  onChange={(e) => updateDraft('name', e.target.value)}
                  placeholder="e.g. Forest Hermit's Familiar"
                  maxLength={48}
                />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.84rem' }}>CARD TYPE</strong>
                <select
                  className="ink-input"
                  value={draft.type}
                  onChange={(e) => handleTypeChange(e.target.value as CardType)}
                >
                  <option value="spirit">Spirit (Summonable)</option>
                  <option value="magic">Magic (Ritual / Action / Land / Gear)</option>
                  <option value="trap">Trap (Triggers on Destruction)</option>
                </select>
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.84rem' }}>
                  LEVEL (Max {maxCopiesForLevel(draft.level)}/deck)
                </strong>
                <select
                  className="ink-input"
                  value={draft.level}
                  onChange={(e) => updateDraft('level', Number(e.target.value) as 1 | 2 | 3 | 4 | 5)}
                >
                  {[1, 2, 3, 4, 5].map((lv) => (
                    <option key={lv} value={lv}>
                      LV.{lv}: up to {maxCopiesForLevel(lv)} copies
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Element Selector & Spirit Stats */}
            <div
              style={{
                padding: '0.85rem',
                background: 'rgba(255, 250, 238, 0.72)',
                border: '1.5px solid var(--ink-iron)',
                borderRadius: 4,
                display: 'flex',
                flexDirection: 'column',
                gap: '0.8rem',
              }}
            >
              <div>
                <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.84rem', display: 'block', marginBottom: 6 }}>
                  ELEMENT (WU XING CYCLE)
                </strong>
                {draft.type === 'trap' ? (
                  <div className="marginalia" style={{ fontSize: '0.88rem' }}>
                    Traps never have an element (always Elementless).
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.45rem' }}>
                    {([...CORE_ELEMENTS, 'none'] as Element[]).map((el) => {
                      const meta = ELEMENT_META[el];
                      const active = draft.element === el;
                      return (
                        <button
                          key={el}
                          type="button"
                          className="ink-btn"
                          onClick={() => updateDraft('element', el)}
                          style={{
                            padding: '0.35rem 0.75rem',
                            borderColor: meta.color,
                            background: active ? meta.color : 'var(--paper-cream)',
                            color: active ? '#fbf6ea' : meta.color,
                            boxShadow: active ? '2px 2px 0 var(--ink-black)' : 'none',
                          }}
                        >
                          <ElementSigil element={el} size={15} /> {meta.label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {draft.type === 'spirit' && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '0.75rem', alignItems: 'end' }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.84rem' }}>⚔ ATTACK</strong>
                    <input
                      type="number"
                      min={0}
                      max={99}
                      className="ink-input"
                      value={draft.attack ?? 0}
                      onChange={(e) => updateDraft('attack', Math.max(0, Number(e.target.value) || 0))}
                    />
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.84rem' }}>🛡 FORTITUDE</strong>
                    <input
                      type="number"
                      min={0}
                      max={99}
                      className="ink-input"
                      value={draft.fortitude ?? 0}
                      onChange={(e) => updateDraft('fortitude', Math.max(0, Number(e.target.value) || 0))}
                    />
                  </label>
                  <div
                    className="marginalia"
                    style={{
                      padding: '0.4rem 0.6rem',
                      border: `1px dashed ${overStatGuide ? 'var(--wax-crimson)' : 'var(--ink-sepia)'}`,
                      background: overStatGuide ? 'rgba(166, 40, 28, 0.08)' : 'rgba(255,250,238,0.5)',
                      color: overStatGuide ? 'var(--wax-crimson)' : 'var(--ink-sepia)',
                      borderRadius: 4,
                      fontSize: '0.92rem',
                    }}
                  >
                    Lv.{draft.level} guide: <strong>{statGuide.label}</strong>
                    {overStatGuide && ' (above baseline!)'}
                  </div>
                </div>
              )}
            </div>

            {/* Keywords Builder */}
            <div
              style={{
                padding: '0.85rem',
                background: 'rgba(255, 250, 238, 0.72)',
                border: '1.5px solid var(--ink-iron)',
                borderRadius: 4,
                display: 'flex',
                flexDirection: 'column',
                gap: '0.6rem',
              }}
            >
              <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.84rem' }}>
                KEYWORDS (AUTOMATED BY ENGINE)
              </strong>
              <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                <select
                  className="ink-input"
                  style={{ flex: '1 1 170px' }}
                  value={selectedKwId}
                  onChange={(e) => {
                    setSelectedKwId(e.target.value as KeywordId);
                    setSelectedKwVal('');
                  }}
                >
                  {KEYWORD_LIST.map((k) => (
                    <option key={k.id} value={k.id}>
                      {k.label}
                    </option>
                  ))}
                </select>
                {PARAMETERIZED_KEYWORDS[selectedKwId] && (
                  <input
                    className="ink-input"
                    style={{ width: 130 }}
                    placeholder={`Value (${PARAMETERIZED_KEYWORDS[selectedKwId]!.placeholder})`}
                    value={selectedKwVal}
                    onChange={(e) => setSelectedKwVal(e.target.value)}
                  />
                )}
                <button type="button" className="ink-btn" onClick={addKeyword}>
                  <Plus size={14} /> Add Keyword
                </button>
              </div>

              {draft.keywords.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {draft.keywords.map((kw) => (
                    <span
                      key={kw.id}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        padding: '3px 8px',
                        border: '1.5px solid var(--ink-black)',
                        borderRadius: 3,
                        background: 'var(--paper-cream)',
                        fontFamily: 'var(--font-display)',
                        fontSize: '0.82rem',
                      }}
                    >
                      {kw.id}
                      {kw.value !== undefined ? ` ${kw.value}` : ''}
                      <button
                        type="button"
                        onClick={() => removeKeyword(kw.id)}
                        style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 0, display: 'inline-flex' }}
                        aria-label={`Remove ${kw.id}`}
                      >
                        <X size={13} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Effect Text, Quote & Lore */}
            <div
              style={{
                padding: '0.85rem',
                background: 'rgba(255, 250, 238, 0.72)',
                border: '1.5px solid var(--ink-iron)',
                borderRadius: 4,
                display: 'flex',
                flexDirection: 'column',
                gap: '0.7rem',
              }}
            >
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.84rem' }}>EFFECT TEXT</strong>
                <textarea
                  className="ink-input"
                  rows={3}
                  value={draft.effectText}
                  onChange={(e) => updateDraft('effectText', e.target.value)}
                  placeholder="Describe abilities, triggers, or special conditions..."
                />
              </label>

              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '0.6rem' }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.84rem' }}>FLAVOR QUOTE</strong>
                  <input
                    className="ink-input"
                    value={draft.quote ?? ''}
                    onChange={(e) => updateDraft('quote', e.target.value)}
                    placeholder="Optional italic quote..."
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.84rem' }}>ATTRIBUTED TO</strong>
                  <input
                    className="ink-input"
                    value={draft.quoteAuthor ?? ''}
                    onChange={(e) => updateDraft('quoteAuthor', e.target.value)}
                    placeholder="e.g. Jack.net"
                  />
                </label>
              </div>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.84rem' }}>
                  LORE GROUPS (COMMA-SEPARATED)
                </strong>
                <input
                  className="ink-input"
                  value={loreInput}
                  onChange={(e) => handleLoreChange(e.target.value)}
                  placeholder="Living spirit, Jinn, Bard"
                />
              </label>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {QUICK_LORE_TAGS.map((tag) => {
                  const has = draft.lore.some((l) => l.toLowerCase() === tag.toLowerCase());
                  return (
                    <button
                      key={tag}
                      type="button"
                      className="ink-btn ink-btn-ghost"
                      onClick={() => toggleQuickLore(tag)}
                      style={{
                        padding: '2px 7px',
                        fontSize: '0.78rem',
                        background: has ? 'var(--ink-black)' : 'transparent',
                        color: has ? 'var(--paper-cream)' : 'var(--ink-black)',
                      }}
                    >
                      {has ? '✓ ' : '+ '}
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Artwork Upload & Focal Framing */}
            <div
              style={{
                padding: '0.85rem',
                background: 'rgba(255, 250, 238, 0.72)',
                border: '1.5px solid var(--ink-iron)',
                borderRadius: 4,
                display: 'flex',
                flexDirection: 'column',
                gap: '0.65rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
                <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.84rem' }}>
                  CARD ARTWORK (OPTIONAL, DEFAULTS TO &ldquo;placeholder&rdquo;)
                </strong>
                <div style={{ display: 'flex', gap: 6 }}>
                  <label className="ink-btn" style={{ padding: '0.3rem 0.7rem', fontSize: '0.84rem' }}>
                    <ImagePlus size={14} /> Upload Image
                    <input type="file" accept="image/*" onChange={handleArtUpload} style={{ display: 'none' }} />
                  </label>
                  {creatorCode && (
                    <label
                      className="ink-btn"
                      style={{ padding: '0.3rem 0.7rem', fontSize: '0.84rem', color: 'var(--wax-crimson)' }}
                      title="Compressed to 1024px and hosted on Cloudflare"
                    >
                      <Cloud size={14} /> {creatorBusy ? 'Uploading...' : 'Upload Full-Res'}
                      <input
                        type="file"
                        accept="image/*"
                        disabled={creatorBusy}
                        onChange={handleCreatorArtUpload}
                        style={{ display: 'none' }}
                      />
                    </label>
                  )}
                  {draft.art && (
                    <button
                      type="button"
                      className="ink-btn ink-btn-ghost"
                      style={{ padding: '0.3rem 0.6rem', fontSize: '0.82rem' }}
                      onClick={() => updateDraft('art', undefined)}
                    >
                      Clear Art
                    </button>
                  )}
                </div>
              </div>

              {draft.art && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.6rem' }}>
                  <label style={{ fontSize: '0.82rem' }}>
                    Focal X: {draft.art.focalX ?? 50}%
                    <input
                      type="range"
                      min={0}
                      max={100}
                      style={{ width: '100%' }}
                      value={draft.art.focalX ?? 50}
                      onChange={(e) => updateDraft('art', { ...draft.art!, focalX: Number(e.target.value) })}
                    />
                  </label>
                  <label style={{ fontSize: '0.82rem' }}>
                    Focal Y: {draft.art.focalY ?? 50}%
                    <input
                      type="range"
                      min={0}
                      max={100}
                      style={{ width: '100%' }}
                      value={draft.art.focalY ?? 50}
                      onChange={(e) => updateDraft('art', { ...draft.art!, focalY: Number(e.target.value) })}
                    />
                  </label>
                  <label style={{ fontSize: '0.82rem' }}>
                    Zoom: {draft.art.zoom ?? 100}%
                    <input
                      type="range"
                      min={80}
                      max={200}
                      style={{ width: '100%' }}
                      value={draft.art.zoom ?? 100}
                      onChange={(e) => updateDraft('art', { ...draft.art!, zoom: Number(e.target.value) })}
                    />
                  </label>
                </div>
              )}
            </div>

            {/* Community Cloud Card Library (Cloudflare D1) */}
            <div
              style={{
                padding: '0.85rem',
                background: 'rgba(255, 250, 238, 0.78)',
                border: '1.5px solid var(--ink-iron)',
                borderRadius: 4,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.86rem' }}>
                  ☁️ CLOUD CARD LIBRARY
                </strong>
                <button
                  type="button"
                  className="ink-btn ink-btn-ghost"
                  style={{ fontSize: '0.76rem', padding: '2px 7px' }}
                  onClick={() => {
                    const next = !showCloudCards;
                    setShowCloudCards(next);
                    if (next) loadCloudCards();
                  }}
                >
                  <CloudDownload size={13} /> {showCloudCards ? 'Hide' : 'Browse'}
                </button>
              </div>
              {showCloudCards && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="marginalia" style={{ fontSize: '0.78rem' }}>
                      {cloudCards.length} published card(s)
                    </span>
                    <button
                      type="button"
                      className="ink-btn ink-btn-ghost"
                      style={{ fontSize: '0.74rem', padding: '1px 6px' }}
                      onClick={loadCloudCards}
                    >
                      <RefreshCw size={11} /> {loadingCloudCards ? '...' : 'Refresh'}
                    </button>
                  </div>
                  {cloudCards.length === 0 ? (
                    <div className="marginalia" style={{ fontSize: '0.82rem' }}>
                      No cards published yet. Hit &ldquo;Publish Card to Cloud Library&rdquo; above!
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 200, overflowY: 'auto' }}>
                      {cloudCards.map((entry) => (
                        <div
                          key={entry.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 6,
                            padding: '4px 6px',
                            borderBottom: '1px dotted var(--ink-hairline)',
                            fontSize: '0.86rem',
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <strong style={{ color: ELEMENT_META[entry.card.element].color }}>
                              L{entry.card.level}
                            </strong>{' '}
                            {entry.name}{' '}
                            <span className="marginalia" style={{ fontSize: '0.75rem' }}>
                              by {entry.author}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="ink-btn ink-btn-primary"
                            style={{ fontSize: '0.72rem', padding: '2px 7px', flexShrink: 0 }}
                            onClick={() => {
                              saveCustomCard(entry.card);
                              setDraft(structuredClone(entry.card));
                              setLoreInput(entry.card.lore.join(', '));
                              pushToast(`Imported "${entry.name}" into your Card Forge & Deck Builder!`);
                            }}
                          >
                            Import
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* RIGHT: Live Preview, Export & Saved Custom Cards */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', position: 'sticky', top: 12 }}>
            <div
              style={{
                padding: '1rem',
                background: 'rgba(255, 250, 238, 0.85)',
                border: '2px solid var(--ink-black)',
                borderRadius: 4,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '0.85rem',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', flexWrap: 'wrap', gap: 6 }}>
                <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.9rem' }}>LIVE CARD PREVIEW</strong>
                <CardStyleToggle compact />
                <div style={{ display: 'flex', gap: 4 }}>
                  {(['inspect', 'hand', 'board'] as CardScale[]).map((sc) => (
                    <button
                      key={sc}
                      type="button"
                      className="ink-btn ink-btn-ghost"
                      onClick={() => setPreviewScale(sc)}
                      style={{
                        padding: '1px 7px',
                        fontSize: '0.75rem',
                        background: previewScale === sc ? 'var(--ink-black)' : 'transparent',
                        color: previewScale === sc ? 'var(--paper-cream)' : 'var(--ink-black)',
                      }}
                    >
                      {sc}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ minHeight: 240, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <RitualCard card={draft} scale={previewScale} enableTilt />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, width: '100%' }}>
                <button className="ink-btn ink-btn-primary" onClick={handleSave}>
                  <Save size={14} /> {isEditingSaved ? 'Update' : 'Save Card'}
                </button>
                <button
                  className="ink-btn"
                  onClick={() => {
                    handleSave();
                    setPrintOpen(true);
                  }}
                >
                  <Printer size={14} /> Print Sheet
                </button>
                <button
                  className="ink-btn"
                  onClick={() => copyText(encodeCardCode(draft), 'Card Share Code (RDC1-...)')}
                >
                  <Copy size={14} /> Share Code
                </button>
                <button
                  className="ink-btn"
                  onClick={() => copyText(formatCardAsSheetTsvRow(draft), 'Google Sheet TSV row')}
                  title="Paste directly into Jonah's Card list RD Google Sheet"
                >
                  <FileSpreadsheet size={14} /> Sheet TSV
                </button>
                {creatorCode && (
                  <button
                    className="ink-btn ink-btn-primary"
                    style={{ gridColumn: '1 / -1', background: 'var(--wax-crimson)' }}
                    disabled={creatorBusy}
                    onClick={() => void handlePublishOfficial()}
                    title="Updates the live official catalog for all players immediately"
                  >
                    <Cloud size={14} /> {creatorBusy ? 'Publishing...' : 'Publish as Official Card'}
                  </button>
                )}
                <button
                  className="ink-btn ink-btn-ghost"
                  style={{ gridColumn: '1 / -1' }}
                  onClick={() =>
                    copyText(
                      JSON.stringify({ ...draft, art: draft.art?.filename ? { ...draft.art, dataUrl: undefined } : undefined }, null, 2),
                      'Card JSON'
                    )
                  }
                >
                  <Download size={14} /> Copy JSON (for cards.json)
                </button>
              </div>

              {/* Import Card Code */}
              <div style={{ display: 'flex', gap: 5, width: '100%', borderTop: '1px dashed var(--ink-hairline)', paddingTop: 8 }}>
                <input
                  className="ink-input"
                  style={{ flex: 1, minWidth: 0, fontSize: '0.84rem' }}
                  placeholder="Paste RDC1-... card code"
                  value={importCode}
                  onChange={(e) => setImportCode(e.target.value)}
                />
                <button className="ink-btn" style={{ padding: '0.35rem 0.65rem' }} onClick={handleImportCardCode}>
                  <Upload size={14} />
                </button>
              </div>
              <button
                type="button"
                className="ink-btn ink-btn-crimson"
                style={{ width: '100%', fontSize: '0.84rem' }}
                disabled={publishingCloud}
                onClick={handlePublishCardToCloud}
              >
                <Cloud size={15} /> {publishingCloud ? 'Publishing...' : 'Publish Card to Cloud Library'}
              </button>
            </div>

            {/* Saved Custom Cards List */}
            <div
              style={{
                padding: '0.85rem',
                background: 'rgba(255, 250, 238, 0.78)',
                border: '1.5px solid var(--ink-iron)',
                borderRadius: 4,
              }}
            >
              <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.88rem' }}>
                YOUR FORGED CARDS ({customCards.length})
              </strong>
              {customCards.length === 0 ? (
                <div className="marginalia" style={{ marginTop: 6 }}>
                  No custom cards saved yet. Hit &ldquo;Save Card&rdquo; above and it will appear here and in your Deck Builder!
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 8, maxHeight: 240, overflowY: 'auto' }}>
                  {customCards.map((c) => (
                    <div
                      key={c.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 6,
                        padding: '4px 6px',
                        borderBottom: '1px dotted var(--ink-hairline)',
                        background: c.id === draft.id ? 'rgba(143, 35, 27, 0.08)' : 'transparent',
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setDraft(structuredClone(c));
                          setLoreInput(c.lore.join(', '));
                        }}
                        style={{
                          flex: 1,
                          textAlign: 'left',
                          border: 'none',
                          background: 'transparent',
                          cursor: 'pointer',
                          fontSize: '0.92rem',
                          color: 'var(--ink-black)',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <strong style={{ color: ELEMENT_META[c.element].color }}>L{c.level}</strong> {c.name}
                      </button>
                      <button
                        type="button"
                        className="ink-btn ink-btn-ghost"
                        style={{ padding: '2px 5px' }}
                        title="Delete custom card"
                        onClick={() => {
                          deleteCustomCard(c.id);
                          pushToast(`Removed "${c.name}".`);
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Community Cloud Card Library (Cloudflare D1) */}
            <div
              style={{
                padding: '0.85rem',
                background: 'rgba(255, 250, 238, 0.78)',
                border: '1.5px solid var(--ink-iron)',
                borderRadius: 4,
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
                <strong style={{ fontFamily: 'var(--font-display)', fontSize: '0.86rem' }}>
                  ☁️ CLOUD CARD LIBRARY
                </strong>
                <button
                  type="button"
                  className="ink-btn ink-btn-ghost"
                  style={{ fontSize: '0.76rem', padding: '2px 7px' }}
                  onClick={() => {
                    const next = !showCloudCards;
                    setShowCloudCards(next);
                    if (next) loadCloudCards();
                  }}
                >
                  <CloudDownload size={13} /> {showCloudCards ? 'Hide' : 'Browse'}
                </button>
              </div>
              {showCloudCards && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="marginalia" style={{ fontSize: '0.78rem' }}>
                      {cloudCards.length} published card(s)
                    </span>
                    <button
                      type="button"
                      className="ink-btn ink-btn-ghost"
                      style={{ fontSize: '0.74rem', padding: '1px 6px' }}
                      onClick={loadCloudCards}
                    >
                      <RefreshCw size={11} /> {loadingCloudCards ? '...' : 'Refresh'}
                    </button>
                  </div>
                  {cloudCards.length === 0 ? (
                    <div className="marginalia" style={{ fontSize: '0.82rem' }}>
                      No cards published yet. Hit &ldquo;Publish Card to Cloud Library&rdquo; above!
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 200, overflowY: 'auto' }}>
                      {cloudCards.map((entry) => (
                        <div
                          key={entry.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 6,
                            padding: '4px 6px',
                            borderBottom: '1px dotted var(--ink-hairline)',
                            fontSize: '0.86rem',
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <strong style={{ color: ELEMENT_META[entry.card.element].color }}>
                              L{entry.card.level}
                            </strong>{' '}
                            {entry.name}{' '}
                            <span className="marginalia" style={{ fontSize: '0.75rem' }}>
                              by {entry.author}
                            </span>
                          </div>
                          <button
                            type="button"
                            className="ink-btn ink-btn-primary"
                            style={{ fontSize: '0.72rem', padding: '2px 7px', flexShrink: 0 }}
                            onClick={() => {
                              saveCustomCard(entry.card);
                              setDraft(structuredClone(entry.card));
                              setLoreInput(entry.card.lore.join(', '));
                              pushToast(`Imported "${entry.name}" into your Card Forge & Deck Builder!`);
                            }}
                          >
                            Import
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {printOpen && (
        <PrintSheetModal
          deckName={draft.name}
          cardIds={Array(maxCopiesForLevel(draft.level)).fill(draft.id)}
          onClose={() => setPrintOpen(false)}
        />
      )}
    </div>
  );
};
