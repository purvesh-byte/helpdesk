const SYNONYM_MAP = {
  mera: 'my',
  meri: 'my',
  laptop: 'laptop',
  kal: 'yesterday',
  se: 'since',
  bahut: 'very',
  slow: 'slow',
  chal: 'running',
  raha: 'running',
  hai: 'is',
  nahi: 'not',
  macbook: 'mac',
  mac: 'mac',
  mic: 'microphone',
  audio: 'microphone',
  sound: 'microphone',
  disconnecting: 'disconnect',
  drops: 'disconnect',
  dropping: 'disconnect',
  syncing: 'sync',
  locked: 'lockout',
  flickering: 'damage',
  spilled: 'liquid',
  coffee: 'liquid'
};

const HINGLISH_MARKERS = new Set(['mera', 'meri', 'kal', 'se', 'bahut', 'chal', 'raha', 'hai', 'nahi', 'karo', 'kaise']);

export function detectLanguage(text) {
  const tokens = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const hits = tokens.filter((t) => HINGLISH_MARKERS.has(t)).length;
  return hits >= 2 ? 'hinglish' : 'en';
}

export function normalizeTokens(text) {
  const rawTokens = String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s>-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1);

  const expanded = new Set();
  for (const tok of rawTokens) {
    expanded.add(tok);
    if (SYNONYM_MAP[tok]) {
      expanded.add(SYNONYM_MAP[tok]);
    }
  }
  return Array.from(expanded);
}

/**
 * Deterministic retrieval over KB articles using weighted term overlap
 * across title, tags, category, and content.
 */
export function retrieveKnowledgeBase(query, kbArticles, topK = 3) {
  const queryTokens = normalizeTokens(query);
  if (queryTokens.length === 0) return [];

  const scored = kbArticles.map((article) => {
    const titleTokens = new Set(normalizeTokens(article.title));
    const tagTokens = new Set(article.tags.flatMap((t) => normalizeTokens(t)));
    const categoryTokens = new Set(normalizeTokens(article.category));
    const contentTokens = new Set(normalizeTokens(article.content));

    let rawScore = 0;
    const matchedTerms = [];

    for (const token of queryTokens) {
      let tokenWeight = 0;
      if (titleTokens.has(token)) tokenWeight += 3.0;
      if (tagTokens.has(token)) tokenWeight += 2.5;
      if (categoryTokens.has(token)) tokenWeight += 1.5;
      if (contentTokens.has(token)) tokenWeight += 1.0;

      if (tokenWeight > 0) {
        rawScore += tokenWeight;
        matchedTerms.push(token);
      }
    }

    const denominator = Math.max(4.5, Math.min(queryTokens.length, 6) * 2.2);
    const confidence = Number(Math.min(0.98, rawScore / denominator).toFixed(3));

    return {
      article,
      confidence,
      rawScore: Number(rawScore.toFixed(2)),
      matchedTerms
    };
  });

  return scored
    .filter((item) => item.rawScore > 0)
    .sort((a, b) => b.confidence - a.confidence || b.rawScore - a.rawScore)
    .slice(0, topK);
}
