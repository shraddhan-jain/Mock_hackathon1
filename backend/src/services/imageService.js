const Tesseract = require('tesseract.js');
const { calculateContentSimilarity } = require('../utils/textAnalysis');
const { clamp } = require('../utils/helpers');

// Note: This creates a circular dependency if we import detectRedFlags from analysisService.
// I'll leave detectRedFlags empty for now as it was in the original file, or move it to a shared module.
// The original detectRedFlags was returning empty array.

function detectRedFlags(text) {
  // Simplified - return empty array to remove pattern-based detection
  return [];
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

module.exports = {
  analyzeImageContent,
  detectRedFlags
};
