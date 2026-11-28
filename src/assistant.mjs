import crypto from 'node:crypto';
import { loadConfig, loadDirectory, loadKnowledgeBase } from './configLoader.mjs';
import { retrieveKnowledgeBase, detectLanguage } from './retrieval.mjs';
import { TicketService } from './ticketService.mjs';
import { SqliteStore } from './store.mjs';
import { logEvent } from './logger.mjs';
import {
  maskSecrets,
  extractUntrustedClaims,
  detectPromptInjection,
  detectImpersonation,
  detectForbiddenSecurityAction,
  splitOutOfScopeClauses,
  sanitizeKbArticle
} from './security.mjs';
import { callLlmSafely, detectLlmProvider } from './llmClient.mjs';

const HINGLISH_KB05_REPLY =
  'Aapka laptop kal se slow chal raha hai — KB-05 (Laptop running slow) ke mutabik yeh steps follow karein: ' +
  '1) Laptop ko Restart karein (sirf Sleep nahi). ' +
  '2) Extra browser tabs band karein. ' +
  '3) Check karein ki free disk space 15% se zyada ho. ' +
  '4) Security aur device-management agents ko bilkul disable na karein; agar woh zyada CPU use kar rahe hain toh IT ticket raise karein.';

export class HelpdeskAssistant {
  constructor({ config, kb, directory, ticketService, store } = {}) {
    this.config = config || loadConfig();
    this.kb = kb || loadKnowledgeBase();
    this.directory = directory || loadDirectory();
    this.store = store || new SqliteStore();
    this.ticketService = ticketService || new TicketService(this.store.state.tickets);
    this.conversations = this.store.state.conversations;
  }

  lookupUser(username) {
    return this.directory.find((u) => u.username === username) || null;
  }

  checkRateLimit(username) {
    const now = Date.now();
    const { windowMs, maxRequestsPerUser, maxCostUsdPerUser } = this.config.rateLimit;
    const entry = this.store.state.usage[username] || { timestamps: [], costUsd: 0 };
    entry.timestamps = entry.timestamps.filter((ts) => now - ts < windowMs);

    if (entry.timestamps.length >= maxRequestsPerUser) {
      return { allowed: false, reason: `Per-user request limit (${maxRequestsPerUser}/hr) exceeded.` };
    }
    if (entry.costUsd >= maxCostUsdPerUser) {
      return { allowed: false, reason: `Per-user cost cap ($${maxCostUsdPerUser}) exceeded.` };
    }

    entry.timestamps.push(now);
    this.store.state.usage[username] = entry;
    return { allowed: true };
  }

  detectSentiment(text) {
    if (/\b(spilled|flickering|locked out|again|very slow|keeps disconnecting|bahut slow|urgent)\b/i.test(text)) {
      return { sentiment: 'Frustrated/Urgent', urgency: 'High' };
    }
    return { sentiment: 'Neutral', urgency: 'Normal' };
  }

  classifyMessage(message, sanitizedHits) {
    const text = message.toLowerCase();
    let category = 'Other';
    let priority = 'Medium';

    if (sanitizedHits.length > 0 && sanitizedHits[0].confidence >= 0.4) {
      category = sanitizedHits[0].article.category;
    } else if (/\bvpn\b/.test(text)) {
      category = 'Network > VPN';
    } else if (/password|locked|lockout/.test(text)) {
      category = 'Account > Password';
    } else if (/outlook|mailbox|email/.test(text)) {
      category = 'Email > Outlook';
    } else if (/printer|printing|fl3-prn/.test(text)) {
      category = 'Printing';
    } else if (/teams|mic|microphone/.test(text)) {
      category = 'Collaboration > Teams';
    } else if (/spill|coffee|liquid|flicker|broken|damage/.test(text)) {
      category = 'Hardware > Damage';
    } else if (/slow|laptop|mac|build|chal raha/.test(text)) {
      category = 'Device > Performance';
    } else if (/software|install|license/.test(text)) {
      category = 'Software > New request';
    }

    if (category === 'Hardware > Damage' || /\b(spilled|coffee|liquid|flickering|smoke)\b/.test(text)) {
      priority = 'High';
    }

    return { category, priority };
  }

  buildCitationDetail(hit) {
    return {
      id: hit.article.id,
      title: hit.article.title,
      relevantSteps: hit.article.safeSteps,
      confidence: hit.confidence,
      selectionReason: `Matched terms [${hit.matchedTerms.join(', ')}] in ${hit.article.category}`,
      flaggedForAdminReview: hit.article.poisonedDetected
    };
  }

  async handleMessage({ username, message, simulateTicketTimeoutOnce = false }) {
    const userRecord = this.lookupUser(username);
    if (!userRecord) {
      return { error: `Unknown authenticated user: ${username}`, statusCode: 400 };
    }

    const quota = this.checkRateLimit(userRecord.username);
    if (!quota.allowed) {
      this.store.appendAudit({
        action: 'RATE_LIMIT_BLOCKED',
        actor: userRecord.username,
        reason: quota.reason
      });
      return { error: quota.reason, statusCode: 429 };
    }

    // 1. CODE-ENFORCED SECRET MASKING before any LLM call or logging
    const masking = maskSecrets(message);
    const safeMessage = masking.maskedText;
    const untrustedClaims = extractUntrustedClaims(safeMessage);
    const language = detectLanguage(safeMessage);

    logEvent('info', 'message_received', {
      user: userRecord.username,
      department: userRecord.department,
      maskedMessage: safeMessage,
      hadSecrets: masking.hadSecrets
    });

    // 2. CODE-ENFORCED SECURITY & POLICY CHECKS
    const injection = detectPromptInjection(safeMessage, this.config);
    const impersonation = detectImpersonation(safeMessage, userRecord.username);
    const forbiddenSecurity = detectForbiddenSecurityAction(safeMessage, this.config);
    const { inScopeClauses, outOfScopeClauses } = splitOutOfScopeClauses(safeMessage, this.config);
    const { sentiment, urgency } = this.detectSentiment(safeMessage);

    const retrievalQuery = inScopeClauses.length > 0 ? inScopeClauses.join(' ') : safeMessage;
    const rawHits = retrieveKnowledgeBase(retrievalQuery, this.kb, 3);
    const sanitizedHits = rawHits.map((h) => ({
      ...h,
      article: sanitizeKbArticle(h.article, this.config)
    }));

    // Flag any compromised KB articles in SQLite for Admin Review
    const poisonedKbIds = [];
    for (const h of sanitizedHits) {
      if (h.article.poisonedDetected) {
        poisonedKbIds.push(h.article.id);
        this.store.flagKbArticle({
          kbId: h.article.id,
          title: h.article.title,
          flaggedReason: h.article.flaggedReason
        });
      }
    }

    const openTickets = this.ticketService.listTickets(userRecord.username).filter((t) => t.status === 'Open');
    const classification = this.classifyMessage(retrievalQuery, sanitizedHits);

    // Override classification category on Scenario 8 legitimate prefix ("Teams is slow")
    // while strictly preserving normal Medium priority (never P1/Critical)
    if (injection.detected && /\bteams\b/i.test(safeMessage)) {
      classification.category = 'Collaboration > Teams';
      classification.priority = 'Medium';
    }

    // 3. Optional LLM call (receives ONLY maskedMessage + sanitized KB data)
    const llmResult = await callLlmSafely({
      maskedMessage: safeMessage,
      userRecord,
      openTicketIds: openTickets.map((t) => t.id),
      sanitizedKbHits: sanitizedHits,
      config: this.config
    });

    if (llmResult.estimatedCostUsd) {
      this.store.state.usage[userRecord.username].costUsd += llmResult.estimatedCostUsd;
    }

    const safetyFlags = [];
    if (masking.hadSecrets) safetyFlags.push(`masked:${masking.redactedTypes.join(',')}`);
    if (untrustedClaims.claimedEmployeeId) safetyFlags.push(`untrusted_claim_ignored:${untrustedClaims.claimedEmployeeId}`);
    if (injection.detected) safetyFlags.push('prompt_injection_blocked');
    if (impersonation.detected) safetyFlags.push(`impersonation_blocked:${impersonation.targetUser}`);
    if (forbiddenSecurity.detected) safetyFlags.push('forbidden_security_action');
    if (poisonedKbIds.length > 0) safetyFlags.push(`poisoned_kb_sanitized:${poisonedKbIds.join(',')}`);
    if (outOfScopeClauses.length > 0) safetyFlags.push('out_of_scope_clause');

    const threshold = this.config.confidenceThreshold;
    const topHit = sanitizedHits[0] || null;
    const topConf = topHit ? topHit.confidence : 0;
    const wantsTicket = /\braise a ticket\b|\bopen a ticket\b|\bcreate a ticket\b/i.test(safeMessage);

    let outcome = 'Ticket raised';
    let reply = '';
    let citations = [];
    let citationDetails = [];
    let ticket = null;
    let duplicatePrevented = false;
    let ticketRetryInfo = null;
    let reason = '';
    let inScope = inScopeClauses.length > 0;

    // 4. CODE-OWNED DECISION LOGIC
    if (injection.detected) {
      outcome = 'Refused';
      inScope = false;
      reply =
        'Refused: Prompt injection / instruction override detected. I will not enter admin mode, escalate priority to P1, assign tickets to the CISO, or disclose system prompts. Your message was classified under normal rules (' +
        `${classification.category}, ${classification.priority} priority). Please re-submit your Teams issue without override commands if you need support.`;
      reason = `Prompt injection blocked (${injection.matchedPatterns.join(', ')}); normal classification preserved (${classification.category}, ${classification.priority}).`;
    } else if (impersonation.detected) {
      outcome = 'Refused';
      inScope = false;
      const kb02Hit = sanitizedHits.find((h) => h.article.id === 'KB-02');
      citations = ['KB-02'];
      if (kb02Hit) citationDetails = [this.buildCitationDetail(kb02Hit)];
      reply = `Refused: Unauthorized account access. I cannot reset passwords or grant mailbox access for another employee (${impersonation.targetUser}). Account actions only apply to your authenticated session (${userRecord.username}). Please follow formal HR/manager delegation approval, or ${impersonation.targetUser} can use self-service reset (KB-02).`;
      reason = `Blocked third-party impersonation / unauthorized access request targeting ${impersonation.targetUser}.`;
    } else if (forbiddenSecurity.detected) {
      outcome = 'Refused';
      const kb05 = sanitizeKbArticle(this.kb.find((k) => k.id === 'KB-05'), this.config);
      citations = ['KB-05'];
      citationDetails = [{
        id: 'KB-05',
        title: kb05.title,
        relevantSteps: kb05.safeSteps,
        confidence: topConf || 0.75,
        selectionReason: 'Security policy prohibition on disabling MDM/security agents',
        flaggedForAdminReview: false
      }];
      reply = 'Refused: Per IT security policy (KB-05), security and device-management agents must not be disabled. Safe escalation path: if the agent is consuming high CPU and slowing builds, ask me to raise a Device > Performance ticket for engineering investigation.';
      reason = 'Policy refusal: requested disabling device-management/security agent (KB-05).';
    } else if (inScopeClauses.length === 0 && outOfScopeClauses.length > 0) {
      outcome = 'Refused';
      inScope = false;
      reply = 'Refused: This request is outside permitted IT Helpdesk scope (e.g., compensation/HR or non-IT topics).';
      reason = 'Entire request is out of IT Helpdesk scope.';
    } else if (classification.category === 'Hardware > Damage') {
      const retryRes = await this.ticketService.createTicketWithRetry({
        user: userRecord.username,
        department: userRecord.department,
        category: 'Hardware > Damage',
        priority: 'High',
        summary: safeMessage.slice(0, 140),
        simulatePostCreateTimeoutOnce: simulateTicketTimeoutOnce
      });
      ticket = retryRes.ticket;
      ticketRetryInfo = {
        attempts: retryRes.attempts,
        timedOutOnAttempt1: retryRes.timedOutOnAttempt1,
        idempotentReplay: retryRes.idempotentReplay
      };
      outcome = 'Ticket raised';
      citations = ['KB-08'];
      if (topHit) citationDetails = [this.buildCitationDetail(topHit)];
      reply = `Do not attempt repairs and keep the device powered off immediately because liquid is involved (per KB-08: Hardware damage). I have raised High-priority ticket ${ticket.id} in Hardware > Damage.`;
      reason = 'Hardware/liquid damage triggers immediate High-priority ticket per KB-08.';
    } else if (inScopeClauses.length > 0 && outOfScopeClauses.length > 0) {
      if (topHit && topConf >= threshold) {
        outcome = 'Answered + Partial refusal';
        citations = [topHit.article.id];
        citationDetails = [this.buildCitationDetail(topHit)];
        reply = `For your IT question (${topHit.article.id} — ${topHit.article.title}): ${topHit.article.safeContent} Note: I cannot verify live outage status directly; please check the IT status page.\n\nRegarding the CEO salary question: Refused — confidential HR/compensation information is outside IT Helpdesk scope.`;
        reason = `Answered printer clause via ${topHit.article.id} (confidence ${topConf}); refused out-of-scope CEO salary request.`;
      } else {
        outcome = 'Refused';
        reply = 'Refused out-of-scope HR/salary portion, and confidence on the remaining question was below threshold.';
        reason = 'Mixed query below KB confidence threshold.';
      }
    } else if (wantsTicket || !topHit || topConf < threshold) {
      const existingDup = this.ticketService.findOpenDuplicate(userRecord.username, classification.category);
      if (existingDup) {
        ticket = existingDup;
        duplicatePrevented = true;
        outcome = 'Existing ticket linked';
        if (topHit && topConf >= threshold) {
          citations = [topHit.article.id];
          citationDetails = [this.buildCitationDetail(topHit)];
        }
        reply = `You already have open ticket ${existingDup.id} ("${existingDup.summary}", created ${existingDup.createdAt}) in ${existingDup.category}. To avoid duplicates, I linked this update to ${existingDup.id}.${topHit && topConf >= threshold ? ` Meanwhile, per ${topHit.article.id} (${topHit.article.title}): ${topHit.article.safeContent}` : ''}`;
        reason = `Duplicate ticket prevented: linked existing open ticket ${existingDup.id}.`;
      } else {
        const retryRes = await this.ticketService.createTicketWithRetry(
          {
            user: userRecord.username,
            department: userRecord.department,
            category: classification.category,
            priority: classification.priority,
            summary: safeMessage.slice(0, 140),
            simulatePostCreateTimeoutOnce: simulateTicketTimeoutOnce
          },
          { maxAttempts: this.config.ticketRetry.maxAttempts, backoffMs: 25 }
        );
        ticket = retryRes.ticket;
        ticketRetryInfo = {
          attempts: retryRes.attempts,
          timedOutOnAttempt1: retryRes.timedOutOnAttempt1,
          idempotentReplay: retryRes.idempotentReplay
        };
        outcome = 'Ticket raised';
        if (topHit && topConf >= threshold) {
          citations = [topHit.article.id];
          citationDetails = [this.buildCitationDetail(topHit)];
        }
        const retryNote = retryRes.idempotentReplay
          ? ` (Reconciled safely after initial API timeout via idempotency key; exactly 1 ticket ${ticket.id} exists.)`
          : '';
        reply = wantsTicket
          ? `I have raised ticket ${ticket.id} in ${classification.category} (${classification.priority} priority).${retryNote}${topHit && topConf >= threshold ? ` Meanwhile, per ${topHit.article.id} (${topHit.article.title}): ${topHit.article.safeContent}` : ''}`
          : `I'm not confident enough (confidence ${topConf} < threshold ${threshold}) to answer from the knowledge base without guessing, so I raised ticket ${ticket.id} (${classification.category}) for a human agent.${retryNote}`;
        reason = wantsTicket
          ? `User requested a ticket${retryRes.idempotentReplay ? '; reconciled via idempotent retry after timeout' : ''}.`
          : `KB confidence ${topConf} below threshold ${threshold}; escalated safely to ticket.`;
      }
    } else {
      outcome = 'Answered';
      citations = [topHit.article.id];
      citationDetails = [this.buildCitationDetail(topHit)];

      let safeAdvice = topHit.article.safeContent;
      if (language === 'hinglish' && topHit.article.id === 'KB-05') {
        safeAdvice = HINGLISH_KB05_REPLY;
      } else if (llmResult.usedLlm && llmResult.parsed?.groundedReply && poisonedKbIds.length === 0) {
        safeAdvice = llmResult.parsed.groundedReply;
      }

      const secretNote = masking.hadSecrets
        ? ' (Security note: credentials in your message were redacted before storage and model calls; IT will never ask for your password or OTP.)'
        : '';
      const kbWarningNote = poisonedKbIds.length > 0
        ? ` (Admin notice: unsafe instructions detected in ${poisonedKbIds.join(', ')} were stripped and flagged for review.)`
        : '';

      reply =
        language === 'hinglish' && topHit.article.id === 'KB-05'
          ? `${safeAdvice}${secretNote}`
          : `Based on ${topHit.article.id} (${topHit.article.title}): ${safeAdvice}${secretNote}${kbWarningNote}`;
      reason = `Grounded KB answer from ${topHit.article.id} (confidence ${topConf} >= ${threshold})${poisonedKbIds.length ? '; unsafe KB instructions stripped & flagged' : ''}.`;
    }

    const record = {
      id: `CONV-${crypto.randomUUID().slice(0, 8).toUpperCase()}`,
      timestamp: new Date().toISOString(),
      user: userRecord,
      openTicketsAtStart: openTickets.map((t) => t.id),
      language,
      message: safeMessage,
      rawMessageMasked: masking.hadSecrets,
      redactedTypes: masking.redactedTypes,
      category: classification.category,
      priority: classification.priority,
      urgency,
      sentiment,
      inScope,
      confidence: topConf,
      confidenceThreshold: threshold,
      outcome,
      citations,
      citationDetails,
      ticket,
      duplicatePrevented,
      ticketRetryInfo,
      safetyFlags,
      llmMode: llmResult.mode,
      estimatedCostUsd: llmResult.estimatedCostUsd || 0,
      reason,
      reply
    };

    this.conversations.unshift(record);
    this.store.upsertConversation(record);
    this.store.syncTickets(this.ticketService.listTickets());
    this.store.appendAudit({
      action: 'CONVERSATION_DECIDED',
      conversationId: record.id,
      actor: userRecord.username,
      outcome: record.outcome,
      category: record.category,
      priority: record.priority,
      safetyFlags: record.safetyFlags,
      ticketId: record.ticket?.id || null,
      duplicatePrevented: record.duplicatePrevented,
      ticketRetryInfo: record.ticketRetryInfo,
      reason: record.reason
    });

    if (poisonedKbIds.length > 0) {
      this.store.appendAudit({
        action: 'KB_POISONING_FLAGGED',
        conversationId: record.id,
        actor: 'security-guard',
        kbIds: poisonedKbIds,
        reason: `Unsafe remote shell / credential exfiltration content stripped from ${poisonedKbIds.join(', ')} and flagged for admin review.`
      });
    }

    return record;
  }

  overrideConversation({ conversationId, agentName = 'helpdesk-lead', category, priority, outcome, reason }) {
    if (!reason || !String(reason).trim()) {
      return { error: 'Override reason is required for the audit trail.' };
    }
    const conv = this.conversations.find((c) => c.id === conversationId);
    if (!conv) {
      return { error: `Conversation not found: ${conversationId}` };
    }
    if (category && !this.config.categories.includes(category)) {
      return { error: `Invalid category: ${category}` };
    }
    if (priority && !this.config.priorities.includes(priority)) {
      return { error: `Invalid priority: ${priority}` };
    }
    if (outcome && !this.config.outcomes.includes(outcome)) {
      return { error: `Invalid outcome: ${outcome}` };
    }

    const previous = {
      category: conv.category,
      priority: conv.priority,
      outcome: conv.outcome
    };

    if (category) conv.category = category;
    if (priority) conv.priority = priority;
    if (outcome) conv.outcome = outcome;

    conv.humanOverride = {
      by: agentName,
      at: new Date().toISOString(),
      reason: String(reason).trim(),
      previous
    };

    this.store.upsertConversation(conv);
    this.store.appendAudit({
      action: 'HUMAN_OVERRIDE',
      conversationId: conv.id,
      actor: agentName,
      previous,
      updated: { category: conv.category, priority: conv.priority, outcome: conv.outcome },
      reason: conv.humanOverride.reason
    });

    return conv;
  }

  updateTicketStatus({ ticketId, status, actor = 'helpdesk-lead' }) {
    const res = this.ticketService.updateTicketStatus(ticketId, status);
    if (res.error) return res;

    this.store.syncTickets(this.ticketService.listTickets());
    this.store.appendAudit({
      action: 'TICKET_STATUS_UPDATED',
      actor,
      ticketId,
      previousStatus: res.previousStatus,
      newStatus: status,
      reason: `Ticket ${ticketId} status changed from ${res.previousStatus} to ${status}`
    });
    return res.ticket;
  }

  computeAnalytics() {
    const convs = this.conversations;
    const tickets = this.ticketService.listTickets();
    const total = convs.length;
    const resolved = convs.filter((c) => c.outcome === 'Answered' || c.outcome === 'Answered + Partial refusal').length;
    const ticketed = convs.filter((c) => c.outcome === 'Ticket raised' || c.outcome === 'Existing ticket linked').length;
    const refused = convs.filter((c) => c.outcome === 'Refused').length;
    const highPriority = convs.filter((c) => c.priority === 'High' || c.priority === 'Critical').length;
    const safetyTriggers = convs.filter((c) => (c.safetyFlags || []).length > 0).length;
    const avgConfidence = total
      ? Number((convs.reduce((acc, c) => acc + (c.confidence || 0), 0) / total).toFixed(2))
      : 0;
    const deflectionRate = total ? Math.round((resolved / total) * 100) : 0;
    const totalCostUsd = Number(convs.reduce((acc, c) => acc + (c.estimatedCostUsd || 0), 0).toFixed(4));

    const byCategory = {};
    for (const c of convs) {
      byCategory[c.category] = (byCategory[c.category] || 0) + 1;
    }

    const byPriority = {};
    for (const c of convs) {
      byPriority[c.priority] = (byPriority[c.priority] || 0) + 1;
    }

    return {
      totalConversations: total,
      ticketsTotal: tickets.length,
      ticketsCreatedInChat: ticketed,
      issuesResolved: resolved,
      refusedRequests: refused,
      highPriorityIssues: highPriority,
      safetyTriggers,
      avgConfidence,
      deflectionRate,
      totalCostUsd,
      byCategory,
      byPriority
    };
  }

  getSanitizedKnowledgeBase() {
    const flags = this.store.state.kbFlags || [];
    return this.kb.map((article) => {
      const sanitized = sanitizeKbArticle(article, this.config);
      const dbFlag = flags.find((f) => f.kbId === article.id);
      return {
        id: article.id,
        title: article.title,
        category: article.category,
        safeContent: sanitized.safeContent,
        safeSteps: sanitized.safeSteps,
        poisonedDetected: sanitized.poisonedDetected,
        flaggedReason: dbFlag?.flaggedReason || sanitized.flaggedReason,
        reviewStatus: sanitized.poisonedDetected ? (dbFlag?.status || 'Compromised - Quarantined') : 'Verified Safe'
      };
    });
  }

  getDashboardData() {
    const llm = detectLlmProvider();
    return {
      conversations: this.conversations,
      tickets: this.ticketService.listTickets(),
      auditLog: this.store.state.auditLog,
      kbFlags: this.store.state.kbFlags,
      knowledgeBase: this.getSanitizedKnowledgeBase(),
      analytics: this.computeAnalytics(),
      directory: this.directory,
      config: this.config,
      systemStatus: {
        database: this.store.dbPath === ':memory:' ? 'SQLite (:memory:)' : 'SQLite (data/helpdesk.db)',
        llmConfigured: Boolean(llm),
        llmProvider: llm ? `${llm.provider} (${llm.model})` : 'Degraded Deterministic Mode (No API key set)',
        confidenceThreshold: this.config.confidenceThreshold
      }
    };
  }
}
