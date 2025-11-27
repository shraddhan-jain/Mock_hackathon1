require('dotenv').config();

module.exports = {
  port: process.env.PORT || 3000,
  nodeEnv: process.env.NODE_ENV || 'development',
  corsOrigin: process.env.CORS_ORIGIN || '*',
  apiKeys: {
    newsApi: process.env.NEWS_API_KEY,
    googleFactCheck: process.env.GOOGLE_FACT_CHECK_KEY,
    redditClientId: process.env.REDDIT_CLIENT_ID,
    redditClientSecret: process.env.REDDIT_CLIENT_SECRET,
  },
  disableSemanticModel: process.env.DISABLE_SEMANTIC_MODEL === 'true',
  verdictThresholds: {
    high: parseFloat(process.env.VERDICT_THRESHOLD_HIGH) || 0.68,
    low: parseFloat(process.env.VERDICT_THRESHOLD_LOW) || 0.38,
  },
};
