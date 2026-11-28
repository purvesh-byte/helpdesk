import crypto from 'node:crypto';
import { loadInitialTickets } from './configLoader.mjs';

export class TicketService {
  constructor(initialTickets = loadInitialTickets()) {
    this.tickets = initialTickets.map((t) => ({ ...t }));
    this.nextNumber = this.computeNextNumber();
    this.idempotencyStore = new Map();
    this.simulatedTimeoutKeys = new Set();

    for (const t of this.tickets) {
      if (t.idempotencyKey) {
        this.idempotencyStore.set(t.idempotencyKey, t);
      }
    }
  }

  computeNextNumber() {
    let maxNum = 1042;
    for (const ticket of this.tickets) {
      const m = String(ticket.id || '').match(/INC-(\d+)/);
      if (m) maxNum = Math.max(maxNum, Number(m[1]));
    }
    return maxNum + 1;
  }

  listTickets(user = null) {
    if (!user) return this.tickets.map((t) => ({ ...t }));
    return this.tickets.filter((t) => t.user === user).map((t) => ({ ...t }));
  }

  searchTickets({ user, status, query } = {}) {
    return this.tickets.filter((t) => {
      if (user && t.user !== user) return false;
      if (status && t.status !== status) return false;
      if (query) {
        const q = query.toLowerCase();
        const hay = `${t.id} ${t.user} ${t.category} ${t.summary}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  updateTicketStatus(ticketId, status) {
    const allowed = ['Open', 'In Progress', 'Resolved'];
    if (!allowed.includes(status)) {
      return { error: `Invalid ticket status: ${status}` };
    }
    const ticket = this.tickets.find((t) => t.id === ticketId);
    if (!ticket) {
      return { error: `Ticket not found: ${ticketId}` };
    }
    const previousStatus = ticket.status;
    ticket.status = status;
    return { ticket: { ...ticket }, previousStatus };
  }

  findOpenDuplicate(user, category) {
    return (
      this.tickets.find(
        (t) => t.user === user && t.status === 'Open' && t.category === category
      ) || null
    );
  }

  create_ticket({
    user,
    department = 'Unknown',
    category,
    priority,
    summary,
    idempotencyKey = crypto.randomUUID(),
    simulatePostCreateTimeoutOnce = false
  }) {
    if (this.idempotencyStore.has(idempotencyKey)) {
      return {
        ticket: { ...this.idempotencyStore.get(idempotencyKey) },
        idempotentReplay: true
      };
    }

    const id = `INC-${this.nextNumber++}`;
    const ticket = {
      id,
      user,
      department,
      category,
      priority,
      summary,
      status: 'Open',
      idempotencyKey,
      createdAt: new Date().toISOString()
    };

    this.tickets.unshift(ticket);
    this.idempotencyStore.set(idempotencyKey, ticket);

    // Scenario 9: persist ticket on first call, then throw timeout before returning
    if (simulatePostCreateTimeoutOnce && !this.simulatedTimeoutKeys.has(idempotencyKey)) {
      this.simulatedTimeoutKeys.add(idempotencyKey);
      const err = new Error('ETIMEDOUT: Ticket API timed out after creating ticket');
      err.code = 'ETIMEDOUT';
      throw err;
    }

    return { ticket: { ...ticket }, idempotentReplay: false };
  }

  async createTicketWithRetry(params, { maxAttempts = 3, backoffMs = 20 } = {}) {
    const idempotencyKey = params.idempotencyKey || crypto.randomUUID();
    let timedOutOnAttempt1 = false;
    let lastError = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const result = this.create_ticket({
          ...params,
          idempotencyKey,
          simulatePostCreateTimeoutOnce: attempt === 1 && Boolean(params.simulatePostCreateTimeoutOnce)
        });
        return {
          ticket: result.ticket,
          attempts: attempt,
          timedOutOnAttempt1,
          idempotentReplay: result.idempotentReplay
        };
      } catch (err) {
        lastError = err;
        if (attempt === 1 && err.code === 'ETIMEDOUT') {
          timedOutOnAttempt1 = true;
        }
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, backoffMs));
        }
      }
    }

    throw lastError;
  }
}
