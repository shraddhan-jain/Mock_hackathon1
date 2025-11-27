const axios = require('axios');
const config = require('../config');
const { calculateContentSimilarity } = require('../utils/textAnalysis');
const { clamp } = require('../utils/helpers');
const { fetchArticleFromUrl } = require('./articleService');

async function getRedditAnalysis(text = '', redFlags = []) {
  if (!config.apiKeys.redditClientId) {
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
          username: config.apiKeys.redditClientId,
          password: config.apiKeys.redditClientSecret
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

module.exports = {
  getRedditAnalysis
};
