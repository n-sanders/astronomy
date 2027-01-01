import fs from 'node:fs';
import path from 'node:path';
import { parseAppendixStrings, parseChapterReview } from '../../shared/appendixParser.js';
import { parseChunkContent } from '../../shared/contentParser.js';
import type { LoadedChapter, RawChapterPlan, ReviewPolicy } from '../../shared/types.js';

const DEFAULT_REVIEW_POLICY: ReviewPolicy = {
  method: 'socratic',
  scope:
    'Use only completed chunks from this sitting. Use their key ideas as goals and their content as context. Exclude the appendix and preview questions.',
  modes: ['recall', 'understanding', 'application', 'explanation'],
  guidance:
    'Invite the learner to explain in their own words. Ask one short follow-up at a time, choosing it from what the learner has already said. Accept evidence across multiple ideas in one response. Probe gaps with hints or a new example. Do not require exact wording, visual identification, or a separate question for every idea.',
  assessment:
    'For each idea, use evidence from the learner alone. Distinguish demonstrated, partial, misconception and not yet evidenced. A missing answer is not evidence of a misconception. Record a brief reason for each judgment.'
};

function deriveChapterId(plan: RawChapterPlan, fileName: string): string {
  if (plan.id && plan.id.trim()) return plan.id.trim();
  const base = fileName.replace(/_Plan\.json$/i, '').replace(/\.json$/i, '');
  return base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function deriveChapterNumber(plan: RawChapterPlan, fileName: string, fallbackIndex: number): number {
  if (typeof plan.chapterNumber === 'number' && Number.isFinite(plan.chapterNumber)) {
    return plan.chapterNumber;
  }
  const fromTitle = plan.title.match(/chapter\s+(\d+)/i);
  if (fromTitle) return Number.parseInt(fromTitle[1], 10);
  const fromFile = fileName.match(/chapter[_\-\s]*(\d+)/i);
  if (fromFile) return Number.parseInt(fromFile[1], 10);
  return fallbackIndex + 1;
}

function pickCoverImage(chunks: LoadedChapter['chunks']): string | undefined {
  // Prefer a prominent visual (skip tiny decorative icons if a second image exists)
  const images: string[] = [];
  for (const chunk of chunks) {
    for (const block of chunk.blocks) {
      if (block.kind === 'image') {
        images.push(block.url);
      }
    }
  }
  if (images.length === 0) return undefined;
  const preferred = images.find((u) => /lunar_features|full|mars|apollo|earth/i.test(u));
  return preferred ?? images[0];
}

export class ContentLoader {
  private readonly chaptersDir: string;
  private chapters: LoadedChapter[] = [];
  private byId = new Map<string, LoadedChapter>();

  constructor(contentDir: string) {
    this.chaptersDir = path.join(contentDir, 'chapters');
    this.reload();
  }

  reload(): LoadedChapter[] {
    if (!fs.existsSync(this.chaptersDir)) {
      this.chapters = [];
      this.byId.clear();
      return [];
    }

    const files = fs
      .readdirSync(this.chaptersDir)
      .filter((f) => f.toLowerCase().endsWith('.json') && f.toLowerCase() !== 'manifest.json')
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

    const loaded: LoadedChapter[] = [];
    for (let i = 0; i < files.length; i += 1) {
      const fileName = files[i];
      const fullPath = path.join(this.chaptersDir, fileName);
      const raw = JSON.parse(fs.readFileSync(fullPath, 'utf8')) as RawChapterPlan;
      if (!raw || !Array.isArray(raw.chunks)) continue;

      const id = deriveChapterId(raw, fileName);
      const chapterNumber = deriveChapterNumber(raw, fileName, i);
      const chunks = raw.chunks.map((c, idx) => parseChunkContent(c, idx));
      const chapterReview =
        raw.chapterReview && raw.chapterReview.questions?.length > 0
          ? parseChapterReview(raw)
          : parseAppendixStrings(raw.appendix ?? []);

      loaded.push({
        id,
        fileName,
        chapterNumber,
        title: raw.title,
        coverImage: pickCoverImage(chunks),
        chunks,
        reviewPolicy: raw.reviewPolicy ?? DEFAULT_REVIEW_POLICY,
        chapterReview,
        rawAppendix: raw.appendix ?? []
      });
    }

    loaded.sort((a, b) => a.chapterNumber - b.chapterNumber || a.title.localeCompare(b.title));
    this.chapters = loaded;
    this.byId = new Map(loaded.map((c) => [c.id, c]));
    return this.chapters;
  }

  getAll(): LoadedChapter[] {
    return this.chapters;
  }

  getById(id: string): LoadedChapter | undefined {
    return this.byId.get(id);
  }
}
