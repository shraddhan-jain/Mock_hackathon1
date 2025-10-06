// Fake News Detection Service - Express backend implemented in a single file.
// Provides a POST /analyze endpoint that ingests text, URLs, or images and
// synthesizes a verdict using placeholder analysis modules.

const express = require('express');
const axios = require('axios');
const cheerio = require('cheerio');
const Tesseract = require('tesseract.js');
const Sentiment = require('sentiment');

require('dotenv').config();

const CONFIG = {
  TEXT_ANALYSIS: {
    MIN_CONTENT_LENGTH: 50,
    MAX_CONTENT_LENGTH: 5000,
    STOP_WORDS: new Set([
      'the',
      'a',
      'an',
      'and',
      'or',
      'but',
      'in',
      'on',
      'at',
      'to',
      'for',
      'of',
      'with',
      'by'
    ]),
    SENSATIONAL_WORDS: [
      'shocking',
      'unbelievable',
      'astounding',
      'miracle',
      'secret',
      'hidden',
      "they don't want you to know",
      "mainstream media won't tell you",
      'breaking',
      'urgent',
      'alert',
      'crisis',
      'doomsday',
      'apocalypse'
    ]
  },
  WEIGHTS: {
    SOURCE: 0.2,
    LANGUAGE: 0.2,
    EVIDENCE: 0.2,
    KEYWORD: 0.15,
    INTERNET: 0.15,
    KNOWLEDGE: 0.1
  },
  OVERRIDE: {
    MIN_WEIGHT: 0.2,
    TRUE_THRESHOLD: 0.85
  },
  THRESHOLDS: {
    LIKELY_REAL: 0.75,
    NEEDS_REVIEW: 0.45
  },
  RELIABILITY_SCORES: {
    MISSING_URL: 0.7,
    UNKNOWN_DOMAIN: 0.7,
    UNPARSABLE_DOMAIN: 0.55
  },
  UNRELIABLE_SOURCES: {
    'fakenews.example': {
      score: 0.15,
      description: 'Historically publishes fabricated political stories.'
    },
    'satireworld.example': {
      score: 0.35,
      description: 'Satirical outlet; content is humorous rather than factual.'
    },
    'clickbaitdaily.example': {
      score: 0.25,
      description: 'Known for sensational headlines with poor fact checking.'
    }
  },
  SUSPICIOUS_PHRASES: [
    'sources say',
    'reportedly',
    'bombshell',
    'cover-up',
    "what they don't want you to know"
  ],
  OCR: {
    LANGUAGE: 'eng'
  },
  NEWS_SEARCH: {
    MAX_ARTICLES: 5,
    LANGUAGE: 'en',
    TIMEOUT_MS: 8000,
    MIN_KEYWORD_LENGTH: 4,
    CONTRADICTION_TERMS: [
      'not',
      'false',
      'fake',
      'hoax',
      'rumor',
      'debunked',
      'denies',
      'misinformation',
      'fact-check',
      'fact check'
    ]
  },
  KNOWLEDGE_BASE: [
    {
      patterns: ['jawaharlal nehru', 'current prime minister'],
      score: 0.1,
      finding:
        'Jawaharlal Nehru served as India\'s first Prime Minister from 1947 to 1964. The current office holder is different.'
    },
    {
      patterns: ['virat kohli', 'porn star'],
      score: 0.05,
      finding: 'Virat Kohli is an Indian cricketer and former captain of the national team, not an adult film actor.'
    }
  ],
  SERVER: {
    PORT: 3000
  }
};

function sanitizeContent(text = '') {
  const trimmed = (text || '').trim();
  return trimmed.slice(0, CONFIG.TEXT_ANALYSIS.MAX_CONTENT_LENGTH);
}

function extractTextFeatures(text = '') {
  const normalized = (text || '').trim();
  if (!normalized) {
    return {
      wordCount: 0,
      charCount: 0,
      avgWordLength: 0,
      sensationalRatio: 0,
      punctuationIntensity: 0,
      allCapsRatio: 0,
      sensationalCount: 0
    };
  }

  const words = normalized.split(/\s+/);
  const wordCount = words.length;
  const charCount = normalized.length;
  const avgWordLength = wordCount ? charCount / wordCount : 0;

  const lowerText = normalized.toLowerCase();
  const sensationalCount = CONFIG.TEXT_ANALYSIS.SENSATIONAL_WORDS.reduce((count, phrase) => {
    return count + (lowerText.includes(phrase) ? 1 : 0);
  }, 0);
  const sensationalRatio = wordCount ? sensationalCount / wordCount : 0;

  const exclamationCount = (normalized.match(/!/g) || []).length;
  const questionCount = (normalized.match(/\?/g) || []).length;
  const punctuationIntensity = wordCount ? (exclamationCount + questionCount) / wordCount : 0;

  const allCapsMatches = normalized.match(/\b[A-Z]{4,}\b/g) || [];
  const allCapsRatio = wordCount ? allCapsMatches.length / wordCount : 0;

  return {
    wordCount,
    charCount,
    avgWordLength: Number(avgWordLength.toFixed(2)),
    sensationalRatio: Number(sensationalRatio.toFixed(4)),
    punctuationIntensity: Number(punctuationIntensity.toFixed(4)),
    allCapsRatio: Number(allCapsRatio.toFixed(4)),
    sensationalCount
  };
}

function assessContentQuality(text = '') {
  const features = extractTextFeatures(text);
  let qualityScore = 1.0;

  if (features.wordCount < CONFIG.TEXT_ANALYSIS.MIN_CONTENT_LENGTH) {
    qualityScore *= features.wordCount < 30 ? 0.5 : 0.7;
  }

  qualityScore *= 1 - Math.min(0.5, features.sensationalRatio * 2);
  qualityScore *= 1 - Math.min(0.3, features.punctuationIntensity * 5);

  return Number(Math.max(0.1, qualityScore).toFixed(2));
}

function analyzeDomainPattern(domain) {
  if (!domain) {
    return { score: 0.5, issues: [] };
  }

  const issues = [];
  let score = 1.0;

  if (domain.includes('fake-') || domain.includes('-fake')) {
    issues.push('Domain contains "fake" keyword');
    score -= 0.3;
  }

  if (domain.split('.').length > 3) {
    issues.push('Overly complex domain structure');
    score -= 0.2;
  }

  if (domain.match(/\d{4,}/)) {
    issues.push('Domain contains excessive numbers');
    score -= 0.15;
  }

  if (domain.endsWith('.gov') || domain.endsWith('.edu')) {
    issues.push('Educational or government domain - positive indicator');
    score += 0.2;
  }

  return {
    score: Math.max(0.1, Math.min(1, score)),
    issues
  };
}

function calculateContentSimilarity(text1 = '', text2 = '') {
  const words1 = new Set(
    (text1.toLowerCase().match(/\w+/g) || []).filter((word) => word.length > 3)
  );
  const words2 = new Set(
    (text2.toLowerCase().match(/\w+/g) || []).filter((word) => word.length > 3)
  );

  if (!words1.size || !words2.size) {
    return 0;
  }

  const intersectionSize = [...words1].filter((word) => words2.has(word)).length;
  const unionSize = new Set([...words1, ...words2]).size;

  return unionSize ? intersectionSize / unionSize : 0;
}

const app = express();
const sentimentAnalyzer = new Sentiment();

app.use(express.json({ limit: '5mb' }));

/**
 * Normalize hostname by stripping schemes, credentials, ports, and leading www.
 * @param {string} url
 * @returns {string|null}
 */
function extractDomain(url) {
  try {
    const { hostname } = new URL(url);
    return hostname.replace(/^www\./, '').toLowerCase();
  } catch (error) {
    return null;
  }
}

/**
 * Evaluate the reliability of a source based on its domain.
 * @param {string|undefined} url
 * @returns {Promise<{signal: string, finding: string, score: number}>}
 */
async function getEnhancedSourceReliability(url) {
  if (!url) {
    return {
      signal: 'Source Reliability',
      finding: 'No URL provided; applying neutral baseline.',
      score: CONFIG.RELIABILITY_SCORES.MISSING_URL,
      domainAnalysis: []
    };
  }

  const domain = extractDomain(url);
  if (!domain) {
    return {
      signal: 'Source Reliability',
      finding: 'Unable to parse domain; defaulting to cautious score.',
      score: CONFIG.RELIABILITY_SCORES.UNPARSABLE_DOMAIN,
      domainAnalysis: []
    };
  }

  const record = CONFIG.UNRELIABLE_SOURCES[domain];
  const domainAnalysis = analyzeDomainPattern(domain);

  let baseScore;
  let finding;

  if (record) {
    baseScore = record.score;
    finding = `Domain ${domain} is flagged: ${record.description}`;
  } else {
    baseScore = CONFIG.RELIABILITY_SCORES.UNKNOWN_DOMAIN;
    finding = `Domain ${domain} has no known reliability issues in the registry.`;
  }

  const combinedScore = baseScore * 0.7 + domainAnalysis.score * 0.3;

  if (domainAnalysis.issues.length) {
    finding += ` Domain analysis: ${domainAnalysis.issues.join(', ')}.`;
  }

  return {
    signal: 'Source Reliability',
    finding,
    score: Number(combinedScore.toFixed(2)),
    domainAnalysis: domainAnalysis.issues
  };
}

/**
 * Assess the sentiment of the text as a proxy for sensational language usage.
 * @param {string} text
 * @returns {Promise<{signal: string, finding: string, score: number}>}
 */
async function getEnhancedLanguageAnalysis(text) {
  const sanitized = sanitizeContent(text);
  const sentimentResult = sentimentAnalyzer.analyze(sanitized || '');
  const features = extractTextFeatures(sanitized);

  const sentimentScore = 1 - Math.min(1, Math.abs(sentimentResult.comparative || 0));
  const sensationalScore = Math.max(0, 1 - features.sensationalRatio * 10);
  const punctuationScore = Math.max(0.1, 1 - features.punctuationIntensity * 20);
  const capsScore = Math.max(0.1, 1 - features.allCapsRatio * 50);

  const scoreComponents = [
    { type: 'sentiment', score: sentimentScore, weight: 0.4 },
    { type: 'sensational', score: sensationalScore, weight: 0.3 },
    { type: 'punctuation', score: punctuationScore, weight: 0.2 },
    { type: 'caps', score: capsScore, weight: 0.1 }
  ];

  const totalScore = scoreComponents.reduce(
    (sum, component) => sum + component.score * component.weight,
    0
  );

  const findings = [];
  if (features.sensationalCount > 2) {
    findings.push(`High use of sensational language (${features.sensationalCount} instances)`);
  }
  if (features.punctuationIntensity > 0.05) {
    findings.push('Excessive use of dramatic punctuation');
  }
  if (features.allCapsRatio > 0.02) {
    findings.push('Multiple ALL-CAPS phrases detected');
  }

  return {
    signal: 'Enhanced Language Analysis',
    finding: findings.length
      ? findings.join('; ')
      : 'Language shows balanced, factual reporting style.',
    score: Number(totalScore.toFixed(2)),
    details: {
      wordCount: features.wordCount,
      sentiment: sentimentResult.comparative,
      features
    }
  };
}

/**
 * Simulate querying external news APIs for corroborating evidence.
 * @param {string} text
 * @returns {Promise<{signal: {signal: string, finding: string, score: number}, evidence: Array<object>}>}
 */
async function getEnhancedExternalEvidence(text) {
  await new Promise((resolve) => setTimeout(resolve, 250));

  const baseEvidence = [
    {
      source: 'GlobalFactCheck',
      summary: 'Partial alignment with previously verified statements.',
      url: 'https://factcheck.example/global'
    },
    {
      source: 'NewsWire Aggregate',
      summary: 'Independent reports provide limited supporting detail.',
      url: 'https://newswire.example/report'
    },
    {
      source: 'LocalDesk Monitor',
      summary: 'No contradicting coverage detected in local outlets.',
      url: 'https://localdesk.example/coverage'
    }
  ];

  const evidenceWithSimilarity = baseEvidence.map((item) => ({
    ...item,
    similarity: Number(
      calculateContentSimilarity(text, item.summary || '').toFixed(2)
    )
  }));

  const avgSimilarity = evidenceWithSimilarity.reduce((sum, item) => sum + item.similarity, 0) /
    (evidenceWithSimilarity.length || 1);

  const evidenceScore = 0.5 + avgSimilarity * 0.5;

  const signal = {
    signal: 'External Evidence',
    finding: `Found ${evidenceWithSimilarity.length} evidence sources with average similarity ${(
      avgSimilarity * 100
    ).toFixed(1)}%.`,
    score: Number(Math.min(1, evidenceScore).toFixed(2))
  };

  return { signal, evidence: evidenceWithSimilarity };
}

/**
 * Search online news sources for corroborating or contradicting coverage.
 * @param {string} text
 * @returns {Promise<{signal: {signal: string, finding: string, score: number}, articles: Array<object>}>}
 */
async function getInternetSearchEvidence(text) {
  const apiKey = process.env.NEWS_API_KEY;

  if (!apiKey) {
    return {
      signal: {
        signal: 'Internet Search',
        finding: 'News API key missing; unable to perform live search.',
        score: 0.5
      },
      articles: []
    };
  }

  const normalizedText = (text || '').replace(/\s+/g, ' ').trim();
  const keywords = normalizedText
    .split(' ')
    .filter((word) => word.length >= CONFIG.NEWS_SEARCH.MIN_KEYWORD_LENGTH)
    .slice(0, 8)
    .join(' ');

  if (!keywords) {
    return {
      signal: {
        signal: 'Internet Search',
        finding: 'Insufficient keywords extracted for internet search.',
        score: 0.5
      },
      articles: []
    };
  }

  try {
    const response = await axios.get('https://newsapi.org/v2/everything', {
      params: {
        q: keywords,
        apiKey,
        language: CONFIG.NEWS_SEARCH.LANGUAGE,
        sortBy: 'relevancy',
        pageSize: CONFIG.NEWS_SEARCH.MAX_ARTICLES
      },
      timeout: CONFIG.NEWS_SEARCH.TIMEOUT_MS
    });

    const articles = (response.data?.articles || []).map((article) => {
      const description = article.description || '';
      const title = article.title || '';
      const textBlob = `${title} ${description}`.toLowerCase();
      const contradictionHits = CONFIG.NEWS_SEARCH.CONTRADICTION_TERMS.filter((term) =>
        textBlob.includes(term)
      ).length;

      return {
        title,
        source: article.source?.name,
        url: article.url,
        publishedAt: article.publishedAt,
        description,
        contradictionHits
      };
    });

    if (!articles.length) {
      return {
        signal: {
          signal: 'Internet Search',
          finding: 'No relevant coverage found in recent news sources.',
          score: 0.45
        },
        articles: []
      };
    }

    const diversityScore = new Set(articles.map((article) => article.source)).size;
    const contradictionScore = articles.reduce((sum, article) => sum + article.contradictionHits, 0);

    let score = Math.min(0.5 + diversityScore * 0.08, 0.9);

    if (contradictionScore > 0) {
      score = Math.max(0.2, score - contradictionScore * 0.1);
    }

    return {
      signal: {
        signal: 'Internet Search',
        finding: `Found ${articles.length} related article(s) across ${diversityScore} outlet(s). ${
          contradictionScore > 0
            ? `${contradictionScore} contradiction indicator(s) detected in coverage.`
            : 'No explicit contradictions detected.'
        }`,
        score: Number(score.toFixed(2))
      },
      articles
    };
  } catch (error) {
    console.error('[internet-search:error]', error.message);
    return {
      signal: {
        signal: 'Internet Search',
        finding: 'Internet search failed; using neutral score.',
        score: 0.5
      },
      articles: []
    };
  }
}

/**
 * Check curated knowledge base for strongly verified claims.
 * @param {string} text
 * @returns {Promise<{signal: string, finding: string, score: number}>}
 */
async function getKnowledgeBaseSignal(text) {
  const normalized = (text || '').toLowerCase();

  for (const entry of CONFIG.KNOWLEDGE_BASE) {
    const matches = entry.patterns.every((pattern) => normalized.includes(pattern));
    if (matches) {
      return {
        signal: 'Knowledge Base',
        finding: entry.finding,
        score: entry.score
      };
    }
  }

  return {
    signal: 'Knowledge Base',
    finding: 'No direct matches found in curated knowledge base; neutral stance applied.',
    score: 0.6
  };
}

/**
 * Inspect text for suspicious phrases that often appear in unreliable content.
 * @param {string} text
 * @returns {Promise<{signal: string, finding: string, score: number}>}
 */
async function getEnhancedKeywordAnalysis(text) {
  const lowerCaseText = (text || '').toLowerCase();

  const phraseCategories = {
    vagueness: ['sources say', 'reportedly', 'allegedly', 'rumors suggest', 'many people are saying'],
    sensationalism: ['bombshell', 'cover-up', 'explosive', 'shocking', 'unbelievable'],
    conspiracy: ["what they don't want you to know", "mainstream media won't tell you", 'the truth about'],
    urgency: ['breaking', 'urgent', 'alert', 'must read', 'act now']
  };

  const findings = {};
  let totalWeight = 0;
  let weightedScore = 0;

  Object.entries(phraseCategories).forEach(([category, phrases]) => {
    const categoryCount = phrases.reduce((count, phrase) => {
      return count + (lowerCaseText.includes(phrase) ? 1 : 0);
    }, 0);

    if (categoryCount > 0) {
      findings[category] = categoryCount;

      const weights = {
        vagueness: 0.3,
        sensationalism: 0.4,
        conspiracy: 0.5,
        urgency: 0.2
      };

      const categoryScore = Math.max(0, 1 - categoryCount * 0.3);
      weightedScore += categoryScore * weights[category];
      totalWeight += weights[category];
    }
  });

  const finalScore = totalWeight > 0 ? weightedScore / totalWeight : 1.0;

  const finding = Object.keys(findings).length
    ? `Found suspicious language patterns:${Object.entries(findings)
        .map(([type, count]) => ` ${type} (${count})`)
        .join(', ')}`
    : 'No significant suspicious language patterns detected.';

  return {
    signal: 'Enhanced Keyword Analysis',
    finding,
    score: Number(finalScore.toFixed(2)),
    patternDetails: findings
  };
}

/**
 * Extract textual content from the request body inputs.
 * @param {{text?: string, url?: string, imageUrl?: string}} body
 * @returns {Promise<{text: string, source: string}>}
 */
async function ingestContent(body) {
  const { text, url, imageUrl } = body;

  if (text && text.trim()) {
    return { text: text.trim(), source: 'text' };
  }

  if (url) {
    const response = await axios.get(url);
    const $ = cheerio.load(response.data);
    const extractedText = $('h1, h2, p, li')
      .map((_, el) => $(el).text())
      .get()
      .join('\n')
      .trim();

    if (!extractedText) {
      throw new Error('Unable to extract textual content from the provided URL.');
    }

    return { text: extractedText, source: 'url' };
  }

  if (imageUrl) {
    const result = await Tesseract.recognize(imageUrl, CONFIG.OCR.LANGUAGE);
    const extractedText = (result?.data?.text || '').trim();

    if (!extractedText) {
      throw new Error('OCR returned no readable text from the provided image.');
    }

    return { text: extractedText, source: 'image' };
  }

  throw new Error('Request body must contain `text`, `url`, or `imageUrl`.');
}

/**
 * POST /analyze endpoint handler.
 */
app.post('/analyze', async (req, res, next) => {
  try {
    const { text, url, imageUrl } = req.body || {};

    if (!text && !url && !imageUrl) {
      return res.status(400).json({
        error: 'Invalid payload. Provide one of `text`, `url`, or `imageUrl`.'
      });
    }

    const { text: contentText, source: contentSource } = await ingestContent(req.body);

    if (!contentText || !contentText.trim()) {
      return res.status(422).json({
        error: 'No analyzable text was found in the submitted content.'
      });
    }

    const [
      sourceSignal,
      languageSignal,
      evidenceResult,
      keywordSignal,
      internetResult,
      knowledgeSignal
    ] = await Promise.all([
      getEnhancedSourceReliability(url),
      getEnhancedLanguageAnalysis(contentText),
      getEnhancedExternalEvidence(contentText),
      getEnhancedKeywordAnalysis(contentText),
      getInternetSearchEvidence(contentText),
      getKnowledgeBaseSignal(contentText)
    ]);

    const evidenceSignal = evidenceResult.signal;
    const evidence = evidenceResult.evidence || [];
    const internetSignal = internetResult.signal;
    const internetArticles = internetResult.articles || [];

    const combinedEvidence = [...evidence, ...internetArticles];

    const aggregateScore = Number(
      (
        sourceSignal.score * CONFIG.WEIGHTS.SOURCE +
        languageSignal.score * CONFIG.WEIGHTS.LANGUAGE +
        evidenceSignal.score * CONFIG.WEIGHTS.EVIDENCE +
        keywordSignal.score * CONFIG.WEIGHTS.KEYWORD +
        internetSignal.score * CONFIG.WEIGHTS.INTERNET +
        knowledgeSignal.score * CONFIG.WEIGHTS.KNOWLEDGE
      ).toFixed(2)
    );

    const rawContent = sanitizeContent(contentText);
    const contentQuality = assessContentQuality(rawContent);
    let finalScore = Number((aggregateScore * (0.8 + 0.2 * contentQuality)).toFixed(2));

    let verdict;
    if (finalScore >= CONFIG.THRESHOLDS.LIKELY_REAL) {
      verdict = 'Likely Real';
    } else if (finalScore >= CONFIG.THRESHOLDS.NEEDS_REVIEW) {
      verdict = 'Needs Review';
    } else {
      verdict = 'Likely Fake';
    }

    let overrideApplied = null;

    if (verdict !== 'Likely Real') {
      const highWeightSignals = [
        { label: 'Source Reliability', score: sourceSignal.score, weight: CONFIG.WEIGHTS.SOURCE },
        { label: 'Enhanced Language Analysis', score: languageSignal.score, weight: CONFIG.WEIGHTS.LANGUAGE },
        { label: 'External Evidence', score: evidenceSignal.score, weight: CONFIG.WEIGHTS.EVIDENCE }
      ];

      const positiveOverride = highWeightSignals
        .filter((signal) => signal.weight >= CONFIG.OVERRIDE.MIN_WEIGHT)
        .find((signal) => signal.score >= CONFIG.OVERRIDE.TRUE_THRESHOLD);

      if (positiveOverride) {
        verdict = 'Likely Real';
        finalScore = Number(Math.max(finalScore, positiveOverride.score).toFixed(2));
        overrideApplied = `Positive override by ${positiveOverride.label}`;
      }
    }

    return res.json({
      verdict,
      confidenceScore: finalScore,
      keySignals: [
        sourceSignal,
        languageSignal,
        evidenceSignal,
        keywordSignal,
        internetSignal,
        knowledgeSignal
      ],
      evidence: combinedEvidence,
      metadata: {
        ingestedFrom: contentSource,
        confidence: finalScore >= 0.8 || finalScore <= 0.35 ? 'high' : finalScore <= 0.6 ? 'medium' : 'low',
        contentQuality,
        aggregateScore,
        overrideApplied
      }
    });
  } catch (error) {
    return next(error);
  }
});

// Generic error handler to ensure consistent JSON responses.
app.use((err, req, res, _next) => {
  console.error('[analyze:error]', err);
  const status = err.status || 500;
  return res.status(status).json({
    error: 'Internal Server Error',
    message: err.message || 'Unexpected failure occurred.'
  });
});

app.listen(CONFIG.SERVER.PORT, () => {
  console.log(`Fake news detection service listening on port ${CONFIG.SERVER.PORT}`);
});

