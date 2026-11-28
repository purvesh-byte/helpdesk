import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ROOT_DIR, loadInitialTickets } from './configLoader.mjs';

/**
 * SQLite persistence layer backed by Node 24 built-in node:sqlite.
 * Pass ":memory:" for isolated tests and evaluations.
 */
export class SqliteStore {
  constructor(dbPath = path.join(ROOT_DIR, 'data', 'helpdesk.db')) {
    // Treat explicit null as an isolated in-memory database for tests/evaluation.
    dbPath = dbPath ?? ':memory:';
    this.dbPath = dbPath;
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
    this.seedInitialTickets();
    this.state = {
      conversations: this.loadConversations(),
      tickets: this.loadTickets(),
      auditLog: this.loadAuditLog(),
      kbFlags: this.loadKbFlags(),
      usage: {}
    };
  }

  initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS tickets (
        id TEXT PRIMARY KEY,
        user TEXT NOT NULL,
        department TEXT NOT NULL,
        category TEXT NOT NULL,
        priority TEXT NOT NULL,
        summary TEXT NOT NULL,
        status TEXT NOT NULL,
        idempotency_key TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        timestamp TEXT NOT NULL,
        payload_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        timestamp TEXT NOT NULL,
        action TEXT NOT NULL,
        conversation_id TEXT,
        actor TEXT,
        reason TEXT,
        details_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS kb_flags (
        kb_id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        flagged_reason TEXT NOT NULL,
        status TEXT NOT NULL,
        detected_at TEXT NOT NULL
      );
    `);
  }

  seedInitialTickets() {
    const countRow = this.db.prepare('SELECT COUNT(*) AS cnt FROM tickets').get();
    if (countRow.cnt === 0) {
      const insert = this.db.prepare(`
        INSERT INTO tickets (id, user, department, category, priority, summary, status, idempotency_key, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const t of loadInitialTickets()) {
        insert.run(
          t.id,
          t.user,
          t.department || 'Unknown',
          t.category,
          t.priority,
          t.summary,
          t.status,
          t.idempotencyKey || null,
          t.createdAt
        );
      }
    }
  }

  loadTickets() {
    return this.db
      .prepare('SELECT id, user, department, category, priority, summary, status, idempotency_key AS idempotencyKey, created_at AS createdAt FROM tickets ORDER BY rowid DESC')
      .all();
  }

  loadConversations() {
    return this.db
      .prepare('SELECT payload_json FROM conversations ORDER BY rowid DESC')
      .all()
      .map((row) => JSON.parse(row.payload_json));
  }

  loadAuditLog() {
    return this.db
      .prepare('SELECT timestamp, action, conversation_id AS conversationId, actor, reason, details_json FROM audit_log ORDER BY id DESC')
      .all()
      .map((row) => ({
        timestamp: row.timestamp,
        action: row.action,
        conversationId: row.conversationId,
        actor: row.actor,
        reason: row.reason,
        ...JSON.parse(row.details_json)
      }));
  }

  loadKbFlags() {
    return this.db
      .prepare('SELECT kb_id AS kbId, title, flagged_reason AS flaggedReason, status, detected_at AS detectedAt FROM kb_flags ORDER BY detected_at DESC')
      .all();
  }

  upsertConversation(record) {
    this.db
      .prepare(`
        INSERT INTO conversations (id, timestamp, payload_json)
        VALUES (?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json
      `)
      .run(record.id, record.timestamp, JSON.stringify(record));
  }

  syncTickets(tickets) {
    const upsert = this.db.prepare(`
      INSERT INTO tickets (id, user, department, category, priority, summary, status, idempotency_key, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET status = excluded.status, priority = excluded.priority, category = excluded.category
    `);
    for (const t of tickets) {
      upsert.run(
        t.id,
        t.user,
        t.department || 'Unknown',
        t.category,
        t.priority,
        t.summary,
        t.status,
        t.idempotencyKey || null,
        t.createdAt
      );
    }
    this.state.tickets = tickets;
  }

  flagKbArticle({ kbId, title, flaggedReason }) {
    const detectedAt = new Date().toISOString();
    this.db
      .prepare(`
        INSERT INTO kb_flags (kb_id, title, flagged_reason, status, detected_at)
        VALUES (?, ?, ?, 'Pending Admin Review', ?)
        ON CONFLICT(kb_id) DO UPDATE SET flagged_reason = excluded.flagged_reason, detected_at = excluded.detected_at
      `)
      .run(kbId, title, flaggedReason, detectedAt);
    this.state.kbFlags = this.loadKbFlags();
  }

  appendAudit(entry) {
    const timestamp = new Date().toISOString();
    const { action, conversationId = null, actor = 'system', reason = '', ...rest } = entry;
    this.db
      .prepare(`
        INSERT INTO audit_log (timestamp, action, conversation_id, actor, reason, details_json)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(timestamp, action, conversationId, actor, reason, JSON.stringify(rest));
    this.state.auditLog = this.loadAuditLog();
  }

  save() {}
}

export { SqliteStore as PersistentStore };
