const STOP_WORDS = new Set([
  'the', 'and', 'that', 'have', 'with', 'this', 'from', 'there', 'which',
  'would', 'could', 'should', 'about', 'after', 'before', 'because', 'their',
  'where', 'while', 'being', 'people', 'every', 'these', 'those', 'such',
  'when', 'what', 'some', 'them', 'than', 'other', 'into', 'through', 'during',
  'will', 'just', 'been', 'like', 'more', 'very', 'also', 'said', 'were'
]);

const TRUSTED_SOURCES = new Set([
  'apnews.com',
  'bbc.com',
  'bbc.co.uk',
  'reuters.com',
  'theguardian.com',
  'nytimes.com',
  'washingtonpost.com',
  'npr.org',
  'associatedpress.com',
  'wsj.com',
  'economist.com',
  'aljazeera.com',
  'ft.com',
  'time.com',
  'forbes.com'
]);

const QUESTIONABLE_SOURCES = new Set([
  'infowars.com',
  'breitbart.com',
  'thegatewaypundit.com',
  'beforeitsnews.com',
  'naturalnews.com',
  'sputniknews.com',
  'rt.com',
  'newsmax.com',
  'oan.com',
  'zerohedge.com'
]);

module.exports = {
  STOP_WORDS,
  TRUSTED_SOURCES,
  QUESTIONABLE_SOURCES
};
