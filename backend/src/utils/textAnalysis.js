const config = require('../config');
const { STOP_WORDS } = require('./constants');

let semanticModel = null;
let semanticModelErrorMessage = null;

async function initSemanticModel() {
  if (config.disableSemanticModel) {
    semanticModelErrorMessage = 'Disabled by configuration';
    return null;
  }

  if (!semanticModel) {
    try {
      // Dynamic import for ES modules compatibility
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

function getSemanticModelStatus() {
    return {
        semanticModel: !!semanticModel,
        semanticModelError: semanticModel ? null : semanticModelErrorMessage
    };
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

module.exports = {
  initSemanticModel,
  getSemanticModelStatus,
  calculateContentSimilarity,
  extractKeywords
};
