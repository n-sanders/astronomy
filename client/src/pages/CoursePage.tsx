import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { ChapterProgressSummary, ReviewSessionDetail } from '@shared/types';
import { apiFetch } from '../api';
import { AppHeader } from '../components/AppHeader';
import { useLearner } from '../context/LearnerContext';

export function CoursePage() {
  const { learner, loadingLearner } = useLearner();
  const [chapters, setChapters] = useState<ChapterProgressSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [startingReview, setStartingReview] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!loadingLearner && !learner) {
      navigate('/', { replace: true });
      return;
    }
    if (!learner) return;

    let active = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch<{ chapters: ChapterProgressSummary[] }>(
          `/api/chapters?learnerId=${learner.id}`
        );
        if (active) setChapters(res.chapters);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load chapters.');
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [learner, loadingLearner, navigate]);

  async function handleStartSittingReview(ch: ChapterProgressSummary) {
    if (!learner) return;
    if (ch.activeSitting?.activeReviewSessionId) {
      navigate(`/review/${ch.activeSitting.activeReviewSessionId}`);
      return;
    }
    setStartingReview(ch.chapterId);
    setError(null);
    try {
      const res = await apiFetch<{ session: ReviewSessionDetail }>('/api/reviews/start', {
        method: 'POST',
        body: { learnerId: learner.id, chapterId: ch.chapterId }
      });
      navigate(`/review/${res.session.id}`, {
        state: { initialSession: res.session }
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start review.');
    } finally {
      setStartingReview(null);
    }
  }

  if (!learner) return null;

  return (
    <>
      <AppHeader />
      <main className="page-shell">
        <div style={{ marginBottom: 26 }}>
          <span className="eyebrow">Welcome back, {learner.name}</span>
          <h1 className="textbook-title" style={{ marginBottom: 8 }}>
            Course Chapters
          </h1>
          <p className="muted" style={{ margin: 0 }}>
            Choose a chapter to continue where you left off, revisit earlier sections, or take the
            end-of-chapter review.
          </p>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        {loading ? (
          <p className="muted">Loading chapters…</p>
        ) : chapters.length === 0 ? (
          <div className="card">
            <h2 style={{ marginTop: 0 }}>No chapters found</h2>
            <p className="muted">
              Place chapter JSON files (such as <code>Chapter_1_Plan.json</code>) in{' '}
              <code>content/chapters/</code> and click Reload in the Parent Dashboard.
            </p>
          </div>
        ) : (
          <div className="grid-2">
            {chapters.map((ch) => {
              const pct =
                ch.totalChunks > 0
                  ? Math.round((ch.completedChunkIds.length / ch.totalChunks) * 100)
                  : 0;
              const readTarget = ch.nextChunkId
                ? `/chapter/${ch.chapterId}/read/${ch.nextChunkId}`
                : `/chapter/${ch.chapterId}/read`;

              return (
                <article
                  key={ch.chapterId}
                  className="card"
                  style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: 0, overflow: 'hidden' }}
                >
                  {ch.coverImage && (
                    <div
                      style={{
                        background: '#02050b',
                        height: 185,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        overflow: 'hidden'
                      }}
                    >
                      <img
                        src={ch.coverImage}
                        alt={ch.title}
                        style={{
                          width: '100%',
                          height: '100%',
                          objectFit: /_M31\.jpg$|_Earthshine\.jpg$|_Whirlpool\.jpg$|_Orion\.jpg$|_Kepler62f\.jpg$/i.test(
                            ch.coverImage
                          )
                            ? 'cover'
                            : 'contain'
                        }}
                      />
                    </div>
                  )}

                  <div style={{ padding: '18px 22px 22px', display: 'flex', flexDirection: 'column', gap: 12, flex: 1 }}>
                    <div className="row-between">
                      <span className="eyebrow">Chapter {ch.chapterNumber}</span>
                      {ch.isComplete ? (
                        <span className="badge badge-demonstrated">All parts read ✓</span>
                      ) : (
                        <span className="muted" style={{ fontSize: 13 }}>
                          {ch.completedChunkIds.length} of {ch.totalChunks} parts
                        </span>
                      )}
                    </div>

                    <h2 style={{ margin: 0, fontFamily: 'var(--font-reading)', fontSize: 23 }}>
                      {ch.title.replace(/^Chapter\s+\d+\s*[-–—:]\s*/i, '')}
                    </h2>

                    <div className="progress-track" aria-label={`${pct}% complete`}>
                      <div className="progress-fill" style={{ width: `${pct}%` }} />
                    </div>

                    {ch.activeSitting && ch.activeSitting.chunkIds.length > 0 && (
                      <div className="card-subtle" style={{ padding: '10px 12px', fontSize: 13.5 }}>
                        <strong>Active sitting:</strong> {ch.activeSitting.chunkIds.length}{' '}
                        {ch.activeSitting.chunkIds.length === 1 ? 'part' : 'parts'} ready for
                        review.
                      </div>
                    )}

                    {ch.latestQuizAttempt && (
                      <div className="muted" style={{ fontSize: 13 }}>
                        Latest Chapter Review score:{' '}
                        <strong>
                          {ch.latestQuizAttempt.score} / {ch.latestQuizAttempt.total}
                        </strong>
                      </div>
                    )}

                    <div className="row" style={{ marginTop: 'auto', paddingTop: 6 }}>
                      <Link to={readTarget} className="btn btn-primary">
                        {ch.completedChunkIds.length === 0
                          ? 'Start reading'
                          : ch.isComplete
                            ? 'Open chapter'
                            : 'Continue reading'}
                      </Link>

                      {ch.activeSitting && ch.activeSitting.chunkIds.length > 0 && (
                        <button
                          type="button"
                          className="btn"
                          disabled={startingReview === ch.chapterId}
                          onClick={() => handleStartSittingReview(ch)}
                        >
                          {startingReview === ch.chapterId
                            ? 'Starting…'
                            : ch.activeSitting.activeReviewSessionId
                              ? 'Resume review'
                              : 'Review sitting'}
                        </button>
                      )}

                      {ch.isComplete && (
                        <Link
                          to={`/chapter/${ch.chapterId}/chapter-review`}
                          className="btn"
                        >
                          Chapter Review
                        </Link>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </>
  );
}
