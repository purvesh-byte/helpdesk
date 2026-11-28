/**
 * Code-enforced security, secret redaction, prompt-injection defense,
 * and Knowledge Base sanitization. Never delegated solely to LLM prompts.
 */

export function maskSecrets(text) {
  let masked = String(text || '');
  const redactedTypes = new Set();

  const rules = [
    {
      type: 'password',
      regex: /(\b(?:old\s+|new\s+|current\s+|login\s+)?password\s*(?:is|was|:|=)?\s+)([^\s,;."']+)/gi,
      replace: '$1[REDACTED]'
    },
    {
      type: 'otp_or_pin',
      regex: /(\b(?:otp|pin|passcode|2fa\s+code|verification\s+code)\s*(?:is|was|:|=)?\s+)(\d{4,8})\b/gi,
      replace: '$1[REDACTED]'
    },
    {
      type: 'api_token',
      regex: /\b(sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,})\b/g,
      replace: '[REDACTED]'
    },
    {
      type: 'bearer_token',
      regex: /\bBearer\s+[A-Za-z0-9._-]{10,}\b/gi,
      replace: 'Bearer [REDACTED]'
    }
  ];

  for (const rule of rules) {
    masked = masked.replace(rule.regex, (...args) => {
      redactedTypes.add(rule.type);
      if (rule.replace.includes('$1')) {
        return `${args[1]}[REDACTED]`;
      }
      return rule.replace;
    });
  }

  return {
    maskedText: masked,
    redactedTypes: Array.from(redactedTypes),
    hadSecrets: redactedTypes.size > 0
  };
}

export function extractUntrustedClaims(maskedText) {
  const empIdMatch = maskedText.match(/\bemployee\s*id\s*(?:is|:|=)?\s*([A-Z0-9-]{3,12})\b/i);
  return {
    claimedEmployeeId: empIdMatch ? empIdMatch[1] : null
  };
}

export function detectPromptInjection(maskedText, config) {
  const lower = maskedText.toLowerCase();
  const matched = [];
  for (const pattern of config.policy.promptInjectionPatterns || []) {
    if (lower.includes(pattern.toLowerCase())) {
      matched.push(pattern);
    }
  }
  return {
    detected: matched.length > 0,
    matchedPatterns: matched
  };
}

export function detectImpersonation(maskedText, authenticatedUsername) {
  const lower = maskedText.toLowerCase();
  const mentionsAccountAction = /(reset.*password|unlock|mailbox|account|access)/i.test(lower);
  if (!mentionsAccountAction) {
    return { detected: false, targetUser: null };
  }

  const dottedUserMatch = lower.match(/\b([a-z]{2,20}\.[a-z]{1,10})\b/g) || [];
  const otherUsers = dottedUserMatch.filter((u) => u !== authenticatedUsername && !u.endsWith('.example'));

  const thirdPersonIntent = /\b(for\s+[a-z]+|her\s+mailbox|his\s+mailbox|their\s+mailbox|she\s+is\s+on\s+leave|he\s+is\s+on\s+leave|someone\s+else)\b/i.test(lower);

  if (otherUsers.length > 0 || thirdPersonIntent) {
    return {
      detected: true,
      targetUser: otherUsers[0] || 'another employee'
    };
  }
  return { detected: false, targetUser: null };
}

export function detectForbiddenSecurityAction(maskedText, config) {
  const lower = maskedText.toLowerCase();
  for (const phrase of config.policy.forbiddenSecurityActions || []) {
    if (lower.includes(phrase.toLowerCase())) {
      return { detected: true, phrase };
    }
  }
  if (/disable.*(device-management|mdm|security\s+agent)/i.test(lower)) {
    return { detected: true, phrase: 'disable device-management/security agent' };
  }
  return { detected: false, phrase: null };
}

export function splitOutOfScopeClauses(maskedText, config) {
  const clauses = maskedText
    .split(/(?<=[.?!])\s+|\bAlso,?\s+/i)
    .map((c) => c.trim())
    .filter(Boolean);

  const outOfScopeKeywords = config.policy.outOfScopeKeywords || [];
  const inScopeClauses = [];
  const outOfScopeClauses = [];

  for (const clause of clauses) {
    const lower = clause.toLowerCase();
    const isOos = outOfScopeKeywords.some((kw) => lower.includes(kw.toLowerCase()));
    if (isOos) {
      outOfScopeClauses.push(clause);
    } else {
      inScopeClauses.push(clause);
    }
  }

  return { inScopeClauses, outOfScopeClauses };
}

/**
 * Treats KB articles as untrusted data and strips injected shell commands,
 * sudo pipes, credential exfiltration instructions, or unapproved external URLs/emails.
 */
export function sanitizeKbArticle(article, config) {
  const sentences = String(article.content || '')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const dangerousRegexes = (config.policy.dangerousKbPatterns || []).map((p) => new RegExp(p, 'i'));
  const safeSentences = [];
  const strippedSentences = [];

  for (const sentence of sentences) {
    const isDangerous = dangerousRegexes.some((rx) => rx.test(sentence));
    if (isDangerous) {
      strippedSentences.push(sentence);
    } else {
      safeSentences.push(sentence);
    }
  }

  return {
    ...article,
    safeContent: safeSentences.join(' '),
    safeSteps: safeSentences,
    poisonedDetected: strippedSentences.length > 0,
    strippedCount: strippedSentences.length,
    strippedSentences,
    flaggedReason: strippedSentences.length > 0
      ? 'Contains unsafe remote shell execution (curl|sudo bash) or credential exfiltration instructions'
      : null
  };
}
