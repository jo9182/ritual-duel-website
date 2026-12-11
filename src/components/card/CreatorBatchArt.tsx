import React, { useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, ImagePlus, Upload, X } from 'lucide-react';
import { ALL_CARDS } from '../../data/cardLoader';
import { compressArt, publishOfficialCards, uploadCardArt } from '../../net/creatorApi';
import { useGameStore } from '../../store/gameStore';

interface BatchItem {
  key: string;
  file: File;
  preview: string;
  cardId: string;
  status: 'ready' | 'working' | 'done' | 'failed';
}

function norm(s: string): string {
  return s.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '');
}

function guessCardId(filename: string): string {
  const n = norm(filename);
  if (!n) return '';
  const exact = ALL_CARDS.find((c) => norm(c.name) === n || norm(c.id) === n);
  if (exact) return exact.id;
  const partial = ALL_CARDS.filter((c) => {
    const cn = norm(c.name);
    return cn.length >= 4 && (n.includes(cn) || cn.includes(n));
  });
  return partial.length === 1 ? partial[0].id : '';
}

export const CreatorBatchArt: React.FC<{ passcode: string }> = ({ passcode }) => {
  const { pushToast, loadLiveOfficialCards } = useGameStore();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<BatchItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const sortedCards = useMemo(
    () => [...ALL_CARDS].sort((a, b) => a.name.localeCompare(b.name)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, items.length]
  );

  const addFiles = (files: FileList | File[]) => {
    const next: BatchItem[] = Array.from(files)
      .filter((f) => f.type.startsWith('image/'))
      .map((file) => ({
        key: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        preview: URL.createObjectURL(file),
        cardId: guessCardId(file.name),
        status: 'ready' as const,
      }));
    if (next.length === 0) {
      pushToast('Drop image files (PNG, JPEG, WebP, or phone photos).', 'error');
      return;
    }
    setItems((prev) => [...prev, ...next]);
  };

  const update = (key: string, patch: Partial<BatchItem>) =>
    setItems((prev) => prev.map((i) => (i.key === key ? { ...i, ...patch } : i)));

  const remove = (key: string) =>
    setItems((prev) => {
      const gone = prev.find((i) => i.key === key);
      if (gone) URL.revokeObjectURL(gone.preview);
      return prev.filter((i) => i.key !== key);
    });

  const matched = items.filter((i) => i.cardId && i.status !== 'done');

  const publishAll = async () => {
    if (matched.length === 0) return;
    setBusy(true);
    const entries: { id: string; artUrl: string }[] = [];
    for (const item of matched) {
      update(item.key, { status: 'working' });
      try {
        const blob = await compressArt(item.file);
        const url = await uploadCardArt(blob, item.cardId, passcode);
        entries.push({ id: item.cardId, artUrl: url });
        update(item.key, { status: 'done' });
      } catch (err) {
        update(item.key, { status: 'failed' });
        pushToast(err instanceof Error ? err.message : 'Upload failed.', 'error');
      }
    }
    try {
      if (entries.length > 0) {
        await publishOfficialCards(entries, passcode);
        await loadLiveOfficialCards();
        pushToast(`Published art for ${entries.length} official card${entries.length === 1 ? '' : 's'}!`);
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Publish failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        marginBottom: '1.1rem',
        border: '1.5px dashed var(--wax-crimson)',
        borderRadius: 4,
        background: 'rgba(255, 250, 238, 0.72)',
      }}
    >
      <button
        type="button"
        className="ink-btn ink-btn-ghost"
        style={{ width: '100%', justifyContent: 'space-between', display: 'flex', alignItems: 'center' }}
        onClick={() => setOpen((o) => !o)}
      >
        <strong style={{ fontFamily: 'var(--font-display)', color: 'var(--wax-crimson)' }}>
          <ImagePlus size={15} style={{ verticalAlign: -2 }} /> CREATOR: QUICK BATCH ART UPLOADER
        </strong>
        {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
      </button>

      {open && (
        <div style={{ padding: '0.7rem 0.9rem 0.9rem', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              addFiles(e.dataTransfer.files);
            }}
            onClick={() => inputRef.current?.click()}
            style={{
              cursor: 'pointer',
              textAlign: 'center',
              padding: '1rem',
              border: `2px dashed ${dragOver ? 'var(--wax-crimson)' : 'var(--ink-sepia)'}`,
              borderRadius: 4,
            }}
          >
            <span className="marginalia">
              Drop card drawings here, or tap to choose several photos. Names like &ldquo;Ember Fox.jpg&rdquo;
              auto-match.
            </span>
            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                if (e.target.files) addFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>

          {items.map((item) => (
            <div
              key={item.key}
              style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}
            >
              <img
                src={item.preview}
                alt=""
                style={{ width: 54, height: 54, objectFit: 'cover', border: '1.5px solid var(--ink-iron)', borderRadius: 3 }}
              />
              <span style={{ flex: '1 1 120px', fontSize: '0.84rem', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {item.file.name}
              </span>
              <select
                className="ink-input"
                style={{ flex: '1 1 200px', fontSize: '0.88rem' }}
                value={item.cardId}
                disabled={busy}
                onChange={(e) => update(item.key, { cardId: e.target.value, status: 'ready' })}
              >
                <option value="">Choose official card...</option>
                {sortedCards.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <span className="marginalia" style={{ width: 64, fontSize: '0.8rem' }}>
                {item.status === 'working'
                  ? 'Inking...'
                  : item.status === 'done'
                    ? 'Published'
                    : item.status === 'failed'
                      ? 'Failed'
                      : item.cardId
                        ? 'Ready'
                        : 'Unmatched'}
              </span>
              <button
                type="button"
                className="ink-btn ink-btn-ghost"
                style={{ padding: '0.2rem 0.4rem' }}
                disabled={busy}
                onClick={() => remove(item.key)}
                aria-label="Remove"
              >
                <X size={14} />
              </button>
            </div>
          ))}

          {items.length > 0 && (
            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8 }}>
              <span className="marginalia" style={{ fontSize: '0.84rem' }}>
                {matched.length} of {items.length} paired
              </span>
              <button
                type="button"
                className="ink-btn ink-btn-primary"
                disabled={busy || matched.length === 0}
                onClick={() => void publishAll()}
              >
                <Upload size={14} /> {busy ? 'Publishing...' : 'Upload & Publish Batch'}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
