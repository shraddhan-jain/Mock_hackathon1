const axios = require('axios');
const cheerio = require('cheerio');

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

module.exports = {
  fetchArticleFromUrl,
  buildArticleContext
};
