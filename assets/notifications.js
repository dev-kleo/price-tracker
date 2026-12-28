import { f as money } from "./history-BX7UDuAK.js";

export const NOTIFICATION_STORE = "notificationEvents";
const DAY = 864e5;
const RETENTION = 30 * DAY;
const MAX_EVENTS = 1000;
const MAX_DIGEST_ITEMS = 100;
const MIGRATED = "notification-digest-v1";

export function createNotificationStore(db) {
  const store = db.createObjectStore(NOTIFICATION_STORE, { keyPath: "id" });
  store.createIndex("createdAt", "at");
  store.createIndex("state", "state");
}

// These conditions describe the same price transition. Keep each configured reason in one notice.
export async function priceReasons(previous, product, settings, readHistory, now) {
  if (!previous || (previous.historyPriceKind ?? "unknown") !== product.historyPriceKind ||
      product.currentPrice >= previous.currentPrice) return [];
  const reasons = [];
  const drop = (previous.currentPrice - product.currentPrice) / previous.currentPrice * 100;
  if (settings.dropPercent > 0 && drop >= settings.dropPercent) {
    reasons.push({ type: "drop", title: `Цена снизилась на ${Math.round(drop)}%` });
  }
  if (settings.notifyLow && product.currentPrice < previous.lowestPrice) {
    reasons.push({ type: "lowest", title: "Минимальная цена за всё время" });
  }
  if (settings.alertLowDays > 0 && now - (product.createdAt ?? now) >= settings.alertLowDays * DAY / 2) {
    const points = await readHistory(settings.alertLowDays);
    if (points.length && points.every(({ price }) => product.currentPrice < price)) {
      reasons.push({ type: "period-low", title: `Минимальная цена за ${settings.alertLowDays} дн.` });
    }
  }
  if (settings.alertBelowHighPct > 0 && now - (product.createdAt ?? now) >= 7 * DAY) {
    const points = await readHistory(90);
    const high = points.reduce((highest, { price }) => Math.max(highest, price), previous.currentPrice);
    const threshold = high * (1 - settings.alertBelowHighPct / 100);
    if (product.currentPrice <= threshold && previous.currentPrice > threshold) {
      reasons.push({ type: "below-high", title: `Цена на ${settings.alertBelowHighPct}% ниже максимума за 90 дн.` });
    }
  }
  return reasons;
}

function eventRecord(product, transition, type, title, msg, state) {
  return {
    id: `${product.id}:${transition.id}:${type}`,
    productId: product.id,
    transitionId: transition.id,
    from: transition.from,
    to: product.currentPrice,
    type, title, msg, state, at: transition.at,
  };
}

export function priceEvent(product, transition, reasons, digest) {
  return {
    ...eventRecord(product, transition, "price", reasons[0].title,
      [product.title, `${money(transition.from)} → ${money(product.currentPrice)}`,
        ...reasons.slice(1).map(({ title }) => title)].join("\n"), digest ? "digest" : "pending"),
    reasons,
  };
}

export function stockEvent(product, transition, digest) {
  return eventRecord(product, transition, "stock", "Товар снова в наличии",
    `${product.title}\n${money(product.currentPrice)}`, digest ? "digest" : "pending");
}

export function targetEvent(product, transition) {
  return eventRecord(product, transition, "target", "Целевая цена достигнута",
    `${product.title}\n${money(product.currentPrice)} — ваша цель ${money(product.targetPrice)}`, "pending");
}

export function targetReached(product) {
  return product.availability === "available" && product.status !== "unavailable" &&
    product.targetPrice !== undefined && product.targetAlertArmed === true && product.currentPrice <= product.targetPrice;
}

export function notificationQueue({ open, request, committed, enabled }) {
  let work = Promise.resolve();
  let initializing;

  function serialize(operation) {
    const next = work.then(operation);
    work = next.catch(() => {});
    return next;
  }

  async function prune(store) {
    const events = await request(store.index("createdAt").getAll());
    const expiredBefore = Date.now() - RETENTION;
    const digestItems = events.filter((event) => event.state === "digest");
    const discardDigest = new Set(digestItems.slice(0, Math.max(0, digestItems.length - MAX_DIGEST_ITEMS)).map((event) => event.id));
    const retained = events.filter((event) => event.at >= expiredBefore && !discardDigest.has(event.id));
    const keep = new Set(retained.slice(-MAX_EVENTS).map((event) => event.id));
    for (const event of events) if (!keep.has(event.id)) store.delete(event.id);
  }

  // Register each key at most once, in the caller's product/history transaction.
  async function add(tx, events) {
    const store = tx.objectStore(NOTIFICATION_STORE);
    for (const event of events) {
      if (await request(store.getKey(event.id)) === undefined) store.add(event);
    }
    await prune(store);
  }

  function initialize() {
    initializing ??= (async () => {
      const { digest: legacy = [] } = await chrome.storage.local.get("digest");
      const db = await open();
      const tx = db.transaction([NOTIFICATION_STORE, "metadata"], "readwrite");
      const done = committed(tx);
      const metadata = tx.objectStore("metadata");
      if (!await request(metadata.get(MIGRATED))) {
        const events = (Array.isArray(legacy) ? legacy : []).slice(-MAX_DIGEST_ITEMS).flatMap((entry, index) =>
          entry && typeof entry.title === "string" && typeof entry.msg === "string" ? [{
            id: `legacy-digest:${index}`, type: "legacy", title: entry.title, msg: entry.msg,
            at: Number.isFinite(entry.at) ? entry.at : Date.now(), state: "digest",
          }] : []);
        await add(tx, events);
        metadata.put({ key: MIGRATED, value: true });
      } else {
        await prune(tx.objectStore(NOTIFICATION_STORE));
      }
      await done;
    })().catch((error) => { initializing = undefined; throw error; });
    return initializing;
  }

  async function pendingDigest() {
    const db = await open();
    const events = await request(db.transaction(NOTIFICATION_STORE).objectStore(NOTIFICATION_STORE).index("state").getAll("digest"));
    return events.sort((a, b) => a.at - b.at);
  }

  // Keep the existing local digest view in sync. The outbox remains the source of truth.
  async function mirrorDigest() {
    const digest = (await pendingDigest()).map(({ id, title, msg, at }) => ({ id, title, msg, at }));
    await chrome.storage.local.set({ digest }).catch((error) => console.warn("[OPT] Digest view update failed", error));
  }

  async function claim() {
    const db = await open();
    const tx = db.transaction(NOTIFICATION_STORE, "readwrite");
    const done = committed(tx);
    const store = tx.objectStore(NOTIFICATION_STORE);
    const pending = await request(store.index("state").getAll("pending"));
    const event = pending.sort((a, b) => a.at - b.at)[0];
    if (event) store.put({ ...event, state: "attempted" });
    await done;
    return event;
  }

  async function mark(event, state) {
    const db = await open();
    const tx = db.transaction(NOTIFICATION_STORE, "readwrite");
    const done = committed(tx);
    const store = tx.objectStore(NOTIFICATION_STORE);
    if (await request(store.getKey(event.id))) store.put({ ...event, state });
    await done;
  }

  async function deliverPending() {
    let event;
    while ((event = await claim())) {
      if (!await enabled()) {
        await mark(event, "skipped");
        continue;
      }
      // An attempted delivery stays terminal across restarts. The browser API and IndexedDB cannot commit together.
      try {
        await chrome.notifications.create(event.id, {
          type: "basic", iconUrl: chrome.runtime.getURL("icon128.png"),
          title: event.title, message: event.msg, priority: event.type === "target" ? 2 : 1,
          ...(event.type === "target" ? { requireInteraction: true } : {}),
        });
      } catch {
        await mark(event, "failed");
        continue;
      }
      await mark(event, "delivered");
      if (event.type === "target") {
        await chrome.action.setBadgeBackgroundColor({ color: "#d93025" }).catch(() => {});
        await chrome.action.setBadgeText({ text: "!" }).catch(() => {});
      }
    }
  }

  async function batchDigest() {
    const notificationsEnabled = await enabled();
    const db = await open();
    const tx = db.transaction(NOTIFICATION_STORE, "readwrite");
    const done = committed(tx);
    const store = tx.objectStore(NOTIFICATION_STORE);
    await prune(store);
    const events = await request(store.index("state").getAll("digest"));
    events.sort((a, b) => a.at - b.at);
    if (events.length) {
      const id = notificationsEnabled ? `digest:${crypto.randomUUID()}` : undefined;
      for (const event of events) store.put({ ...event, state: id ? "batched" : "skipped", batchId: id });
      if (id) {
        const lines = events.slice(0, 6).map(({ msg, title, reasons }) => {
          const extra = reasons?.slice(1).map((reason) => reason.title) ?? [];
          return `${msg.split("\n")[0]} — ${[title, ...extra].join(", ")}`;
        });
        if (events.length > 6) lines.push(`…ещё ${events.length - 6}`);
        await add(tx, [{
          id, type: "digest-summary", title: `Дайджест цен: ${events.length}`,
          msg: lines.join("\n"), at: Date.now(), state: "pending",
        }]);
      }
    }
    await done;
  }

  function flush() {
    return serialize(async () => {
      await initialize();
      await mirrorDigest();
      await deliverPending();
    });
  }

  function digest() {
    return serialize(async () => {
      await initialize();
      await batchDigest();
      await mirrorDigest();
      await deliverPending();
    });
  }

  return { add, initialize, flush, digest };
}
