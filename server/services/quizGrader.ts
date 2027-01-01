import type {
  ChapterQuestion,
  GradedQuestionResult,
  LoadedChapter
} from '../../shared/types.js';
import { callOpenRouter } from './openRouter.js';

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[’']/g, "'")
    .replace(/[^a-z0-9.\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function gradeObjectiveQuestion(
  question: ChapterQuestion,
  rawUserAnswer: string
): GradedQuestionResult {
  const userAnswer = (rawUserAnswer ?? '').trim();
  const correctAnswer = question.answer ?? '';

  if (!correctAnswer) {
    return {
      questionId: question.id,
      number: question.number,
      prompt: question.prompt,
      type: question.type,
      userAnswer,
      correctAnswer: '',
      isCorrect: false,
      explanation: question.explanation,
      relatedChunkId: question.relatedChunkId
    };
  }

  let isCorrect = false;
  const normUser = normalizeText(userAnswer);
  const normCorrect = normalizeText(correctAnswer);

  if (question.type === 'true_false') {
    isCorrect = normUser === normCorrect;
  } else if (question.type === 'multiple_choice') {
    const matchingOption = question.options?.find(
      (opt) => normalizeText(opt.key) === normCorrect
    );
    isCorrect =
      normUser === normCorrect ||
      (matchingOption !== undefined && normUser === normalizeText(matchingOption.label));
  } else {
    const accepted = [
      correctAnswer,
      ...(question.acceptableAnswers ?? [])
    ].map(normalizeText);
    isCorrect = normUser.length > 0 && accepted.includes(normUser);
  }

  return {
    questionId: question.id,
    number: question.number,
    prompt: question.prompt,
    type: question.type,
    userAnswer,
    correctAnswer,
    isCorrect,
    explanation: question.explanation,
    relatedChunkId: question.relatedChunkId
  };
}

export function gradeChapterQuiz(
  chapter: LoadedChapter,
  answers: Record<string, string>
): { score: number; total: number; results: GradedQuestionResult[] } {
  const questions = chapter.chapterReview.questions;
  const results = questions.map((q) =>
    gradeObjectiveQuestion(q, answers[q.id] ?? '')
  );
  const score = results.filter((r) => r.isCorrect).length;
  return {
    score,
    total: results.length,
    results
  };
}

export async function generateMissedQuestionCoaching(params: {
  chapter: LoadedChapter;
  results: GradedQuestionResult[];
  apiKey: string;
  model: string;
  maxTokens?: number;
}): Promise<{
  overallCoaching: string | null;
  perQuestionCoaching: Record<string, string>;
}> {
  const missed = params.results.filter((r) => !r.isCorrect);
  if (missed.length === 0 || !params.apiKey) {
    return { overallCoaching: null, perQuestionCoaching: {} };
  }

  const chunkMap = new Map(params.chapter.chunks.map((c) => [c.id, c]));
  const missedContext = missed
    .map((m) => {
      const chunk = m.relatedChunkId ? chunkMap.get(m.relatedChunkId) : undefined;
      return [
        `Question ${m.number} (id: "${m.questionId}"): ${m.prompt}`,
        `- Learner answered: "${m.userAnswer || '(blank)'}"`,
        `- Correct answer: "${m.correctAnswer}"`,
        chunk ? `- Relevant section ("${chunk.title}"):\n${chunk.reviewableText.slice(0, 1400)}` : ''
      ]
        .filter(Boolean)
        .join('\n');
    })
    .join('\n\n---\n\n');

  const systemPrompt = [
    `You are a kind, encouraging homeschool astronomy tutor reviewing end-of-chapter quiz mistakes from "${params.chapter.title}".`,
    `For each missed question, write a short, friendly 1-3 sentence explanation grounded in the textbook passage so the student understands WHY the answer is right.`,
    `Also write a brief 1-2 sentence encouraging overall note.`,
    `Return ONLY valid JSON:`,
    `{`,
    `  "overallCoaching": "Short encouraging summary",`,
    `  "perQuestion": {`,
    `    "<questionId>": "Friendly explanation for this question"`,
    `  }`,
    `}`
  ].join('\n');

  try {
    const res = await callOpenRouter({
      apiKey: params.apiKey,
      model: params.model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: missedContext }
      ],
      temperature: 0.4,
      maxTokens: params.maxTokens ?? 4096,
      jsonMode: true
    });

    const trimmed = res.content.trim();
    const first = trimmed.indexOf('{');
    const last = trimmed.lastIndexOf('}');
    if (first === -1 || last <= first) {
      return { overallCoaching: trimmed, perQuestionCoaching: {} };
    }
    const parsed = JSON.parse(trimmed.slice(first, last + 1)) as {
      overallCoaching?: string;
      perQuestion?: Record<string, string>;
    };
    return {
      overallCoaching:
        typeof parsed.overallCoaching === 'string' ? parsed.overallCoaching : null,
      perQuestionCoaching:
        parsed.perQuestion && typeof parsed.perQuestion === 'object'
          ? parsed.perQuestion
          : {}
    };
  } catch {
    // Non-fatal: fall back gracefully to built-in question explanations
    return { overallCoaching: null, perQuestionCoaching: {} };
  }
}
