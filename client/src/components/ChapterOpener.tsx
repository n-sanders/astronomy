import type { ChapterOpenerMedia } from '@shared/types';

interface ChapterOpenerProps {
  chapterNumber: number;
  chapterTitle: string;
  totalChunks: number;
  totalMinutes: number;
  openerMedia?: ChapterOpenerMedia | null;
}

function stripChapterPrefix(title: string): string {
  return title.replace(/^Chapter\s+\d+\s*[-–—:]\s*/i, '').trim();
}

export function ChapterOpener({
  chapterNumber,
  chapterTitle,
  totalChunks,
  totalMinutes,
  openerMedia
}: ChapterOpenerProps) {
  const displayTitle = stripChapterPrefix(chapterTitle) || chapterTitle;

  return (
    <header
      className={`chapter-opener${openerMedia ? '' : ' chapter-opener--no-media'}`}
      aria-label={`Chapter ${chapterNumber}: ${displayTitle}`}
    >
      <div className="chapter-opener-copy">
        <span className="eyebrow chapter-opener-eyebrow">Chapter {chapterNumber}</span>
        <h1 className="chapter-opener-title">{displayTitle}</h1>
        <p className="chapter-opener-meta">
          {totalChunks} {totalChunks === 1 ? 'part' : 'parts'}
          {totalMinutes > 0 ? ` · ~${totalMinutes} min chapter` : ''}
        </p>

        {openerMedia?.credit && (
          <div className="chapter-opener-credit">
            Image:{' '}
            {openerMedia.source ? (
              <a href={openerMedia.source} target="_blank" rel="noopener noreferrer">
                {openerMedia.credit}
              </a>
            ) : (
              openerMedia.credit
            )}
          </div>
        )}
      </div>

      {openerMedia && (
        <div
          className={`chapter-opener-media${
            openerMedia.fit === 'contain' ? ' chapter-opener-media--contain' : ''
          }`}
        >
          <img src={openerMedia.url} alt={openerMedia.alt} loading="eager" />
        </div>
      )}
    </header>
  );
}
