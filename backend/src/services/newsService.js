const axios = require('axios');
const config = require('../config');
const { calculateContentSimilarity } = require('../utils/textAnalysis');
const { buildArticleContext } = require('./articleService');
const { clamp } = require('../utils/helpers');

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

async function getNewsCorroboration(text = '', redFlags = []) {
  if (!config.apiKeys.newsApi) {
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
          apiKey: config.apiKeys.newsApi,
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

async function verifyRedFlags(redFlags) {
  if (!redFlags.length || !config.apiKeys.newsApi) {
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
              apiKey: config.apiKeys.newsApi,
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

module.exports = {
  getNewsCorroboration,
  verifyRedFlags
};
