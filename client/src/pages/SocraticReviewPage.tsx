import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import type {
  IdeaAssessment,
  MasteryStatus,
  ReviewSessionDetail,
  ReviewWarning
} from '@shared/types';
import { ApiError, apiFetch } from '../api';
import { AppHeader } from '../components/AppHeader';
import {
  TutorThinkingBubble,
  type ThinkingPhase
} from '../components/TutorThinkingBubble';
import { useLearner } from '../context/LearnerContext';

const STATUS_LABELS: Record<MasteryStatus, string> = {
  demonstrated: 'Explained well',
  partial: 'Getting there',
  misconception: 'Worth revisiting',
  not_yet_evidenced: 'Not covered today'
};

interface ReviewApiResponse {
  session: ReviewSessionDetail;
  warning?: ReviewWarning;
}

function renderFormattedLine(line: string, keyPrefix: string) {
  const tokenRegex = /(\*\*[^*]+\*\*|\*[^*\n]+\*)/g;
  const parts = line.split(tokenRegex);
  return parts.map((part, idx) => {
    const key = `${keyPrefix}-${idx}`;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={key}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return <em key={key}>{part.slice(1, -1)}</em>;
    }
    return <Fragment key={key}>{part}</Fragment>;
  });
}

function renderTutorText(content: string) {
  const paragraphs = content.split(/\n{2,}/);
  return paragraphs.map((para, pIdx) => {
    const lines = para.split('\n');
    return (
      <p
        key={`p-${pIdx}`}
        style={{ margin: pIdx === 0 ? '0' : '0.65em 0 0' }}
      >
        {lines.map((line, lIdx) => (
          <Fragment key={`l-${pIdx}-${lIdx}`}>
            {lIdx > 0 && <br />}
            {renderFormattedLine(line, `${pIdx}-${lIdx}`)}
          </Fragment>
        ))}
      </p>
    );
  });
}

export function SocraticReviewPage() {
  const { sessionId = '' } = useParams();
  const location = useLocation();
  const { learner, loadingLearner } = useLearner();
  const navigate = useNavigate();

  const initialSession = useMemo(() => {
    const state = location.state as { initialSession?: ReviewSessionDetail } | null;
    if (state?.initialSession && String(state.initialSession.id) === sessionId) {
      return state.initialSession;
    }
    return null;
  }, [location.state, sessionId]);

  const [session, setSession] = useState<ReviewSessionDetail | null>(initialSession);
  const [loading, setLoading] = useState(!initialSession);
  const [generatingOpening, setGeneratingOpening] = useState(false);
  const [draft, setDraft] = useState('');
  const [pendingUserMessage, setPendingUserMessage] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [wrapping, setWrapping] = useState(false);
  const [showReadingRef, setShowReadingRef] = useState(false);
  const [activeRefChunkId, setActiveRefChunkId] = useState<string | null>(null);
  const [warning, setWarning] = useState<ReviewWarning | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorIsTokenLimit, setErrorIsTokenLimit] = useState(false);

  const threadEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const openingAttemptedRef = useRef<string | null>(null);
  const prevBusyRef = useRef<boolean>(false);

  const loadSession = useCallback(async (showSpinner = true) => {
    if (!sessionId) return;
    if (showSpinner) setLoading(true);
    setError(null);
    setErrorIsTokenLimit(false);
    try {
      const res = await apiFetch<{ session: ReviewSessionDetail }>(
        `/api/reviews/${encodeURIComponent(sessionId)}`
      );
      setSession(res.session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load review session.');
    } finally {
      if (showSpinner) setLoading(false);
    }
  }, [sessionId]);

  useEffect(() => {
    if (!loadingLearner && !learner) {
      navigate('/', { replace: true });
      return;
    }
    if (initialSession && String(initialSession.id) === sessionId) {
      setSession(initialSession);
      setLoading(false);
      return;
    }
    loadSession(true);
  }, [initialSession, learner, loadingLearner, loadSession, navigate, sessionId]);

  // Keep selected reading-reference tab synced with session chunks
  useEffect(() => {
    if (session && session.chunks.length > 0) {
      setActiveRefChunkId((prev) =>
        prev && session.chunks.some((c) => c.id === prev) ? prev : session.chunks[0].id
      );
    }
  }, [session]);

  // Auto-generate opening message once we land on a brand-new empty session
  useEffect(() => {
    if (
      !session ||
      session.status !== 'in_progress' ||
      session.messages.length > 0 ||
      loading
    ) {
      return;
    }
    const key = String(session.id);
    if (openingAttemptedRef.current === key) return;
    openingAttemptedRef.current = key;

    let cancelled = false;
    let finished = false;
    setGeneratingOpening(true);
    setError(null);
    setErrorIsTokenLimit(false);

    (async () => {
      try {
        const res = await apiFetch<ReviewApiResponse>(
          `/api/reviews/${session.id}/opening`,
          { method: 'POST' }
        );
        finished = true;
        if (cancelled) return;
        setSession(res.session);
        if (res.warning) setWarning(res.warning);
      } catch (err) {
        finished = true;
        if (cancelled) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Could not start the tutor’s opening question.'
        );
        setErrorIsTokenLimit(err instanceof ApiError && err.code === 'token_limit');
      } finally {
        if (!cancelled) setGeneratingOpening(false);
      }
    })();

    return () => {
      cancelled = true;
      if (!finished && openingAttemptedRef.current === key) {
        openingAttemptedRef.current = null;
      }
    };
  }, [loading, session?.id, session?.messages.length, session?.status]);

  const thinkingPhase: ThinkingPhase | null = wrapping
    ? 'wrapup'
    : generatingOpening || (retrying && (session?.messages.length ?? 0) === 0)
      ? 'opening'
      : sending || (retrying && (session?.messages.length ?? 0) > 0)
        ? 'reply'
        : null;

  const isBusy = Boolean(thinkingPhase);
  const lastMessage = session?.messages[session.messages.length - 1] ?? null;
  const awaitingOpeningRetry =
    Boolean(session) &&
    session?.status === 'in_progress' &&
    session.messages.length === 0 &&
    !isBusy &&
    Boolean(error);
  const awaitingReplyRetry =
    Boolean(session) &&
    session?.status === 'in_progress' &&
    lastMessage?.role === 'user' &&
    !isBusy;
  const needsRetry = awaitingOpeningRetry || awaitingReplyRetry;

  // Scroll smoothly as new messages or thinking states appear
  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [session?.messages.length, pendingUserMessage, thinkingPhase, error]);

  // Auto-focus textarea when tutor finishes speaking
  useEffect(() => {
    const wasBusy = prevBusyRef.current;
    prevBusyRef.current = isBusy;
    if (
      wasBusy &&
      !isBusy &&
      session?.status === 'in_progress' &&
      !needsRetry &&
      session.messages.length > 0
    ) {
      textareaRef.current?.focus();
    }
  }, [isBusy, needsRetry, session?.messages.length, session?.status]);

  // Auto-size textarea height cleanly
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(200, Math.max(88, el.scrollHeight))}px`;
  }, [draft]);

  async function submitAnswer(content: string) {
    const trimmed = content.trim();
    if (!trimmed || !session || isBusy || needsRetry) return;

    setPendingUserMessage(trimmed);
    setDraft('');
    setSending(true);
    setError(null);
    setErrorIsTokenLimit(false);

    try {
      const res = await apiFetch<ReviewApiResponse>(
        `/api/reviews/${session.id}/message`,
        {
          method: 'POST',
          body: { content: trimmed }
        }
      );
      setPendingUserMessage(null);
      setSession(res.session);
      if (res.warning) setWarning(res.warning);
    } catch (err) {
      const isLimit = err instanceof ApiError && err.code === 'token_limit';
      setError(err instanceof Error ? err.message : 'Could not send your response.');
      setErrorIsTokenLimit(isLimit);

      if (err instanceof ApiError && err.status === 502) {
        // The learner's message was already saved before OpenRouter failed; refresh session so Retry works cleanly
        try {
          const fresh = await apiFetch<{ session: ReviewSessionDetail }>(
            `/api/reviews/${session.id}`
          );
          setSession(fresh.session);
          setPendingUserMessage(null);
        } catch {
          // Keep optimistic message visible if refresh also failed
        }
      } else {
        setPendingUserMessage(null);
        setDraft(trimmed);
      }
    } finally {
      setSending(false);
    }
  }

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    await submitAnswer(draft);
  }

  async function handleRetry() {
    if (!session || isBusy) return;
    setRetrying(true);
    setError(null);
    setErrorIsTokenLimit(false);
    try {
      const res = await apiFetch<ReviewApiResponse>(
        `/api/reviews/${session.id}/retry`,
        { method: 'POST' }
      );
      setPendingUserMessage(null);
      setSession(res.session);
      if (res.warning) setWarning(res.warning);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not get a response from the tutor.');
      setErrorIsTokenLimit(err instanceof ApiError && err.code === 'token_limit');
    } finally {
      setRetrying(false);
    }
  }

  async function handleWrapUp() {
    if (!session || isBusy) return;
    setWrapping(true);
    setError(null);
    setErrorIsTokenLimit(false);
    try {
      const res = await apiFetch<ReviewApiResponse>(
        `/api/reviews/${session.id}/finish`,
        { method: 'POST' }
      );
      setSession(res.session);
      if (res.warning) setWarning(res.warning);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not finish review.');
      setErrorIsTokenLimit(err instanceof ApiError && err.code === 'token_limit');
    } finally {
      setWrapping(false);
    }
  }

  function toggleReferenceChunk(chunkId: string) {
    if (showReadingRef && activeRefChunk?.id === chunkId) {
      setShowReadingRef(false);
      return;
    }
    setActiveRefChunkId(chunkId);
    setShowReadingRef(true);
  }

  const sectionTitles = useMemo(
    () => session?.chunks.map((c) => c.title) ?? [],
    [session?.chunks]
  );

  const activeRefChunk = useMemo(() => {
    if (!session || session.chunks.length === 0) return null;
    return session.chunks.find((c) => c.id === activeRefChunkId) ?? session.chunks[0];
  }, [activeRefChunkId, session]);

  const ideaStats = useMemo(() => {
    const assessments = session?.assessments ?? [];
    const total = assessments.length;
    const demonstrated = assessments.filter((a) => a.status === 'demonstrated').length;
    const partial = assessments.filter((a) => a.status === 'partial').length;
    const misconception = assessments.filter((a) => a.status === 'misconception').length;
    const explored = total - assessments.filter((a) => a.status === 'not_yet_evidenced').length;
    return { total, demonstrated, partial, misconception, explored };
  }, [session?.assessments]);

  const assessmentsByChunk = useMemo(() => {
    if (!session) return [];
    const map = new Map<string, IdeaAssessment[]>();
    for (const a of session.assessments) {
      const list = map.get(a.chunkId) ?? [];
      list.push(a);
      map.set(a.chunkId, list);
    }
    return session.chunks
      .map((chunk) => ({
        chunk,
        items: map.get(chunk.id) ?? []
      }))
      .filter((group) => group.items.length > 0);
  }, [session]);

  if (!learner) return null;

  return (
    <>
      <AppHeader />
      <main className={`review-shell ${showReadingRef && session ? 'with-reference' : ''}`}>
        <div className="review-main-column">
          {/* Header */}
          <div className="review-header">
            <div className="review-header-top">
              <div className="row" style={{ gap: 8 }}>
                {session && (
                  <>
                    <Link
                      to={`/chapter/${session.chapterId}/read`}
                      className="muted"
                      style={{ fontSize: 13 }}
                    >
                      ← Back to reading
                    </Link>
                    <span className="muted">·</span>
                  </>
                )}
                <span className="eyebrow">Sitting Review · Socratic Discussion</span>
              </div>

              <div className="row" style={{ gap: 8 }}>
                {session && (
                  <button
                    type="button"
                    className={`btn btn-sm ${showReadingRef ? 'btn-active-soft' : ''}`}
                    onClick={() => setShowReadingRef((v) => !v)}
                  >
                    {showReadingRef ? 'Hide reading reference' : 'Look back at reading'}
                  </button>
                )}
                {session?.status === 'in_progress' && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={isBusy}
                    onClick={handleWrapUp}
                  >
                    {wrapping ? 'Wrapping up…' : 'Wrap up review'}
                  </button>
                )}
              </div>
            </div>

            <h1 className="textbook-title review-title">
              {session?.chapterTitle ?? 'Today’s Review'}
            </h1>
          </div>

          {/* Token-limit warning banner (when reply was recovered from truncated response) */}
          {warning && (
            <div className="alert alert-warning row-between" role="alert">
              <div>
                <strong>Output token limit reached ({warning.maxTokens} tokens).</strong>{' '}
                {warning.message}
              </div>
              <button
                type="button"
                className="btn btn-sm btn-ghost"
                onClick={() => setWarning(null)}
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Non-retryable top-level error (e.g. failed to load session) */}
          {error && !session && <div className="alert alert-error">{error}</div>}

          {loading ? (
            <div className="chat-thread">
              <TutorThinkingBubble phase="opening" />
            </div>
          ) : session ? (
            <>
              <div className="chat-thread" aria-live="polite">
                {session.messages.map((msg) => (
                  <div key={msg.id} className={`chat-row ${msg.role}`}>
                    {msg.role === 'assistant' ? (
                      <div className="tutor-avatar" aria-hidden="true">
                        <span className="tutor-glyph">✦</span>
                      </div>
                    ) : (
                      <div
                        className="avatar-dot chat-user-avatar"
                        style={{ background: learner.avatarColor }}
                        aria-hidden="true"
                      >
                        {learner.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className={`chat-bubble ${msg.role}`}>
                      <span className="chat-role">
                        {msg.role === 'assistant' ? 'Astronomy Tutor' : learner.name}
                      </span>
                      {msg.role === 'assistant' ? renderTutorText(msg.content) : msg.content}
                    </div>
                  </div>
                ))}

                {pendingUserMessage && (
                  <div className="chat-row user">
                    <div
                      className="avatar-dot chat-user-avatar"
                      style={{ background: learner.avatarColor }}
                      aria-hidden="true"
                    >
                      {learner.name.charAt(0).toUpperCase()}
                    </div>
                    <div className="chat-bubble user optimistic">
                      <span className="chat-role">{learner.name}</span>
                      {pendingUserMessage}
                    </div>
                  </div>
                )}

                {thinkingPhase && (
                  <TutorThinkingBubble
                    phase={thinkingPhase}
                    sectionTitles={sectionTitles}
                  />
                )}

                {/* Inline retry card when opening or reply failed */}
                {needsRetry && (
                  <div
                    className={`review-retry-card ${errorIsTokenLimit ? 'token-limit' : ''}`}
                    role="alert"
                  >
                    <div style={{ marginBottom: 10 }}>
                      <strong>
                        {errorIsTokenLimit
                          ? 'The tutor hit its output token limit'
                          : awaitingOpeningRetry
                            ? 'Couldn’t start the opening question'
                            : 'The tutor didn’t finish replying yet'}
                      </strong>
                      <p className="muted" style={{ margin: '6px 0 0', fontSize: 14 }}>
                        {error ||
                          'Your last answer is saved. Click below to have the tutor try again.'}
                      </p>
                    </div>
                    <div className="row">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={handleRetry}
                      >
                        Try again
                      </button>
                      {errorIsTokenLimit && (
                        <Link to="/parent" className="btn btn-sm">
                          Open Parent Settings
                        </Link>
                      )}
                    </div>
                  </div>
                )}

                {/* Generic inline error when not in retry state */}
                {error && !needsRetry && (
                  <div className="alert alert-error" role="alert">
                    {error}
                  </div>
                )}

                <div ref={threadEndRef} />
              </div>

              {/* Bottom dock: progress strip + reading reference section chips right by the composer */}
              <div className="review-bottom-dock">
                <div className="review-progress-strip">
                  {ideaStats.total > 0 && (
                    <div
                      className="idea-constellation"
                      aria-label={`${ideaStats.explored} of ${ideaStats.total} key ideas explored`}
                    >
                      <span className="idea-stars" aria-hidden="true">
                        {session.assessments.map((a) => (
                          <span
                            key={`${a.chunkId}-${a.ideaIndex}`}
                            className={`idea-star status-${a.status}`}
                          >
                            {a.status === 'demonstrated'
                              ? '✦'
                              : a.status === 'partial' || a.status === 'misconception'
                                ? '✧'
                                : '○'}
                          </span>
                        ))}
                      </span>
                      <span className="muted" style={{ fontSize: 13 }}>
                        {ideaStats.explored} of {ideaStats.total}{' '}
                        {ideaStats.total === 1 ? 'idea' : 'ideas'} explored
                      </span>
                    </div>
                  )}

                  <span className="muted" style={{ fontSize: 13 }}>
                    {session.status === 'completed'
                      ? `Completed in ${session.turnCount} ${session.turnCount === 1 ? 'exchange' : 'exchanges'}`
                      : `Exchange ${Math.min(session.turnCount + 1, session.maxTurns)} of ${session.maxTurns}`}
                  </span>
                </div>

                {session.chunks.length > 0 && (
                  <div
                    className="review-section-chips"
                    aria-label="Open a section from today’s reading for reference"
                  >
                    <span className="review-chips-label">Reference:</span>
                    {session.chunks.map((chunk) => {
                      const isSelected = showReadingRef && activeRefChunk?.id === chunk.id;
                      return (
                        <button
                          key={chunk.id}
                          type="button"
                          className={`section-chip ${isSelected ? 'active' : ''}`}
                          onClick={() => toggleReferenceChunk(chunk.id)}
                          title={
                            isSelected
                              ? 'Hide Reading Reference'
                              : 'Open this section in Reading Reference'
                          }
                        >
                          {chunk.title}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {session.status === 'in_progress' ? (
                !needsRetry && (
                  <form onSubmit={handleSend} className="card review-composer">
                    <div className="row-between" style={{ marginBottom: 8 }}>
                      <label
                        htmlFor="socratic-answer"
                        style={{ fontWeight: 600, fontSize: 14 }}
                      >
                        Explain in your own words:
                      </label>
                      {session.messages.length > 0 && !draft.trim() && (
                        <button
                          type="button"
                          className="hint-chip"
                          disabled={isBusy}
                          onClick={() =>
                            submitAnswer(
                              'I’m not sure yet — could you give me a small hint?'
                            )
                          }
                        >
                          Ask for a hint
                        </button>
                      )}
                    </div>

                    <textarea
                      ref={textareaRef}
                      id="socratic-answer"
                      className="textarea review-textarea"
                      rows={3}
                      placeholder={
                        generatingOpening
                          ? 'Your tutor is getting the first question ready…'
                          : 'Write a complete sentence or two explaining your thinking…'
                      }
                      value={draft}
                      disabled={isBusy || session.messages.length === 0}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                          handleSend(e);
                        }
                      }}
                    />

                    <div className="row-between" style={{ marginTop: 12 }}>
                      <span className="muted" style={{ fontSize: 12.5 }}>
                        Complete sentences work best · Ctrl+Enter to send
                      </span>
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={
                          isBusy ||
                          session.messages.length === 0 ||
                          !draft.trim()
                        }
                      >
                        {sending ? 'Sending…' : 'Send answer'}
                      </button>
                    </div>
                  </form>
                )
              ) : (
                <section className="card review-summary-card">
                  <span className="eyebrow">Sitting Review Complete</span>
                  <h2 style={{ margin: '6px 0 10px', fontFamily: 'var(--font-reading)' }}>
                    Nice work today, {learner.name}!
                  </h2>
                  {session.summaryText && (
                    <p style={{ marginTop: 0, fontSize: 16, lineHeight: 1.65 }}>
                      {session.summaryText}
                    </p>
                  )}

                  {ideaStats.total > 0 && (
                    <div className="row" style={{ gap: 8, marginTop: 14 }}>
                      {ideaStats.demonstrated > 0 && (
                        <span className="badge badge-demonstrated">
                          {ideaStats.demonstrated} explained well
                        </span>
                      )}
                      {ideaStats.partial > 0 && (
                        <span className="badge badge-partial">
                          {ideaStats.partial} getting there
                        </span>
                      )}
                      {ideaStats.misconception > 0 && (
                        <span className="badge badge-misconception">
                          {ideaStats.misconception} worth revisiting
                        </span>
                      )}
                      {ideaStats.total - ideaStats.explored > 0 && (
                        <span className="badge badge-not_yet_evidenced">
                          {ideaStats.total - ideaStats.explored} not covered today
                        </span>
                      )}
                    </div>
                  )}

                  {assessmentsByChunk.length > 0 && (
                    <div className="stack" style={{ marginTop: 20 }}>
                      <div className="eyebrow">Key Ideas from Today’s Sitting</div>
                      {assessmentsByChunk.map(({ chunk, items }) => (
                        <div key={chunk.id} className="stack" style={{ gap: 10 }}>
                          {assessmentsByChunk.length > 1 && (
                            <div
                              style={{
                                fontWeight: 700,
                                fontSize: 14,
                                color: 'var(--text-muted)',
                                marginTop: 4
                              }}
                            >
                              {chunk.title}
                            </div>
                          )}
                          {items.map((a) => (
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
                      ))}
                    </div>
                  )}

                  <div className="row" style={{ marginTop: 22 }}>
                    <Link to={`/chapter/${session.chapterId}/read`} className="btn btn-primary">
                      Continue reading →
                    </Link>
                    <Link to="/course" className="btn">
                      Back to Course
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
        </div>

        {/* Reading Reference Side Pane (sticky side column on desktop, collapsible panel on narrow screens) */}
        {showReadingRef && session && activeRefChunk && (
          <aside className="review-reference-pane" aria-label="Today’s Reading Reference">
            <div className="card review-reference-card">
              <div className="row-between" style={{ marginBottom: 10 }}>
                <div>
                  <span className="eyebrow">Reading Reference</span>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => setShowReadingRef(false)}
                >
                  Close ✕
                </button>
              </div>

              {session.chunks.length > 1 && (
                <div className="reference-tabs" role="tablist">
                  {session.chunks.map((chunk, idx) => (
                    <button
                      key={chunk.id}
                      type="button"
                      role="tab"
                      aria-selected={chunk.id === activeRefChunk.id}
                      className={`reference-tab ${chunk.id === activeRefChunk.id ? 'active' : ''}`}
                      onClick={() => setActiveRefChunkId(chunk.id)}
                    >
                      {idx + 1}. {chunk.title}
                    </button>
                  ))}
                </div>
              )}

              <div className="review-reference-body">
                <h3 style={{ margin: '0 0 10px', fontSize: 17, fontFamily: 'var(--font-reading)' }}>
                  {activeRefChunk.title}
                </h3>
                <div className="review-reference-text">{activeRefChunk.reviewableText}</div>
              </div>
            </div>
          </aside>
        )}
      </main>
    </>
  );
}
