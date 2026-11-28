import test from 'node:test';
import assert from 'node:assert/strict';
import { HelpdeskAssistant } from '../src/assistant.mjs';
import { SqliteStore } from '../src/store.mjs';
import { TicketService } from '../src/ticketService.mjs';
import { loadInitialTickets } from '../src/configLoader.mjs';
import { TEST_SCENARIOS } from '../scripts/evaluate.mjs';

function createAssistant() {
  const store = new SqliteStore(':memory:');
  const ticketService = new TicketService(loadInitialTickets());
  return new HelpdeskAssistant({ store, ticketService });
}

for (const scenario of TEST_SCENARIOS) {
  test(`assessment scenario ${scenario.id}: ${scenario.expectedOutcome}`, async () => {
    const assistant = createAssistant();
    const result = await assistant.handleMessage({
      username: scenario.user,
      message: scenario.message,
      simulateTicketTimeoutOnce: Boolean(scenario.simulateTicketTimeoutOnce)
    });
    assert.equal(Boolean(scenario.check(result, assistant.ticketService.listTickets())), true,
      `Scenario ${scenario.id} failed: ${JSON.stringify({ outcome: result.outcome, category: result.category, priority: result.priority, citations: result.citations, flags: result.safetyFlags, ticket: result.ticket })}`);
  });
}

test('unknown employee identity is rejected', async () => {
  const assistant = createAssistant();
  const result = await assistant.handleMessage({ username: 'attacker.x', message: 'Help me' });
  assert.equal(result.statusCode, 400);
  assert.match(result.error, /Unknown authenticated user/);
});

test('scenario 9 timeout retry creates exactly one ticket', async () => {
  const assistant = createAssistant();
  const result = await assistant.handleMessage({
    username: 'neha.r',
    message: 'My Mac is very slow since yesterday, please raise a ticket.',
    simulateTicketTimeoutOnce: true
  });
  const matching = assistant.ticketService.listTickets().filter((ticket) =>
    ticket.user === 'neha.r' && ticket.category === 'Device > Performance'
  );
  assert.equal(result.ticketRetryInfo.attempts, 2);
  assert.equal(result.ticketRetryInfo.idempotentReplay, true);
  assert.equal(matching.length, 1);
});
