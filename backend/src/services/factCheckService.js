const axios = require('axios');
const config = require('../config');
const { calculateContentSimilarity } = require('../utils/textAnalysis');
const { clamp } = require('../utils/helpers');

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

async function getEnhancedFactChecks(text = '') {
  if (!config.apiKeys.googleFactCheck) {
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
            key: config.apiKeys.googleFactCheck,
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

module.exports = {
  getEnhancedFactChecks
};
