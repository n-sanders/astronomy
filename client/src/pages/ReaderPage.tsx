import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type {
  ChapterOpenerMedia,
  ChapterProgressSummary,
  ParsedBlock,
  ReviewSessionDetail
} from '@shared/types';
import { apiFetch } from '../api';
import { AppHeader } from '../components/AppHeader';
import { ChapterOpener } from '../components/ChapterOpener';
import { TextbookBlocks } from '../components/TextbookBlock';
import { TocDrawer, type TocChunkItem } from '../components/TocDrawer';
import { useLearner } from '../context/LearnerContext';

interface ChapterDetailResponse {
  chapter: {
    id: string;
    chapterNumber: number;
    title: string;
    coverImage?: string;
    openerMedia?: ChapterOpenerMedia | null;
    chunks: TocChunkItem[];
    hasChapterReview: boolean;
  };
  progress: ChapterProgressSummary | null;
}

interface ChunkResponse {
  chapterId: string;
  chapterTitle: string;
  totalChunks: number;
  chunk: {
    id: string;
    index: number;
    title: string;
    wordCount: number;
    estimatedMinutes: number;
    blocks: ParsedBlock[];
  };
  prevChunkId: string | null;
  nextChunkId: string | null;
}

export function ReaderPage() {
  const { chapterId = '', chunkId: routeChunkId } = useParams();
  const { learner, loadingLearner } = useLearner();
  const navigate = useNavigate();

  const [chapterMeta, setChapterMeta] = useState<ChapterDetailResponse['chapter'] | null>(null);
  const [progress, setProgress] = useState<ChapterProgressSummary | null>(null);
  const [chunkData, setChunkData] = useState<ChunkResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [startingReview, setStartingReview] = useState(false);
  const [tocOpen, setTocOpen] = useState(false);
  const [checkpointMode, setCheckpointMode] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startedAtRef = useRef<number>(Date.now());

  const loadChapterAndChunk = useCallback(async () => {
    if (!learner || !chapterId) return;
    setLoading(true);
    setError(null);
    try {
      const meta = await apiFetch<ChapterDetailResponse>(
        `/api/chapters/${encodeURIComponent(chapterId)}?learnerId=${learner.id}`
      );
      setChapterMeta(meta.chapter);
      setProgress(meta.progress);

      const targetChunkId =
        routeChunkId ||
        meta.progress?.nextChunkId ||
        meta.chapter.chunks[0]?.id;

      if (!targetChunkId) {
        setChunkData(null);
        return;
      }

      if (!routeChunkId) {
        navigate(`/chapter/${chapterId}/read/${targetChunkId}`, { replace: true });
        return;
      }

      const chunkRes = await apiFetch<ChunkResponse>(
        `/api/chapters/${encodeURIComponent(chapterId)}/chunks/${encodeURIComponent(targetChunkId)}`
      );
      setChunkData(chunkRes);
      setCheckpointMode(false);
      startedAtRef.current = Date.now();
      window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });

      // Record revisit silently if already completed
      if (meta.progress?.completedChunkIds.includes(targetChunkId)) {
        apiFetch(`/api/chapters/${encodeURIComponent(chapterId)}/chunks/${encodeURIComponent(targetChunkId)}/revisit`, {
          method: 'POST',
          body: { learnerId: learner.id }
        }).catch(() => {});
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load reading section.');
    } finally {
      setLoading(false);
    }
  }, [chapterId, learner, navigate, routeChunkId]);

  useEffect(() => {
    if (!loadingLearner && !learner) {
      navigate('/', { replace: true });
      return;
    }
    loadChapterAndChunk();
  }, [learner, loadingLearner, loadChapterAndChunk, navigate]);

  async function handleFinishPart(includeInSitting = false) {
    if (!learner || !chunkData) return;
    setSubmitting(true);
    setError(null);
    const readSeconds = Math.round((Date.now() - startedAtRef.current) / 1000);
    try {
      const res = await apiFetch<{
        wasRevisit: boolean;
        progress: ChapterProgressSummary;
      }>(
        `/api/chapters/${encodeURIComponent(chapterId)}/chunks/${encodeURIComponent(chunkData.chunk.id)}/complete`,
        {
          method: 'POST',
          body: {
            learnerId: learner.id,
            readSeconds,
            includeInSitting
          }
        }
      );
      setProgress(res.progress);
      setCheckpointMode(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save progress.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStartReview() {
    if (!learner || !chapterId) return;
    if (progress?.activeSitting?.activeReviewSessionId) {
      navigate(`/review/${progress.activeSitting.activeReviewSessionId}`);
      return;
    }
    setStartingReview(true);
    setError(null);
    try {
      const res = await apiFetch<{ session: ReviewSessionDetail }>('/api/reviews/start', {
        method: 'POST',
        body: { learnerId: learner.id, chapterId }
      });
      navigate(`/review/${res.session.id}`, {
        state: { initialSession: res.session }
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start review.');
    } finally {
      setStartingReview(false);
    }
  }

  if (!learner) return null;

  const completedSet = new Set(progress?.completedChunkIds ?? []);
  const sittingChunkIds = progress?.activeSitting?.chunkIds ?? [];
  const sittingCount = sittingChunkIds.length;
  const isCurrentChunkCompleted = chunkData ? completedSet.has(chunkData.chunk.id) : false;
  const isRevisitMode =
    Boolean(chunkData) &&
    isCurrentChunkCompleted &&
    chunkData?.chunk.id !== progress?.nextChunkId &&
    !checkpointMode;

  const pct =
    chapterMeta && chapterMeta.chunks.length > 0
      ? Math.round((completedSet.size / chapterMeta.chunks.length) * 100)
      : 0;

  const nextChunk =
    chapterMeta && progress?.nextChunkId
      ? chapterMeta.chunks.find((c) => c.id === progress.nextChunkId) ?? null
      : null;

  const isChapterOpeningChunk = chunkData?.chunk.index === 0;
  const totalChapterMinutes = chapterMeta
    ? chapterMeta.chunks.reduce((sum, c) => sum + c.estimatedMinutes, 0)
    : 0;

  return (
    <>
      <AppHeader
        leftSlot={
          <button type="button" className="btn btn-sm" onClick={() => setTocOpen(true)}>
            ☰ Contents
          </button>
        }
      />

      <main className="reader-shell">
        {chapterMeta && (
          <div style={{ marginBottom: 20 }}>
            <div className="row-between" style={{ marginBottom: 8 }}>
              <div className="row" style={{ gap: 8 }}>
                <Link to="/course" className="muted" style={{ fontSize: 13 }}>
                  ← Chapters
                </Link>
                <span className="muted">·</span>
                <span className="eyebrow">{chapterMeta.title}</span>
              </div>

              <div className="row" style={{ gap: 8 }}>
                {sittingCount > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={startingReview}
                    onClick={handleStartReview}
                  >
                    {startingReview
                      ? 'Opening review…'
                      : `Review ${sittingCount} ${sittingCount === 1 ? 'part' : 'parts'} & stop`}
                  </button>
                )}
              </div>
            </div>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${pct}%` }} />
            </div>
          </div>
        )}

        {error && <div className="alert alert-error">{error}</div>}

        {loading ? (
          <p className="muted">Loading reading…</p>
        ) : checkpointMode && chapterMeta && progress ? (
          <section className="card" style={{ padding: '30px 28px' }}>
            <span className="eyebrow">
              Part {(chunkData?.chunk.index ?? 0) + 1} of {chapterMeta.chunks.length} complete
            </span>
            <h1 className="textbook-title" style={{ marginBottom: 12 }}>
              {progress.isComplete
                ? 'You finished the chapter!'
                : 'Keep reading or stop for today’s review?'}
            </h1>
            <p style={{ fontSize: 17, marginTop: 0, marginBottom: nextChunk ? 18 : 0 }}>
              You have completed <strong>{sittingCount}</strong>{' '}
              {sittingCount === 1 ? 'part' : 'parts'} in this sitting.
            </p>

            {nextChunk && (
              <div className="next-section-preview">
                <div className="row-between" style={{ gap: 8 }}>
                  <span className="eyebrow">
                    Up next · Part {nextChunk.index + 1} of {chapterMeta.chunks.length}
                  </span>
                  <span className="badge badge-accent">
                    ~{nextChunk.estimatedMinutes} min read
                  </span>
                </div>
                <h2 className="next-section-title">{nextChunk.title}</h2>
                {nextChunk.keyConcepts && nextChunk.keyConcepts.length > 0 && (
                  <div className="next-section-concepts">
                    <div className="next-section-concepts-label">Key concepts you’ll cover</div>
                    <ul className="concept-list">
                      {nextChunk.keyConcepts.map((concept) => (
                        <li key={concept} className="concept-chip">
                          {concept}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <div className="row" style={{ marginTop: 24, gap: 12 }}>
              {progress.nextChunkId && (
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  onClick={() =>
                    navigate(`/chapter/${chapterId}/read/${progress.nextChunkId}`)
                  }
                >
                  Read next part →
                </button>
              )}

              {sittingCount > 0 && (
                <button
                  type="button"
                  className={`btn btn-lg ${progress.nextChunkId ? '' : 'btn-primary'}`}
                  disabled={startingReview}
                  onClick={handleStartReview}
                >
                  {startingReview ? 'Opening review…' : 'Stop and review today’s reading'}
                </button>
              )}

              {progress.isComplete && (
                <Link
                  to={`/chapter/${chapterId}/chapter-review`}
                  className="btn btn-lg"
                >
                  Go to End-of-Chapter Review
                </Link>
              )}
            </div>
          </section>
        ) : chunkData ? (
          <>
            {isRevisitMode && (
              <div className="revisit-banner">
                <div>
                  <strong>Revisiting an earlier section.</strong> Your reading bookmark and current
                  sitting are unchanged.
                </div>
                <div className="row">
                  {!sittingChunkIds.includes(chunkData.chunk.id) && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={submitting}
                      onClick={() => handleFinishPart(true)}
                    >
                      Include in today’s review
                    </button>
                  )}
                  {progress?.nextChunkId && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() =>
                        navigate(`/chapter/${chapterId}/read/${progress.nextChunkId}`)
                      }
                    >
                      Return to current reading →
                    </button>
                  )}
                </div>
              </div>
            )}

            <article className="textbook-article">
              {isChapterOpeningChunk && chapterMeta && (
                <ChapterOpener
                  chapterNumber={chapterMeta.chapterNumber}
                  chapterTitle={chapterMeta.title}
                  totalChunks={chunkData.totalChunks}
                  totalMinutes={totalChapterMinutes}
                  openerMedia={chapterMeta.openerMedia}
                />
              )}

              <div className="row-between" style={{ marginBottom: 4 }}>
                <span className="eyebrow">
                  Part {chunkData.chunk.index + 1} of {chunkData.totalChunks}
                </span>
                <span className="muted" style={{ fontFamily: 'var(--font-ui)', fontSize: 13 }}>
                  ~{chunkData.chunk.estimatedMinutes} min read · {chunkData.chunk.wordCount} words
                </span>
              </div>

              {isChapterOpeningChunk ? (
                <h2 className="textbook-section-title">{chunkData.chunk.title}</h2>
              ) : (
                <h1 className="textbook-title">{chunkData.chunk.title}</h1>
              )}

              <TextbookBlocks blocks={chunkData.chunk.blocks} />

              <div
                style={{
                  borderTop: '1px solid var(--border)',
                  marginTop: 36,
                  paddingTop: 24,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  flexWrap: 'wrap'
                }}
              >
                <div className="row">
                  {chunkData.prevChunkId && (
                    <button
                      type="button"
                      className="btn"
                      onClick={() =>
                        navigate(`/chapter/${chapterId}/read/${chunkData.prevChunkId}`)
                      }
                    >
                      ← Previous part
                    </button>
                  )}
                </div>

                <div className="row">
                  {isRevisitMode ? (
                    <>
                      {chunkData.nextChunkId && (
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() =>
                            navigate(`/chapter/${chapterId}/read/${chunkData.nextChunkId}`)
                          }
                        >
                          Next part →
                        </button>
                      )}
                      {!chunkData.nextChunkId && (
                        <Link
                          to={`/chapter/${chapterId}/chapter-review`}
                          className="btn btn-primary"
                        >
                          End-of-Chapter Review →
                        </Link>
                      )}
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary btn-lg"
                      disabled={submitting}
                      onClick={() => handleFinishPart(false)}
                    >
                      {submitting ? 'Saving…' : 'Finished this part ✓'}
                    </button>
                  )}
                </div>
              </div>
            </article>
          </>
        ) : null}
      </main>

      {chapterMeta && (
        <TocDrawer
          open={tocOpen}
          onClose={() => setTocOpen(false)}
          chapterTitle={chapterMeta.title}
          chunks={chapterMeta.chunks}
          currentChunkId={chunkData?.chunk.id ?? null}
          completedChunkIds={progress?.completedChunkIds ?? []}
          sittingChunkIds={sittingChunkIds}
          nextChunkId={progress?.nextChunkId ?? null}
          isChapterComplete={Boolean(progress?.isComplete)}
          onSelectChunk={(id) => navigate(`/chapter/${chapterId}/read/${id}`)}
          onOpenChapterReview={() => navigate(`/chapter/${chapterId}/chapter-review`)}
        />
      )}
    </>
  );
}
