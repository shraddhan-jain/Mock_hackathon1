const config = require('../config');
const { TRUSTED_SOURCES, QUESTIONABLE_SOURCES } = require('../utils/constants');
const { normalizeDomain, getRegisteredDomain, clamp } = require('../utils/helpers');
const { detectRedFlags, analyzeImageContent } = require('./imageService');
const { verifyRedFlags, getNewsCorroboration } = require('./newsService');
const { getEnhancedFactChecks } = require('./factCheckService');
const { getRedditAnalysis } = require('./redditService');
const { fetchArticleFromUrl } = require('./articleService');

function analyzeLanguageTone(text = '') {
  if (!text) {
    return { score: 0.5, findings: ['Insufficient text for language analysis'], categories: [], redFlags: [] };
  }

  const englishTokens = text.match(/\b[a-zA-Z]{2,}\b/g) || [];
  const totalTokens = text.split(/\s+/).filter(Boolean).length || 1;
  const englishRatio = englishTokens.length / totalTokens;

  if (englishRatio < 0.6) {
    return {
      score: 0.5,
      findings: ['Non-English content detected - analysis limited'],
      categories: [],
      redFlags: []
    };
  }

  const lower = text.toLowerCase();
  let sensationalScore = 0;
  let conspiracyScore = 0;
  let loadedScore = 0;

  if (/breaking news|shocking|unbelievable|you won'?t believe|jaw[-\s]?dropping/.test(lower)) {
    sensationalScore += 0.2;
  }

  if (/deep state|cover[-\s]?up|wake up|they don't want you to know|agenda|hoax/.test(lower)) {
    conspiracyScore += 0.25;
    sensationalScore += 0.1;
  }

  if (/\b(100%|totally|absolutely|guaranteed)\b/.test(lower)) {
    loadedScore += 0.1;
  }

  const redFlagMatches = detectRedFlags(text);
  const redFlagAdjustment = redFlagMatches.length ? Math.min(redFlagMatches.length * 0.02, 0.15) : 0;

  const penalty = sensationalScore + conspiracyScore + loadedScore + redFlagAdjustment;
  const score = clamp(0.7 - penalty, 0.15, 0.85);

  const findings = [];
  const categories = [];

  if (sensationalScore > 0) {
    findings.push('Sensational or exaggerated tone detected');
    categories.push('sensationalism');
  }
  if (conspiracyScore > 0) {
    findings.push('Conspiracy language detected');
    categories.push('conspiracy');
  }
  if (loadedScore > 0) {
    findings.push('Loaded/absolute language present');
    categories.push('loaded_language');
  }
  if (!findings.length) {
    findings.push('Language tone appears neutral');
    categories.push('neutral');
  }

  if (redFlagMatches.length) {
    findings.push(`${redFlagMatches.length} textual red flag(s)`);
  }

  return {
    score: Number(score.toFixed(2)),
    findings,
    categories,
    redFlags: redFlagMatches
  };
}

function evaluateSourceReliability(articles = []) {
  if (!articles.length) {
    return {
      score: 0.5,
      findings: ['No articles fetched for source evaluation'],
      breakdown: []
    };
  }

  const breakdown = [];
  let aggregateScore = 0;

  articles.forEach((article) => {
    const domain = getRegisteredDomain(normalizeDomain(article.domain || article.urlDomain || ''));
    let score = 0.5;
    let label = 'unknown';

    if (TRUSTED_SOURCES.has(domain)) {
      score = 0.8;
      label = 'credible';
    } else if (QUESTIONABLE_SOURCES.has(domain)) {
      score = 0.25;
      label = 'questionable';
    } else if (domain) {
      if (/\.gov|\.edu/.test(domain)) {
        score = 0.75;
        label = 'official';
      } else if (/\.blog|\.site|\.buzz|\.info/.test(domain)) {
        score = 0.35;
        label = 'blog_or_low_trust';
      } else if (/-|\d{2,}/.test(domain)) {
        score = 0.4;
        label = 'potential_spam';
      }
    }

    aggregateScore += score;
    breakdown.push({
      domain,
      score: Number(score.toFixed(2)),
      label
    });
  });

  const averageScore = aggregateScore / breakdown.length;

  const findings = [];
  const credibleCount = breakdown.filter((entry) => entry.label === 'credible' || entry.label === 'official').length;
  const questionableCount = breakdown.filter((entry) => entry.label === 'questionable' || entry.label === 'blog_or_low_trust').length;

  if (credibleCount) {
    findings.push(`${credibleCount} article(s) from reputable outlets`);
  }
  if (questionableCount) {
    findings.push(`${questionableCount} article(s) from questionable outlets`);
  }
  if (!findings.length) {
    findings.push('Mixed or unknown source reliability');
  }

  return {
    score: Number(clamp(averageScore, 0.2, 0.9).toFixed(2)),
    findings,
    breakdown
  };
}

function mapScoreToVerdict(score, thresholds) {
  if (score >= thresholds.high) {
    return 'Real';
  }
  if (score <= thresholds.low) {
    return 'Fake';
  }
  return 'Uncertain';
}

function buildThresholds(inputMeta = {}) {
  let high = config.verdictThresholds.high;
  let low = config.verdictThresholds.low;

  // TEXT-ONLY: More lenient thresholds (harder to get high scores without URL context)
  if (!inputMeta.urlCount) {
    high = 0.60;
    low = 0.45;
  }

  return {
    high,
    low,
    medium: (high + low) / 2
  };
}

function aggregateCrossReferences(signals) {
  const allRefs = [
    ...(signals.newsEvidence?.crossReferences || []),
    ...(signals.factChecks?.crossReferences || []),
    ...(signals.redditAnalysis?.crossReferences || [])
  ];

  if (allRefs.length === 0) {
    return [
      {
        type: 'limited-verification',
        confidence: 'low',
        description: 'Limited cross-source verification available'
      }
    ];
  }

  return allRefs;
}

// Stats tracking for landing page graphs
let stats = {
  total: 0,
  fake: 0, real: 0, uncertain: 0,
  byDomain: {
    politics: {fake:0, real:0, uncertain:0},
    disasters: {fake:0, real:0, uncertain:0},
    government: {fake:0, real:0, uncertain:0},
    other: {fake:0, real:0, uncertain:0}
  }
};

function classifyDomain(text) {
  if (!text) return 'other';
  const lower = text.toLowerCase();
  if (/politics| election| government| trump| biden| congress| senate| vote/.test(lower)) return 'politics';
  if (/disaster| earthquake| flood| hurricane| wildfire| tsunami| crisis/.test(lower)) return 'disasters';
  if (/government| policy| law| regulation| bill| administration| federal/.test(lower)) return 'government';
  return 'other';
}

function updateStats(verdict, text) {
  stats.total++;
  const lowerVerdict = verdict.toLowerCase();
  stats[lowerVerdict]++;
  const domain = classifyDomain(text);
  stats.byDomain[domain][lowerVerdict]++;
}

function getStats() {
    return stats;
}

function calculateAdaptiveWeights(newsEvidence, factChecks, redditAnalysis, sourceReliability, inputMeta) {
  let weights = {
    source: 0.1,
    news: 0.25,
    factChecks: 0.3,
    reddit: 0.2,
    language: 0.15
  };

  // SCENARIO 1: Strong Reddit + Weak FactCheck → Recent breaking news
  if (redditAnalysis.score >= 0.75 && factChecks.score <= 0.6 && redditAnalysis.posts.length >= 3) {
    weights.reddit = 0.40;      // +0.20
    weights.factChecks = 0.10;  // -0.20
  }

  // SCENARIO 2: No URL provided → Reduce source, boost language
  if (!inputMeta.urlCount) {
    weights.source = 0.05;      // -0.05
    weights.language = 0.20;    // +0.05
  }

  // SCENARIO 3: High news relevance → Boost news
  const avgRelevance = newsEvidence.articles.length > 0
    ? newsEvidence.articles.reduce((s, a) => s + a.relevance, 0) / newsEvidence.articles.length
    : 0;
  if (avgRelevance > 0.4) {
    weights.news = 0.35;        // +0.10
    weights.factChecks = 0.20;  // -0.10
  }

  // SCENARIO 4: Low Reddit external links → Reduce Reddit weight
  const validRedditLinks = redditAnalysis.posts?.filter(p => {
    if (!p.externalUrl) return false;
    try {
      const host = new URL(p.externalUrl).hostname || '';
      return !/(^|\.)reddit\.com$/i.test(host);
    } catch {
      return false;
    }
  }).length || 0;

  if (validRedditLinks === 0 && redditAnalysis.posts.length > 0) {
    weights.reddit = 0.10;      // -0.10
    weights.news += 0.05;       // Redistribute
    weights.factChecks += 0.05;
  }

  return weights;
}

async function performComprehensiveAnalysis({ text, image, urls }) {
  const inputMeta = {
    urlCount: urls?.filter(u => u && !u.error).length || 0
  };

  const thresholds = buildThresholds(inputMeta);

  const redFlags = detectRedFlags(text);

  // Parallelize independent API calls for better performance
  const [redFlagVerification, newsEvidence, factChecks, redditAnalysis] = await Promise.all([
    verifyRedFlags(redFlags),
    getNewsCorroboration(text, redFlags),
    getEnhancedFactChecks(text),
    getRedditAnalysis(text, redFlags)
  ]);

  // These are synchronous operations
  const languageAnalysis = analyzeLanguageTone(text);
  const sourceReliability = evaluateSourceReliability(urls || []); // urls are fetched articles

  // Calculate adaptive weights based on signal quality
  const weights = calculateAdaptiveWeights(
    newsEvidence,
    factChecks,
    redditAnalysis,
    sourceReliability,
    inputMeta
  );

  // Red flag adjustment
  let redFlagAdjustment = 0;
  if (redFlagVerification.verified.length > redFlagVerification.unverified.length) {
    redFlagAdjustment = 0.05;
  } else if (redFlagVerification.unverified.length > 0) {
    redFlagAdjustment = -0.08;
  }

  const articleScore = clamp(
    sourceReliability.score * weights.source +
    newsEvidence.score * weights.news +
    factChecks.score * weights.factChecks +
    redditAnalysis.score * weights.reddit +
    languageAnalysis.score * weights.language +
    redFlagAdjustment
  );

  const imageResult = image?.url
    ? await analyzeImageContent(image.url, image.referenceText || text)
    : null;

  const articleVerdict = mapScoreToVerdict(articleScore, thresholds);
  const imageVerdict = imageResult ? mapScoreToVerdict(imageResult.score, thresholds) : null;

  const crossReferences = aggregateCrossReferences({
    newsEvidence,
    factChecks,
    redditAnalysis
  });

  // Update stats here
  updateStats(articleVerdict, text);

  return {
    article: {
      verdict: articleVerdict,
      confidenceScore: Number(articleScore.toFixed(2)),
      thresholds,
      redFlagAnalysis: {
        totalFlags: redFlags.length,
        verifiedFlags: redFlagVerification.verified.length,
        unverifiedFlags: redFlagVerification.unverified.length,
        details: redFlagVerification
      },
      signals: {
        sourceReliability: {
          score: sourceReliability.score,
          weight: weights.source,
          findings: sourceReliability.findings,
          breakdown: sourceReliability.breakdown
        },
        newsEvidence: {
          score: newsEvidence.score,
          weight: weights.news,
          findings: newsEvidence.findings,
          crossReferences: newsEvidence.crossReferences,
          articleCount: newsEvidence.articles.length
        },
        factChecks: {
          score: factChecks.score,
          weight: weights.factChecks,
          findings: factChecks.findings,
          crossReferences: factChecks.crossReferences,
          claimCount: factChecks.claims.length
        },
        redditAnalysis: {
          score: redditAnalysis.score,
          weight: weights.reddit,
          findings: redditAnalysis.findings,
          crossReferences: redditAnalysis.crossReferences,
          postCount: redditAnalysis.posts.length
        },
        languageAnalysis: {
          score: languageAnalysis.score,
          weight: weights.language,
          findings: languageAnalysis.findings,
          categories: languageAnalysis.categories,
          redFlags: languageAnalysis.redFlags
        }
      },
      crossReferences
    },
    image: imageResult
      ? {
          verdict: imageVerdict,
          confidenceScore: Number(imageResult.score.toFixed(2)),
          findings: imageResult.findings,
          extractedText: imageResult.text,
          ocrConfidence: imageResult.confidence || 0,
          redFlags: imageResult.redFlags || []
        }
      : null,
    evidence: {
      newsArticles: newsEvidence.articles,
      factChecks: factChecks.claims,
      redditPosts: redditAnalysis.posts,
      sourceBreakdown: sourceReliability.breakdown
    }
  };
}

async function ingestRequest(body) {
  const { text, urls: urlsInput, url, imageUrl } = body;
  const urls = [];

  if (Array.isArray(urlsInput)) {
    urls.push(...urlsInput.filter(Boolean));
  }
  if (url) {
    urls.push(url);
  }

  const uniqueUrls = [...new Set(urls)].slice(0, 5);

  // Validate URLs before fetching
  const validUrls = uniqueUrls.filter(urlStr => {
    try {
      const urlObj = new URL(urlStr);
      return ['http:', 'https:'].includes(urlObj.protocol);
    } catch {
      console.warn(`[URL Validation] Invalid URL skipped: ${urlStr}`);
      return false;
    }
  });

  const urlArticles = await Promise.all(validUrls.map((item) => fetchArticleFromUrl(item)));
  const validArticles = urlArticles.filter((article) => article.text && !article.error);

  // Limit each source and total length
  const textParts = [
    text ? text.slice(0, 15000) : '',
    ...validArticles.map((article) => article.text)
  ].filter(Boolean);

  let combinedArticleText = textParts.join('\n\n');

  // Final safety limit
  if (combinedArticleText.length > 50000) {
    combinedArticleText = combinedArticleText.slice(0, 50000);
  }

  return {
    text: combinedArticleText,
    urls: urlArticles, // For source reliability
    image: imageUrl
      ? {
          url: imageUrl,
          referenceText: combinedArticleText
        }
      : null,
    raw: {
      originalTextProvided: Boolean(text),
      urlCount: validUrls.length,
      successfulUrls: validArticles.length,
      imageProvided: Boolean(imageUrl)
    }
  };
}

module.exports = {
    performComprehensiveAnalysis,
    ingestRequest,
    getStats
};
