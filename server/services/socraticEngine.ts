import type {
  IdeaAssessment,
  LoadedChapter,
  MasteryStatus,
  ParsedChunk,
  ReviewMessage
} from '../../shared/types.js';
import type { OpenRouterMessage } from './openRouter.js';

const VALID_STATUSES = new Set<MasteryStatus>([
  'demonstrated',
  'partial',
  'misconception',
  'not_yet_evidenced'
]);

export interface SocraticTurnOutput {
  reply: string;
  assessments: {
    chunkId: string;
    ideaIndex: number;
    status: MasteryStatus;
    reason: string;
  }[];
  readyToWrapUp: boolean;
  summaryText?: string;
}

export function buildSocraticSystemPrompt(
  chapter: LoadedChapter,
  sittingChunks: ParsedChunk[],
  options?: { turnCount?: number; maxTurns?: number; wrappingUp?: boolean }
): string {
  const policy = chapter.reviewPolicy;
  const turnCount = options?.turnCount ?? 0;
  const maxTurns = options?.maxTurns ?? 8;

  const chunkContext = sittingChunks
    .map((chunk) => {
      const ideasList = chunk.keyIdeas
        .map((idea, idx) => `  - [${chunk.id}#${idx}] ${idea}`)
        .join('\n');
      return [
        `### Section: ${chunk.title} (chunkId: "${chunk.id}")`,
        `Key ideas to assess:`,
        ideasList || '  - (No key ideas listed)',
        ``,
        `Text read by the learner:`,
        chunk.reviewableText
      ].join('\n');
    })
    .join('\n\n---\n\n');

  const wrapInstruction = options?.wrappingUp
    ? `IMPORTANT: The learner is wrapping up this review now. Do NOT ask another question. Provide a warm, specific wrap-up message celebrating what they explained well and gently clarifying any partial ideas or misconceptions, set "readyToWrapUp": true, and provide a concise 2-3 sentence "summaryText" for the parent/learner summary.`
    : turnCount >= maxTurns - 1
      ? `IMPORTANT: We have reached the final exchange (${turnCount + 1} of ${maxTurns}). Offer warm closing feedback without asking a new question, set "readyToWrapUp": true, and include a concise 2-3 sentence "summaryText".`
      : `Turn pacing: This is exchange ${turnCount + 1} of up to ${maxTurns}. Ask ONE short, open-ended probing question at a time. When all key ideas have enough evidence (either demonstrated, or gently clarified after probing), set "readyToWrapUp": true, give a warm wrap-up message with no new question, and include "summaryText".`;

  return [
    `You are a warm, patient Socratic astronomy tutor helping a homeschool student review what they just read in "${chapter.title}".`,
    ``,
    `## Review Policy`,
    `- Method: ${policy.method}`,
    `- Scope: ${policy.scope}`,
    `- Modes to draw from: ${policy.modes.join(', ')}`,
    `- Guidance: ${policy.guidance}`,
    `- Assessment rules: ${policy.assessment}`,
    ``,
    `## Strict Grounding Rules`,
    `1. ONLY draw from the sections below that the learner completed in this sitting. Never bring in later sections, appendix questions, or opening Explore preview questions.`,
    `2. Encourage full-sentence explanations in the learner's own words. Keep your responses concise, friendly, and age-appropriate.`,
    `3. Ask only ONE focused question per turn. Never overwhelm the learner with multi-part questionnaires.`,
    `4. For each key idea assessment, base your judgment strictly on what the learner themselves has written so far. If an idea hasn't been discussed yet, mark it "not_yet_evidenced" (a missing answer is NEVER a misconception).`,
    `5. ${wrapInstruction}`,
    ``,
    `## Required JSON Output Format`,
    `Always respond with a single valid JSON object (no markdown prose outside the JSON) matching this exact shape:`,
    `{`,
    `  "reply": "Your conversational message (or single Socratic question) to the learner",`,
    `  "readyToWrapUp": false,`,
    `  "summaryText": "Optional 2-3 sentence summary when readyToWrapUp is true",`,
    `  "assessments": [`,
    `    {`,
    `      "chunkId": "moon-01",`,
    `      "ideaIndex": 0,`,
    `      "status": "demonstrated" | "partial" | "misconception" | "not_yet_evidenced",`,
    `      "reason": "Brief 1-sentence reason citing what the learner said (or 'Not discussed yet.')"`,
    `    }`,
    `  ]`,
    `}`,
    ``,
    `## Completed Reading Material for This Sitting`,
    chunkContext
  ].join('\n');
}

export function buildOpenRouterMessages(
  chapter: LoadedChapter,
  sittingChunks: ParsedChunk[],
  history: ReviewMessage[],
  options?: { turnCount?: number; maxTurns?: number; wrappingUp?: boolean }
): OpenRouterMessage[] {
  const messages: OpenRouterMessage[] = [
    {
      role: 'system',
      content: buildSocraticSystemPrompt(chapter, sittingChunks, options)
    }
  ];

  if (history.length === 0) {
    messages.push({
      role: 'user',
      content:
        'I just finished reading these sections and I am ready for my review! Please greet me briefly and ask your first open-ended question.'
    });
  } else {
    for (const msg of history) {
      messages.push({ role: msg.role, content: msg.content });
    }
    if (options?.wrappingUp) {
      messages.push({
        role: 'user',
        content:
          'I am ready to wrap up my review now. Please summarize what I showed I understood based on my answers so far and finalize my key-idea assessments.'
      });
    }
  }

  return messages;
}

function extractJsonObject(raw: string): unknown | null {
  const trimmed = raw.trim();
  // Try direct parse first
  try {
    return JSON.parse(trimmed);
  } catch {
    // Strip markdown code fences if present
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // continue to brace extraction
    }
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    } catch {
      return null;
    }
  }

  return null;
}

export function parseSocraticResponse(
  rawContent: string,
  sittingChunks: ParsedChunk[],
  previousAssessments: IdeaAssessment[]
): SocraticTurnOutput {
  const baseline = new Map<string, IdeaAssessment>();
  for (const chunk of sittingChunks) {
    chunk.keyIdeas.forEach((ideaText, ideaIndex) => {
      const key = `${chunk.id}#${ideaIndex}`;
      baseline.set(key, {
        chunkId: chunk.id,
        ideaIndex,
        ideaText,
        status: 'not_yet_evidenced',
        reason: 'Not discussed yet.'
      });
    });
  }
  for (const prev of previousAssessments) {
    const key = `${prev.chunkId}#${prev.ideaIndex}`;
    if (baseline.has(key)) {
      baseline.set(key, { ...prev });
    }
  }

  const parsed = extractJsonObject(rawContent) as Record<string, unknown> | null;
  if (!parsed || typeof parsed !== 'object') {
    // Graceful recovery: treat plain text as the conversational reply and keep existing assessments
    return {
      reply: rawContent.trim() || 'Could you tell me a bit more in your own words?',
      readyToWrapUp: false,
      assessments: Array.from(baseline.values()).map((a) => ({
        chunkId: a.chunkId,
        ideaIndex: a.ideaIndex,
        status: a.status,
        reason: a.reason
      }))
    };
  }

  const reply =
    typeof parsed.reply === 'string' && parsed.reply.trim()
      ? parsed.reply.trim()
      : 'Tell me more about what stood out to you in this reading.';

  const readyToWrapUp = Boolean(parsed.readyToWrapUp);
  const summaryText =
    typeof parsed.summaryText === 'string' && parsed.summaryText.trim()
      ? parsed.summaryText.trim()
      : undefined;

  if (Array.isArray(parsed.assessments)) {
    for (const item of parsed.assessments) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const chunkId = typeof rec.chunkId === 'string' ? rec.chunkId : '';
      const ideaIndex =
        typeof rec.ideaIndex === 'number'
          ? rec.ideaIndex
          : Number.parseInt(String(rec.ideaIndex ?? ''), 10);
      const key = `${chunkId}#${ideaIndex}`;
      const existing = baseline.get(key);
      if (!existing) continue;

      const rawStatus = typeof rec.status === 'string' ? rec.status.trim().toLowerCase() : '';
      const normalizedStatus = rawStatus.replace(/\s+/g, '_') as MasteryStatus;
      if (VALID_STATUSES.has(normalizedStatus)) {
        existing.status = normalizedStatus;
      }
      if (typeof rec.reason === 'string' && rec.reason.trim()) {
        existing.reason = rec.reason.trim().slice(0, 400);
      }
    }
  }

  return {
    reply,
    readyToWrapUp,
    summaryText,
    assessments: Array.from(baseline.values()).map((a) => ({
      chunkId: a.chunkId,
      ideaIndex: a.ideaIndex,
      status: a.status,
      reason: a.reason
    }))
  };
}
