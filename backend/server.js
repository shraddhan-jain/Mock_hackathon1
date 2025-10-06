const express = require('express');
const axios = require('axios');
const cheerio = require('cheerio');
const Tesseract = require('tesseract.js');
const rateLimit = require('express-rate-limit');
const cors = require('cors');
const helmet = require('helmet');
require('dotenv').config();

const app = express();

// Middleware
app.use(helmet());
app.use(cors({
  origin: process.env.CORS_ORIGIN || '*',
  credentials: true
}));
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: 'Too many requests from this IP, please try again later.'
});
app.use('/analyze', limiter);

// Cache implementation
const cache = new Map();
const CACHE_TTL = 60 * 60 * 1000; // 1 hour

function getFromCache(key) {
  const cached = cache.get(key);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return cached.data;
  }
  cache.delete(key);
  return null;
}

function setCache(key, data) {
  cache.set(key, { data, timestamp: Date.now() });
}

function validateApiKeys() {
  const status = {
    newsApi: !!process.env.NEWS_API_KEY,
    factCheck: !!process.env.GOOGLE_FACT_CHECK_KEY,
    reddit: !!(process.env.REDDIT_CLIENT_ID && process.env.REDDIT_CLIENT_SECRET)
  };

  return status;
}

const apiStatus = validateApiKeys();

const STOP_WORDS = new Set([
  'the', 'and', 'that', 'have', 'with', 'this', 'from', 'there', 'which',
  'would', 'could', 'should', 'about', 'after', 'before', 'because', 'their',
  'where', 'while', 'being', 'people', 'every', 'these', 'those', 'such',
  'when', 'what', 'some', 'them', 'than', 'other', 'into', 'through', 'during',
  'will', 'just', 'been', 'like', 'more', 'very', 'also', 'said', 'were'
]);

const RED_FLAG_PATTERNS = [];

const TRUSTED_SOURCES = new Set([
  'apnews.com',
  'bbc.com',
  'bbc.co.uk',
  'reuters.com',
  'theguardian.com',
  'nytimes.com',
  'washingtonpost.com',
  'npr.org',
  'associatedpress.com',
  'wsj.com',
  'economist.com',
  'aljazeera.com',
  'ft.com',
  'time.com',
  'forbes.com'
]);

const QUESTIONABLE_SOURCES = new Set([
  'infowars.com',
  'breitbart.com',
  'thegatewaypundit.com',
  'beforeitsnews.com',
  'naturalnews.com',
  'sputniknews.com',
  'rt.com',
  'newsmax.com',
  'oan.com',
  'zerohedge.com'
]);

// Semantic model integration
let semanticModel = null;
let semanticModelErrorMessage = null;

async function initSemanticModel() {
  if (process.env.DISABLE_SEMANTIC_MODEL === 'true') {
    semanticModelErrorMessage = 'Disabled by configuration';
    return null;
  }

  if (!semanticModel) {
    try {
      const { pipeline, env } = await import('@xenova/transformers');
      
      // Configure to use local model cache
      env.allowLocalModels = true;
      env.allowRemoteModels = true;
      
      semanticModel = await pipeline(
        'feature-extraction',
        'Xenova/all-MiniLM-L6-v2',
        { quantized: true }
      );
      semanticModelErrorMessage = null;
    } catch (error) {
      semanticModelErrorMessage = error.message;
      semanticModel = null;
    }
  }
  return semanticModel;
}

async function calculateContentSimilarity(textA = '', textB = '') {
  if (!textA.trim() || !textB.trim()) return 0;

  const model = await initSemanticModel();
  if (model) {
    try {
      const embA = await model(textA, { pooling: 'mean', normalize: true });
      const embB = await model(textB, { pooling: 'mean', normalize: true });

      const vecA = embA.data;
      const vecB = embB.data;
      const length = Math.min(vecA.length, vecB.length);

      let dotProduct = 0;
      for (let i = 0; i < length; i += 1) {
        dotProduct += vecA[i] * vecB[i];
      }

      // Normalize cosine similarity (-1..1) to 0..1 for downstream scoring
      return Number(((dotProduct + 1) / 2).toFixed(4));
    } catch (error) {
      console.warn('Semantic similarity failed, falling back to Jaccard:', error.message);
    }
  }

  // Fallback: Jaccard similarity
  const tokensA = (textA.toLowerCase().match(/\b\w{4,}\b/g) || []).filter((word) => !STOP_WORDS.has(word));
  const tokensB = (textB.toLowerCase().match(/\b\w{4,}\b/g) || []).filter((word) => !STOP_WORDS.has(word));
  if (!tokensA.length || !tokensB.length) return 0;

  const wordsA = tokensA.length ? new Set(tokensA) : new Set();
  const wordsB = tokensB.length ? new Set(tokensB) : new Set();
  const intersection = [...wordsA].filter((word) => wordsB.has(word)).length;
  const union = new Set([...wordsA, ...wordsB]).size;
  return union ? intersection / union : 0;
}

function normalizeDomain(domain = '') {
  return domain.replace(/^https?:\/\//, '').replace(/^www\./, '').toLowerCase();
}

function getRegisteredDomain(domain = '') {
  if (!domain) return '';
  const parts = domain.split('.');
  if (parts.length <= 2) return domain;
  const multiPartTLDs = ['co.uk', 'com.au', 'co.in', 'co.nz', 'com.br', 'co.za', 'com.mx'];
  const lastTwo = parts.slice(-2).join('.');
  if (multiPartTLDs.includes(lastTwo)) return parts.slice(-3).join('.');
  return parts.slice(-2).join('.');
}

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

function clamp(value, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value));
}

function extractKeywords(text, maxKeywords = 8) {
  if (!text) return [];
  const words = text.toLowerCase().match(/\b[a-zA-Z]{4,}\b/g) || [];
  const frequencies = words.reduce((acc, word) => {
    if (!STOP_WORDS.has(word)) {
      acc[word] = (acc[word] || 0) + 1;
    }
    return acc;
  }, {});
  return Object.entries(frequencies)
    .sort(([, aCount], [, bCount]) => bCount - aCount)
    .slice(0, maxKeywords)
    .map(([word]) => word);
}

function buildArticleContext(article = {}) {
  const segments = [article.description, article.content]
    .filter(Boolean)
    .map((segment) => segment.replace(/\s+/g, ' ').trim().slice(0, 15000));

  if (!segments.length) {
    return {
      snippet: article.description?.trim() || '',
      sentences: [],
      excerpt: article.description?.trim() || ''
    };
  }

  const combined = segments.join(' ').trim();
  const sentenceMatches = combined.match(/[^.!?]+[.!?]/g) || [];
  const sentences = sentenceMatches.slice(0, 3).map((sentence) => sentence.trim());
  const snippet = sentences.length ? sentences.join(' ') : combined;
  const excerpt = combined.slice(0, 400).trim();

  return {
    snippet,
    sentences,
    excerpt
  };
}

async function fetchArticleFromUrl(url) {
  try {
    const sanitizedUrl = encodeURI(decodeURI(url)).replace(/'/g, '%27');
    const urlObj = new URL(sanitizedUrl);
    if (!['http:', 'https:'].includes(urlObj.protocol)) {
      throw new Error('Invalid protocol');
    }

    const response = await axios.get(sanitizedUrl, {
      timeout: 10000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; FakeNewsDetector/1.0)'
      },
      maxRedirects: 5,
      maxContentLength: 10 * 1024 * 1024 // 10MB limit
    });

    const $ = cheerio.load(response.data);
    $('script, style, nav, footer, aside').remove();

    const title =
      $('h1').first().text().trim() ||
      $('title').first().text().trim() ||
      $('meta[property="og:title"]').attr('content');

    const paragraphs = $('article p, .article p, .content p, p')
      .map((_, el) => $(el).text().trim())
      .get()
      .filter((paragraph) => paragraph.length > 40)
      .slice(0, 15);

    const extractedText = [title, ...paragraphs].filter(Boolean).join('\n\n');

    
    const author =
    $('meta[name="author"]').attr('content') ||
    $('.author').first().text().trim() ||
    $('[rel="author"]').first().text().trim();

  const publishDate =
    $('meta[property="article:published_time"]').attr('content') ||
    $('time').first().attr('datetime') ||
    $('.date').first().text().trim();

  return {
    url,
    title: title || 'Untitled article',
    text: extractedText.slice(0, 15000), // Limit per article
    wordCount: extractedText.split(/\s+/).length,
    author: author || 'Unknown',
    publishDate: publishDate || 'Unknown',
    domain: urlObj.hostname
  };
} catch (error) {
  console.error(`[URL Fetch Error] ${url}:`, error.message);
  return {
    url,
    title: 'Fetch failed',
    text: '',
    error: error.message,
    domain: null
  };
}
}

function detectRedFlags(text) {
  // Simplified - return empty array to remove pattern-based detection
  return [];
}

async function verifyRedFlags(redFlags) {
if (!redFlags.length || !apiStatus.newsApi) {
  return { verified: [], unverified: redFlags };
}

const queryCache = new Map();

const results = await Promise.all(
  redFlags.map(async (flag) => {
    const searchQuery = flag.text.replace(/[^\w\s]/g, '').trim();
    if (!searchQuery) {
      return { status: 'unverified', flag };
    }

    if (!queryCache.has(searchQuery)) {
      try {
        const response = await axios.get('https://newsapi.org/v2/everything', {
          params: {
            q: searchQuery,
            apiKey: process.env.NEWS_API_KEY,
            language: 'en',
            sortBy: 'relevancy',
            pageSize: 3,
            from: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
          },
          timeout: 5000
        });
        queryCache.set(searchQuery, { articles: response.data?.articles || [], error: null });
      } catch (error) {
        queryCache.set(searchQuery, { articles: [], error });
      }
    }

    const cachedResult = queryCache.get(searchQuery);
    if (cachedResult.error) {
      return { status: 'unverified', flag };
    }

    const articles = cachedResult.articles;
    if (articles.length) {
      return {
        status: 'verified',
        entry: {
          ...flag,
          verificationStatus: 'found_coverage',
          sources: articles.map((article) => ({
            title: article.title,
            source: article.source?.name,
            url: article.url
          }))
        }
      };
    }

    return { status: 'unverified', flag };
  })
);

const verified = [];
const unverified = [];

results.forEach((result) => {
  if (result.status === 'verified' && result.entry) {
    verified.push(result.entry);
  } else if (result.flag) {
    unverified.push(result.flag);
  }
});

return { verified, unverified };
}

function analyzeCrossReferences(articles) {
if (!articles.length) {
  return [];
}

const references = [];
const domains = articles.map((article) => article.urlDomain).filter(Boolean);
const uniqueDomains = new Set(domains);

if (uniqueDomains.size >= 3 && articles.length >= 4) {
  references.push({
    type: 'multi-source-verification',
    confidence: 'high',
    description: `${uniqueDomains.size} independent sources report similar information`
  });
}

const highRelevance = articles.filter((article) => article.relevance > 0.35);
if (highRelevance.length >= 2) {
  references.push({
    type: 'content-similarity',
    confidence: 'medium',
    description: `${highRelevance.length} articles show strong content similarity`
  });
}

return references;
}

async function getNewsCorroboration(text = '', redFlags = []) {
if (!apiStatus.newsApi) {
  return {
    score: 0.5,
    findings: ['News API not configured'],
    articles: [],
    crossReferences: []
  };
}

try {
  const rawQuery = typeof text === 'string' ? text : '';
  const trimmedQuery = rawQuery.trim();

  if (!trimmedQuery) {
    return {
      score: 0.5,
      findings: ['No query text for news search'],
      articles: [],
      crossReferences: []
    };
  }

  // Generate comprehensive search queries
  const searchQueries = generateNewsSearchQueries(trimmedQuery);

  // Execute multiple search strategies in parallel
  const searchPromises = searchQueries.slice(0, 8).map(async (queryObj) => {
    const { query, type, timeRange } = queryObj;
    
    try {
      const params = {
        q: query,
        apiKey: process.env.NEWS_API_KEY,
        language: 'en',
        pageSize: type === 'primary' ? 8 : 4,  // More results for primary queries
        sortBy: type === 'recent' ? 'publishedAt' : 'relevancy'
      };
      
      // Set time range
      if (timeRange === 'week') {
        params.from = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      } else if (timeRange === 'month') {
        params.from = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      }
      
      const response = await axios.get('https://newsapi.org/v2/everything', {
        params,
        timeout: 6000
      });
      
      return {
        query,
        type,
        articles: response.data?.articles || [],
        error: null
      };
    } catch (error) {
      console.warn(`[News API] ${type} search failed: ${query}`, error.message);
      return {
        query,
        type,
        articles: [],
        error: error.message
      };
    }
  });

  const searchResults = await Promise.allSettled(searchPromises);
  
  // Combine and deduplicate articles from all searches
  const allArticles = [];
  const seenUrls = new Set();
  
  searchResults.forEach(result => {
    if (result.status === 'fulfilled') {
      const { articles } = result.value;
      articles.forEach(article => {
        if (article.url && !seenUrls.has(article.url) && article.title && article.description) {
          seenUrls.add(article.url);
          allArticles.push({
            ...article,
            searchType: result.value.type
          });
        }
      });
    }
  });

  if (!allArticles.length) {
    return {
      score: 0.35,
      findings: ['No corroborating news found - potential red flag'],
      articles: [],
      crossReferences: []
    };
  }

  // Enhanced semantic similarity analysis for all articles
  const articlesWithSimilarity = await Promise.all(
    allArticles.map(async (article) => {
      const similarity = await calculateContentSimilarity(
        text,
        `${article.title} ${article.description || ''}`
      );
      
      const context = buildArticleContext(article);
      
      return {
        title: article.title,
        source: article.source?.name,
        url: article.url,
        publishedAt: article.publishedAt,
        description: article.description,
        similarity: Number(similarity.toFixed(3)),
        relevance: Number(similarity.toFixed(3)), // Higher precision
        snippet: context.snippet,
        excerpt: context.excerpt,
        sentences: context.sentences,
        searchType: article.searchType,
        urlDomain: (() => {
          try {
            return article.url ? new URL(article.url).hostname : null;
          } catch (_error) {
            return null;
          }
        })()
      };
    })
  );

  // Filter articles by relevance threshold
  const relevantArticles = articlesWithSimilarity
    .filter(article => article.relevance > 0.12)  // Lower threshold for broader coverage
    .sort((a, b) => b.relevance - a.relevance);

  if (!relevantArticles.length) {
    return {
      score: 0.4,
      findings: ['Articles found but low relevance to claim'],
      articles: [],
      crossReferences: []
    };
  }

  // Advanced scoring with multiple factors
  const avgRelevance = relevantArticles.reduce((sum, article) => sum + article.relevance, 0) / relevantArticles.length;
  const uniqueSources = new Set(relevantArticles.map(article => article.source)).size;
  const highRelevanceCount = relevantArticles.filter(article => article.relevance > 0.25).length;
  const recentArticles = relevantArticles.filter(article => {
    const pubDate = new Date(article.publishedAt);
    const daysOld = (Date.now() - pubDate.getTime()) / (1000 * 60 * 60 * 24);
    return daysOld <= 7;
  }).length;

  // Multi-factor scoring
  let score = 0.45;
  score += avgRelevance * 0.4;        // Relevance weight
  score += Math.min(uniqueSources * 0.08, 0.25);  // Source diversity
  score += Math.min(highRelevanceCount * 0.06, 0.2); // High relevance articles
  score += Math.min(recentArticles * 0.04, 0.15);    // Recency bonus

  // Penalty for low coverage
  if (relevantArticles.length < 3) {
    score -= 0.1;
  }

  if (redFlags.length > 0) {
    score -= 0.05;  // Red flags still reduce confidence
  }

  // Cross-reference analysis
  const crossReferences = [];
  const sourceCounts = {};
  relevantArticles.forEach(article => {
    sourceCounts[article.source] = (sourceCounts[article.source] || 0) + 1;
  });

  if (uniqueSources >= 3) {
    crossReferences.push({
      type: 'multi-source-coverage',
      confidence: uniqueSources >= 5 ? 'high' : 'medium',
      description: `${uniqueSources} independent sources report on this topic`
    });
  }

  if (highRelevanceCount >= 2) {
    crossReferences.push({
      type: 'strong-relevance-match',
      confidence: avgRelevance > 0.3 ? 'high' : 'medium',
      description: `${highRelevanceCount} articles show strong content similarity (${(avgRelevance * 100).toFixed(1)}% average relevance)`
    });
  }

  if (recentArticles >= 2) {
    crossReferences.push({
      type: 'recent-coverage',
      confidence: 'medium',
      description: `${recentArticles} recent articles (within 7 days) confirm ongoing relevance`
    });
  }

  return {
    score: Number(clamp(score, 0.1, 0.95).toFixed(2)),
    findings: [
      `Found ${relevantArticles.length} relevant articles`,
      `${uniqueSources} unique sources`,
      `Average relevance: ${(avgRelevance * 100).toFixed(1)}%`,
      recentArticles > 0 ? `${recentArticles} recent articles` : 'No recent coverage'
    ],
    articles: relevantArticles.slice(0, 6),  // Return top 6 most relevant
    crossReferences
  };
} catch (error) {
  console.error('[News API Error]', error.message);
  return {
    score: 0.5,
    findings: ['News search failed'],
    articles: [],
    crossReferences: []
  };
}
}

function generateNewsSearchQueries(text) {
  const queries = [];
  const cleaned = text.replace(/[^À-ſa-zA-Z0-9\s]/g, '').trim();
  const words = cleaned.split(/\s+/).filter(word => word.length > 2);
  
  // Primary query (full text)
  queries.push({ query: cleaned, type: 'primary', timeRange: 'month' });
  
  // Recent search (last week)
  queries.push({ query: cleaned, type: 'recent', timeRange: 'week' });
  
  // Key phrases (2-4 word combinations)
  for (let i = 0; i < words.length - 1; i++) {
    for (let j = i + 2; j <= Math.min(i + 4, words.length); j++) {
      const phrase = words.slice(i, j).join(' ');
      if (phrase.length >= 6 && phrase.length <= 40) {
        queries.push({ query: phrase, type: 'phrase', timeRange: 'month' });
      }
    }
  }
  
  // Simplified query (remove common words)
  const simplified = cleaned
    .replace(/\b(the|and|or|but|in|on|at|to|for|of|with|by|is|are|was|were|be|been|being)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (simplified !== cleaned && simplified.length > 5) {
    queries.push({ query: simplified, type: 'simplified', timeRange: 'month' });
  }
  
  // Add quotes for exact matching on short phrases
  if (words.length <= 4 && cleaned.length <= 35) {
    queries.push({ query: `"${cleaned}"`, type: 'exact', timeRange: 'month' });
  }
  
  return queries.slice(0, 8);
}

async function getEnhancedFactChecks(text = '') {
if (!apiStatus.factCheck) {
  return {
    score: 0.5,
    findings: ['Google Fact Check API key missing'],
    claims: [],
    crossReferences: []
  };
}

try {
  const rawQuery = typeof text === 'string' ? text : '';
  const trimmedQuery = rawQuery.trim();

  if (!trimmedQuery) {
    return {
      score: 0.55,
      findings: ['No query text provided for fact check lookup'],
      claims: [],
      crossReferences: []
    };
  }

  // Generate multiple query variations for comprehensive fact-checking
  const queryVariations = generateFactCheckQueries(trimmedQuery);

  // Execute fact-check searches in parallel
  const factCheckPromises = queryVariations.slice(0, 5).map(async (query) => {
    try {
      const response = await axios.get('https://factchecktools.googleapis.com/v1alpha1/claims:search', {
        params: {
          query,
          key: process.env.GOOGLE_FACT_CHECK_KEY,
          languageCode: 'en',
          pageSize: 5,
          maxAgeDays: 180  // Extended to 6 months for more coverage
        },
        timeout: 8000
      });
      return { query, claims: response.data?.claims || [], error: null };
    } catch (error) {
      console.warn(`[Fact Check API] Query failed: ${query}`, error.message);
      return { query, claims: [], error: error.message };
    }
  });

  const factCheckResults = await Promise.allSettled(factCheckPromises);
  
  // Combine all claims from different queries
  const allClaims = factCheckResults
    .filter(result => result.status === 'fulfilled')
    .map(result => result.value.claims)
    .flat()
    .filter(claim => claim && claim.claimReview && claim.claimReview.length > 0);

  if (!allClaims.length) {
    return {
      score: 0.55,
      findings: ['No matching fact checks located'],
      claims: [],
      crossReferences: []
    };
  }

  // Enhanced claim processing with multiple verification methods
  const processedClaims = [];
  const claimRatings = { true: [], false: [], mixed: [], uncertain: [] };
  
  for (const claim of allClaims) {
    const reviews = claim.claimReview || [];
    
    for (const review of reviews) {
      const rating = (review.textualRating || '').toLowerCase().trim();
      const relevance = await calculateContentSimilarity(text, claim.text || '');
      
      if (relevance < 0.15) continue; // Stricter relevance threshold

      const processedClaim = {
        text: claim.text,
        rating: review.textualRating,
        publisher: review.publisher?.name,
        url: review.url,
        relevance: Number(relevance.toFixed(2)),
        publishDate: review.datePublished,
        claimDate: claim.claimDate,
        claimant: claim.claimant
      };
      
      processedClaims.push(processedClaim);
      
      // Categorize ratings for consensus analysis
      if (rating.includes('true') || rating.includes('accurate') || rating.includes('correct')) {
        claimRatings.true.push(processedClaim);
      } else if (rating.includes('false') || rating.includes('misleading') || rating.includes('wrong')) {
        claimRatings.false.push(processedClaim);
      } else if (rating.includes('mixed') || rating.includes('partially')) {
        claimRatings.mixed.push(processedClaim);
      } else {
        claimRatings.uncertain.push(processedClaim);
      }
    }
  }

  // Calculate consensus-based score
  const totalVerifiedClaims = claimRatings.true.length + claimRatings.false.length + claimRatings.mixed.length;
  let consensusScore = 0.5; // Neutral starting point
  
  if (totalVerifiedClaims > 0) {
    const trueRatio = claimRatings.true.length / totalVerifiedClaims;
    const falseRatio = claimRatings.false.length / totalVerifiedClaims;
    const mixedRatio = claimRatings.mixed.length / totalVerifiedClaims;
    
    // Weighted consensus: True claims boost score, False claims reduce it
    consensusScore = 0.5 + (trueRatio * 0.4) - (falseRatio * 0.4) + (mixedRatio * 0.1);
    
    // Recency bonus: More recent fact-checks are more reliable
    const recentClaims = processedClaims.filter(claim => {
      if (!claim.publishDate) return false;
      const claimDate = new Date(claim.publishDate);
      const daysOld = (Date.now() - claimDate.getTime()) / (1000 * 60 * 60 * 24);
      return daysOld <= 90; // Within 3 months
    }).length;
    
    const recencyBonus = recentClaims > 0 ? Math.min(recentClaims * 0.02, 0.1) : 0;
    consensusScore += recencyBonus;
  }

  // Generate findings based on consensus analysis
  const findings = [];
  if (claimRatings.true.length > claimRatings.false.length) {
    findings.push(`${claimRatings.true.length} fact-checkers confirm similar claims (consensus: TRUE)`);
  } else if (claimRatings.false.length > claimRatings.true.length) {
    findings.push(`${claimRatings.false.length} fact-checkers debunk similar claims (consensus: FALSE)`);
  } else if (totalVerifiedClaims > 0) {
    findings.push(`${totalVerifiedClaims} fact-checks found with mixed consensus`);
  } else {
    findings.push(`${claimRatings.uncertain.length} fact-checks found but inconclusive`);
  }

  const crossReferences = [];
  if (processedClaims.length >= 3) {
    const avgRelevance = processedClaims.reduce((sum, claim) => sum + claim.relevance, 0) / processedClaims.length;
    if (avgRelevance > 0.25) {
      crossReferences.push({
        type: 'fact-check-consensus',
        confidence: totalVerifiedClaims >= 5 ? 'high' : 'medium',
        description: `Consensus from ${totalVerifiedClaims} fact-check sources (${(avgRelevance * 100).toFixed(0)}% relevance)`
      });
    }
  }

  return {
    score: Number(clamp(consensusScore, 0.1, 0.9).toFixed(2)),
    findings: findings.length ? findings : ['Fact-check analysis completed'],
    claims: processedClaims.sort((a, b) => b.relevance - a.relevance).slice(0, 8),
    crossReferences,
    consensus: {
      true: claimRatings.true.length,
      false: claimRatings.false.length,
      mixed: claimRatings.mixed.length,
      uncertain: claimRatings.uncertain.length,
      total: totalVerifiedClaims
    }
  };
} catch (error) {
  console.error('[Fact Check Error]', error.message);
  return {
    score: 0.5,
    findings: ['Fact check lookup failed'],
    claims: [],
    crossReferences: []
  };
}
}

function generateFactCheckQueries(text) {
  const queries = [];
  const cleaned = text.replace(/[^À-ſa-zA-Z0-9\s]/g, '').trim();
  
  // Original query
  queries.push(cleaned);
  
  // Key phrases (2-4 word combinations)
  const words = cleaned.split(/\s+/).filter(word => word.length > 2);
  for (let i = 0; i < words.length - 1; i++) {
    for (let j = i + 2; j <= Math.min(i + 4, words.length); j++) {
      const phrase = words.slice(i, j).join(' ');
      if (phrase.length >= 8 && phrase.length <= 50) {
        queries.push(phrase);
      }
    }
  }
  
  // Remove common question words and focus on core claim
  const coreClaim = cleaned
    .replace(/\b(is|are|was|were|does|do|did|has|have|had|will|would|can|could|should)\b/gi, '')
    .replace(/\b(the|and|or|but|in|on|at|to|for|of|with|by|an|a)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  
  if (coreClaim !== cleaned && coreClaim.length > 5) {
    queries.push(coreClaim);
  }
  
  // Add exact quotes for short phrases
  if (words.length <= 4 && cleaned.length <= 40) {
    queries.push(`"${cleaned}"`);
  }
  
  return queries.slice(0, 5);
}

async function getRedditAnalysis(text = '', redFlags = []) {
if (!apiStatus.reddit) {
  return {
    score: 0.5,
    findings: ['Reddit API credentials missing'],
    posts: [],
    crossReferences: []
  };
}

try {
  const authResponse = await axios.post(
    'https://www.reddit.com/api/v1/access_token',
    'grant_type=client_credentials',
    {
      auth: {
        username: process.env.REDDIT_CLIENT_ID,
        password: process.env.REDDIT_CLIENT_SECRET
      },
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': 'FakeNewsDetector/1.0'
      },
      timeout: 5000
    }
  );

  const accessToken = authResponse.data?.access_token;
  if (!accessToken) {
    return {
      score: 0.5,
      findings: ['Unable to authenticate with Reddit'],
      posts: [],
      crossReferences: []
    };
  }

  const rawQuery = typeof text === 'string' ? text : '';
  const trimmedQuery = rawQuery.trim();

  if (!trimmedQuery) {
    return {
      score: 0.5,
      findings: ['No query text for Reddit discussions'],
      posts: [],
      crossReferences: []
    };
  }

  const searchQuery = rawQuery;

  const searchResponse = await axios.get('https://oauth.reddit.com/search', {
    params: {
      q: searchQuery,
      limit: 10,
      sort: 'relevance',
      t: 'week',
      type: 'link'
    },
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'User-Agent': 'FakeNewsDetector/1.0'
    },
    timeout: 8000
  });

  const posts = (searchResponse.data?.data?.children || [])
    .map((child) => {
      const data = child.data;
      const hoursOld = (Date.now() - data.created_utc * 1000) / (1000 * 60 * 60);
      const externalUrl = data.url_overridden_by_dest || data.url;
      return {
        title: data?.title,
        url: `https://reddit.com${data?.permalink}`,
        externalUrl: /^https?:\/\//i.test(externalUrl) ? externalUrl : null,
        subreddit: data?.subreddit,
        score: data?.score || 0,
        comments: data?.num_comments || 0,
        upvoteRatio: data?.upvote_ratio || 0,
        created: new Date(data.created_utc * 1000).toISOString(),
        hoursOld: Math.floor(hoursOld)
      };
    })
    .filter((post) => post.title);

  if (!posts.length) {
    return {
      score: 0.4,
      findings: ['No recent Reddit discussions found'],
      posts: [],
      crossReferences: []
    };
  }

  const postsToVerify = posts
    .filter((post) => {
      if (!post.externalUrl) return false;
      try {
        const host = new URL(post.externalUrl).hostname || '';
        return !/(^|\.)reddit\.com$/i.test(host);
      } catch {
        return false;
      }
    })
    .slice(0, 5);

  const articleComparisons = await Promise.all(postsToVerify.map(async (post) => {
    const article = await fetchArticleFromUrl(post.externalUrl);
    if (!article || !article.text) {
      return null;
    }

    const similarity = await calculateContentSimilarity(post.title || '', article.text);
    let rating = 'uncertain';
    let ratingScore = 0.5;

    if (similarity >= 0.45) {
      rating = 'supported';
      ratingScore = 0.8;
    } else if (similarity >= 0.25) {
      rating = 'partially_supported';
      ratingScore = 0.65;
    } else if (similarity < 0.15) {
      rating = 'not_supported';
      ratingScore = 0.35;
    }

    return {
      postTitle: post.title,
      redditUrl: post.url,
      articleUrl: post.externalUrl,
      articleTitle: article.title,
      similarity: Number(similarity.toFixed(2)),
      rating,
      ratingScore,
      articleSummary: article.text.slice(0, 500)
    };
  }));

  const validComparisons = articleComparisons.filter(Boolean);

  const recentPosts = posts.filter((post) => post.hoursOld < 48);
  const averageEngagement = posts.reduce((sum, post) => sum + (post.score || 0), 0) / posts.length;
  const averageComments = posts.reduce((sum, post) => sum + (post.comments || 0), 0) / posts.length;
  const newsSubreddits = new Set([
    // Major news aggregators
    'news', 'worldnews', 'todayilearned', 'nottheonion', 'thenews',
    // Topic-specific news
    'politics', 'science', 'technology', 'business', 'economy',
    'geopolitics', 'internationalnews', 'environment', 'space',
    'health', 'medicine', 'finance', 'crypto', 'stocks',
    // Regional news
    'india', 'china', 'europe', 'asia', 'middleeast', 'africa',
    'americas', 'canada', 'uknews', 'australia'
  ]);
  
  const highQualitySubs = posts.filter((post) =>
    newsSubreddits.has((post.subreddit || '').toLowerCase())
  ).length;

  let score = 0.45;
  if (recentPosts.length >= 2) {
    score += 0.15;
  }

  score += Math.min(averageEngagement / 800, 0.2);
  score += Math.min(averageComments / 40, 0.15);
  score += highQualitySubs * 0.05;

  if (validComparisons.length) {
    const claimBoost = validComparisons.reduce((sum, comp) => sum + comp.ratingScore, 0) / validComparisons.length;
    score += (claimBoost - 0.5) * 0.4;
  }

  if (redFlags.length > 0 && posts.length >= 3) {
    score += 0.05;
  }

  const crossReferences = [];
  if (posts.length >= 3) {
    crossReferences.push({
      type: 'social-discussion',
      confidence: recentPosts.length >= 2 ? 'medium' : 'low',
      description: `${posts.length} Reddit discussions (${recentPosts.length} in last 48h)`
    });
  }

  if (averageComments > 50) {
    crossReferences.push({
      type: 'active-discussion',
      confidence: 'medium',
      description: `High engagement: avg ${averageComments.toFixed(0)} comments`
    });
  }

  return {
    score: Number(clamp(score, 0.4, 0.85).toFixed(2)),
    findings: [
      `Found ${posts.length} discussions`,
      `${recentPosts.length} in last 48 hours`,
      `Avg: ${averageEngagement.toFixed(0)} upvotes, ${averageComments.toFixed(0)} comments`
    ],
    posts: posts.slice(0, 6),
    crossReferences,
    claimAssessments: validComparisons
  };
} catch (error) {
  console.error('[Reddit Error]', error.message);
  return {
    score: 0.5,
    findings: ['Reddit search failed'],
    posts: [],
    crossReferences: []
  };
}
}

async function analyzeImageContent(imageUrl, referenceText = '') {
if (!imageUrl) {
  return {
    score: 0.5,
    findings: ['No image provided'],
    text: '',
    confidence: 0,
    redFlags: []
  };
}

try {
  const result = await Tesseract.recognize(imageUrl, 'eng');
  const text = (result?.data?.text || '').trim();
  const ocrConfidence = Number(result?.data?.confidence ?? 0);

  if (!text) {
    return {
      score: 0.45,
      findings: ['OCR produced no readable text'],
      text: '',
      confidence: ocrConfidence,
      redFlags: []
    };
  }

  const similarity = await calculateContentSimilarity(referenceText, text);
  const score = clamp(0.4 + similarity * 0.5, 0.4, 0.9);
  const imageRedFlags = detectRedFlags(text);

  return {
    score: Number(score.toFixed(2)),
    findings: [
      `OCR confidence: ${ocrConfidence.toFixed(1)}%`,
      `Text similarity: ${(similarity * 100).toFixed(1)}%`,
      ...(imageRedFlags.length ? [`${imageRedFlags.length} potential textual red flag(s) detected in image`] : [])
    ],
    text,
    confidence: ocrConfidence,
    redFlags: imageRedFlags
  };
} catch (error) {
  return {
    score: 0.45,
    findings: ['OCR processing failed'],
    text: '',
    confidence: 0,
    redFlags: [],
    error: error.message
  };
}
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
let high = parseFloat(process.env.VERDICT_THRESHOLD_HIGH) || 0.68;
let low = parseFloat(process.env.VERDICT_THRESHOLD_LOW) || 0.38;

// TEXT-ONLY: More lenient thresholds (harder to get high scores without URL context)
if (!inputMeta.urlCount) {
  high = 0.60;  // 0.68 → 0.60 (8 point reduction for text-only)
  low = 0.45;   // 0.38 → 0.45 (7 point increase)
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

app.get('/health', (_req, res) => {
res.json({
  status: 'healthy',
  timestamp: new Date().toISOString(),
  apis: apiStatus,
  cache: {
    size: cache.size,
    ttlSeconds: CACHE_TTL / 1000
  },
  semanticModel: !!semanticModel,
  semanticModelError: semanticModel ? null : semanticModelErrorMessage
});
});

// New endpoint for landing page stats/graphs
app.get('/stats', (_req, res) => {
res.json({
  total: stats.total,
  fake: stats.fake,
  real: stats.real,
  uncertain: stats.uncertain,
  byDomain: stats.byDomain
});
});

app.post('/analyze', async (req, res, next) => {
try {
  const { text, url, urls, imageUrl } = req.body || {};

  if (!text && !url && !imageUrl && !(Array.isArray(urls) && urls.length)) {
    return res.status(400).json({
      error: 'Bad Request',
      message: 'Provide at least one of: text, url(s), or imageUrl'
    });
  }

  // Create cache key with proper serialization
  const cacheKey = JSON.stringify({
    text: text || '',
    url: url || '',
    urls: urls || [],
    imageUrl: imageUrl || ''
  });
  
  const cached = getFromCache(cacheKey);
  if (cached) {
    return res.json({ ...cached, cached: true });
  }

  const ingested = await ingestRequest({ text, url, urls, imageUrl });

  if (!ingested.text && !ingested.image) {
    return res.status(422).json({
      error: 'Unprocessable Entity',
      message: 'No analyzable content found'
    });
  }

  const analysis = await performComprehensiveAnalysis(ingested);

  const response = {
    verdicts: {
      article: analysis.article,
      image: analysis.image
    },
    evidence: analysis.evidence,
    metadata: {
      analyzedAt: new Date().toISOString(),
      inputSummary: ingested.raw,
      textLength: ingested.text.length
    }
  };

  setCache(cacheKey, response);

  return res.json(response);
} catch (error) {
  return next(error);
}
});

app.use((err, _req, res, _next) => {
  return res.status(err.status || 500).json({
    error: 'Internal Server Error',
    message: process.env.NODE_ENV === 'development' ? err.message : 'An unexpected error occurred'
  });
});

app.use((_req, res) => {
res.status(404).json({
  error: 'Not Found',
  message: 'The requested endpoint does not exist'
});
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, async () => {
  await initSemanticModel();

  // Server started silently
});
