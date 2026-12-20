const { AsyncLocalStorage } = require('node:async_hooks');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { boardLookupSignal } = require('../../board-lookup-deadline.ts');

// Model the Next request store that owns headers and a completed render.
// Timeout resources inherit this store even after the request returns.
const requests = new AsyncLocalStorage();
const markers = [];
function render() {
  const request = { headers: new Headers(), marker: {} };
  markers.push(new WeakRef(request.marker));
  requests.run(request, () => {
    boardLookupSignal(request.headers, 'wall');
  });
}

async function measure() {
  for (let index = 0; index < 100; index++) {
    render();
  }
  // Native timeout finalizers run between turns, after the signal is collected.
  for (let turn = 0; turn < 6; turn++) {
    await nextTurn();
    global.gc();
  }
  console.log(markers.filter((marker) => marker.deref()).length);
}
void measure();
