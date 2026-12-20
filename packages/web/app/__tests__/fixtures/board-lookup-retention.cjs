const { AsyncLocalStorage } = require('node:async_hooks');
const { setImmediate: nextTurn, setTimeout: delay } = require('node:timers/promises');

// Next normally installs this global before loading its async storage modules.
globalThis.AsyncLocalStorage = AsyncLocalStorage;
const { workAsyncStorage } = require('next/dist/server/app-render/work-async-storage.external');
const { workUnitAsyncStorage } = require('next/dist/server/app-render/work-unit-async-storage.external');
const { createRequestStoreForRender } = require('next/dist/server/async-storage/request-store');
const { boardLookupDeadline } = require('../../lib/board-lookup-request.ts');
const { SSR_BACKEND_FETCH_TIMEOUT_MS } = require('../../lib/ssr-fetch-deadline.ts');

const responses = [];
const headers = [];

async function render() {
  // The real request store keeps the response for cookie writes. It also
  // provides the sealed headers used as the deadline cache's weak key.
  const response = { setHeader() {} };
  const store = createRequestStoreForRender(
    { headers: {} },
    response,
    { pathname: '/b/demo', search: '' },
    {},
    {
      tags: [],
    },
  );
  responses.push(new WeakRef(response));
  headers.push(new WeakRef(store.headers));
  await workAsyncStorage.run({ route: '/b/[board_slug]' }, () =>
    workUnitAsyncStorage.run(store, () => boardLookupDeadline('demo')),
  );
}

async function measure() {
  for (let index = 0; index < 32; index++) {
    await render();
  }
  // Use native timers and several event-loop turns. Inspect weak references
  // only at the end so the test itself doesn't keep their targets alive.
  await delay(SSR_BACKEND_FETCH_TIMEOUT_MS + 100);
  for (let pass = 0; pass < 6; pass++) {
    await nextTurn();
    global.gc();
  }
  const surviving = (references) => references.filter((reference) => reference.deref()).length;
  console.log(JSON.stringify({ responses: surviving(responses), headers: surviving(headers) }));
}

void measure();
