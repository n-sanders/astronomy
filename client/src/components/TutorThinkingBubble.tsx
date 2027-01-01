import { useEffect, useMemo, useState } from 'react';

export type ThinkingPhase = 'opening' | 'reply' | 'wrapup';

interface TutorThinkingBubbleProps {
  phase: ThinkingPhase;
  sectionTitles?: string[];
}

export function TutorThinkingBubble({
  phase,
  sectionTitles = []
}: TutorThinkingBubbleProps) {
  const steps = useMemo(() => {
    if (phase === 'opening') {
      const readingLine =
        sectionTitles.length === 1
          ? `Reviewing “${sectionTitles[0]}”…`
          : sectionTitles.length > 1
            ? `Reviewing ${sectionTitles.length} sections from today’s sitting…`
            : 'Reviewing today’s reading…';
      return [
        readingLine,
        'Picking a great opening question…',
        'Getting your discussion ready…'
      ];
    }
    if (phase === 'wrapup') {
      return [
        'Reviewing everything you explained today…',
        'Checking off the key ideas you covered…',
        'Putting together your sitting summary…'
      ];
    }
    return [
      'Reading your explanation…',
      'Connecting it to today’s reading…',
      'Thinking of a thoughtful follow-up…'
    ];
  }, [phase, sectionTitles]);

  const [stepIndex, setStepIndex] = useState(0);
  const [takingLonger, setTakingLonger] = useState(false);

  useEffect(() => {
    setStepIndex(0);
    setTakingLonger(false);

    const stepTimer = window.setInterval(() => {
      setStepIndex((prev) => (prev + 1 < steps.length ? prev + 1 : prev));
    }, 2800);

    const longTimer = window.setTimeout(() => {
      setTakingLonger(true);
    }, 12000);

    return () => {
      window.clearInterval(stepTimer);
      window.clearTimeout(longTimer);
    };
  }, [phase, steps.length]);

  const currentLabel = takingLonger
    ? 'Still thinking — almost ready…'
    : steps[Math.min(stepIndex, steps.length - 1)];

  return (
    <div className="chat-row assistant" role="status" aria-live="polite">
      <div className="tutor-avatar thinking" aria-hidden="true">
        <span className="thinking-orbit" />
        <span className="tutor-glyph">✦</span>
      </div>
      <div className="chat-bubble assistant thinking-bubble">
        <div className="thinking-header">
          <span className="chat-role" style={{ marginBottom: 0 }}>
            Astronomy Tutor
          </span>
          <span className="thinking-dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        </div>

        <div key={currentLabel} className="thinking-status-text">
          {currentLabel}
        </div>

        <div className="thinking-shimmer-lines" aria-hidden="true">
          <div className="thinking-shimmer-line" />
          <div className="thinking-shimmer-line short" />
        </div>
      </div>
    </div>
  );
}
