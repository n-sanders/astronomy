import fs from 'node:fs';
import path from 'node:path';
import { parseAppendixStrings, parseChapterReview } from '../../shared/appendixParser.js';
import { parseChunkContent } from '../../shared/contentParser.js';
import type {
  ChapterOpenerMedia,
  LoadedChapter,
  ParsedBlock,
  RawChapterPlan,
  ReviewPolicy
} from '../../shared/types.js';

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

type ImageBlock = Extract<ParsedBlock, { kind: 'image' }>;

function toImageUrl(fileOrUrl: string): string {
  const trimmed = fileOrUrl.trim();
  if (trimmed.startsWith('/')) return trimmed;
  return `/content/images/${encodeURIComponent(trimmed)}`;
}

function collectImageBlocks(chunks: LoadedChapter['chunks']): { chunkIndex: number; block: ImageBlock }[] {
  const result: { chunkIndex: number; block: ImageBlock }[] = [];
  for (const chunk of chunks) {
    for (const block of chunk.blocks) {
      if (block.kind === 'image') {
        result.push({ chunkIndex: chunk.index, block });
      }
    }
  }
  return result;
}

function pickCoverImage(
  plan: RawChapterPlan,
  chunks: LoadedChapter['chunks']
): string | undefined {
  if (plan.coverImage && plan.coverImage.trim()) {
    return toImageUrl(plan.coverImage);
  }

  // Prefer a prominent visual (skip decorative telescope openers if another image exists)
  const imageBlocks = collectImageBlocks(chunks);
  if (imageBlocks.length === 0) return undefined;

  const nonTelescope = imageBlocks.filter((entry) => !/telescope\.png$/i.test(entry.block.file));
  const pool = nonTelescope.length > 0 ? nonTelescope : imageBlocks;
  const preferred = pool.find((entry) =>
    /full_disk|earthshine|hubble_syrtis_major|m31|valles_marineris|lunar_features|full|mars|apollo|earth/i.test(
      entry.block.file
    )
  );
  return (preferred ?? pool[0]).block.url;
}

function resolveOpenerMedia(
  plan: RawChapterPlan,
  chunks: LoadedChapter['chunks'],
  coverImage?: string
): ChapterOpenerMedia | undefined {
  const imageBlocks = collectImageBlocks(chunks);
  const chunk0Urls = new Set(
    imageBlocks.filter((entry) => entry.chunkIndex === 0).map((entry) => entry.block.url)
  );

  let targetUrl: string | undefined;
  if (plan.openerImage && plan.openerImage.trim()) {
    targetUrl = toImageUrl(plan.openerImage);
  } else if (coverImage && !chunk0Urls.has(coverImage)) {
    targetUrl = coverImage;
  } else {
    const laterImages = imageBlocks.filter(
      (entry) => entry.chunkIndex > 0 && !/telescope\.png$/i.test(entry.block.file)
    );
    const preferredLater = laterImages.find((entry) =>
      /full_disk|earthshine|hubble|webb|juno|cassini|m31|nucleus|shadow|ceres|apollo/i.test(
        entry.block.file
      )
    );
    targetUrl = (preferredLater ?? laterImages[0])?.block.url ?? coverImage;
  }

  if (!targetUrl) return undefined;

  const matched = imageBlocks.find((entry) => entry.block.url === targetUrl)?.block;
  return {
    url: targetUrl,
    alt: matched?.caption || plan.title,
    credit: matched?.credit,
    source: matched?.source,
    fit: plan.openerFit ?? 'cover'
  };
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

      const coverImage = pickCoverImage(raw, chunks);
      const openerMedia = resolveOpenerMedia(raw, chunks, coverImage);

      loaded.push({
        id,
        fileName,
        chapterNumber,
        title: raw.title,
        coverImage,
        openerMedia,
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
