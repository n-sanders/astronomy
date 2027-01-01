import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ContentLoader } from '../server/services/contentLoader.js';
import {
  buildSocraticSystemPrompt,
  parseSocraticResponse
} from '../server/services/socraticEngine.js';

const loader = new ContentLoader(path.resolve(process.cwd(), 'content'));
const chapter1 = loader.getAll()[0];

describe('socraticEngine', () => {
  it('scopes prompt strictly to completed sitting chunks and excludes Explore & appendix', () => {
    const sittingChunks = chapter1.chunks.slice(0, 2); // moon-01 and moon-02 only
    const prompt = buildSocraticSystemPrompt(chapter1, sittingChunks, {
      turnCount: 0,
      maxTurns: 8
    });

    // Included sitting chunks and their key ideas
    expect(prompt).toContain('chunkId: "moon-01"');
    expect(prompt).toContain('chunkId: "moon-02"');
    expect(prompt).toContain('Mare Crisium');
    expect(prompt).toContain('Sea of Tranquility');

    // Excluded uncompleted chunks, opening Explore questions, and appendix
    expect(prompt).not.toContain('chunkId: "moon-03"');
    expect(prompt).not.toContain('Surveyor 1');
    expect(prompt).not.toContain('What was the Great Moon Hoax?');
    expect(prompt).not.toContain('For the Math Whiz');

    // Opening turn requests empty assessments array
    expect(prompt).toContain('return "assessments": []');
  });

  it('uses delta-only assessment instructions on subsequent turns', () => {
    const sittingChunks = [chapter1.chunks[0]];
    const prompt = buildSocraticSystemPrompt(chapter1, sittingChunks, {
      turnCount: 2,
      maxTurns: 8
    });

    expect(prompt).toContain('Only include key ideas in "assessments"');
    expect(prompt).toContain('omit unchanged ideas');
  });

  it('parses fenced JSON Socratic responses and preserves baseline ideas', () => {
    const sittingChunks = [chapter1.chunks[0]]; // moon-01 has 2 key ideas
    const raw = [
      '```json',
      JSON.stringify({
        reply: 'Great observation! Why does that help when spotting constellations?',
        readyToWrapUp: false,
        assessments: [
          {
            chunkId: 'moon-01',
            ideaIndex: 0,
            status: 'demonstrated',
            reason: 'Learner explained that eyes see a wide area of sky while telescopes zoom in.'
          },
          {
            chunkId: 'nonexistent',
            ideaIndex: 0,
            status: 'demonstrated',
            reason: 'Should be ignored'
          }
        ]
      }),
      '```'
    ].join('\n');

    const result = parseSocraticResponse(raw, sittingChunks, []);
    expect(result.reply).toContain('constellations');
    expect(result.readyToWrapUp).toBe(false);
    expect(result.wasTruncated).toBe(false);
    expect(result.parseMode).toBe('json');
    expect(result.assessments).toHaveLength(2);
    expect(result.assessments[0].status).toBe('demonstrated');
    expect(result.assessments[1].status).toBe('not_yet_evidenced');
  });

  it('recovers gracefully from plain-text non-JSON model replies', () => {
    const sittingChunks = [chapter1.chunks[0]];
    const prior = [
      {
        chunkId: 'moon-01',
        ideaIndex: 0,
        ideaText: sittingChunks[0].keyIdeas[0],
        status: 'partial' as const,
        reason: 'Mentioned eyes see wide sky.'
      }
    ];

    const result = parseSocraticResponse(
      'Can you say more about how constellations move together across the sky?',
      sittingChunks,
      prior
    );

    expect(result.reply).toContain('constellations move together');
    expect(result.wasTruncated).toBe(false);
    expect(result.parseMode).toBe('plain_text');
    expect(result.assessments[0].status).toBe('partial');
    expect(result.assessments[1].status).toBe('not_yet_evidenced');
  });

  it('recovers reply and complete assessments from truncated JSON without leaking raw JSON', () => {
    const sittingChunks = [chapter1.chunks[0]]; // moon-01 has 2 key ideas
    const truncated = `{
  "reply": "Yes, exactly\\u2014wide views let you trace the whole pattern!\\nWhat happens to a constellation as the night goes on?",
  "readyToWrapUp": false,
  "assessments": [
    {
      "chunkId": "moon-01",
      "ideaIndex": 0,
      "status": "demonstrated",
      "reason": "Explained that unaided eyes take in a wide field."
    },
    {
      "chunkId": "moon-01",
      "ideaIndex": 1,
      "status": "partial",`;

    const result = parseSocraticResponse(truncated, sittingChunks, []);
    expect(result.wasTruncated).toBe(true);
    expect(result.parseMode).toBe('partial_json');
    expect(result.reply).toBe(
      'Yes, exactly—wide views let you trace the whole pattern!\nWhat happens to a constellation as the night goes on?'
    );
    expect(result.reply).not.toContain('"reply"');
    expect(result.reply).not.toContain('{');
    expect(result.assessments[0].status).toBe('demonstrated');
    expect(result.assessments[1].status).toBe('not_yet_evidenced');
  });

  it('recovers clean partial text when JSON is cut off mid-reply string', () => {
    const sittingChunks = [chapter1.chunks[0]];
    const truncatedMidReply =
      '```json\n{\n  "reply": "Great start! Notice how your \\"unaided\\" eyes can scan the whole sky\\';

    const result = parseSocraticResponse(truncatedMidReply, sittingChunks, []);
    expect(result.wasTruncated).toBe(true);
    expect(result.parseMode).toBe('partial_json');
    expect(result.reply).toBe('Great start! Notice how your "unaided" eyes can scan the whole sky');
    expect(result.reply).not.toContain('{');
    expect(result.reply).not.toContain('```');
  });

  it('never leaks raw JSON when JSON is severely garbled before reply starts', () => {
    const sittingChunks = [chapter1.chunks[0]];
    const garbled = '{ "rep';

    const result = parseSocraticResponse(garbled, sittingChunks, []);
    expect(result.wasTruncated).toBe(true);
    expect(result.parseMode).toBe('partial_json');
    expect(result.reply).not.toContain('{');
    expect(result.reply).not.toContain('"rep');
    expect(result.reply.length).toBeGreaterThan(10);
  });
});
