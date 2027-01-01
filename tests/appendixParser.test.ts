import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAppendixStrings, parseChapterReview } from '../shared/appendixParser.js';
import type { RawChapterPlan } from '../shared/types.js';

const ch1Path = path.resolve(process.cwd(), 'content/chapters/Chapter_1_Plan.json');
const ch1 = JSON.parse(fs.readFileSync(ch1Path, 'utf8')) as RawChapterPlan;

describe('appendixParser', () => {
  it('loads structured chapterReview with verified answer keys for Chapter 1', () => {
    const review = parseChapterReview(ch1);
    expect(review.discoverAnswers).toHaveLength(3);
    expect(review.questions).toHaveLength(12);
    expect(review.exploreMore).toHaveLength(5);
    expect(review.questions.every((q) => Boolean(q.answer))).toBe(true);
  });

  it('parses raw Chapter 1 appendix strings without chapterReview', () => {
    const parsed = parseAppendixStrings(ch1.appendix ?? []);
    expect(parsed.discoverAnswers).toHaveLength(3);
    expect(parsed.questions).toHaveLength(12);
    expect(parsed.questions[0].type).toBe('true_false');
    expect(parsed.questions[1].type).toBe('multiple_choice');
    expect(parsed.questions[1].options).toHaveLength(4);
    expect(parsed.questions[7].type).toBe('fill_blank');
    expect(parsed.exploreMore).toHaveLength(5);
  });

  it('parses Chapter 2 Mars end-of-chapter text cleanly', () => {
    const marsTxt = fs.readFileSync(
      path.resolve(process.cwd(), 'Chapter_2_Mars_Reading_Edition.txt'),
      'utf8'
    );
    const startIdx = marsTxt.indexOf('Discover (answers to Explore)');
    const endMatter = marsTxt
      .slice(startIdx)
      .split(/\r?\n\r?\n/)
      .map((block) => block.trim())
      .filter(Boolean);

    const parsed = parseAppendixStrings(endMatter);
    expect(parsed.discoverAnswers).toHaveLength(3);
    expect(parsed.questions).toHaveLength(14);
    expect(parsed.questions[0].type).toBe('fill_blank');
    expect(parsed.questions[1].type).toBe('multiple_choice');
    expect(parsed.questions[2].type).toBe('true_false');
    expect(parsed.exploreMore).toHaveLength(3);
  });
});
