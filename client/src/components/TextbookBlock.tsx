import { useEffect, useState } from 'react';
import type { ParsedBlock } from '@shared/types';

interface LightboxImage {
  url: string;
  caption: string;
  credit?: string;
  source?: string;
}

export function TextbookBlocks({ blocks }: { blocks: ParsedBlock[] }) {
  const [lightbox, setLightbox] = useState<LightboxImage | null>(null);

  useEffect(() => {
    if (!lightbox) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightbox(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightbox]);

  return (
    <>
      {blocks.map((block, idx) => {
        if (block.kind === 'paragraph') {
          return (
            <p key={idx} className="textbook-paragraph">
              {block.text}
            </p>
          );
        }

        if (block.kind === 'heading') {
          return (
            <h2 key={idx} style={{ marginTop: '1.6em', marginBottom: '0.6em' }}>
              {block.text}
            </h2>
          );
        }

        if (block.kind === 'explore') {
          return (
            <aside key={idx} className="explore-box" aria-label={block.title}>
              <h2 className="explore-box-title">{block.title} — Look for these answers as you read</h2>
              <ol>
                {block.questions.map((q, qIdx) => (
                  <li key={qIdx}>{q}</li>
                ))}
              </ol>
            </aside>
          );
        }

        if (block.kind === 'table') {
          return (
            <div key={idx} className="textbook-table-wrap">
              {block.title && <div className="textbook-table-title">{block.title}</div>}
              <div className="textbook-table-scroll">
                <table className="textbook-table">
                  <thead>
                    <tr>
                      {block.headers.map((h, hIdx) => (
                        <th key={hIdx}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rIdx) => (
                      <tr key={rIdx}>
                        {row.map((cell, cIdx) => (
                          <td key={cIdx}>{cell}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        }

        if (block.kind === 'image') {
          return (
            <figure key={idx} className="textbook-figure">
              <button
                type="button"
                className="textbook-figure-btn"
                onClick={() =>
                  setLightbox({
                    url: block.url,
                    caption: block.caption,
                    credit: block.credit,
                    source: block.source
                  })
                }
                aria-label={`Zoom image: ${block.caption}`}
              >
                <img src={block.url} alt={block.caption} loading="lazy" />
                <span className="figure-zoom-hint">Click to zoom</span>
              </button>
              <figcaption className="textbook-figcaption">
                <span>{block.caption}</span>
                {block.credit && (
                  <span className="textbook-credit">
                    Credit:{' '}
                    {block.source ? (
                      <a href={block.source} target="_blank" rel="noopener noreferrer">
                        {block.credit}
                      </a>
                    ) : (
                      block.credit
                    )}
                  </span>
                )}
              </figcaption>
            </figure>
          );
        }

        return null;
      })}

      {lightbox && (
        <div
          className="lightbox-backdrop"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightbox(null)}
        >
          <div className="lightbox-content" onClick={(e) => e.stopPropagation()}>
            <div className="row-between">
              <span style={{ color: '#c7d3e8', fontSize: 13 }}>Press Esc or click outside to close</span>
              <button type="button" className="btn btn-sm" onClick={() => setLightbox(null)}>
                Close
              </button>
            </div>
            <img src={lightbox.url} alt={lightbox.caption} />
            <div className="lightbox-caption">
              {lightbox.caption}
              {lightbox.credit && (
                <div style={{ marginTop: 6, fontSize: 12.5, opacity: 0.85 }}>
                  {lightbox.source ? (
                    <a
                      href={lightbox.source}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={{ color: '#ffd685' }}
                    >
                      {lightbox.credit}
                    </a>
                  ) : (
                    lightbox.credit
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
