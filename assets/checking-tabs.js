// One lease per extraction tab. The URL marker survives a browser restart when Chrome restores the tab.
const KEY_PREFIX = "priceCheckTab:";
const MARKER = "#price-tracker-check=";
const STAGING = chrome.runtime.getURL("check-tab.html");
const LIMIT = 2;
const owned = new Map();
const interrupted = new Set();
const waiting = [];
let inUse = 0;

const getTab = (id) => chrome.tabs.get(id).catch(() => undefined);
async function profileKeys() {
  const keys = chrome.storage.local.getKeys
    ? await chrome.storage.local.getKeys()
    : Object.keys(await chrome.storage.local.get(null));
  return keys.filter((key) => key.startsWith(KEY_PREFIX));
}
const storageKey = (token) => KEY_PREFIX + token;

async function forget(key) {
  await Promise.all([chrome.storage.local.remove(key), chrome.storage.session.remove(key)]);
}

function tagged(tab, token) {
  return [tab.url, tab.pendingUrl].some((url) => url?.endsWith(MARKER + token));
}

async function removeInactiveTab(id) {
  const tab = await getTab(id);
  if (!tab || tab.active) return;
  try {
    await chrome.tabs.remove(id);
  } catch (error) {
    if (await getTab(id)) throw error;
  }
}

async function recover() {
  const keys = await profileKeys();
  if (!keys.length) return;
  const [known, tabs] = await Promise.all([chrome.storage.session.get(keys), chrome.tabs.query({})]);
  for (const key of keys) {
    const marked = tabs.filter((tab) => tagged(tab, key.slice(KEY_PREFIX.length)));
    const tab = tabs.find((candidate) => candidate.id === known[key]) ?? (marked.length === 1 ? marked[0] : undefined);
    try {
      if (tab && !tab.active) {
        // Ignore observations already queued by a tab from the previous worker.
        interrupted.add(tab.id);
        await removeInactiveTab(tab.id);
      }
      await forget(key);
    } catch (error) {
      console.warn("[OPT] Couldn't remove an interrupted extraction tab", error);
    }
  }
}

export const checkingTabsReady = recover().catch((error) => console.warn("[OPT] Couldn't recover extraction tabs", error));

chrome.tabs.onActivated.addListener(({ tabId }) => {
  interrupted.delete(tabId);
  const lease = owned.get(tabId);
  if (!lease) return;
  lease.abandoned = true;
  void forget(lease.key).catch(() => {});
});

export function ownsCheckingTab(tabId) {
  return owned.has(tabId) || interrupted.has(tabId);
}

async function acquire() {
  if (inUse >= LIMIT) await new Promise((resolve) => waiting.push(resolve));
  else inUse++;
}
function release() {
  const next = waiting.shift();
  if (next) next();
  else inUse--;
}

export async function withCheckingTab(url, canOpenTab, extract) {
  await checkingTabsReady;
  await acquire();
  let tab;
  let lease;
  try {
    await canOpenTab();
    const browserWindow = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
    if (browserWindow?.type !== "normal") throw new Error("No browser window available");
    const token = crypto.randomUUID();
    lease = { key: storageKey(token), abandoned: false };
    await chrome.storage.local.set({ [lease.key]: true });
    // Record ownership before starting a navigation that could redirect or wake a new worker.
    await canOpenTab();
    tab = await chrome.tabs.create({ windowId: browserWindow.id, url: STAGING + MARKER + token, active: false });
    owned.set(tab.id, lease);
    await chrome.storage.session.set({ [lease.key]: tab.id });
    await canOpenTab();
    const destination = new URL(url);
    destination.hash = MARKER + token;
    const assertOwned = () => {
      if (lease.abandoned) throw new Error("The extraction tab was selected");
    };
    assertOwned();
    await chrome.tabs.update(tab.id, { url: destination.href });
    const result = await extract(tab.id, assertOwned);
    assertOwned();
    return result;
  } finally {
    try {
      if (tab && !lease.abandoned) await removeInactiveTab(tab.id);
      if (lease) await forget(lease.key);
    } finally {
      if (tab) owned.delete(tab.id);
      release();
    }
  }
}
