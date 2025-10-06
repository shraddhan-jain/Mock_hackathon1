/**
 * TypeScript Type Definitions for Fake News Detector
 */

// ============================================================================
// INPUT TYPES
// ============================================================================

export interface ArticleInput {
  text?: string;
  title?: string;
  url?: string;
  imageUrl?: string;
}

export type InputMode = 'text' | 'url' | 'image';

// ============================================================================
// ANALYSIS RESULT TYPES
// ============================================================================

export type VerdictLabel = 'Real' | 'Fake' | 'Uncertain';

export interface SourceBreakdownEntry {
  domain: string;
  score: number;
  label: string;
}

export interface SourceReliabilitySignal {
  score: number;
  weight: number;
  findings: string[];
  breakdown: SourceBreakdownEntry[];
}

export interface NewsEvidenceSignal {
  score: number;
  weight: number;
  findings: string[];
  crossReferences: CrossReference[];
  articleCount: number;
}

export interface FactChecksSignal {
  score: number;
  weight: number;
  findings: string[];
  crossReferences: CrossReference[];
  claimCount: number;
}

export interface RedditAnalysisSignal {
  score: number;
  weight: number;
  findings: string[];
  crossReferences: CrossReference[];
  postCount: number;
  recentPostCount: number;
}

export interface LanguageAnalysisSignal {
  score: number;
  weight: number;
  findings: string[];
  categories: string[];
  redFlags: RedFlagFinding[];
}

export interface ArticleSignals {
  sourceReliability: SourceReliabilitySignal;
  newsEvidence: NewsEvidenceSignal;
  factChecks: FactChecksSignal;
  redditAnalysis: RedditAnalysisSignal;
  languageAnalysis: LanguageAnalysisSignal;
}

export interface ArticleVerdict {
  verdict: VerdictLabel;
  confidenceScore: number;
  thresholds: Thresholds;
  redFlagAnalysis: RedFlagSummary | null;
  signals: ArticleSignals;
  crossReferences: CrossReference[];
}

export interface ImageVerdict {
  verdict: VerdictLabel | null;
  confidenceScore: number;
  findings: string[];
  extractedText: string;
  ocrConfidence: number;
  redFlags: RedFlagFinding[];
}

export interface CrossReference {
  type: string;
  confidence: string;
  description: string;
}

export interface RedFlagFinding {
  text: string;
  type: string;
  needsVerification?: boolean;
  verificationStatus?: string;
  sources?: { title: string; source: string; url: string }[];
}

export interface RedFlagSummary {
  totalFlags: number;
  verifiedFlags: number;
  unverifiedFlags: number;
  details: {
    verified: RedFlagFinding[];
    unverified: RedFlagFinding[];
  };
}

export interface NewsArticleEvidence {
  title: string;
  source: string | null;
  url: string;
  publishedAt?: string;
  description?: string;
  relevance?: number;
}

export interface FactCheckEvidence {
  text: string;
  rating: string;
  publisher?: string;
  url: string;
  relevance?: number;
}

export interface RedditPostEvidence {
  title: string;
  subreddit: string;
  url: string;
  score: number;
  comments: number;
  upvoteRatio: number;
  created: string;
  hoursOld: number;
}

export interface Thresholds {
  high: number;
  low: number;
  medium: number;
}

export interface AnalysisEvidence {
  newsArticles: NewsArticleEvidence[];
  factChecks: FactCheckEvidence[];
  redditPosts: RedditPostEvidence[];
  sourceBreakdown: SourceBreakdownEntry[];
}

export interface AnalysisResult {
  verdicts: {
    article: ArticleVerdict;
    image: ImageVerdict | null;
  };
  evidence: AnalysisEvidence;
  metadata: {
    analyzedAt: string;
    inputSummary: {
      originalTextProvided: boolean;
      urlCount: number;
      successfulUrls: number;
      imageProvided: boolean;
    };
    textLength: number;
  };
  cached?: boolean;
}

// ============================================================================
// BATCH ANALYSIS TYPES
// ============================================================================

