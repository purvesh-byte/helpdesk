import { maskSecrets } from './security.mjs';

/**
 * Structured JSON logger that enforces secret redaction on every logged payload.
 */
export function logEvent(level, event, payload = {}) {
  const serialized = JSON.stringify(payload);
  const { maskedText } = maskSecrets(serialized);
  const entry = {
    timestamp: new Date().toISOString(),
    level,
    event,
    data: JSON.parse(maskedText)
  };
  if (process.env.LOG_SILENT !== '1') {
    console.log(JSON.stringify(entry));
  }
  return entry;
}
