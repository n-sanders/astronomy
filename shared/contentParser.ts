import type {
  ParsedBlock,
  ParsedChunk,
  RawChapterChunk,
  RawContentItem,
  RawImageContentItem,
  RawTableContentItem,
  RawTextContentItem
} from './types.js';

function isImageItem(item: RawContentItem): item is RawImageContentItem {
  return 'file' in item && typeof item.file === 'string';
}

function isTableItem(item: RawContentItem): item is RawTableContentItem {
  return 'table' in item && typeof item.table === 'object' && item.table !== null;
}

function isTextItem(item: RawContentItem): item is RawTextContentItem {
  return 'text' in item && typeof item.text === 'string';
}

function isNumberedListBlock(text: string): boolean {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return lines.length >= 2 && lines.every((l) => /^\d+\.\s+/.test(l));
}

function parseNumberedList(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.replace(/^\d+\.\s+/, ''));
}

function isTabDelimitedRows(text: string): boolean {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) return false;
  const tabLines = lines.filter((l) => l.includes('\t'));
  return tabLines.length >= Math.ceil(lines.length * 0.7);
}

function parseTabDelimitedRows(text: string): string[][] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const cleaned = line.replace(/^[-•*]\s*/, '');
      return cleaned.split('\t').map((cell) => cell.trim());
    });
}

function isShortHeading(text: string): boolean {
  const trimmed = text.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= 70 &&
    !trimmed.includes('\n') &&
    !/[.!?]$/.test(trimmed)
  );
}

export function countWords(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean);
  return words.length;
}

function deriveConceptFromIdea(idea: string): string {
  const cleaned = idea.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  const firstSentence = cleaned.split(/(?<=[.!?])\s+/)[0].replace(/[.!?]+$/, '').trim();
  if (firstSentence.length <= 55) return firstSentence;

  const clause = firstSentence
    .split(/,\s+|;\s+|\s+(?:because|while|since|so that|although)\s+/i)[0]
    .trim();
  if (clause.length >= 12 && clause.length <= 65) return clause;

  const words = firstSentence.split(' ');
  let out = '';
  for (const word of words) {
    const candidate = out ? `${out} ${word}` : word;
    if (candidate.length > 55) break;
    out = candidate;
  }
  return out ? `${out}…` : firstSentence;
}

export function extractKeyConcepts(
  chunk: Pick<RawChapterChunk, 'keyConcepts' | 'keyIdeas'>
): string[] {
  if (Array.isArray(chunk.keyConcepts)) {
    const explicit = chunk.keyConcepts.map((c) => c.trim()).filter(Boolean);
    if (explicit.length > 0) return explicit;
  }
  if (!Array.isArray(chunk.keyIdeas) || chunk.keyIdeas.length === 0) return [];

  const seen = new Set<string>();
  const derived: string[] = [];
  for (const idea of chunk.keyIdeas) {
    const concept = deriveConceptFromIdea(idea);
    const key = concept.toLowerCase();
    if (concept && !seen.has(key)) {
      seen.add(key);
      derived.push(concept);
    }
  }
  return derived;
}

export function parseChunkContent(
  chunk: RawChapterChunk,
  index: number,
  imageBasePath = '/content/images'
): ParsedChunk {
  const blocks: ParsedBlock[] = [];
  const reviewParts: string[] = [];
  const items = chunk.content;

  let i = 0;
  while (i < items.length) {
    const item = items[i];

    if (isImageItem(item)) {
      blocks.push({
        kind: 'image',
        file: item.file,
        url: `${imageBasePath}/${encodeURIComponent(item.file)}`,
        caption: item.caption,
        credit: item.credit,
        source: item.source
      });
      if (item.caption) {
        reviewParts.push(`[Illustration caption: ${item.caption}]`);
      }
      i += 1;
      continue;
    }

    if (isTableItem(item)) {
      const headers = item.table.headers ?? ['Property', 'Value'];
      blocks.push({
        kind: 'table',
        title: item.table.title,
        headers,
        rows: item.table.rows
      });
      const tableSummary = [
        item.table.title ? `${item.table.title}:` : 'Table:',
        ...item.table.rows.map((r) => `- ${r.join(': ')}`)
      ].join('\n');
      reviewParts.push(tableSummary);
      i += 1;
      continue;
    }

    if (isTextItem(item)) {
      const trimmed = item.text.trim();
      const next = items[i + 1];

      // Opening Explore preview callout box (excluded from Socratic review per reviewPolicy.scope)
      if (
        /^explore$/i.test(trimmed) &&
        next &&
        isTextItem(next) &&
        isNumberedListBlock(next.text)
      ) {
        blocks.push({
          kind: 'explore',
          title: trimmed,
          questions: parseNumberedList(next.text)
        });
        i += 2;
        continue;
      }

      // Table title followed by tab-delimited key-value rows (e.g., "Table of Moon Facts")
      if (
        isShortHeading(trimmed) &&
        next &&
        isTextItem(next) &&
        isTabDelimitedRows(next.text)
      ) {
        const rows = parseTabDelimitedRows(next.text);
        const colCount = Math.max(...rows.map((r) => r.length), 2);
        const headers =
          colCount === 2 ? ['Property', 'Measurement'] : rows[0].map((_, idx) => `Column ${idx + 1}`);
        blocks.push({
          kind: 'table',
          title: trimmed,
          headers,
          rows
        });
        reviewParts.push(
          `${trimmed}:\n${rows.map((r) => `- ${r.join(': ')}`).join('\n')}`
        );
        i += 2;
        continue;
      }

      // Standalone tab-delimited table without a heading
      if (isTabDelimitedRows(trimmed)) {
        const rows = parseTabDelimitedRows(trimmed);
        blocks.push({
          kind: 'table',
          headers: ['Property', 'Measurement'],
          rows
        });
        reviewParts.push(rows.map((r) => `- ${r.join(': ')}`).join('\n'));
        i += 1;
        continue;
      }

      blocks.push({ kind: 'paragraph', text: trimmed });
      reviewParts.push(trimmed);
      i += 1;
      continue;
    }

    i += 1;
  }

  const reviewableText = reviewParts.join('\n\n');
  const proseWords = blocks.reduce((sum, b) => {
    if (b.kind === 'paragraph' || b.kind === 'heading') return sum + countWords(b.text);
    if (b.kind === 'explore') {
      return sum + countWords(b.title) + b.questions.reduce((s, q) => s + countWords(q), 0);
    }
    if (b.kind === 'table') {
      return (
        sum +
        (b.title ? countWords(b.title) : 0) +
        b.rows.reduce((s, r) => s + countWords(r.join(' ')), 0)
      );
    }
    return sum;
  }, 0);

  return {
    id: chunk.id,
    index,
    title: chunk.title,
    wordCount: proseWords,
    estimatedMinutes: Math.max(1, Math.round(proseWords / 150)),
    blocks,
    reviewableText,
    keyIdeas: chunk.keyIdeas ?? [],
    keyConcepts: extractKeyConcepts(chunk)
  };
}
