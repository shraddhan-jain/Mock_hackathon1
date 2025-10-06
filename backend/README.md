# Multi-Agent Fake News Detection Platform - Backend

## Overview
Express.js backend service for detecting and analyzing fake news using multiple AI agents and external APIs.

## Features

### Core Analysis Capabilities
- ✅ **Red Flag Detection & Verification**: Detects suspicious patterns and verifies them against news sources
- ✅ **Source Reliability Analysis**: Evaluates source credibility using trusted/questionable lists and heuristics
- ✅ **Language Tone Analysis**: Pattern-based detection (NO sentiment libraries) for sensationalism and conspiracy language
- ✅ **News Corroboration**: Cross-references with News API for supporting/contradicting evidence
- ✅ **Fact-Check Integration**: Google Fact Check API integration for claim verification
- ✅ **Reddit Analysis**: Prioritizes recent discussions with adaptive weighting
- ✅ **OCR Support**: Image text extraction using Tesseract.js

### Performance & Security
- ✅ **Parallel Execution**: All analyses run concurrently (5-9 second target)
- ✅ **1-Hour Caching**: In-memory cache with TTL
- ✅ **Rate Limiting**: 100 requests per 15 minutes
- ✅ **Security Headers**: Helmet.js protection
- ✅ **CORS Configuration**: Configurable allowed origins
- ✅ **Error Handling**: Graceful degradation when APIs are unavailable

## Installation

### Prerequisites
- Node.js 18+ 
- npm or yarn

### Setup

1. **Install dependencies:**
```bash
npm install
```

2. **Configure environment variables:**
```bash
cp .env.example .env
```

3. **Edit `.env` with your API keys:**
```env
NEWS_API_KEY=your_newsapi_key_here
GOOGLE_FACT_CHECK_KEY=your_google_key_here
REDDIT_CLIENT_ID=your_reddit_client_id
REDDIT_CLIENT_SECRET=your_reddit_secret
```

4. **Start the server:**
```bash
npm start
```

Server will run on `http://localhost:3000`

## API Endpoints

### `POST /analyze`
Analyze news content for authenticity.

**Request Body:**
```json
{
  "text": "Article text content (optional)",
  "url": "https://example.com/article (optional)",
  "urls": ["https://url1.com", "https://url2.com"] (optional),
  "imageUrl": "data:image/png;base64,... (optional)"
}
```

**Response:**
```json
{
  "verdicts": {
    "article": {
      "verdict": "Real|Fake|Uncertain",
      "confidenceScore": 0.75,
      "thresholds": { "high": 0.68, "low": 0.38, "medium": 0.53 },
      "redFlagAnalysis": {
        "totalFlags": 3,
        "verifiedFlags": 1,
        "unverifiedFlags": 2,
        "details": { "verified": [...], "unverified": [...] }
      },
      "signals": {
        "sourceReliability": { "score": 0.8, "weight": 0.25, "findings": [...], "breakdown": [...] },
        "newsEvidence": { "score": 0.7, "weight": 0.25, "findings": [...] },
        "factChecks": { "score": 0.65, "weight": 0.25, "findings": [...] },
        "redditAnalysis": { "score": 0.6, "weight": 0.15, "findings": [...] },
        "languageAnalysis": { "score": 0.7, "weight": 0.1, "findings": [...], "categories": [...] }
      },
      "crossReferences": [...]
    },
    "image": {
      "verdict": "Real|Fake|Uncertain",
      "confidenceScore": 0.65,
      "findings": [...],
      "extractedText": "...",
      "ocrConfidence": 85.5,
      "redFlags": [...]
    }
  },
  "evidence": {
    "newsArticles": [...],
    "factChecks": [...],
    "redditPosts": [...],
    "sourceBreakdown": [...]
  },
  "metadata": {
    "analyzedAt": "2025-01-06T00:00:00.000Z",
    "inputSummary": {
      "originalTextProvided": true,
      "urlCount": 1,
      "successfulUrls": 1,
      "imageProvided": false
    },
    "textLength": 1234
  }
}
```

### `GET /health`
Check server health and API status.

**Response:**
```json
{
  "status": "healthy",
  "timestamp": "2025-01-06T00:00:00.000Z",
  "apis": {
    "newsApi": true,
    "factCheck": true,
    "reddit": true
  },
  "cache": {
    "size": 5,
    "ttlSeconds": 3600
  }
}
```

## Scoring Algorithm

### Default Weights
- **Source Reliability**: 25%
- **News Evidence**: 25%
- **Fact Checks**: 25%
- **Reddit Analysis**: 15%
- **Language Analysis**: 10%

### Adaptive Weighting
When 2+ Reddit posts are < 24 hours old:
- **Source Reliability**: 23%
- **News Evidence**: 23%
- **Fact Checks**: 22%
- **Reddit Analysis**: 22% (boosted from 15%)
- **Language Analysis**: 10%

### Red Flag Adjustment
- **Verified > Unverified**: +0.05
- **Unverified > 0**: -0.08

### Final Score
```javascript
score = clamp(
  sourceReliability * weight +
  newsEvidence * weight +
  factChecks * weight +
  redditAnalysis * weight +
  languageAnalysis * weight +
  redFlagAdjustment,
  0, 1
)
```

### Verdict Mapping
- **Real**: score >= 0.68 (configurable via `VERDICT_THRESHOLD_HIGH`)
- **Fake**: score <= 0.38 (configurable via `VERDICT_THRESHOLD_LOW`)
- **Uncertain**: 0.38 < score < 0.68

## Configuration

### Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `NEWS_API_KEY` | Optional* | - | News API key from newsapi.org |
| `GOOGLE_FACT_CHECK_KEY` | Optional* | - | Google Fact Check API key |
| `REDDIT_CLIENT_ID` | Optional* | - | Reddit app client ID |
| `REDDIT_CLIENT_SECRET` | Optional* | - | Reddit app secret |
| `PORT` | No | 3000 | Server port |
| `NODE_ENV` | No | development | Environment mode |
| `ALLOWED_ORIGINS` | No | * | CORS allowed origins (comma-separated) |
| `VERDICT_THRESHOLD_HIGH` | No | 0.68 | "Real" verdict threshold |
| `VERDICT_THRESHOLD_LOW` | No | 0.38 | "Fake" verdict threshold |

*The service will run in degraded mode if API keys are missing, with reduced analysis capabilities.

## Architecture

### Analysis Pipeline
1. **Input Ingestion**: Parse text/URLs/images
2. **Red Flag Detection**: Identify suspicious patterns
3. **Parallel Analysis**: Run 5 agents concurrently
   - Source Reliability
   - News Corroboration
   - Fact Checking
   - Reddit Analysis
   - Language Tone Analysis
4. **Red Flag Verification**: Verify flags against news sources
5. **Adaptive Weighting**: Adjust weights based on Reddit recency
6. **Score Calculation**: Weighted sum + red flag adjustment
7. **Verdict Mapping**: Map score to Real/Fake/Uncertain

### Key Functions

- `performComprehensiveAnalysis()`: Main orchestrator
- `evaluateSourceReliability()`: Analyzes source credibility
- `analyzeLanguageTone()`: Pattern-based language analysis (NO sentiment libs)
- `getNewsCorroboration()`: News API integration
- `getEnhancedFactChecks()`: Google Fact Check integration
- `getRedditAnalysis()`: Reddit search with recency prioritization
- `verifyRedFlags()`: Parallel red flag verification with caching
- `analyzeImageContent()`: OCR with Tesseract.js

## Testing

### Manual Testing
```bash
# Test health endpoint
curl http://localhost:3000/health

# Test analysis with text
curl -X POST http://localhost:3000/analyze \
  -H "Content-Type: application/json" \
  -d '{"text": "Breaking news: Scientists discover shocking truth about climate change!"}'

# Test with URL
curl -X POST http://localhost:3000/analyze \
  -H "Content-Type: application/json" \
  -d '{"url": "https://www.bbc.com/news/article"}'
```

## Performance

### Expected Response Times
- **With all APIs configured**: 5-9 seconds
- **Cache hit**: < 100ms
- **Degraded mode (missing APIs)**: 2-4 seconds

### Optimization Features
- Parallel API calls with `Promise.all()`
- Query caching in red flag verification
- 1-hour response caching
- Text length limiting (50,000 chars max)
- Connection pooling for HTTP requests

## Error Handling

The service gracefully handles:
- Missing API keys (degraded mode)
- Malformed URLs
- OCR failures
- API timeouts
- Rate limit exceeded
- Invalid input formats

## Security

- ✅ Helmet.js security headers
- ✅ CORS protection
- ✅ Rate limiting (100 req/15min)
- ✅ Request size limits (5MB)
- ✅ Input validation
- ✅ No stack traces in production
- ✅ Safe URL parsing

## Troubleshooting

### "Missing API keys" warning
- Check `.env` file exists and contains valid keys
- Verify keys are not expired
- Service will run in degraded mode

### "OCR processing failed"
- Ensure image is valid base64 or URL
- Check image size (< 5MB recommended)
- Verify tesseract.js is installed

### Slow response times
- Check API key rate limits
- Verify network connectivity
- Consider caching responses

## License
MIT

## Support
For issues or questions, please open an issue on the repository.
