import { useEffect } from 'react';

export interface TocChunkItem {
  id: string;
  index: number;
  title: string;
  wordCount: number;
  estimatedMinutes: number;
  keyConcepts?: string[];
}

export function TocDrawer({
  open,
  onClose,
  chapterTitle,
  chunks,
  currentChunkId,
  completedChunkIds,
  sittingChunkIds,
  nextChunkId,
  isChapterComplete,
  onSelectChunk,
  onOpenChapterReview
}: {
  open: boolean;
  onClose: () => void;
  chapterTitle: string;
  chunks: TocChunkItem[];
  currentChunkId: string | null;
  completedChunkIds: string[];
  sittingChunkIds: string[];
  nextChunkId: string | null;
  isChapterComplete: boolean;
  onSelectChunk: (chunkId: string) => void;
  onOpenChapterReview: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const completedSet = new Set(completedChunkIds);
  const sittingSet = new Set(sittingChunkIds);

  return (
    <div className="drawer-backdrop" onClick={onClose} role="dialog" aria-label="Chapter contents">
      <div className="drawer-panel" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-header">
          <div>
            <span className="eyebrow">Contents</span>
            <div style={{ fontWeight: 700, marginTop: 2 }}>{chapterTitle}</div>
          </div>
          <button type="button" className="btn btn-sm" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="drawer-body">
          {chunks.map((chunk) => {
            const isCompleted = completedSet.has(chunk.id);
            const isSitting = sittingSet.has(chunk.id);
            const isNext = chunk.id === nextChunkId;
            const isActive = chunk.id === currentChunkId;
            const canOpen = isCompleted || isNext || isActive;

            return (
              <button
                key={chunk.id}
                type="button"
                className={`toc-item ${isActive ? 'active' : ''}`}
                disabled={!canOpen}
                onClick={() => {
                  onSelectChunk(chunk.id);
                  onClose();
                }}
              >
                <span
                  style={{
                    width: 24,
                    textAlign: 'center',
                    fontWeight: 700,
                    color: isCompleted ? 'var(--badge-demo-fg)' : 'var(--text-muted)',
                    flexShrink: 0
                  }}
                >
                  {isCompleted ? '✓' : chunk.index + 1}
                </span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontWeight: isActive ? 700 : 500, fontSize: 14.5 }}>
                    {chunk.title}
                  </div>
                  <div className="row" style={{ marginTop: 3, gap: 6 }}>
                    <span className="muted" style={{ fontSize: 12 }}>
                      {chunk.estimatedMinutes} min · {chunk.wordCount} words
                    </span>
                    {isSitting && (
                      <span className="badge badge-accent" style={{ fontSize: 10.5, padding: '1px 7px' }}>
                        This sitting
                      </span>
                    )}
                    {isNext && !isCompleted && (
                      <span className="badge badge-not_yet_evidenced" style={{ fontSize: 10.5, padding: '1px 7px' }}>
                        Up next
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}

          <div style={{ borderTop: '1px solid var(--border)', marginTop: 12, paddingTop: 12 }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%' }}
              onClick={() => {
                onOpenChapterReview();
                onClose();
              }}
            >
              {isChapterComplete ? 'End-of-Chapter Review ✓' : 'End-of-Chapter Review'}
            </button>
            {!isChapterComplete && (
              <p className="muted" style={{ fontSize: 12, marginTop: 6, marginBottom: 0 }}>
                Best taken after reading all {chunks.length} sections.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
