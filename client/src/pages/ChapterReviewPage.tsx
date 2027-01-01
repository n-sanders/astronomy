import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type {
  ChapterQuestionType,
  ChapterQuizAttemptDetail,
  ExploreMoreItemState
} from '@shared/types';
import { apiFetch } from '../api';
import { AppHeader } from '../components/AppHeader';
import { useLearner } from '../context/LearnerContext';

interface QuizQuestionView {
  id: string;
  number: number;
  type: ChapterQuestionType;
  prompt: string;
  options?: { key: string; label: string }[];
  relatedChunkId?: string;
  hasAnswerKey: boolean;
}

interface ChapterReviewPayload {
  chapterId: string;
  chapterTitle: string;
  exploreQuestions: string[];
  discoverAnswers: { number: number; text: string }[];
  questions: QuizQuestionView[];
  attempts: ChapterQuizAttemptDetail[];
  exploreMore: ExploreMoreItemState[];
}

export function ChapterReviewPage() {
  const { chapterId = '' } = useParams();
  const { learner, loadingLearner } = useLearner();
  const navigate = useNavigate();

  const [data, setData] = useState<ChapterReviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [latestResult, setLatestResult] = useState<ChapterQuizAttemptDetail | null>(null);
  const [showDiscover, setShowDiscover] = useState(false);
  const [exploreState, setExploreState] = useState<ExploreMoreItemState[]>([]);
  const [savingExploreIdx, setSavingExploreIdx] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!learner || !chapterId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<ChapterReviewPayload>(
        `/api/chapters/${encodeURIComponent(chapterId)}/review?learnerId=${learner.id}`
      );
      setData(res);
      setExploreState(res.exploreMore);
      if (res.attempts.length > 0) {
        setLatestResult(res.attempts[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load chapter review.');
    } finally {
      setLoading(false);
    }
  }, [chapterId, learner]);

  useEffect(() => {
    if (!loadingLearner && !learner) {
      navigate('/', { replace: true });
      return;
    }
    loadData();
  }, [learner, loadingLearner, loadData, navigate]);

  async function handleSubmitQuiz(e: React.FormEvent) {
    e.preventDefault();
    if (!learner || !data) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch<{ attempt: ChapterQuizAttemptDetail }>(
        `/api/chapters/${encodeURIComponent(chapterId)}/review/submit`,
        {
          method: 'POST',
          body: {
            learnerId: learner.id,
            answers,
            requestCoaching: true
          }
        }
      );
      setLatestResult(res.attempt);
      setData((prev) =>
        prev ? { ...prev, attempts: [res.attempt, ...prev.attempts] } : prev
      );
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not grade quiz.');
    } finally {
      setSubmitting(false);
    }
  }

  async function saveExploreItem(item: ExploreMoreItemState) {
    if (!learner) return;
    setSavingExploreIdx(item.activityIndex);
    try {
      await apiFetch(
        `/api/chapters/${encodeURIComponent(chapterId)}/explore-more/${item.activityIndex}`,
        {
          method: 'PUT',
          body: {
            learnerId: learner.id,
            completed: item.completed,
            notes: item.notes
          }
        }
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save activity note.');
    } finally {
      setSavingExploreIdx(null);
    }
  }

  if (!learner) return null;

  const resultMap = new Map(latestResult?.results.map((r) => [r.questionId, r]) ?? []);

  return (
    <>
      <AppHeader />
      <main className="reader-shell" style={{ maxWidth: 860 }}>
        <div className="row-between" style={{ marginBottom: 16 }}>
          <div>
            <Link to="/course" className="muted" style={{ fontSize: 13 }}>
              ← Back to Chapters
            </Link>
            <div className="eyebrow" style={{ display: 'block', marginTop: 8 }}>
              End-of-Chapter Review
            </div>
            <h1 className="textbook-title" style={{ margin: '6px 0 0', fontSize: 32 }}>
              {data?.chapterTitle ?? 'Chapter Review'}
            </h1>
          </div>
          <Link to={`/chapter/${chapterId}/read`} className="btn btn-sm">
            Open Textbook
          </Link>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        {loading ? (
          <p className="muted">Loading end-of-chapter review…</p>
        ) : data ? (
          <div className="stack" style={{ gap: 26 }}>
            {/* Score Banner & Overall Coaching */}
            {latestResult && (
              <section className="card">
                <div className="row-between">
                  <div>
                    <span className="eyebrow">Latest Quiz Score</span>
                    <h2 style={{ margin: '4px 0 0', fontSize: 28 }}>
                      {latestResult.score} / {latestResult.total}{' '}
                      <span className="muted" style={{ fontSize: 16, fontWeight: 500 }}>
                        ({Math.round((latestResult.score / Math.max(1, latestResult.total)) * 100)}
                        %)
                      </span>
                    </h2>
                  </div>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      // Prefill with previous correct answers and clear missed ones for easy retry
                      const nextAnswers: Record<string, string> = {};
                      for (const r of latestResult.results) {
                        if (r.isCorrect) nextAnswers[r.questionId] = r.userAnswer;
                      }
                      setAnswers(nextAnswers);
                      setLatestResult(null);
                    }}
                  >
                    Retry missed questions
                  </button>
                </div>

                {latestResult.overallCoaching && (
                  <div className="alert" style={{ marginTop: 14, marginBottom: 0 }}>
                    <strong>Tutor Feedback:</strong> {latestResult.overallCoaching}
                  </div>
                )}
              </section>
            )}

            {/* Textbook Questions Quiz */}
            <section className="card">
              <h2 style={{ marginTop: 0, marginBottom: 6 }}>Chapter Questions</h2>
              <p className="muted" style={{ marginTop: 0, marginBottom: 20, fontSize: 14.5 }}>
                Answer all {data.questions.length} textbook questions below. Any missed answers will
                get a helpful explanation tied back to the chapter.
              </p>

              <form onSubmit={handleSubmitQuiz} className="stack" style={{ gap: 18 }}>
                {data.questions.map((q) => {
                  const graded = resultMap.get(q.id);
                  const currentVal = answers[q.id] ?? graded?.userAnswer ?? '';

                  return (
                    <div
                      key={q.id}
                      className="card-subtle"
                      style={{
                        borderColor: graded
                          ? graded.isCorrect
                            ? 'var(--badge-demo-fg)'
                            : 'var(--badge-misc-fg)'
                          : 'var(--border)'
                      }}
                    >
                      <div className="row-between" style={{ marginBottom: 10 }}>
                        <div style={{ fontWeight: 600, fontSize: 15.5 }}>
                          {q.number}.{' '}
                          {q.type === 'true_false' ? `True or false? ${q.prompt}` : q.prompt}
                        </div>
                        {graded && (
                          <span
                            className={`badge ${graded.isCorrect ? 'badge-demonstrated' : 'badge-misconception'}`}
                          >
                            {graded.isCorrect ? 'Correct ✓' : 'Needs review'}
                          </span>
                        )}
                      </div>

                      {q.type === 'fill_blank' ? (
                        <input
                          type="text"
                          className="input"
                          style={{ maxWidth: 340 }}
                          placeholder="Type your answer…"
                          value={currentVal}
                          onChange={(e) =>
                            setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                          }
                        />
                      ) : (
                        <div className="stack" style={{ gap: 7 }}>
                          {(q.options ?? []).map((opt) => {
                            const selected = currentVal === opt.key;
                            return (
                              <label
                                key={opt.key}
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  gap: 10,
                                  padding: '9px 12px',
                                  borderRadius: 8,
                                  border: selected
                                    ? '1.5px solid var(--accent)'
                                    : '1px solid var(--border)',
                                  background: selected ? 'var(--accent-soft)' : 'var(--surface)',
                                  cursor: 'pointer',
                                  fontSize: 14.5
                                }}
                              >
                                <input
                                  type="radio"
                                  name={q.id}
                                  value={opt.key}
                                  checked={selected}
                                  onChange={() =>
                                    setAnswers((prev) => ({ ...prev, [q.id]: opt.key }))
                                  }
                                />
                                <span>
                                  {q.type === 'multiple_choice' && <strong>{opt.key}. </strong>}
                                  {opt.label}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      )}

                      {graded && !graded.isCorrect && (
                        <div
                          style={{
                            marginTop: 12,
                            paddingTop: 10,
                            borderTop: '1px solid var(--border)',
                            fontSize: 14
                          }}
                        >
                          <div>
                            <strong>Correct answer:</strong> {graded.correctAnswer}
                          </div>
                          {(graded.coaching || graded.explanation) && (
                            <p style={{ margin: '6px 0 0' }}>
                              {graded.coaching || graded.explanation}
                            </p>
                          )}
                          {graded.relatedChunkId && (
                            <div style={{ marginTop: 8 }}>
                              <Link
                                to={`/chapter/${chapterId}/read/${graded.relatedChunkId}`}
                                style={{ fontSize: 13 }}
                              >
                                Revisit this section in the textbook →
                              </Link>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}

                <div className="row" style={{ marginTop: 6 }}>
                  <button
                    type="submit"
                    className="btn btn-primary btn-lg"
                    disabled={submitting}
                  >
                    {submitting ? 'Checking answers & preparing feedback…' : 'Check my answers'}
                  </button>
                </div>
              </form>
            </section>

            {/* Discover (Answers to Explore) */}
            {data.discoverAnswers.length > 0 && (
              <section className="card">
                <div className="row-between">
                  <div>
                    <h2 style={{ margin: 0 }}>Discover (Answers to Explore)</h2>
                    <p className="muted" style={{ margin: '4px 0 0', fontSize: 14 }}>
                      Check your answers to the opening questions from the beginning of the chapter.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => setShowDiscover((v) => !v)}
                  >
                    {showDiscover ? 'Hide answers' : 'Reveal answers'}
                  </button>
                </div>

                {showDiscover && (
                  <ol style={{ marginTop: 16, paddingLeft: 20, lineHeight: 1.7 }}>
                    {data.discoverAnswers.map((item, idx) => (
                      <li key={item.number} style={{ marginBottom: 8 }}>
                        {data.exploreQuestions[idx] && (
                          <div className="muted" style={{ fontSize: 14 }}>
                            {data.exploreQuestions[idx]}
                          </div>
                        )}
                        <strong>{item.text}</strong>
                      </li>
                    ))}
                  </ol>
                )}
              </section>
            )}

            {/* Explore More Activities */}
            {exploreState.length > 0 && (
              <section className="card">
                <h2 style={{ marginTop: 0, marginBottom: 6 }}>Explore More Projects</h2>
                <p className="muted" style={{ marginTop: 0, marginBottom: 18, fontSize: 14.5 }}>
                  Optional hands-on observing, research, and math challenges. Check off any you
                  complete and jot down notes or calculations for your parent to see.
                </p>

                <div className="stack">
                  {exploreState.map((item) => (
                    <div key={item.activityIndex} className="card-subtle">
                      <label
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 10,
                          cursor: 'pointer'
                        }}
                      >
                        <input
                          type="checkbox"
                          style={{ marginTop: 4 }}
                          checked={item.completed}
                          onChange={(e) => {
                            const updated = { ...item, completed: e.target.checked };
                            setExploreState((prev) =>
                              prev.map((x) =>
                                x.activityIndex === item.activityIndex ? updated : x
                              )
                            );
                            saveExploreItem(updated);
                          }}
                        />
                        <span
                          style={{
                            fontSize: 15,
                            textDecoration: item.completed ? 'line-through' : 'none',
                            opacity: item.completed ? 0.78 : 1
                          }}
                        >
                          {item.text}
                        </span>
                      </label>

                      <div style={{ marginTop: 10, paddingLeft: 24 }}>
                        <textarea
                          className="textarea"
                          rows={2}
                          placeholder="Notes, observations, or calculations (optional)…"
                          value={item.notes}
                          onChange={(e) => {
                            const notes = e.target.value;
                            setExploreState((prev) =>
                              prev.map((x) =>
                                x.activityIndex === item.activityIndex ? { ...x, notes } : x
                              )
                            );
                          }}
                        />
                        <div style={{ marginTop: 6 }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={savingExploreIdx === item.activityIndex}
                            onClick={() => saveExploreItem(item)}
                          >
                            {savingExploreIdx === item.activityIndex ? 'Saving…' : 'Save note'}
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        ) : null}
      </main>
    </>
  );
}
