import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { behindMessage } from '../redact-exceptions';

void describe('behindMessage', () => {
  const frames = '\n    at climb (/a:1:2)';

  void it('finds the frames behind the longest message that fits', () => {
    const messages = ['', 'Save failed', 'Save failed\n    at noon', 'Save failed twice'];
    assert.equal(behindMessage(`Error: Save failed\n    at noon${frames}`, messages), frames);
    assert.equal(behindMessage(`Save failed${frames}`, messages), frames);
  });

  void it('gives back a stack that goes on with something else', () => {
    const stack = `Error: Save failed for good${frames}`;
    assert.equal(behindMessage(stack, ['Save failed']), stack);
  });

  void it('finds the frames among the messages of a batch', () => {
    const query = 'insert into ticks '.repeat(60_000);
    const other = `${query}another`;
    const messages = [...Array.from({ length: 5000 }, () => other), `${query}this`];
    const stack = `Error: ${query}this${frames}`;

    const start = performance.now();
    assert.equal(behindMessage(stack, messages), frames);
    assert.ok(performance.now() - start < 200);
  });
});
