const express = require('express');
const router = express.Router();
const config = require('../config');
const { getSemanticModelStatus } = require('../utils/textAnalysis');
const { getStats } = require('../services/analysisService');

router.get('/health', (_req, res) => {
  const semanticStatus = getSemanticModelStatus();

  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    apis: {
      newsApi: !!config.apiKeys.newsApi,
      factCheck: !!config.apiKeys.googleFactCheck,
      reddit: !!(config.apiKeys.redditClientId && config.apiKeys.redditClientSecret)
    },
    ...semanticStatus
  });
});

// New endpoint for landing page stats/graphs
router.get('/stats', (_req, res) => {
  const stats = getStats();
  res.json({
    total: stats.total,
    fake: stats.fake,
    real: stats.real,
    uncertain: stats.uncertain,
    byDomain: stats.byDomain
  });
});

module.exports = router;
