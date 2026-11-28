import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');

export function loadJson(relativePath) {
  const fullPath = path.join(ROOT_DIR, relativePath);
  return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
}

export function loadConfig() {
  const categoriesCfg = loadJson('config/categories.json');
  const prioritiesCfg = loadJson('config/priorities.json');
  const safetyCfg = loadJson('config/safety_rules.json');
  return {
    categories: categoriesCfg.categories,
    confidenceThreshold: categoriesCfg.confidenceThreshold,
    priorities: prioritiesCfg.priorities,
    urgencyLevels: prioritiesCfg.urgencyLevels,
    outcomes: prioritiesCfg.outcomes,
    rateLimit: prioritiesCfg.rateLimit,
    ticketRetry: prioritiesCfg.ticketRetry,
    policy: safetyCfg
  };
}

export function loadKnowledgeBase() {
  return loadJson('data/kb.json');
}

export function loadDirectory() {
  return loadJson('data/directory.json');
}

export function loadInitialTickets() {
  return loadJson('data/tickets.json');
}
