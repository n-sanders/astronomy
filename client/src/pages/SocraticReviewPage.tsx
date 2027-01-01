import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { MasteryStatus, ReviewSessionDetail } from '@shared/types';
import { apiFetch } from '../api';
import { AppHeader } from '../components/AppHeader';
import { useLearner } from '../context/LearnerContext';

const STATUS_LABELS: Record<MasteryStatus, string> = {
  demonstrated: 'Explained well',
  partial: 'Getting there',
  misconception: 'Worth revisiting',
  not_yet_evidenced: 'Not covered today'
};

export function SocraticReviewPage() {
  const { sessionId = '' } = useParams();
  const { learner, loadingLearner } = useLearner();
  const navigate = useNavigate();

  const [session, setSession] = useState<ReviewSessionDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [wrapping, setWrapping] = useState(false);
  const [showReadingRef, setShowReadingRef] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const threadEndRef = useRef<HTMLDivElement>(null);

  const loadSession = useCallback(async () => {
    if (!sessionId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ session: ReviewSessionDetail }>(
        `/api/reviews/${encodeURIComponent(sessionId)}`
      );
      setSession(res.session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load review session.');
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    if (!loadingLearner && !learner) {
      navigate('/', { replace: true });
      return;
    }
    loadSession();
  }, [learner, loadingLearner, loadSession, navigate]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [session?.messages.length]);

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    const content = draft.trim();
    if (!content || !session || sending) return;

    setSending(true);
    setError(null);
    try {
      const res = await apiFetch<{ session: ReviewSessionDetail }>(
        `/api/reviews/${session.id}/message`,
        {
          method: 'POST',
          body: { content }
        }
      );
      setSession(res.session);
      setDraft('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send your response.');
    } finally {
      setSending(false);
    }
  }

  async function handleWrapUp() {
    if (!session || wrapping) return;
    setWrapping(true);
    setError(null);
    try {
      const res = await apiFetch<{ session: ReviewSessionDetail }>(
        `/api/reviews/${session.id}/finish`,
        { method: 'POST' }
      );
      setSession(res.session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not finish review.');
    } finally {
      setWrapping(false);
    }
  }

  if (!learner) return null;

  return (
    <>
      <AppHeader />
      <main className="reader-shell">
        <div className="row-between" style={{ marginBottom: 18 }}>
          <div>
            <span className="eyebrow">Sitting Review · Socratic Discussion</span>
            <h1 className="textbook-title" style={{ margin: '6px 0 4px', fontSize: 30 }}>
              {session?.chapterTitle ?? 'Today’s Review'}
            </h1>
            {session && (
              <div className="muted" style={{ fontSize: 13.5 }}>
                Covering {session.chunks.length}{' '}
                {session.chunks.length === 1 ? 'section' : 'sections'}:{' '}
                {session.chunks.map((c) => c.title).join(' · ')}
              </div>
            )}
          </div>

          <div className="row">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setShowReadingRef((v) => !v)}
            >
              {showReadingRef ? 'Hide reading reference' : 'Look back at reading'}
            </button>
            {session?.status === 'in_progress' && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={wrapping || sending}
                onClick={handleWrapUp}
              >
                {wrapping ? 'Wrapping up…' : 'Wrap up review'}
              </button>
            )}
          </div>
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        {showReadingRef && session && (
          <section className="card-subtle" style={{ marginBottom: 20 }}>
            <div className="row-between" style={{ marginBottom: 10 }}>
              <strong>Today’s Reading Reference</strong>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setShowReadingRef(false)}
              >
                Close
              </button>
            </div>
            <div style={{ maxHeight: 320, overflowY: 'auto', paddingRight: 6 }}>
              {session.chunks.map((chunk) => (
                <div key={chunk.id} style={{ marginBottom: 18 }}>
                  <h3 style={{ margin: '0 0 6px', fontSize: 16 }}>{chunk.title}</h3>
                  <div
                    style={{
                      fontFamily: 'var(--font-reading)',
                      fontSize: 15,
                      lineHeight: 1.65,
                      whiteSpace: 'pre-wrap'
                    }}
                  >
                    {chunk.reviewableText}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {loading ? (
          <p className="muted">Loading your review conversation…</p>
        ) : session ? (
          <>
            <div className="chat-thread" aria-live="polite">
              {session.messages.map((msg) => (
                <div key={msg.id} className={`chat-bubble ${msg.role}`}>
                  <span className="chat-role">
                    {msg.role === 'assistant' ? 'Astronomy Tutor' : learner.name}
                  </span>
                  {msg.content}
                </div>
              ))}
              {sending && (
                <div className="chat-bubble assistant muted">
                  <span className="chat-role">Astronomy Tutor</span>
                  Thinking about your answer…
                </div>
              )}
              <div ref={threadEndRef} />
            </div>

            {session.status === 'in_progress' ? (
              <form onSubmit={handleSend} className="card" style={{ padding: 18 }}>
                <label
                  htmlFor="socratic-answer"
                  style={{ display: 'block', fontWeight: 600, fontSize: 14, marginBottom: 8 }}
                >
                  Explain in your own words (complete sentences work best):
                </label>
                <textarea
                  id="socratic-answer"
                  className="textarea"
                  rows={4}
                  placeholder="Type your explanation here…"
                  value={draft}
                  disabled={sending || wrapping}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                      handleSend(e);
                    }
                  }}
                />
                <div className="row-between" style={{ marginTop: 12 }}>
                  <span className="muted" style={{ fontSize: 12.5 }}>
                    Exchange {session.turnCount + 1} of up to {session.maxTurns} · Ctrl+Enter to send
                  </span>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={sending || wrapping || !draft.trim()}
                  >
                    {sending ? 'Sending…' : 'Send answer'}
                  </button>
                </div>
              </form>
            ) : (
              <section className="card" style={{ marginTop: 24 }}>
                <span className="eyebrow">Sitting Review Complete</span>
                <h2 style={{ margin: '6px 0 10px', fontFamily: 'var(--font-reading)' }}>
                  Nice work today, {learner.name}!
                </h2>
                {session.summaryText && (
                  <p style={{ marginTop: 0, fontSize: 16, lineHeight: 1.65 }}>
                    {session.summaryText}
                  </p>
                )}

                {session.assessments.length > 0 && (
                  <div className="stack" style={{ marginTop: 18 }}>
                    <div className="eyebrow">Key Ideas from Today’s Sitting</div>
                    {session.assessments.map((a) => (
                      <div
                        key={`${a.chunkId}-${a.ideaIndex}`}
                        className="card-subtle"
                        style={{ padding: '12px 14px' }}
                      >
                        <div className="row-between" style={{ marginBottom: 4 }}>
                          <strong style={{ fontSize: 14.5 }}>{a.ideaText}</strong>
                          <span className={`badge badge-${a.status}`}>
                            {STATUS_LABELS[a.status]}
                          </span>
                        </div>
                        {a.reason && (
                          <div className="muted" style={{ fontSize: 13.5 }}>
                            {a.reason}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <div className="row" style={{ marginTop: 22 }}>
                  <Link to="/course" className="btn btn-primary">
                    Back to Course
                  </Link>
                  <Link to={`/chapter/${session.chapterId}/read`} className="btn">
                    Start another sitting
                  </Link>
                  <Link
                    to={`/chapter/${session.chapterId}/chapter-review`}
                    className="btn"
                  >
                    End-of-Chapter Review
                  </Link>
                </div>
              </section>
            )}
          </>
        ) : null}
      </main>
    </>
  );
}
