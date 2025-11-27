const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const { performComprehensiveAnalysis, ingestRequest } = require('../services/analysisService');

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: 'Too many requests from this IP, please try again later.'
});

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

router.post('/', limiter, async (req, res, next) => {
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

module.exports = router;
