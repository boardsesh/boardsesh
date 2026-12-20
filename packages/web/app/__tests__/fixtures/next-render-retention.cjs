const { AsyncLocalStorage } = require('node:async_hooks');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { runInThisContext } = require('node:vm');

// Exercise the installed production renderer. The Next package embeds React's
// server implementation in a private module with no public cleanup hook.
const source = readFileSync(require.resolve('next/dist/compiled/next-server/app-page-turbo.runtime.prod.js'), 'utf8');
const expression = source.match(
  /\.cacheController\.abort\(([^\n;]*?This render completed successfully\.[^\n;]*?)\),null!==/,
);
assert.ok(expression);
const complete = runInThisContext(`(controller) => controller.abort(${expression[1]})`);
const storage = new AsyncLocalStorage();
const signals = [];
const markers = [];

function render() {
  const marker = {};
  markers.push(new WeakRef(marker));
  storage.run(marker, () => {
    setImmediate(() => {
      const controller = new AbortController();
      signals.push(controller.signal);
      complete(controller);
    });
  });
}

async function measure() {
  for (let index = 0; index < 100; index++) {
    render();
  }
  await nextTurn();
  await nextTurn();
  global.gc();
  global.gc();
  // Reading Error.stack before the collection would itself release the frames.
  assert.equal(signals.length, 100);
  for (const signal of signals) {
    assert.ok(signal.aborted);
    assert.ok(signal.reason instanceof Error);
    assert.equal(
      signal.reason.message,
      'This render completed successfully. All cacheSignals are now aborted to allow clean up of any unused resources.',
    );
  }
  console.log(markers.filter((marker) => marker.deref()).length);
}
void measure();
