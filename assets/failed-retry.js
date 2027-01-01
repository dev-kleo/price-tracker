import { isTrackingError } from "./product-status.js";

export const FAILED_RETRY_KEY = "failedProductRetry";
export const FAILED_RETRY_ALARM = "retry-failed-products";
const totals = () => ({ checked: 0, errors: 0, rendering: 0, skipped: 0, limited: 0, interrupted: 0 });

export function createFailedRetry({ products, queue, check, reference, serialize, onError }) {
  let batch;
  let job;
  const ready = chrome.storage.local.get(FAILED_RETRY_KEY).then((values) => { batch = values[FAILED_RETRY_KEY]; });
  async function save(next) {
    await chrome.storage.local.set({ [FAILED_RETRY_KEY]: next });
    batch = next;
  }

  async function processBatch() {
    // A worker can stop after a marketplace request or price commit but before the progress write.
    // Account for those attempts separately and continue with the products that never started.
    await serialize(async () => {
      if (batch.active.length) {
        await save({ ...batch, active: [], interrupted: batch.interrupted + batch.active.length });
      }
      if (!await chrome.alarms.get(FAILED_RETRY_ALARM)) {
        await chrome.alarms.create(FAILED_RETRY_ALARM, { periodInMinutes: 1 });
      }
    });
    await queue([...batch.pending], async (item, inFlight) => {
      const started = await serialize(async () => {
        if (batch.stopping) return false;
        await save({ ...batch,
          pending: batch.pending.filter(({ id }) => id !== item.id), active: [...batch.active, item.id],
        });
        return true;
      });
      if (!started) return false;
      let outcome;
      try {
        outcome = await check(item, inFlight);
      } catch (error) {
        onError(error);
        outcome = "errors";
      }
      await serialize(() => save({ ...batch,
        active: batch.active.filter((id) => id !== item.id), [outcome]: batch[outcome] + 1,
      }));
      return outcome !== "skipped" && outcome !== "limited";
    });
    await serialize(async () => {
      await save({ ...batch, running: false });
      await chrome.alarms.clear(FAILED_RETRY_ALARM);
    });
  }

  async function resume() {
    await ready;
    if (batch?.running && !job) {
      job = processBatch().catch(onError).finally(() => { job = undefined; });
    }
  }

  async function start() {
    await ready;
    const created = await serialize(async () => {
      if (batch?.running) return false;
      const pending = (await products()).filter(isTrackingError).map(reference);
      if (!pending.length) return false;
      await save({ ...totals(), running: true, total: pending.length, pending, active: [] });
      return true;
    });
    if (created) void (job ?? Promise.resolve()).then(resume).catch(onError);
    return { started: created };
  }

  async function stop() {
    await ready;
    await serialize(async () => {
      if (!batch?.running || batch.stopping) return;
      await save({ ...batch, stopping: true, skipped: batch.skipped + batch.pending.length, pending: [] });
    });
  }

  return { start, resume, stop };
}
