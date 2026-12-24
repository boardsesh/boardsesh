// The sweep runs every minute, and a run has to end before the next one, also when
// every call times out.
const TIME_MS = 40_000;
const AT_ONCE = 8;

/**
 * Does `work` for each row, a few at a time, until the time is up. One slow or
 * failing row must not hold up the rest. Returns how many failed.
 */
export async function workThrough<Row>(rows: Row[], work: (row: Row) => Promise<unknown>, atOnce = AT_ONCE) {
  const waiting = [...rows];
  const deadline = Date.now() + TIME_MS;
  let failures = 0;
  const doSome = async () => {
    for (let row = waiting.pop(); row && Date.now() < deadline; row = waiting.pop()) {
      await work(row).catch(() => {
        failures += 1;
      });
    }
  };
  await Promise.all(Array.from({ length: atOnce }, doSome));
  return failures;
}
