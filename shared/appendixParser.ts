import type {
  ChapterQuestion,
  ChapterReviewData,
  RawChapterPlan
} from './types.js';

function parseQuestionEntry(raw: string, fallbackNumber: number): ChapterQuestion {
  const trimmed = raw.trim();
  const numMatch = trimmed.match(/^(\d+)\.\s*([\s\S]+)$/);
  const number = numMatch ? Number.parseInt(numMatch[1], 10) : fallbackNumber;
  const body = numMatch ? numMatch[2].trim() : trimmed;

  const lines = body
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  // Multiple choice: option lines like "A. ..."
  const optionLines = lines.slice(1).filter((l) => /^[A-F]\.\s+/.test(l));
  if (optionLines.length >= 2) {
    const promptLines = lines.filter((l) => !/^[A-F]\.\s+/.test(l));
    const options = optionLines.map((line) => {
      const m = line.match(/^([A-F])\.\s+([\s\S]+)$/);
      return {
        key: m ? m[1] : line.charAt(0),
        label: m ? m[2].trim().replace(/\.$/, '') : line
      };
    });
    return {
      id: `q-${number}`,
      number,
      type: 'multiple_choice',
      prompt: promptLines.join(' ').trim(),
      options
    };
  }

  // True or false
  if (/^true\s+or\s+false\?/i.test(body)) {
    return {
      id: `q-${number}`,
      number,
      type: 'true_false',
      prompt: body.replace(/^true\s+or\s+false\?\s*/i, '').trim(),
      options: [
        { key: 'True', label: 'True' },
        { key: 'False', label: 'False' }
      ]
    };
  }

  // Fill-in-the-blank / short answer
  return {
    id: `q-${number}`,
    number,
    type: 'fill_blank',
    prompt: body
  };
}

export function parseAppendixStrings(appendix: string[] = []): ChapterReviewData {
  const discoverAnswers: { number: number; text: string }[] = [];
  const questions: ChapterQuestion[] = [];
  const exploreMore: { index: number; text: string }[] = [];

  type Section = 'none' | 'discover' | 'questions' | 'explore';
  let section: Section = 'none';

  for (const rawEntry of appendix) {
    const entry = rawEntry.trim();
    if (!entry) continue;

    if (/^discover\b/i.test(entry)) {
      section = 'discover';
      continue;
    }
    if (/^questions$/i.test(entry)) {
      section = 'questions';
      continue;
    }
    if (/^explore more$/i.test(entry)) {
      section = 'explore';
      continue;
    }

    if (section === 'discover') {
      const lines = entry
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      for (const line of lines) {
        const m = line.match(/^(\d+)\.\s*(.+)$/);
        if (m) {
          discoverAnswers.push({ number: Number.parseInt(m[1], 10), text: m[2].trim() });
        } else {
          discoverAnswers.push({ number: discoverAnswers.length + 1, text: line });
        }
      }
    } else if (section === 'questions') {
      questions.push(parseQuestionEntry(entry, questions.length + 1));
    } else if (section === 'explore') {
      exploreMore.push({ index: exploreMore.length, text: entry });
    }
  }

  return { discoverAnswers, questions, exploreMore };
}

export function parseChapterReview(plan: RawChapterPlan): ChapterReviewData {
  if (plan.chapterReview && plan.chapterReview.questions?.length > 0) {
    return plan.chapterReview;
  }
  return parseAppendixStrings(plan.appendix ?? []);
}
