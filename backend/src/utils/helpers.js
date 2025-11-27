function clamp(value, min = 0, max = 1) {
  return Math.min(max, Math.max(min, value));
}

function normalizeDomain(domain = '') {
  return domain.replace(/^https?:\/\//, '').replace(/^www\./, '').toLowerCase();
}

function getRegisteredDomain(domain = '') {
  if (!domain) return '';
  const parts = domain.split('.');
  if (parts.length <= 2) return domain;
  const multiPartTLDs = ['co.uk', 'com.au', 'co.in', 'co.nz', 'com.br', 'co.za', 'com.mx'];
  const lastTwo = parts.slice(-2).join('.');
  if (multiPartTLDs.includes(lastTwo)) return parts.slice(-3).join('.');
  return parts.slice(-2).join('.');
}

module.exports = {
  clamp,
  normalizeDomain,
  getRegisteredDomain
};
