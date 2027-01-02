import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractKeyConcepts, parseChunkContent } from '../shared/contentParser.js';
import { ContentLoader } from '../server/services/contentLoader.js';
import type { RawChapterPlan } from '../shared/types.js';

const ch1Path = path.resolve(process.cwd(), 'content/chapters/Chapter_1_Plan.json');
const ch1 = JSON.parse(fs.readFileSync(ch1Path, 'utf8')) as RawChapterPlan;

describe('contentParser', () => {
  it('extracts the Explore callout in moon-01 and excludes it from reviewableText', () => {
    const parsed = parseChunkContent(ch1.chunks[0], 0);
    const exploreBlock = parsed.blocks.find((b) => b.kind === 'explore');
    expect(exploreBlock).toBeDefined();
    if (exploreBlock && exploreBlock.kind === 'explore') {
      expect(exploreBlock.questions).toHaveLength(3);
      expect(exploreBlock.questions[0]).toContain('terminator');
    }
    // Explore preview questions must not leak into Socratic reviewableText
    expect(parsed.reviewableText).not.toContain('What was the Great Moon Hoax?');
    expect(parsed.reviewableText).toContain('Astronomy is basically the study of the night sky');
  });

  it('parses Table of Moon Facts in moon-13 into a structured table block', () => {
    const moon13 = ch1.chunks.find((c) => c.id === 'moon-13')!;
    const parsed = parseChunkContent(moon13, 12);
    const tableBlock = parsed.blocks.find((b) => b.kind === 'table');
    expect(tableBlock).toBeDefined();
    if (tableBlock && tableBlock.kind === 'table') {
      expect(tableBlock.title).toBe('Table of Moon Facts');
      expect(tableBlock.rows.length).toBeGreaterThanOrEqual(12);
      expect(tableBlock.rows[0]).toEqual(['Average distance from earth', '238,854 miles']);
      expect(tableBlock.rows.at(-1)).toEqual(['Magnetic field', 'none']);
    }
  });

  it('parses image blocks with URLs, captions, and optional credits', () => {
    const moon02 = ch1.chunks.find((c) => c.id === 'moon-02')!;
    const parsed = parseChunkContent(moon02, 1);
    const images = parsed.blocks.filter((b) => b.kind === 'image');
    expect(images).toHaveLength(2);
    expect(images[0].url).toBe('/content/images/Chapter_1_Apollo_11_Site.jpg');
    expect(images[0].credit).toContain('NASA');
  });

  it('supports explicit structured table items for future chapters', () => {
    const parsed = parseChunkContent(
      {
        id: 'mars-facts',
        title: 'Mars Facts',
        content: [
          {
            table: {
              title: 'Mars Quick Data',
              headers: ['Metric', 'Mars', 'Earth'],
              rows: [['Gravity', '0.38 g', '1.00 g']]
            }
          }
        ],
        keyIdeas: ['Mars has weaker gravity than Earth.']
      },
      0
    );
    expect(parsed.blocks[0]).toEqual({
      kind: 'table',
      title: 'Mars Quick Data',
      headers: ['Metric', 'Mars', 'Earth'],
      rows: [['Gravity', '0.38 g', '1.00 g']]
    });
  });

  it('uses explicit keyConcepts when provided and derives fallback concepts when omitted', () => {
    const withExplicit = parseChunkContent(
      {
        id: 'test-1',
        title: 'Test Section',
        content: [{ text: 'Short body text.' }],
        keyIdeas: ['Full explanation of orbital eccentricity and foci.'],
        keyConcepts: ['Orbital eccentricity', 'Ellipses and foci']
      },
      0
    );
    expect(withExplicit.keyConcepts).toEqual(['Orbital eccentricity', 'Ellipses and foci']);

    const fallback = extractKeyConcepts({
      keyIdeas: [
        'The terminator is the boundary between lunar day and night.',
        'Mars has water ice at its poles and in the ground, while low air pressure makes exposed liquid water unstable.'
      ]
    });
    expect(fallback).toEqual([
      'The terminator is the boundary between lunar day and night',
      'Mars has water ice at its poles and in the ground'
    ]);
  });

  it('provides estimated reading times and named keyConcepts for every chunk in all chapters', () => {
    const loader = new ContentLoader(path.resolve(process.cwd(), 'content'));
    const chapters = loader.getAll();
    expect(chapters.length).toBeGreaterThanOrEqual(3);

    for (const chapter of chapters) {
      for (const chunk of chapter.chunks) {
        expect(chunk.estimatedMinutes).toBeGreaterThanOrEqual(1);
        expect(chunk.keyConcepts.length).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it('removes duplicated opening telescope figures and resolves unique cover and non-repeating opener media for every chapter', () => {
    const contentRoot = path.resolve(process.cwd(), 'content');
    const imagesDir = path.join(contentRoot, 'images');
    const loader = new ContentLoader(contentRoot);
    const chapters = loader.getAll();
    expect(chapters).toHaveLength(13);

    const seenCovers = new Set<string>();

    for (const chapter of chapters) {
      const firstChunk = chapter.chunks[0];
      const firstChunkImages = firstChunk.blocks.filter((b) => b.kind === 'image');

      // No duplicated Chapter_*_Telescope.png block or caption leakage on Part 1
      for (const img of firstChunkImages) {
        expect(img.file).not.toMatch(/Telescope\.png$/i);
      }
      expect(firstChunk.reviewableText).not.toMatch(/brass spyglass|handheld telescope extends diagonally|narrow eyepiece and large front lens/i);

      // Unique, existing coverImage for /course cards
      expect(chapter.coverImage).toBeTruthy();
      expect(seenCovers.has(chapter.coverImage!)).toBe(false);
      seenCovers.add(chapter.coverImage!);
      const coverFile = decodeURIComponent(chapter.coverImage!.replace(/^\/content\/images\//, ''));
      expect(fs.existsSync(path.join(imagesDir, coverFile))).toBe(true);

      // Valid, existing openerMedia that does not repeat an inline image in Part 1
      expect(chapter.openerMedia).toBeDefined();
      const openerUrl = chapter.openerMedia!.url;
      const openerFile = decodeURIComponent(openerUrl.replace(/^\/content\/images\//, ''));
      expect(fs.existsSync(path.join(imagesDir, openerFile))).toBe(true);
      expect(firstChunkImages.some((img) => img.url === openerUrl)).toBe(false);
    }
  });
});
