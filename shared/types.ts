export type ThemeId =
  | 'daylight-paper'
  | 'classic-sepia'
  | 'soft-sage'
  | 'midnight-observatory'
  | 'charcoal-slate'
  | 'warm-dusk';

export type FontFamilyId = 'serif' | 'sans' | 'legible';
export type FontSizeId = 'sm' | 'md' | 'lg' | 'xl';

export interface LearnerPreferences {
  theme: ThemeId;
  fontFamily: FontFamilyId;
  fontSize: FontSizeId;
}

export const DEFAULT_PREFERENCES: LearnerPreferences = {
  theme: 'daylight-paper',
  fontFamily: 'serif',
  fontSize: 'md'
};

export interface Learner {
  id: number;
  name: string;
  avatarColor: string;
  preferences: LearnerPreferences;
  archived: boolean;
  createdAt: string;
}

// Raw Chapter Plan JSON types (backwards compatible with Chapter_1_Plan.json)
export interface RawTextContentItem {
  text: string;
}

export interface RawImageContentItem {
  file: string;
  caption: string;
  credit?: string;
  source?: string;
}

export interface RawTableContentItem {
  table: {
    title?: string;
    headers?: string[];
    rows: string[][];
  };
}

export type RawContentItem =
  | RawTextContentItem
  | RawImageContentItem
  | RawTableContentItem;

export interface RawChapterChunk {
  id: string;
  title: string;
  content: RawContentItem[];
  keyIdeas: string[];
  keyConcepts?: string[];
}

export interface ReviewPolicy {
  method: string;
  scope: string;
  modes: string[];
  guidance: string;
  assessment: string;
}

export type ChapterQuestionType = 'true_false' | 'multiple_choice' | 'fill_blank';

export interface ChapterQuestion {
  id: string;
  number: number;
  type: ChapterQuestionType;
  prompt: string;
  options?: { key: string; label: string }[];
  answer?: string;
  acceptableAnswers?: string[];
  explanation?: string;
  relatedChunkId?: string;
}

export interface ChapterReviewData {
  discoverAnswers: { number: number; text: string }[];
  questions: ChapterQuestion[];
  exploreMore: { index: number; text: string }[];
}

export type OpenerMediaFit = 'cover' | 'contain';

export interface ChapterOpenerMedia {
  url: string;
  alt: string;
  credit?: string;
  source?: string;
  fit: OpenerMediaFit;
}

export interface RawChapterPlan {
  id?: string;
  chapterNumber?: number;
  title: string;
  coverImage?: string;
  openerImage?: string;
  openerFit?: OpenerMediaFit;
  source?: string;
  sourceSHA256?: string;
  chunks: RawChapterChunk[];
  appendix?: string[];
  chapterReview?: ChapterReviewData;
  reviewPolicy?: ReviewPolicy;
}

// Parsed textbook blocks for rendering
export type ParsedBlock =
  | { kind: 'paragraph'; text: string }
  | { kind: 'heading'; text: string }
  | { kind: 'explore'; title: string; questions: string[] }
  | {
      kind: 'table';
      title?: string;
      headers: string[];
      rows: string[][];
    }
  | {
      kind: 'image';
      file: string;
      url: string;
      caption: string;
      credit?: string;
      source?: string;
    };

export interface ParsedChunk {
  id: string;
  index: number;
  title: string;
  wordCount: number;
  estimatedMinutes: number;
  blocks: ParsedBlock[];
  reviewableText: string; // Excludes Explore preview boxes
  keyIdeas: string[];
  keyConcepts: string[];
}

export interface LoadedChapter {
  id: string;
  fileName: string;
  chapterNumber: number;
  title: string;
  coverImage?: string;
  openerMedia?: ChapterOpenerMedia;
  chunks: ParsedChunk[];
  reviewPolicy: ReviewPolicy;
  chapterReview: ChapterReviewData;
  rawAppendix: string[];
}

// Progress & Sitting types
export type SittingStatus = 'reading' | 'reviewing' | 'completed';

export interface SittingState {
  id: number;
  learnerId: number;
  chapterId: string;
  status: SittingStatus;
  chunkIds: string[];
  startedAt: string;
  completedAt: string | null;
  activeReviewSessionId: number | null;
}

export interface ChapterProgressSummary {
  chapterId: string;
  chapterNumber: number;
  title: string;
  coverImage?: string;
  totalChunks: number;
  completedChunkIds: string[];
  nextChunkId: string | null;
  isComplete: boolean;
  activeSitting: SittingState | null;
  latestQuizAttempt: {
    id: number;
    score: number;
    total: number;
    completedAt: string;
  } | null;
}

// Socratic Review & Assessment types
export type MasteryStatus =
  | 'demonstrated'
  | 'partial'
  | 'misconception'
  | 'not_yet_evidenced';

export interface IdeaAssessment {
  chunkId: string;
  ideaIndex: number;
  ideaText: string;
  status: MasteryStatus;
  reason: string;
  updatedAt?: string;
}

export interface ReviewMessage {
  id: number;
  role: 'assistant' | 'user';
  content: string;
  createdAt: string;
}

export interface ReviewWarning {
  code: 'token_limit';
  message: string;
  maxTokens: number;
}

export interface ReviewSessionDetail {
  id: number;
  sittingId: number;
  learnerId: number;
  chapterId: string;
  chapterTitle: string;
  model: string;
  status: 'in_progress' | 'completed';
  summaryText: string | null;
  startedAt: string;
  completedAt: string | null;
  chunkIds: string[];
  chunks: { id: string; title: string; reviewableText: string; keyIdeas: string[] }[];
  messages: ReviewMessage[];
  assessments: IdeaAssessment[];
  turnCount: number;
  maxTurns: number;
}

// End-of-chapter Quiz types
export interface GradedQuestionResult {
  questionId: string;
  number: number;
  prompt: string;
  type: ChapterQuestionType;
  userAnswer: string;
  correctAnswer: string;
  isCorrect: boolean;
  explanation?: string;
  relatedChunkId?: string;
  coaching?: string;
}

export interface ChapterQuizAttemptDetail {
  id: number;
  learnerId: number;
  chapterId: string;
  score: number;
  total: number;
  results: GradedQuestionResult[];
  overallCoaching: string | null;
  completedAt: string;
}

export interface ExploreMoreItemState {
  activityIndex: number;
  text: string;
  completed: boolean;
  notes: string;
  updatedAt: string | null;
}

// Parent Dashboard types
export interface ParentSettingsView {
  hasApiKey: boolean;
  apiKeyMasked: string;
  openrouterModel: string;
  openrouterMaxTokens: number;
  maxReviewTurns: number;
  siteTitle: string;
  pinConfigured: boolean;
}
