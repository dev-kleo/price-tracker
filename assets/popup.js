import { folderTree, MAX_FOLDER_DEPTH, MAX_FOLDER_NAME } from "./folder-tree.js";
import { STR } from "./i18n.js";
import { FAILED_RETRY_KEY } from "./failed-retry.js";
import { isTrackingError as isErrored, isUnavailable } from "./product-status.js";
import { MARKETPLACE_LABELS, marketplaceOf, marketplaceFromUrl } from "./marketplace-ui.js";
import { byRecentUpdate, DEFAULT_FOLDER_SORT, FOLDER_SORT_MODES, hasMixedPriceGroups, sortFolderProducts, validFolderSort } from "./product-sort.js";
import { setLang, money, pct, dateShort, dateLong, dateTime, minutesAgo, highlight } from "./format.js";
import { Spring, drag, project, rubber, clamp, pressFeedback, elastic, countUp, openSheet, openPopover, toast, reduced } from "./motion.js";
import { renderChart } from "./charts.js";
import { shouldShowRate, reviewUrl } from "./rate.js";
import { h, icon, roundButton, segmented, switchRow, numberRow, group, sectionTitle, emptyState, skeletonRows } from "./ui.js";

/* =============================================================== constants */
const DAY = 864e5;
const IN_TAB = new URLSearchParams(location.search).has("tab") || Boolean(await chrome.tabs.getCurrent().catch(() => undefined));
const SIZE_LIMITS = { w: [340, 800], h: [400, 600] }; // Chrome may grant less than its 800 × 600 maximum.
const DEFAULT_SIZE = { w: 420, h: 600 };
const DEFAULTS = { checkIntervalMinutes: 60, notificationsEnabled: true, dropPercent: 0, notifyLow: true, notifyStock: true, globalPause: false, useFetch: false, alertLowDays: 0, alertBelowHighPct: 0, digestMode: false, showRegularPrice: true, showSavingsPanel: true, theme: "auto" };
const STORE_URL = "https://chromewebstore.google.com/detail/dodppojnnlcmbjeenenmpalmiikkmfkh";
const GROUP_CAP_THRESHOLD = 10, GROUP_DEFAULT_SELECTED = 8; // groups bigger than 10 open with the first 8 lines selected
const PARALLAX = 28; // % the covered screen slides while a new one pushes in
const NO_SWIPE = 'a, button, input, textarea, select, label, summary, [contenteditable], [tabindex]:not([tabindex="-1"]), .chart-host, .sheet, .popover, [data-nodrag]';
const COLORS = Array.from({ length: 10 }, (_, i) => `var(--chart-${i + 1})`);

/* ==================================================================== state */
const state = {
  lang: "ru", theme: "auto", tab: "products", loaded: false,
  products: [], insights: null, savingsSummary: null, folders: [], health: {}, settings: { ...DEFAULTS },
  q: "", seg: "all", sort: "recent", store: "all", status: "any", refreshingAll: false,
  failedRetry: null, retryStarting: false, retryStartError: false,
  share: { firstRunAt: 0, dismissed: false, hiddenUntil: 0 },
  rate: { done: false }, ae: false, shared: undefined, tabKind: "unknown",
};
const t = () => STR[state.lang];
const send = (type, payload = {}) => chrome.runtime.sendMessage({ type, ...payload }).then((res) => {
  if (res && typeof res === "object" && typeof res.error === "string") throw Object.assign(new Error(res.error), { code: res.errorCode });
  return res;
});
const debounce = (fn, ms) => { let id = 0; return (...a) => { clearTimeout(id); id = setTimeout(() => fn(...a), ms); }; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function applyTheme(theme) {
  state.theme = ["light", "dark"].includes(theme) ? theme : "auto";
  const el = document.documentElement;
  if (state.theme === "auto") delete el.dataset.theme; else el.dataset.theme = state.theme;
  try { localStorage.setItem("pt-theme", state.theme); } catch { /* storage may be unavailable */ }
}
try { applyTheme(localStorage.getItem("pt-theme") ?? "auto"); } catch { /* first paint without a saved theme */ }

/* ============================================================ product facts */
const insightOf = (p) => state.insights?.byId?.[p.id];
const isPaused = (p) => p.trackingStatus === "paused";
const isTargetReached = (p) => p.targetPrice !== undefined && p.currentPrice <= p.targetPrice && !isUnavailable(p);
const marketplaceName = (store) => ({ ozon: t().storeOzon, wb: t().storeWb, ym: t().storeYm, ae: t().storeAe })[store] ?? t().storeUnknown;
const storeName = (p) => marketplaceName(marketplaceOf(p));
const kindOf = (p) => (p.historyPriceKind === "ozon_card" ? "ozon_card" : "unknown");
const lastSeenAt = (p) => p.lastSuccessfulCheckAt ?? p.updatedAt ?? Date.now();
const imageOf = (p) => (typeof p.imageUrl === "string" && p.imageUrl.startsWith("https://") ? p.imageUrl : null);
function checkErrorText(code, fallback) {
  const { renderTabHint, checkTemporary, checkBlocked, checkPermission } = t();
  return ({ rendering_required: renderTabHint, temporary_check_failure: checkTemporary, price_not_found: t().checkUnverified,
    blocked: checkBlocked, marketplace_permission: checkPermission })[code] ?? fallback;
}

/** "Lowest in 60 days": true only when the history covers 60 days and today's price is the lowest of them and was higher before. */
function isLow60(p, mine) {
  const start = Date.now() - 60 * DAY;
  if (isUnavailable(p) || !mine.length || mine[0].timestamp > start || !Number.isFinite(p.currentPrice)) return false;
  return mine.every((point) => point.timestamp < start || point.price >= p.currentPrice) &&
    mine.some((point) => point.timestamp >= start && point.price > p.currentPrice);
}

/** Approximate time until the next automatic re-check of a failed product (the check runs on the alarm schedule). */
function retryText(p) {
  const interval = Math.max(30, Number(state.settings.checkIntervalMinutes) || 60);
  const waitMin = (p.errorStreak ?? 0) >= 5 ? Math.max(interval, 360) : interval;
  const left = Math.max(1, Math.ceil(((p.lastCheckedAt ?? Date.now()) + waitMin * 60000 - Date.now()) / 60000));
  return left >= 60 ? t().unitHour(Math.round(left / 60)) : t().unitMin(left);
}

/* ============================================================== data access */
let folderSortRevision = 0;
const folderSortChanges = new Map();
function foldersWithSortChanges(folders, since) {
  return folders.map((folder) => {
    const change = folderSortChanges.get(folder.id);
    return change?.revision > since ? { ...folder, sortMode: change.mode } : folder;
  });
}
async function loadProducts() {
  const sortRevision = folderSortRevision;
  const [products, insights, folders, health] = await Promise.all([
    send("GET_PRODUCTS").catch(() => []), send("GET_INSIGHTS").catch(() => null), send("GET_FOLDERS").catch(() => []),
    chrome.storage.local.get("health").then((r) => r.health ?? {}).catch(() => ({})),
  ]);
  Object.assign(state, { products: products ?? [], insights, savingsSummary: insights?.summary,
    folders: foldersWithSortChanges(folders ?? [], sortRevision), health, loaded: true });
}
function renderDataViews() { renderRoot(); for (const screen of stack) if (screen.refresh) screen.render(); }
async function reload() { await loadProducts(); renderDataViews(); }
async function refreshFolderViews() {
  const sortRevision = folderSortRevision;
  const [products, folders] = await Promise.all([send("GET_PRODUCTS"), send("GET_FOLDERS")]);
  Object.assign(state, { products, folders: foldersWithSortChanges(folders, sortRevision) });
  renderDataViews();
}
const folderViewsChanged = debounce(() => {
  if (state.loaded) refreshFolderViews().catch(() => {});
}, 100);
chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "CHECK_BATCH_CHANGED") void syncBatchStatus();
  if (message?.type === "FOLDERS_CHANGED") folderViewsChanged();
  if (message?.type === "FOLDER_SORT_CHANGED" && validFolderSort(message.mode)) applyFolderSort(message.folderId, message.mode);
  if (message?.type === "FOLDER_PRODUCT_CHECKED") {
    checkedFolderProducts.set(message.id, message.folderId);
    if (stack.some((screen) => screen.kind === "folder" && screen.folderId === message.folderId)) refreshCheckedFolderProducts();
  }
});
async function saveSettings(patch) { Object.assign(state.settings, patch); await chrome.storage.sync.set(patch); }

/* ================================================================= the shell */
const app = h("div", { class: "app" });
const stage = h("div", { class: "stage" });
const layer = h("div", { class: "layer" });
const tabbar = h("nav", { class: "tabbar", role: "tablist", "aria-label": "Разделы" });
const stack = []; // pushed screens (logical stack; elements may still be animating out)
let leavingScreen;

function makeScreen(kind) {
  const el = h("section", { class: `screen ${kind}` });
  const scroll = h("div", { class: "scroll" });
  const content = h("div", { class: "content" });
  scroll.append(content);
  const dim = h("div", { class: "dim" });
  el.append(scroll, dim);
  if (!IN_TAB && kind !== "root") elastic(scroll, content);
  return { el, scroll, content, dim, kind };
}
const rootScreen = makeScreen("root");
pressFeedback(app);

function place(s, p) {
  s.el.style.transform = p === 0 ? "" : `translate3d(${(p * 100).toFixed(3)}%, 0, 0)`;
  const pb = clamp(p, 0, 1), below = s.below;
  below.el.style.transform = pb >= 1 ? "" : `translate3d(${(-(1 - pb) * PARALLAX).toFixed(3)}%, 0, 0)`;
  below.dim.style.opacity = String(1 - pb);
  if (s.first) tabbar.style.transform = pb >= 1 ? "" : `translate3d(0, ${((1 - pb) * 120).toFixed(2)}%, 0)`;
}
function release(s) {
  s.stopDrag?.();
  s.sp.cancel();
  s.el.remove();
  s.below.el.style.transform = "";
  s.below.dim.style.opacity = "0";
  if (s.first && !stack.length) tabbar.style.transform = "";
  if (leavingScreen === s) leavingScreen = undefined;
}

function canSwipeBack(s, event) {
  if (s !== stack.at(-1) || document.fullscreenElement || event.target.closest(NO_SWIPE)) return false;
  const { clientX: x, clientY: y } = event;
  if (IN_TAB) {
    // The full-width root receives swipes outside the centered panel.
    const inset = x - s.el.getBoundingClientRect().left;
    if (layer.childElementCount || (x > 22 && (inset < 0 || inset > 22))) return false;
  }
  const scrollbarWidth = s.scroll.offsetWidth - s.scroll.clientWidth;
  if (scrollbarWidth > 0 && x >= s.scroll.getBoundingClientRect().right - scrollbarWidth) return false;
  if (event.pointerType !== "mouse") return true;
  if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return false;
  // Leave native text selection available on the popup's labels and descriptions.
  const range = document.caretRangeFromPoint(x, y);
  if (!(range?.startContainer instanceof Text) || !range.startContainer.data.trim()) return true;
  range.selectNodeContents(range.startContainer);
  return ![...range.getClientRects()].some((rect) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom);
}

/** Push a screen: it slides in along the path it leaves on, and an interrupted slide continues from where it is. */
function push(spec) {
  if (leavingScreen) release(leavingScreen);
  const s = Object.assign(makeScreen(spec.kind), spec);
  s.below = stack.at(-1) ?? rootScreen; s.first = stack.length === 0;
  if (s.below.sp?.running || s.below.sp?.x) s.below.sp.set(0);
  s.navbar = h("nav", { class: "navbar" },
    h("button", { class: "back", type: "button", "aria-label": t().ariaBack, onclick: () => pop() }, icon("back"), h("span", { class: "back-text" }, spec.backLabel ?? t().back)));
  s.el.prepend(s.navbar);
  s.render = () => { const top = s.scroll.scrollTop; s.content.replaceChildren(...s.build(s).filter(Boolean)); s.scroll.scrollTop = top; };
  s.render();
  stage.append(s.el); stack.push(s);
  s.sp = new Spring(1, { onUpdate: (p) => place(s, p) });
  if (reduced()) {
    s.el.classList.add("fade-in");
    s.sp.set(0);
  } else {
    s.sp.set(1);
    requestAnimationFrame(() => { if (stack.at(-1) === s) s.sp.to(0); });
  }

  // swipe right to go back: 1:1 with the pointer from where the screen is now (so a grab mid-slide does not jump), rubber band on the other side
  let base = 0;
  s.stopDrag = drag(IN_TAB ? document.getElementById("root") : s.el, {
    axis: "x",
    directionRatio: 1.5,
    canStart: (event) => canSwipeBack(s, event),
    onStart: () => { base = s.sp.x; s.sp.cancel(); },
    onMove: (d) => {
      if (s !== stack.at(-1)) return;
      const w = s.el.offsetWidth || 1, pos = base + d / w;
      s.sp.set(pos >= 0 ? pos : -rubber(-pos * w, 48) / w);
    },
    onEnd: ({ d, v, cancelled }) => {
      if (s !== stack.at(-1)) return;
      const w = s.el.offsetWidth || 1;
      const commit = !cancelled && (IN_TAB ? d >= Math.min(96, w * 0.3) : project(base * w + d, v) > w * 0.5 || (v > 500 && d > 24));
      const motion = {
        velocity: cancelled ? 0 : v / w,
        damping: Math.abs(v) > 600 ? parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--spring-flick-damping")) || 0.78 : undefined,
      };
      if (commit) pop(motion);
      else s.sp.to(0, motion);
    },
  });
  return s;
}
function pop(motion) {
  if (leavingScreen) release(leavingScreen);
  const s = stack.pop();
  if (!s) return;
  s.stopDrag?.();
  leavingScreen = s;
  s.sp.onRest = () => release(s);
  if (reduced()) { release(s); return; }
  s.sp.to(1, motion);
}
function popToRoot() {
  if (leavingScreen) release(leavingScreen);
  while (stack.length) release(stack.pop());
  tabbar.style.transform = "";
}

/* ============================================================ common pieces */
function thumbOf(p, store, { error = false, storeInCaption = false } = {}) {
  const badgeLabel = store ? marketplaceName(store) : null;
  const fallback = () => h("span", { class: "thumb-letter", "aria-hidden": "true" }, (productTitle(p)?.[0] ?? "?").toUpperCase());
  const url = imageOf(p);
  const artwork = error ? icon("alert") : url ? h("img", { src: url, alt: "", loading: "lazy", referrerPolicy: "no-referrer",
    onerror: (event) => event.currentTarget.replaceWith(fallback()) }) : fallback();
  const identity = badgeLabel && !storeInCaption ? { role: "img", "aria-label": badgeLabel } : { "aria-hidden": "true" };
  return h("span", { class: `thumb product-thumb${error ? " warn" : ""}`, title: badgeLabel,
    onmousedown: (event) => { if (event.button === 1) event.preventDefault(); },
    onauxclick: (event) => {
      if (event.button !== 1) return;
      event.preventDefault();
      event.stopPropagation();
      if (store) void send("OPEN_PRODUCT_SHORTCUT", { id: p.id }).catch(() => {});
    }, ...identity }, artwork,
    store ? h("span", { class: `marketplace-badge ${store}`, "aria-hidden": "true" }, MARKETPLACE_LABELS[store]) : null);
}

const productTitle = (p) => typeof p.title === "string" ? p.title.trim() : "";
function productRow(p, showQuote = false) {
  const gone = isUnavailable(p), err = isErrored(p), ins = insightOf(p);
  const store = marketplaceOf(p);
  const quote = showQuote && (kindOf(p) === "ozon_card" ? t().card : p.priceBadge === "pay" ? t().payLabel : null);
  const errorCaption = p.lastErrorCode === "rendering_required" ? t().renderTabNeeded
    : `${t().capError} · ${t().retryIn(retryText(p))}`;
  const status = gone ? t().capGone(dateShort(p.unavailableSince ?? lastSeenAt(p))) : err ? errorCaption
    : isPaused(p) ? t().capPaused : isTargetReached(p) ? t().capTarget : ins?.low60 ? t().capLow60 : t().capTracked;
  const lead = quote || (!gone && !err ? marketplaceName(store) : null);
  const caption = lead ? `${lead} · ${status}` : status;
  const chg = !gone && !err && ins && Math.abs(ins.chg30 ?? 0) >= 0.001 ? ins.chg30 : null;
  return h("button", { class: `row product${gone ? " gone" : ""}${err ? " err" : ""}`, type: "button", dataset: { id: p.id }, onclick: () => openDetail(p.id) },
    thumbOf(p, store, { error: err, storeInCaption: !gone && !err }),
    h("span", { class: "row-main" }, h("span", { class: "row-title" }, productTitle(p) || t().untitledProduct), h("span", { class: "row-cap" }, caption)),
    h("span", { class: "row-end" },
      h("span", { class: `row-price num${gone ? " stale" : ""}` }, Number.isFinite(p.currentPrice) && p.currentPrice > 0 ? money(p.currentPrice, p.currency ?? "RUB") : "—"),
      chg !== null ? h("span", { class: `chg num ${chg < 0 ? "drop" : "rise"}` }, pct(chg)) : null));
}

function renderProductList(host, list, { empty, showQuote = false } = {}) {
  host.replaceChildren();
  if (!state.loaded) { host.append(skeletonRows()); return; }
  if (!list.length) { host.append(empty ?? emptyState(t().emptyNothing, t().emptyReset, resetFilters)); return; }
  host.append(group(...list.map((product) => productRow(product, showQuote))));
}

/* ==================================================== filtering and sorting */
const SEG = { all: () => true, dropped: (p) => (insightOf(p)?.drop30 ?? 0) > 0, gone: isUnavailable, errors: isErrored };
const SORTS = {
  recent: byRecentUpdate,
  drop: (a, b) => (insightOf(a)?.chg30 ?? 0) - (insightOf(b)?.chg30 ?? 0),
  low: (a, b) => a.currentPrice - b.currentPrice,
  target: (a, b) => Number(isTargetReached(b)) - Number(isTargetReached(a)),
  name: (a, b) => productTitle(a).localeCompare(productTitle(b), state.lang),
};
function visibleProducts() {
  const q = state.q.trim().toLowerCase();
  return state.products.filter((p) => SEG[state.seg](p)
    && (!q || productTitle(p).toLowerCase().includes(q) || String(p.id).includes(q))
    && (state.store === "all" || marketplaceOf(p) === state.store)
    && (state.status === "any" || (state.status === "paused" ? isPaused(p) : isTargetReached(p)))).sort(SORTS[state.sort]);
}
function resetFilters() { Object.assign(state, { q: "", seg: "all", store: "all", status: "any", sort: "recent" }); renderRoot({ keepScroll: false }); }
const counts = () => Object.fromEntries(Object.keys(SEG).map((k) => [k, state.products.filter((p) => SEG[k](p)).length]));

/* ================================================================ root tabs */
const TABS = [["products", "tag", () => t().tabProducts], ["folders", "folder", () => t().tabFolders], ["alerts", "bell", () => t().tabAlerts]];
function renderTabbar() {
  tabbar.replaceChildren(...TABS.map(([id, ic, label]) => h("button", { class: "tab", type: "button", role: "tab", "aria-selected": String(state.tab === id), tabIndex: state.tab === id ? 0 : -1, onclick: () => switchTab(id) }, icon(ic), h("span", {}, label()))));
}
const fade = new Spring(1, { response: 0.25, onUpdate: (v) => { rootScreen.content.style.opacity = String(clamp(v, 0, 1)); } });
function switchTab(id) {
  if (state.tab === id) { rootScreen.scroll.scrollTo({ top: 0, behavior: reduced() ? "auto" : "smooth" }); return; }
  state.tab = id; renderTabbar(); renderRoot({ keepScroll: false }); fade.set(0.001); fade.to(1);
}
function renderRoot({ keepScroll = true } = {}) {
  const top = rootScreen.scroll.scrollTop;
  const nodes = state.tab === "folders" ? foldersTab() : state.tab === "alerts" ? alertsTab() : productsTab();
  rootScreen.content.replaceChildren(...nodes.filter(Boolean));
  rootScreen.scroll.scrollTop = keepScroll ? top : 0;
}

/* -------------------------------------------------------------- products tab */
let productsUi = null;
function productsTab() {
  const last = Math.max(0, ...state.products.map((p) => p.lastCheckedAt ?? 0));
  const status = state.refreshingAll ? t().checkingAll : last ? t().updated(minutesAgo(last)) : "";
  const sc = counts();
  const seg = segmented({
    label: t().appTitle, value: state.seg, onChange: (id) => { state.seg = id; renderList(); },
    items: [["all", t().segAll], ["dropped", t().segDropped], ["gone", t().segGone], ["errors", t().segErrors]].map(([id, text]) => ({ id, text, count: sc[id] })),
  });
  const listHost = h("div", { class: "list-host" });
  const retryButton = h("button", { class: "pill tint small retry-failed-button", type: "button", onclick: retryFailedProducts });
  const retryStatus = h("p", { class: "caption retry-failed-status", role: "status", "aria-atomic": "true" });
  const retryPanel = h("div", { class: "retry-failed" }, retryButton, retryStatus);
  const savings = savingsCard();
  const savingsAnchor = document.createComment("savings panel");
  productsUi = { listHost, seg, retryButton, retryStatus, retryPanel, savings, savingsAnchor };
  const search = h("input", { class: "search-input", type: "search", placeholder: t().searchPh, value: state.q, "aria-label": t().searchPh, autocomplete: "off" });
  const clear = roundButton("close", t().clearSearch, () => { state.q = ""; search.value = ""; clear.hidden = true; renderList(); search.focus(); }, "small");
  clear.hidden = !state.q;
  const updateMatches = debounce(renderList, 120);
  search.addEventListener("input", () => {
    state.q = search.value;
    clear.hidden = !state.q;
    updateMatches();
  });
  const nodes = [
    h("div", { class: "topbar" }, h("span", { class: "status-line", role: "status" }, status),
      h("button", { class: "pill tint small stop-checks", type: "button", hidden: !state.refreshingAll && !state.failedRetry?.running,
        onclick: stopChecks }, t().stopChecks), topActions()),
    h("h1", { class: "title" }, t().appTitle),
    ...banners(), savings, savingsAnchor, sharedCard(), rateCard(),
    h("div", { class: "searchrow" }, h("label", { class: "field" }, icon("search", "icon field-icon"), search, clear), roundButton("filter", t().filtersBtn, openFilterSheet)),
    seg.el, retryPanel, listHost, rateVisible() ? null : shareLine(),
  ];
  renderList();
  return nodes;
}
function renderList() {
  if (!productsUi) return;
  const list = visibleProducts();
  let empty = null;
  if (state.loaded && !state.products.length) empty = emptyOnboarding();
  else if (state.loaded && !list.length && !state.q && state.store === "all" && state.status === "any") {
    const msg = { dropped: t().emptyDropped, gone: t().emptyGone, errors: t().emptyErrors }[state.seg];
    if (msg) empty = emptyState(msg, t().showAllProducts, () => { state.seg = "all"; renderRoot(); });
  }
  renderProductList(productsUi.listHost, list, { empty });
  const sc = counts();
  productsUi.seg.setCounts(sc); productsUi.seg.setValue(state.seg);
  renderFailedRetry(sc.errors);
}

const retryResults = ["checked", "errors", "rendering", "skipped", "limited", "interrupted"];
const retryProcessed = (batch) => retryResults.reduce((sum, result) => sum + (batch?.[result] ?? 0), 0);

function renderFailedRetry(eligible = state.products.filter(isErrored).length) {
  if (!productsUi || state.tab !== "products") return;
  const { retryPanel, retryButton, retryStatus } = productsUi;
  updateStopButton();
  const batch = state.failedRetry;
  retryPanel.hidden = state.seg !== "errors" || !(eligible || batch?.total || state.retryStartError);
  retryButton.hidden = !eligible && !batch?.running;
  retryButton.setAttribute("aria-disabled", String(state.retryStarting || !!batch?.running));
  const copy = t().failedRetry;
  retryButton.textContent = copy.button(batch?.running ? batch.total : eligible);
  const message = state.retryStartError ? copy.startError : batch?.running
    ? copy.progress(retryProcessed(batch), batch.total)
    : batch?.total ? [
      copy.checked(batch.checked), copy.errors(batch.errors),
      ...retryResults.slice(2).filter((key) => batch[key]).map((key) => copy[key](batch[key])),
    ].join(" · ") : "";
  if (retryStatus.textContent !== message) retryStatus.textContent = message;
  retryStatus.hidden = !message;
}

async function retryFailedProducts() {
  if (state.retryStarting || state.failedRetry?.running) return;
  state.retryStarting = true;
  state.retryStartError = false;
  renderFailedRetry();
  try {
    const result = await send("RETRY_FAILED_PRODUCTS");
    if (!result.started) refreshRetryRows();
  } catch {
    state.retryStartError = true;
  } finally {
    state.retryStarting = false;
    renderFailedRetry();
  }
}

const refreshRetryRows = debounce(async () => {
  const batch = state.failedRetry;
  if (batch?.running) {
    const products = await send("GET_PRODUCTS").catch(() => null);
    if (!products || batch !== state.failedRetry) return;
    state.products = products;
  } else {
    await loadProducts();
  }
  if (state.tab === "products") renderList();
}, 180);

async function loadFailedRetry() {
  let observed = false;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[FAILED_RETRY_KEY]) return;
    observed = true;
    const previous = state.failedRetry;
    state.failedRetry = changes[FAILED_RETRY_KEY].newValue;
    state.retryStartError = false;
    renderFailedRetry();
    if (retryProcessed(previous) !== retryProcessed(state.failedRetry) || previous?.running !== state.failedRetry?.running) {
      refreshRetryRows();
    }
  });
  const saved = await chrome.storage.local.get(FAILED_RETRY_KEY).catch(() => ({}));
  if (!observed) state.failedRetry = saved[FAILED_RETRY_KEY];
}

function banners() {
  const out = [];
  if (state.settings.globalPause) out.push(h("div", { class: "notice" }, t().globalPaused));
  const names = { ozon: t().storeOzon, wb: t().storeWb, ym: t().storeYm, ae: t().storeAe };
  for (const [k, name] of Object.entries(names)) {
    const health = state.health[k];
    if (health?.fails >= 3 && state.products.some((p) => marketplaceOf(p) === k)) {
      out.push(h("div", { class: "notice warn", role: "status" }, t().health(name, health.fails, checkErrorText(health.lastErrorCode, health.lastError))));
    }
  }
  return out;
}

function savingsCard() {
  if (!state.settings.showSavingsPanel) return null;
  const sm = state.savingsSummary, total = sm?.drop30Total ?? 0;
  if (!(total > 0)) return null;
  const big = h("div", { class: "saved-total num" });
  countUp(big, total, money, "savings");
  return h("section", { class: "card saved" }, h("div", { class: "caption" }, t().savedTitle), big, h("span", { class: "pill drop" }, t().cheaper(sm.drop30Count ?? 0)));
}

function updateSavingsCard() {
  const view = productsUi;
  if (!view?.savingsAnchor.isConnected) return;
  view.savings?.remove();
  view.savings = savingsCard();
  if (view.savings) view.savingsAnchor.before(view.savings);
}

let savingsRevision = 0;
let savingsStorageObserved = false;
async function refreshSavingsWhenShown(revision) {
  // An automatic check may have finished while this interface kept the panel hidden.
  const previousInsights = state.insights;
  const summary = await send("GET_INSIGHTS").then((result) => result?.summary).catch(() => null);
  if (!summary || revision !== savingsRevision || state.insights !== previousInsights) return;
  const previous = state.savingsSummary;
  state.savingsSummary = summary;
  if (summary.drop30Total !== previous?.drop30Total || summary.drop30Count !== previous?.drop30Count) updateSavingsCard();
}

function applySavingsVisibility(value) {
  const visible = value !== false;
  if (state.settings.showSavingsPanel === visible) return;
  state.settings.showSavingsPanel = visible;
  const revision = ++savingsRevision;
  for (const input of document.querySelectorAll(".savings-setting input")) input.checked = visible;
  updateSavingsCard();
  if (visible && state.loaded) void refreshSavingsWhenShown(revision);
}

async function setSavingsVisibility(visible) {
  const previous = state.settings.showSavingsPanel;
  if (previous === visible) return;
  applySavingsVisibility(visible);
  const revision = savingsRevision;
  try { await saveSettings({ showSavingsPanel: visible }); }
  catch {
    const stored = await chrome.storage.sync.get({ showSavingsPanel: previous }).catch(() => ({ showSavingsPanel: previous }));
    if (revision === savingsRevision) applySavingsVisibility(stored.showSavingsPanel);
    toast(layer, t().savingsSettingFailed);
  }
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync" || !changes.showSavingsPanel) return;
  savingsStorageObserved = true;
  applySavingsVisibility(changes.showSavingsPanel.newValue);
});

function openMore(trigger) {
  openPopover(layer, trigger, (pop, close) => {
    const item = (label, run) => h("button", { class: "menu-item", type: "button", role: "menuitem", onclick: () => { close(); run(); } }, label);
    pop.append(
      state.refreshingAll || state.failedRetry?.running ? item(t().stopChecks, stopChecks) : item(t().refreshAll, refreshAll),
      ...(!IN_TAB ? [item(t().openedInTab, () => chrome.tabs.create({ url: chrome.runtime.getURL("popup.html?tab=1") }))] : []),
      ...(!state.ae ? [item(t().aeEnable, enableAe)] : []),
      item(t().settingsTitle, openSettings));
  });
}

function openFilterSheet() {
  openSheet(layer, { title: t().filtersBtn, build: (body) => {
    const radios = (title, options, key) => {
      const rows = options.map(([id, text]) => {
        const row = h("button", { class: "row radio", type: "button", role: "radio", "aria-checked": String(state[key] === id), dataset: { id },
          onclick: () => { state[key] = id; rows.forEach((r) => r.setAttribute("aria-checked", String(r.dataset.id === id))); renderList(); } },
          h("span", { class: "row-main" }, h("span", { class: "row-title" }, text)), icon("check", "icon check-mark"));
        return row;
      });
      return [sectionTitle(title), group(...rows)];
    };
    body.append(
      ...radios(t().sortTitle, [["recent", t().sort.recent], ["drop", t().sort.drop], ["low", t().sort.low], ["target", t().sort.target], ["name", t().sort.name]], "sort"),
      ...radios(t().storeTitle, [["all", t().segAll], ["ozon", t().storeOzon], ["wb", t().storeWb], ["ym", t().storeYm], ...(state.ae || state.products.some((p) => marketplaceOf(p) === "ae") ? [["ae", t().storeAe]] : [])], "store"),
      ...radios(t().statusTitle, [["any", t().stAll], ["paused", t().stPaused], ["target", t().stTarget]], "status"));
  } });
}

/* -------------------------------------------------------------- folders tab */
const expandedFolders = new Set();
const folderProducts = (id) => state.products.filter((p) => (p.folderId ?? null) === id);
const folderPath = (tree, id) => tree.path(id).map((folder) => folder.name).join(" / ");
function folderRow(name, count, onclick, ic = "folder") {
  return h("button", { class: "row folder-row", type: "button", onclick },
    h("span", { class: "thumb tile", "aria-hidden": "true" }, icon(ic)),
    h("span", { class: "row-main" }, h("span", { class: "row-title" }, name),
      h("span", { class: "row-cap" }, t().countProducts(count))), icon("chevron", "icon chevron"));
}
function foldersTab() {
  const tree = folderTree(state.folders);
  const host = h("div", { class: "folder-tree" });
  const counts = new Map();
  for (const { folderId } of state.products) counts.set(folderId, (counts.get(folderId) ?? 0) + 1);
  function renderTree() {
    const rows = [];
    function append(parentId, depth) {
      for (const folder of tree.children(parentId)) {
        const children = tree.children(folder.id);
        const expanded = expandedFolders.has(folder.id);
        const toggle = children.length ? h("button", {
          class: "folder-toggle", type: "button", "aria-expanded": String(expanded),
          "aria-label": t().folderUi.toggle(folder.name, expanded),
          onclick: () => {
            if (expanded) expandedFolders.delete(folder.id); else expandedFolders.add(folder.id);
            renderTree();
            [...host.children].find((item) => item.dataset.folderNode === folder.id)?.querySelector(".folder-toggle")?.focus({ preventScroll: true });
          },
        }, icon("chevron")) : h("span", { class: "folder-toggle-space", "aria-hidden": "true" });
        const row = h("div", { class: "folder-node", dataset: { folderNode: folder.id } }, toggle,
          folderRow(folder.name, counts.get(folder.id) ?? 0, () => openFolder(folder.id)));
        row.style.setProperty("--folder-depth", depth);
        rows.push(row);
        if (expanded) append(folder.id, depth + 1);
      }
    }
    append(null, 0);
    host.replaceChildren(...rows);
  }
  renderTree();
  return [
    h("div", { class: "topbar" }, h("span", { class: "status-line" }), topActions()),
    h("h1", { class: "title" }, t().foldersTitle),
    h("div", { class: "pills-row" }, h("button", { class: "pill tint", type: "button", onclick: () => openFolderSheet() }, t().newFolderBtn)),
    group(folderRow(t().allProducts, state.products.length, () => switchTab("products"), "tag"),
      host, folderRow(t().folderNone, folderProducts(null).length, () => openFolder(null))),
    state.folders.length ? null : h("p", { class: "hint-text" }, t().noFolders),
  ];
}

function folderError(e) {
  const errors = t().folderUi;
  return ({
    folder_missing: errors.missing, folder_depth: errors.depth(MAX_FOLDER_DEPTH), folder_cycle: errors.cycle,
    folder_changed: errors.changed, folder_name_required: t().errNameRequired, folder_name_long: t().errNameLong,
    folder_duplicate: errors.duplicate, folder_limit: t().errTooMany,
  })[e.code] ?? e.message;
}

function folderPicker(tree, selected, rootLabel, label, allowed = () => true) {
  return h("select", { class: "select folder-select", "aria-label": label },
    h("option", { value: "", selected: selected === null }, rootLabel),
    state.folders.filter(allowed).map((f) =>
      h("option", { value: f.id, selected: f.id === selected }, folderPath(tree, f.id))));
}
function folderForm(body, close, field, submit) {
  const message = h("p", { class: "form-msg", role: "alert" });
  const submitButton = h("button", { class: "pill primary", type: "submit" }, t().save);
  body.append(h("form", { class: "form", onsubmit: async (event) => {
    event.preventDefault();
    if (submitButton.disabled) return;
    submitButton.disabled = true;
    try {
      await submit(field.value);
      close();
      await refreshFolderViews();
    } catch (error) {
      message.textContent = folderError(error);
      field.focus();
    } finally { submitButton.disabled = false; }
  } }, field, message, submitButton));
}
function openFolderSheet({ id, parentId = null } = {}) {
  const folder = state.folders.find((item) => item.id === id);
  const title = id ? t().folderUi.rename : parentId === null ? t().newFolderBtn : t().folderUi.newChild;
  openSheet(layer, { title, build: (body, close) => {
    const input = h("input", { class: "text-input", type: "text", maxLength: MAX_FOLDER_NAME,
      value: folder?.name ?? "", placeholder: t().folderName, "aria-label": t().folderName });
    folderForm(body, close, input, (name) => {
      if (id) return send("RENAME_FOLDER", { id, name });
      return send("CREATE_FOLDER", { name, parentId }).then(() => { if (parentId !== null) expandedFolders.add(parentId); });
    });
  } });
}
function openFolderMove(folder) {
  const tree = folderTree(state.folders);
  const height = tree.height(folder.id);
  openSheet(layer, { title: t().folderUi.move, build: (body, close) => {
    const target = folderPicker(tree, folder.parentId, t().folderUi.root, t().folderUi.parent, (item) => {
      const path = tree.path(item.id);
      return path.length + height <= MAX_FOLDER_DEPTH && !path.some((ancestor) => ancestor.id === folder.id);
    });
    folderForm(body, close, target, (id) => send("MOVE_FOLDER", { id: folder.id, parentId: id || null })
      .then(() => { if (id) for (const item of tree.path(id)) expandedFolders.add(item.id); }));
  } });
}

function folderBreadcrumb(tree, folder) {
  const path = tree.path(folder.id);
  const root = h("button", { class: "folder-crumb", type: "button", onclick: popToRoot }, t().tabFolders);
  const parts = path.map((item) => [
    h("span", { "aria-hidden": "true" }, "/"),
    item.id === folder.id ? h("span", { "aria-current": "page" }, item.name)
      : h("button", { class: "folder-crumb", type: "button", onclick: () => {
        if (stack.at(-2)?.kind === "folder" && stack.at(-2).folderId === item.id) pop();
        else { popToRoot(); openFolder(item.id); }
      } }, item.name),
  ]);
  return h("nav", { class: "folder-breadcrumb caption", "aria-label": t().folderUi.path }, root, parts);
}

const folderSortOf = (id) => state.folders.find((folder) => folder.id === id)?.sortMode ?? DEFAULT_FOLDER_SORT;

function reorderRows(container, rows) {
  let next = container.firstElementChild;
  for (const row of rows) {
    if (row !== next) container.insertBefore(row, next);
    next = row.nextElementSibling;
  }
  while (next) {
    const obsolete = next;
    next = next.nextElementSibling;
    obsolete.remove();
  }
}

function renderFolderRows(screen) {
  if (!screen.listHost) return;
  screen.rowsDeferred = Boolean(screen.listGroup && (screen.listHost.contains(document.activeElement) || screen.listHost.querySelector(":active")));
  if (screen.rowsDeferred) return;
  const { listHost, dirtyProducts } = screen;
  const mode = screen.pendingSort?.mode ?? folderSortOf(screen.folderId);
  const list = sortFolderProducts(folderProducts(screen.folderId), mode, state.lang, insightOf);
  const top = screen.scroll.scrollTop;
  screen.countLabel.textContent = t().countProducts(list.length);
  screen.sortNote.hidden = !hasMixedPriceGroups(list, mode);
  if (screen.sortControl) {
    if (screen.sortControl.value !== mode) screen.sortControl.value = mode;
    screen.sortControl.disabled = list.length < 2;
  }
  if (!screen.listGroup || !list.length) {
    renderProductList(listHost, list, { showQuote: screen.folderId !== null,
      empty: emptyState(t().emptyFolder, t().showAllProducts, () => { popToRoot(); switchTab("products"); }) });
    screen.listGroup = list.length ? listHost.firstElementChild : null;
  } else {
    const existing = new Map(Array.from(screen.listGroup.children, (row) => [row.dataset.id, row]));
    const rows = list.map((product) => {
      const previous = existing.get(product.id);
      if (previous && !dirtyProducts.has(product.id)) return previous;
      const row = productRow(product, screen.folderId !== null);
      previous?.replaceWith(row);
      return row;
    });
    reorderRows(screen.listGroup, rows);
  }
  dirtyProducts.clear();
  screen.scroll.scrollTop = top;
}

function applyFolderSort(id, mode) {
  folderSortChanges.set(id, { mode, revision: ++folderSortRevision });
  state.folders = state.folders.map((folder) => folder.id === id ? { ...folder, sortMode: mode } : folder);
  for (const screen of stack) {
    if (screen.folderId !== id) continue;
    if (screen.kind === "folder") renderFolderRows(screen);
    else if (screen.kind === "groupchart") screen.sortChoices?.();
  }
}

async function changeFolderSort(screen, mode) {
  const id = screen.folderId;
  const previous = folderSortChanges.get(id);
  const pending = { mode };
  screen.pendingSort = pending;
  renderFolderRows(screen);
  try {
    await send("SET_FOLDER_SORT", { id, mode });
    if (screen.pendingSort === pending && folderSortChanges.get(id) === previous) applyFolderSort(id, mode);
  } catch {
    if (screen.pendingSort === pending) toast(layer, t().folderSortFailed);
  } finally {
    if (screen.pendingSort === pending) {
      screen.pendingSort = null;
      if (screen.el.isConnected) renderFolderRows(screen);
    }
  }
}

const checkedFolderProducts = new Map();
let readingFolderChecks = false;
const refreshCheckedFolderProducts = debounce(async () => {
  if (readingFolderChecks || !checkedFolderProducts.size) return;
  const before = state.products;
  const openFolders = new Set(stack.filter((screen) => screen.kind === "folder").map((screen) => screen.folderId));
  const openProductIds = new Set(before.filter((product) => openFolders.has(product.folderId)).map((product) => product.id));
  const pending = [...checkedFolderProducts].filter(([id, folderId]) => openFolders.has(folderId) || openProductIds.has(id));
  if (!pending.length) return;
  const ids = pending.map(([id]) => id);
  for (const id of ids) checkedFolderProducts.delete(id);
  readingFolderChecks = true;
  try {
    const { products, insights } = await send("GET_FOLDER_PRODUCT_UPDATES", { ids });
    if (before !== state.products) {
      for (const [id, folderId] of pending) {
        if (!checkedFolderProducts.has(id)) checkedFolderProducts.set(id, folderId);
      }
      return;
    }
    const records = new Map(products.map((p) => [p.id, p]));
    const changedFolders = new Map();
    const currentInsights = (state.insights ??= { byId: {} }).byId;
    state.products = before.map((product) => {
      const updated = records.get(product.id);
      if (!updated || updated.folderId !== product.folderId) return product;
      if (Object.hasOwn(insights, product.id)) currentInsights[product.id] = insights[product.id];
      else delete currentInsights[product.id];
      if (!changedFolders.has(product.folderId)) changedFolders.set(product.folderId, []);
      changedFolders.get(product.folderId).push(product.id);
      return updated;
    });
    for (const screen of stack) {
      const changed = changedFolders.get(screen.folderId);
      if (screen.kind !== "folder" || !changed) continue;
      for (const id of changed) screen.dirtyProducts.add(id);
      renderFolderRows(screen);
    }
  } catch { /* The next check or normal data reload refreshes the folder again. */ }
  finally {
    readingFolderChecks = false;
    if (checkedFolderProducts.size) refreshCheckedFolderProducts();
  }
}, 120);

function openFolder(scope) {
  push({
    kind: "folder", folderId: scope, refresh: true, backLabel: t().tabFolders,
    build: (screen) => {
      const tree = folderTree(state.folders);
      const folder = tree.byId.get(scope);
      if (scope !== null && !folder) return [emptyState(t().folderUi.missing, t().tabFolders, popToRoot)];
      screen.countLabel = h("p", { class: "caption" });
      screen.sortNote = h("p", { class: "caption folder-sort-note", hidden: true }, t().folderSortGrouping);
      screen.sortControl = folder ? h("select", { class: "select folder-sort", "aria-label": t().sortTitle,
        onchange: (event) => changeFolderSort(screen, event.currentTarget.value) },
      FOLDER_SORT_MODES.map((mode) => h("option", { value: mode }, t().folderSort[mode]))) : null;
      screen.listHost = h("div", { class: "list-host" });
      screen.listGroup = null;
      screen.dirtyProducts = new Set();
      const afterInteraction = () => requestAnimationFrame(() => {
        if (screen.rowsDeferred && screen.el.isConnected) renderFolderRows(screen);
      });
      screen.listHost.addEventListener("focusout", afterInteraction);
      screen.listHost.addEventListener("pointerup", afterInteraction);
      screen.listHost.addEventListener("pointercancel", afterInteraction);
      renderFolderRows(screen);
      const children = tree.children(scope);
      return [
        folder ? folderBreadcrumb(tree, folder) : null,
        h("h1", { class: "title" }, folder?.name ?? t().folderNone),
        folder ? h("div", { class: "pills-row" },
          h("button", { class: "pill primary small", type: "button", onclick: () => openGroup(folder.id, folder.name) }, t().groupBtn),
          h("button", { class: "pill tint small", type: "button", disabled: tree.path(scope).length >= MAX_FOLDER_DEPTH,
            onclick: () => openFolderSheet({ parentId: scope }) }, t().folderUi.newChild),
          roundButton("more", t().folderUi.actions, (event) => openFolderActions(event.currentTarget, folder))) : null,
        folder && children.length ? group(...children.map((child) =>
          folderRow(child.name, folderProducts(child.id).length, () => openFolder(child.id)))) : null,
        h("div", { class: "folder-product-head" }, screen.countLabel, screen.sortControl),
        screen.sortNote,
        screen.listHost,
      ];
    },
  });
  if (checkedFolderProducts.size) refreshCheckedFolderProducts();
}

function openFolderActions(trigger, folder) {
  openPopover(layer, trigger, (menu, close) => {
    const item = (label, run) => h("button", { class: "menu-item", type: "button", role: "menuitem",
      onclick: () => { close(true); run(); } }, label);
    menu.append(item(t().folderUi.rename, () => openFolderSheet({ id: folder.id })),
      item(t().folderUi.move, () => openFolderMove(folder)), item(t().deleteFolderBtn, () => confirmFolderDelete(folder)));
  });
}

async function confirmFolderDelete(folder) {
  let plan;
  try { plan = await send("PREVIEW_FOLDER_DELETE", { id: folder.id }); }
  catch (error) { toast(layer, folderError(error)); return; }
  const tree = folderTree(state.folders);
  const destination = plan.destination === null ? t().folderUi.root : folderPath(tree, plan.destination);
  openSheet(layer, { title: t().deleteFolderBtn, build: (body, close) => {
    const message = h("p", { class: "form-msg", role: "alert" });
    const remove = h("button", { class: "pill tint danger", type: "button", onclick: async () => {
      remove.disabled = true;
      try {
        const { token } = await send("DELETE_FOLDER", { id: folder.id, confirmation: plan.confirmation });
        close();
        if (stack.at(-1)?.folderId === folder.id) pop();
        await refreshFolderViews();
        toast(layer, t().folderDeletedToast(folder.name), { label: t().undo, run: async () => {
          try { await send("RESTORE_FOLDER", { token }); await refreshFolderViews(); toast(layer, t().folderRestoredToast); }
          catch (error) { toast(layer, folderError(error)); }
        } });
      } catch (error) {
        message.textContent = folderError(error);
        remove.disabled = false;
      }
    } }, t().deleteFolderBtn);
    body.append(h("div", { class: "form" },
      h("p", {}, t().folderUi.deleteName(folder.name)),
      plan.products ? h("p", { class: "caption" }, plan.destination === null ? t().folderUi.ungroup(plan.products)
        : t().folderUi.promoteProducts(plan.products, destination)) : null,
      plan.children ? h("p", { class: "caption" }, t().folderUi.promoteFolders(plan.children, destination)) : null,
      plan.renamed ? h("p", { class: "caption" }, t().folderUi.promotionConflict) : null,
      message, h("div", { class: "pills-row" }, h("button", { class: "pill tint", type: "button", onclick: () => close() }, t().cancel), remove)));
  } });
}

/* ------------------------------------------------------------- alerts tab */
function alertsTab() {
  const s = state.settings;
  const withTargets = state.products.filter((p) => p.targetPrice !== undefined).sort((a, b) => (a.currentPrice - a.targetPrice) - (b.currentPrice - b.targetPrice));
  const targetRow = (p) => h("button", { class: "row product", type: "button", onclick: () => openDetail(p.id) }, thumbOf(p, marketplaceOf(p)),
    h("span", { class: "row-main" }, h("span", { class: "row-title" }, p.title), h("span", { class: "row-cap" }, isTargetReached(p) ? t().targetReachedCap : t().targetLeftCap(money(Math.max(0, p.currentPrice - p.targetPrice))))),
    h("span", { class: "row-end" }, h("span", { class: "row-price num" }, money(p.targetPrice))));
  return [
    h("div", { class: "topbar" }, h("span", { class: "status-line" }), topActions()),
    h("h1", { class: "title" }, t().alertsTitle),
    sectionTitle(t().secNotify),
    group(
      switchRow(t().notifications, s.notificationsEnabled, (v) => saveSettings({ notificationsEnabled: v })),
      numberRow(t().dropPercent, s.dropPercent, { max: 95, suffix: "%", onChange: (v) => saveSettings({ dropPercent: v }) }),
      switchRow(t().notifyLow, s.notifyLow, (v) => saveSettings({ notifyLow: v })),
      switchRow(t().notifyStock, s.notifyStock, (v) => saveSettings({ notifyStock: v })),
      numberRow(t().alertLowDays, s.alertLowDays, { max: 365, onChange: (v) => saveSettings({ alertLowDays: v }) }),
      numberRow(t().alertBelowHighPct, s.alertBelowHighPct, { max: 95, suffix: "%", onChange: (v) => saveSettings({ alertBelowHighPct: v }) }),
      switchRow(t().digestMode, s.digestMode, (v) => saveSettings({ digestMode: v }), t().digestHint)),
    sectionTitle(t().targetsTitle),
    withTargets.length ? group(...withTargets.map(targetRow)) : emptyState(t().noTargets, t().openProducts, () => switchTab("products")),
  ];
}

/* ======================================================== product detail */
function openDetail(id) {
  push({ kind: "detail", id, refresh: true, range: 90, hist: null, backLabel: state.tab === "alerts" ? t().tabAlerts : t().tabProducts, build: (s) => detailContent(s) });
}

function detailContent(s) {
  const p = state.products.find((x) => x.id === s.id);
  if (!p) { setTimeout(pop); return []; }
  if (!s.histPromise) s.histPromise = Promise.all([send("GET_HISTORY", { productId: s.id, since: 0 }), state.shared === true ? send("GET_SHARED_HISTORY", { id: s.id }).catch(() => []) : []])
    .then(([rows, shared]) => { s.hist = mergeHistory(rows ?? [], shared ?? []); s.render(); }).catch(() => { s.hist = []; s.render(); });
  const gone = isUnavailable(p), err = isErrored(p), hist = s.hist ?? [], kind = kindOf(p);
  const mine = hist.filter((x) => (x.priceKind ?? "unknown") === kind);
  const low60 = isLow60(p, mine);
  const start90 = Date.now() - 90 * DAY;
  const max90 = mine.length ? mine.reduce((max, point) => point.timestamp >= start90 ? Math.max(max, point.price) : max, p.currentPrice) : null;
  const was = !gone && p.previousPrice && p.previousPrice > p.currentPrice ? p.previousPrice : null;
  const rowOf = (label, value, cap) => h("div", { class: "row" }, h("span", { class: "row-main" }, h("span", { class: "row-title" }, label), cap ? h("span", { class: "row-cap" }, cap) : null), value === "" ? null : h("span", { class: "row-end" }, h("span", { class: "row-value num" }, value)));
  const price = h("div", { class: `hero-price num${gone ? " stale" : ""}` });
  if (gone) price.textContent = money(p.currentPrice); else countUp(price, p.currentPrice, money, `hero:${p.id}`);

  const heroRows = [was ? rowOf(t().youSave, money(was - p.currentPrice)) : null, max90 !== null ? rowOf(t().max90, money(max90)) : null].filter(Boolean);
  const hero = h("section", { class: "card hero" },
    gone ? h("span", { class: "pill gone" }, t().capGone(dateShort(p.unavailableSince ?? lastSeenAt(p)))) : low60 ? h("span", { class: "pill drop" }, t().heroLow) : null,
    price,
    was ? h("div", { class: "was num" }, h("s", {}, money(was))) : null,
    gone ? h("div", { class: "caption" }, `${t().lastPrice} · ${t().lastSeen(dateShort(lastSeenAt(p)))}`) : null,
    p.lastError && p.trackingStatus === "error" ? h("div", { class: "caption warn-text" }, checkErrorText(p.lastErrorCode, p.lastError)) : null,
    heroRows.length ? group(...heroRows) : null);

  // chart card
  const host = h("div", { class: "chart-host" });
  const range = segmented({ label: t().chartFor, value: String(s.range), onChange: (id) => { s.range = Number(id); drawDetailChart(s, p, host, hist, mine); },
    items: [["30", t().range30], ["90", t().range90], ["0", t().rangeAll]].map(([id, text]) => ({ id, text })) });
  const chartCard = h("section", { class: "card chartcard" },
    h("div", { class: "chart-head" }, range.el, fullscreenButton(() => chartCard, `detail=${encodeURIComponent(p.id)}`)),
    s.hist ? host : h("div", { class: "chart-skeleton sk", "aria-hidden": "true" }),
    p.createdAt ? h("div", { class: "caption since" }, t().since(dateLong(p.createdAt), Math.max(1, Math.ceil((Date.now() - p.createdAt) / DAY)))) : null);
  if (s.hist) queueMicrotask(() => drawDetailChart(s, p, host, hist, mine));

  // facts
  const ins = insightOf(p);
  const folderSelect = folderPicker(folderTree(state.folders), p.folderId ?? null, t().folderNone, t().rowFolder);
  folderSelect.addEventListener("change", async () => {
    try { await send("SET_PRODUCT_FOLDER", { id: p.id, folderId: folderSelect.value || null }); }
    catch (error) { toast(layer, folderError(error)); }
    await refreshFolderViews();
  });
  const facts = [
    rowOf(t().rowStore, storeName(p)),
    p.variantLabel ? h("div", { class: "row" }, h("span", { class: "row-main" }, h("span", { class: "row-title" }, t().rowVariant), h("span", { class: "row-cap wrap" }, p.variantLabel))) : null,
    h("label", { class: "row row-field" }, h("span", { class: "row-main" }, h("span", { class: "row-title" }, t().rowFolder)), h("span", { class: "row-end" }, folderSelect)),
    p.historyPriceKind === "ozon_card" && p.regularPrice ? rowOf(t().withoutCard, money(p.regularPrice)) : null,
    p.store === "ym" && p.regularPrice ? rowOf(t().oldPrice, money(p.regularPrice), p.discountPercent ? `−${p.discountPercent}%` : undefined) : null,
    p.walletPrice ? rowOf(t().wallet, money(p.walletPrice)) : null,
    p.priceBadge === "pay" ? rowOf(t().payLabel, "") : null,
    p.promoCode ? promoRow(p) : null,
    p.pendingPrice ? rowOf(t().ins.pending(money(p.pendingPrice.value)), "") : null,
    rowOf(t().rowLowest, money(p.lowestPrice)), rowOf(t().rowHighest, money(p.highestPrice)),
    rowOf(t().rowChecked, p.lastCheckedAt ? dateTime(p.lastCheckedAt) : t().never),
  ].filter(Boolean);
  const analysis = !gone && ins ? [
    ins.buy && ins.buy !== "none" ? rowOf(t().analysis, { lowest: t().ins.lowest, near: t().ins.near, above: t().ins.above, fair: t().ins.fair, none: "" }[ins.buy]) : null,
    ins.discount === "real" ? rowOf(t().ins.real(ins.discountPct), "") : ins.discount === "fake" ? rowOf(t().ins.fake, "", t().ins.tipFake) : null,
  ].filter(Boolean) : [];

  // actions
  const notify = h("button", { class: "pill tint", type: "button", disabled: gone, onclick: () => openTargetSheet(p) }, p.targetPrice !== undefined ? t().notifyBelow(money(p.targetPrice)) : t().notifySet);
  const store = marketplaceOf(p);
  const open = h("a", { class: "pill primary", href: p.canonicalUrl ?? p.url, target: "_blank", rel: "noopener noreferrer" },
    store ? t().openOn(marketplaceName(store)) : t().openProductPage);
  const checkBtn = h("button", { class: "row action", type: "button", onclick: async () => {
    checkBtn.disabled = true; checkBtn.firstChild.textContent = t().checking;
    try { await send("REFRESH_PRODUCT", { id: p.id }); s.histPromise = null; toast(layer, t().checkedToast); }
    catch (error) { toast(layer, checkErrorText(error.code, t().checkFailedToast)); }
    await reload();
  } }, h("span", { class: "row-title" }, t().checkNow));
  const actions = group(checkBtn,
    h("button", { class: "row action", type: "button", onclick: async () => { await send("PAUSE_PRODUCT", { id: p.id, paused: !isPaused(p) }).catch(() => {}); await reload(); } }, h("span", { class: "row-title" }, isPaused(p) ? t().resume : t().pause)),
    h("button", { class: "row action danger", type: "button", onclick: () => deleteProduct(p) }, h("span", { class: "row-title" }, t().deleteProduct)));

  return [
    h("h1", { class: "title2" }, p.title),
    h("p", { class: "caption" }, `${storeName(p)} · ${gone ? t().capGone(dateShort(p.unavailableSince ?? lastSeenAt(p))) : isPaused(p) ? t().capPaused : err ? t().capError : t().capTracked}`),
    hero, chartCard,
    group(...facts), analysis.length ? group(...analysis) : null,
    h("div", { class: "cta" }, open, notify),
    actions,
  ];
}

function promoRow(p) {
  const est = p.promoPercent ? money(Math.round(p.currentPrice * (1 - p.promoPercent / 100))) : "";
  const label = h("span", { class: "row-title" }, t().promo(p.promoCode, p.promoPercent));
  const btn = h("button", { class: "row action", type: "button", title: t().promoTip(p.promoCode, est), onclick: () => {
    navigator.clipboard?.writeText(p.promoCode).then(() => { label.textContent = t().copied; setTimeout(() => { label.textContent = t().promo(p.promoCode, p.promoPercent); }, 1200); }).catch(() => {});
  } }, label);
  return btn;
}

function detailSeries(p, hist, range) {
  const now = Date.now(), start = range ? now - range * DAY : 0, gone = isUnavailable(p), card = p.historyPriceKind === "ozon_card";
  const mk = (kind, current, color, name) => {
    const all = hist.filter((x) => (x.priceKind ?? "unknown") === kind).sort((a, b) => a.timestamp - b.timestamp).map((x) => ({ t: x.timestamp, v: x.price, price: x.price }));
    // reach "now" at the current price, except for an unavailable product: its line ends at the last real price
    if (!gone && current && (!all.length || now - all.at(-1).t > 6e4)) all.push({ t: now, v: current, price: current });
    const before = start ? all.filter((x) => x.t < start).at(-1) : null;
    let pts = all.filter((x) => x.t >= start);
    if (before) pts = [{ t: start, v: before.v, price: before.price }, ...pts];
    return { id: kind, name, color, gone, pts };
  };
  const series = [mk(kindOf(p), p.currentPrice, COLORS[0], card ? t().card : t().regular)];
  if (card && state.settings.showRegularPrice) { const reg = mk("unknown", p.regularPrice, COLORS[1], t().withoutCard); if (reg.pts.length) series.push(reg); }
  return series;
}

function drawDetailChart(s, p, host, hist, mine) {
  const series = detailSeries(p, hist, s.range);
  // fewer than 2 real data points in total (local + shared): say when data will come instead of drawing a blank chart
  if (Math.max(mine.length, hist.filter((x) => (x.priceKind ?? "unknown") === "unknown").length) < 2) { host.__chart?.destroy(); host.replaceChildren(h("p", { class: "hint-text" }, t().emptyHistory)); return; }
  if (!series[0].pts.length) { host.__chart?.destroy(); host.replaceChildren(h("p", { class: "hint-text" }, t().noHistory)); return; }
  let lowAll = Infinity, hiAll = -Infinity;
  for (const point of mine) {
    lowAll = Math.min(lowAll, point.price);
    hiAll = Math.max(hiAll, point.price);
  }
  const fs = !!document.fullscreenElement && document.fullscreenElement.contains(host);
  renderChart(host, {
    series, yFormat: (v) => money(v), xFormat: dateShort, marker: true, animateKey: `detail:${p.id}`, ariaLabel: t().chartFor, fill: fs,
    ref: lowAll < hiAll ? { v: lowAll, label: t().lowLine(money(lowAll)) } : undefined,
    tip: (pt, ser) => [money(pt.price), `${dateLong(pt.t)}${series.length > 1 ? ` · ${ser.name}` : ""}`],
  });
  activeCharts.set(host, () => drawDetailChart(s, p, host, hist, mine));
}

function openTargetSheet(p) {
  openSheet(layer, { title: t().targetTitle, build: (body, close) => {
    const input = h("input", { class: "text-input num", type: "number", min: "2", step: "1", value: p.targetPrice ?? "", placeholder: t().targetField, "aria-label": t().targetField });
    const msg = h("p", { class: "form-msg", role: "alert" });
    const apply = async (value) => { try { await send("SET_TARGET", { id: p.id, targetPrice: value }); close(); await reload(); } catch (e) { msg.textContent = String(e.message ?? e); } };
    const save = () => { const v = Number(input.value); if (!(v > 1 && v < 1e8)) { msg.textContent = t().invalidTarget; input.focus(); return; } apply(Math.round(v)); };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
    body.append(h("div", { class: "form" }, h("p", { class: "hint-text" }, t().targetHint), input, msg,
      h("button", { class: "pill primary", type: "button", onclick: save }, t().save),
      p.targetPrice !== undefined ? h("button", { class: "pill tint", type: "button", onclick: () => apply(undefined) }, t().targetClear) : null));
  } });
}

/** Delete immediately; "Отменить" really restores the product with its whole history (and folder, if it still exists). */
async function deleteProduct(p) {
  const history = await send("GET_HISTORY", { productId: p.id, since: 0 }).catch(() => []);
  const copy = JSON.parse(JSON.stringify(p));
  await send("UNTRACK_PRODUCT", { id: p.id });
  await reload(); pop();
  toast(layer, t().deletedToast(p.title), { label: t().undo, run: async () => {
    await send("IMPORT_DATA", { data: { products: [copy], history, folders: [] } });
    await reload(); toast(layer, t().restoredToast);
  } });
}

/* ================================================================ group chart */
const groupPrefs = { range: 90, mode: "abs", hidden: new Set(), filter: "", onlySelected: false, capped: false };

async function initialHidden(folderId, entries) {
  const ids = entries.map((e) => e.p.id);
  let saved = null;
  try { saved = (await chrome.storage.local.get("groupSel")).groupSel?.[folderId] ?? null; } catch { /* storage unavailable: use the default */ }
  if (saved && Array.isArray(saved.sel)) {
    const sel = new Set(saved.sel), known = new Set(saved.all ?? []);
    return { hidden: new Set(ids.filter((id) => (known.has(id) ? !sel.has(id) : ids.length > GROUP_CAP_THRESHOLD))), capped: false };
  }
  return ids.length > GROUP_CAP_THRESHOLD ? { hidden: new Set(ids.slice(GROUP_DEFAULT_SELECTED)), capped: true } : { hidden: new Set(), capped: false };
}
const saveGroupSelection = debounce(async (folderId, entries) => {
  try {
    const all = (await chrome.storage.local.get("groupSel")).groupSel ?? {};
    all[folderId] = { sel: entries.filter((e) => !groupPrefs.hidden.has(e.p.id)).map((e) => e.p.id), all: entries.map((e) => e.p.id) };
    await chrome.storage.local.set({ groupSel: all });
  } catch { /* best effort */ }
}, 300);

async function loadGroupData(folderId) {
  const items = folderProducts(folderId);
  const histories = await Promise.all(items.map((p) => send("GET_HISTORY", { productId: p.id, since: 0 }).catch(() => [])));
  const entries = items.map((p, i) => ({ p, history: histories[i] ?? [], color: COLORS[i % COLORS.length], hay: `${productTitle(p)} ${p.id} ${p.ozonProductId ?? ""} ${String(p.id).replace(/^[a-z]+:/, "")}`.toLowerCase() }));
  const init = await initialHidden(folderId, entries);
  groupPrefs.hidden = init.hidden; groupPrefs.capped = init.capped;
  return entries;
}

function groupSeries(entries) {
  const now = Date.now(), start = groupPrefs.range ? now - groupPrefs.range * DAY : 0, out = [];
  for (const { p, history, color } of entries) {
    const card = p.historyPriceKind === "ozon_card", gone = isUnavailable(p);
    const lines = [{ kind: card ? "ozon_card" : "unknown", current: gone ? null : p.currentPrice, regular: false }];
    if (card && state.settings.showRegularPrice) lines.push({ kind: "unknown", current: gone ? null : p.regularPrice, regular: true });
    for (const ln of lines) {
      const own = history.filter((x) => (x.priceKind ?? "unknown") === ln.kind).sort((a, b) => a.timestamp - b.timestamp);
      if (ln.regular && !own.length) continue;
      const full = [...own];
      if (ln.current && (!full.length || now - full.at(-1).timestamp > 6e4)) full.push({ timestamp: now, price: ln.current });
      if (!full.length) continue;
      const base = full[0].price;
      let pts = full.filter((x) => x.timestamp >= start);
      const before = start ? full.filter((x) => x.timestamp < start).at(-1) : null;
      if (before) pts = [{ timestamp: start, price: before.price }, ...pts];
      if (!pts.length) continue;
      const val = (price) => (groupPrefs.mode === "pct" ? (price / base - 1) * 100 : price);
      out.push({ id: p.id + (ln.regular ? ":r" : ""), pid: p.id, name: productTitle(p) || t().untitledProduct, color, dashed: ln.regular, gone, pts: pts.map((x) => ({ t: x.timestamp, v: val(x.price), price: x.price, base })) });
    }
  }
  return out;
}

function openGroup(folderId, name) {
  Object.assign(groupPrefs, { hidden: new Set(), filter: "", onlySelected: false, capped: false });
  const folder = state.folders.find((f) => f.id === folderId);
  push({ kind: "groupchart", folderId, refresh: false, backLabel: name ?? folder?.name ?? t().tabFolders, build: (s) => groupContent(s, folderId, folder?.name ?? name ?? "") });
}

function groupContent(s, folderId, name) {
  const page = h("div", { class: "group-page" });
  const caption = h("p", { class: "caption" });
  const body = h("div", { class: "group-body" }, skeletonRows(4));
  page.append(h("h1", { class: "title" }, name), caption, body);
  loadGroupData(folderId).then((entries) => { if (s.el.contains(page)) fillGroup(s, page, body, caption, folderId, entries); });
  return [page];
}

function fillGroup(screen, page, body, caption, folderId, entries) {
  const prefs = groupPrefs;
  body.replaceChildren();
  if (!entries.length) { caption.textContent = t().countProducts(0); body.append(emptyState(t().groupEmpty, t().tabFolders, () => pop())); return; }
  const hasCard = entries.some((e) => e.p.historyPriceKind === "ozon_card");
  const isSel = (e) => !prefs.hidden.has(e.p.id);
  const needle = () => prefs.filter.trim().toLowerCase();
  const matches = (e) => !needle() || e.hay.includes(needle());

  // ---- controls: range, mode, fullscreen, regular price
  const rangeSeg = segmented({ label: t().chart, value: String(prefs.range), onChange: (id) => { prefs.range = Number(id); renderGroupChart(); },
    items: [["30", t().range30], ["90", t().range90], ["0", t().rangeAll]].map(([id, text]) => ({ id, text })) });
  const modeSeg = segmented({ label: t().modeAbs, value: prefs.mode, onChange: (id) => { prefs.mode = id; renderGroupChart(); renderList(); },
    items: [{ id: "abs", text: t().modeAbs }, { id: "pct", text: t().modeNorm }] });
  const fsBtn = fullscreenButton(() => page, `group=${encodeURIComponent(folderId)}`, true);
  const regular = hasCard ? switchRow(t().showRegular, state.settings.showRegularPrice, async (v) => { await saveSettings({ showRegularPrice: v }); renderGroupChart(); renderList(); }) : null;

  // ---- chart card
  const chartHost = h("div", { class: "chart-host" });
  const hint = h("p", { class: "caption" }, t().normHint);
  const capNote = h("p", { class: "caption cap-note" });
  const chartCard = h("section", { class: "card chartcard group-main" }, chartHost, hint, capNote);

  // ---- side card: search + actions + list
  const input = h("input", { class: "search-input gfilter", type: "search", placeholder: t().filterGroupPh, value: prefs.filter, "aria-label": t().filterPh, autocomplete: "off" });
  const clear = roundButton("close", t().filterClear, () => { prefs.filter = ""; input.value = ""; renderList(); input.focus(); }, "small");
  const found = h("p", { class: "caption found" });
  const pills = {
    sel: h("button", { class: "pill primary small", type: "button" }),
    des: h("button", { class: "pill tint small", type: "button" }),
    only: h("button", { class: "pill tint small", type: "button" }, t().onlyMatchingBtn),
    chosen: h("button", { class: "pill tint small", type: "button", "aria-pressed": String(prefs.onlySelected) }, t().onlySelectedBtn),
  };
  const rows = entries.map((e) => {
    const gone = isUnavailable(e.p);
    const cb = h("input", { type: "checkbox", checked: isSel(e), "aria-label": productTitle(e.p) || t().untitledProduct, onchange: () => setSel([e], cb.checked) });
    const nameEl = h("span", { class: "row-title" });
    const cap = gone ? h("span", { class: "row-cap" }, t().capGone(dateShort(e.p.unavailableSince ?? lastSeenAt(e.p)))) : null;
    const price = h("span", { class: `row-price num${gone ? " stale" : ""}` });
    const row = h("label", { class: "row check" }, cb, h("i", { class: `key${gone ? " gone" : ""}`, style: `--c:${e.color}` }), h("span", { class: "row-main" }, nameEl, cap), h("span", { class: "row-end" }, price));
    return { e, cb, nameEl, price, row };
  });
  const list = group(...rows.map((r) => r.row));
  list.classList.add("check-list");
  const rowsById = new Map(rows.map(({ e, row }) => [e.p.id, row]));
  const choices = entries.map(({ p }) => p);
  let orderDeferred = false;
  screen.sortChoices = () => {
    orderDeferred = list.contains(document.activeElement) || Boolean(list.querySelector(":active"));
    if (orderDeferred) return;
    const mode = folderSortOf(folderId);
    const sorted = mode === DEFAULT_FOLDER_SORT ? choices : sortFolderProducts(choices, mode, state.lang, insightOf);
    reorderRows(list, sorted.map((p) => rowsById.get(p.id)));
  };
  const afterChoice = () => requestAnimationFrame(() => { if (orderDeferred && list.isConnected) screen.sortChoices(); });
  list.addEventListener("focusout", afterChoice);
  list.addEventListener("pointerup", afterChoice);
  list.addEventListener("pointercancel", afterChoice);
  const side = h("section", { class: "card side" }, h("div", { class: "searchrow" }, h("label", { class: "field" }, icon("search", "icon field-icon"), input, clear)), found,
    h("div", { class: "pills-row wrap" }, pills.sel, pills.des, pills.only, pills.chosen), list);

  const latest = (e) => { const ser = groupSeries([e]).find((x) => !x.dashed); const last = ser?.pts.at(-1); if (!last) return ""; return prefs.mode === "pct" ? pct(last.price / last.base - 1) : money(last.price); };
  function renderList() {
    const nMatch = entries.filter(matches).length, nSel = entries.filter(isSel).length;
    found.textContent = t().found(nMatch, entries.length);
    pills.sel.textContent = t().selectMatching(nMatch); pills.des.textContent = t().deselectMatching(nMatch);
    pills.sel.disabled = pills.des.disabled = pills.only.disabled = nMatch === 0;
    pills.chosen.setAttribute("aria-pressed", String(prefs.onlySelected));
    clear.hidden = !needle();
    caption.textContent = t().groupCaption(entries.length, nSel);
    for (const r of rows) {
      r.nameEl.replaceChildren(...highlight(productTitle(r.e.p) || t().untitledProduct, prefs.filter));
      r.row.classList.toggle("dim", !matches(r.e));
      r.row.hidden = prefs.onlySelected && !isSel(r.e);
      r.cb.checked = isSel(r.e);
      r.price.textContent = latest(r.e);
    }
    capNote.hidden = !prefs.capped; capNote.textContent = t().capNote(GROUP_DEFAULT_SELECTED, entries.length);
    hint.hidden = prefs.mode !== "pct";
  }
  function renderGroupChart() {
    const sel = groupSeries(entries.filter(isSel));
    if (!sel.length) { chartHost.__chart?.destroy(); chartHost.replaceChildren(h("p", { class: "hint-text" }, t().groupAllHidden)); return; }
    const fs = !!document.fullscreenElement && document.fullscreenElement.contains(page), pctMode = prefs.mode === "pct";
    renderChart(chartHost, {
      series: sel, yFormat: pctMode ? (v) => pct(v / 100) : (v) => money(Math.round(v)), xFormat: dateShort, zero: pctMode, ariaLabel: t().groupChart, fill: fs,
      tip: (pt, ser) => [ser.name, `${dateLong(pt.t)} · ${money(pt.price)}${pctMode ? ` (${pct(pt.price / pt.base - 1)})` : ""}${ser.gone ? ` · ${t().goneTag}` : ""}`],
    });
  }
  function changed() { prefs.capped = false; renderGroupChart(); renderList(); saveGroupSelection(folderId, entries); }
  function setSel(items, on) { for (const e of items) { if (on) prefs.hidden.delete(e.p.id); else prefs.hidden.add(e.p.id); } changed(); }
  pills.sel.addEventListener("click", () => setSel(entries.filter(matches), true));
  pills.des.addEventListener("click", () => setSel(entries.filter(matches), false));
  pills.only.addEventListener("click", () => { prefs.hidden = new Set(entries.filter((e) => !matches(e)).map((e) => e.p.id)); changed(); });
  pills.chosen.addEventListener("click", () => { prefs.onlySelected = !prefs.onlySelected; renderList(); });
  input.addEventListener("input", debounce(() => { prefs.filter = input.value; renderList(); }, 150)); // only the list is touched, never the chart

  body.append(h("div", { class: "group-controls" }, rangeSeg.el, modeSeg.el, fsBtn), ...(regular ? [group(regular)] : []), h("div", { class: "group-grid" }, side, chartCard));
  renderGroupChart(); renderList(); screen.sortChoices();
  activeCharts.set(chartHost, renderGroupChart);
}

/* ================================================================ fullscreen */
const activeCharts = new Map(); // chart host -> redraw()

function fullscreenButton(getTarget, deepLink, labeled = false) {
  const b = h("button", { class: labeled ? "pill tint small fs-btn" : "round small fs-btn", type: "button", onclick: () => toggleFullscreen(getTarget(), deepLink) });
  setFsLabel(b, labeled);
  return b;
}
function setFsLabel(b, labeled = b.classList.contains("pill")) {
  const on = !!document.fullscreenElement, text = on ? t().exitFullscreen : t().fullscreen;
  b.title = text; b.setAttribute("aria-label", text);
  b.replaceChildren(...(labeled ? [icon(on ? "shrink" : "expand"), h("span", {}, on ? t().exitFs : t().fullscreen)] : [icon(on ? "shrink" : "expand")]));
}
async function toggleFullscreen(target, deepLink) {
  if (document.fullscreenElement) { await document.exitFullscreen().catch(() => {}); return; }
  try { await target.requestFullscreen(); } catch { /* not allowed here: handled below */ }
  await sleep(250);
  // The toolbar popup is a small bubble that cannot go fullscreen: open the same view in a tab, where the button works.
  if (document.fullscreenElement !== target && !IN_TAB) chrome.tabs.create({ url: chrome.runtime.getURL(`popup.html?tab=1&${deepLink}`) });
}
function redrawCharts() { for (const [host, redraw] of activeCharts) { if (!host.isConnected) activeCharts.delete(host); else redraw(); } }
document.addEventListener("fullscreenchange", () => { document.querySelectorAll(".fs-btn").forEach((b) => setFsLabel(b)); requestAnimationFrame(redrawCharts); });
window.addEventListener("resize", debounce(() => { if (document.fullscreenElement) redrawCharts(); }, 150));

/* ===================================================================== settings */

/* ---- one-tap language switch (Russian <-> English) in the header; Settings has the same control ---- */
async function setLanguage(id) {
  state.lang = id === "en" ? "en" : "ru"; setLang(state.lang); document.documentElement.lang = state.lang;
  updateResizeLabels();
  try { await chrome.storage.sync.set({ language: state.lang }); } catch { /* ignore */ }
  renderTabbar(); renderRoot(); for (const sc of [...stack]) sc.render?.();
}
function langButton() {
  const to = state.lang === "ru" ? "en" : "ru";
  return h("button", { class: "pill tint small lang-btn", type: "button", title: t().langSwitch, "aria-label": t().langSwitch, lang: to, onclick: () => setLanguage(to) }, to.toUpperCase());
}
const topActions = () => h("div", { class: "top-actions" }, langButton(), roundButton("more", t().ariaMore, (e) => openMore(e.currentTarget)));
/* ---- shared price history (opt-in) and first-run states ---- */
async function detectTab() {
  if (IN_TAB) return "unknown";
  try { const [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); return marketplaceFromUrl(tab?.url) ? "store" : "other"; } catch { return "unknown"; }
}
/** Local history plus the shared one, one point per (kind, timestamp), oldest first. */
function mergeHistory(local, shared) {
  const seen = new Set(), out = [];
  for (const x of [...local, ...shared]) { const key = `${x.priceKind ?? "unknown"}:${x.timestamp}`; if (!seen.has(key)) { seen.add(key); out.push(x); } }
  return out.sort((a, b) => a.timestamp - b.timestamp);
}
async function setShared(on) { state.shared = on; try { await chrome.storage.sync.set({ sharedHistory: on }); } catch { /* ignore */ } }
const storeChips = () => h("div", { class: "chips" }, [["ozon", "Ozon"], ["wb", "Wildberries"], ["ym", "Яндекс Маркет"], ["ae", "AliExpress"]].map(([c, n]) => h("span", { class: `chip ${c}` }, n)));
function emptyOnboarding() {
  const text = state.tabKind === "store" ? t().onStorePage : state.tabKind === "other" ? t().unsupportedPage : t().emptyTrack;
  return h("div", { class: "empty onboard" }, h("p", { class: "empty-text" }, text), storeChips(), h("button", { class: "pill tint", type: "button", onclick: pickImportFile }, t().emptyImport));
}
/** Asked once: nothing is sent until the user says yes (the welcome page asks new users the same thing). */
function sharedCard() {
  if (!state.loaded || state.shared !== undefined) return null;
  const answer = async (on) => { await setShared(on); renderRoot(); };
  return h("section", { class: "card rate", role: "region", "aria-label": t().sharedTitle }, h("div", { class: "rate-title" }, t().sharedTitle), h("p", { class: "caption" }, t().sharedText),
    h("div", { class: "pills-row" }, h("button", { class: "pill primary", type: "button", onclick: () => answer(true) }, t().sharedYes), h("button", { class: "pill tint", type: "button", onclick: () => answer(false) }, t().sharedNo)));
}

/* AliExpress is an optional store: the browser asks for access to aliexpress.ru only when the user presses the button. The background
   script registers the content script when the access is granted (and again after every restart or update). */
const AE_ORIGINS = ["https://aliexpress.ru/*", "https://www.aliexpress.ru/*"];
async function refreshAe() { try { state.ae = await chrome.permissions.contains({ origins: AE_ORIGINS }); } catch { state.ae = false; } }
function enableAe() {
  // chrome.permissions.request needs the click's user gesture, so it is called before anything is awaited
  chrome.permissions.request({ origins: AE_ORIGINS }).then(async (ok) => {
    await refreshAe(); renderRoot(); stack.at(-1)?.render?.();
    toast(layer, ok ? t().aeGranted : t().aeDenied);
  }).catch(() => toast(layer, t().aeDenied));
}
async function disableAe() {
  try { await chrome.permissions.remove({ origins: AE_ORIGINS }); } catch { /* ignore */ }
  await refreshAe(); renderRoot(); stack.at(-1)?.render?.(); toast(layer, t().aeOff);
}

function download(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = h("a", { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function pickImportFile() {
  const file = h("input", { type: "file", accept: "application/json,.json", hidden: true });
  file.addEventListener("change", async () => {
    const f = file.files?.[0]; if (!f) return;
    try { const res = await send("IMPORT_DATA", { data: JSON.parse(await f.text()) }); await reload(); toast(layer, t().imported(res.products, res.history)); }
    catch (e) { toast(layer, `${t().importFail}: ${e.message}`); }
  });
  document.body.append(file); file.click(); file.remove();
}
/* quiet footer in Settings: version from the manifest (never hardcoded), store link, and "Updated from" on the first launch after an update */
function versionFooter() {
  const v = chrome.runtime.getManifest().version, from = state.prevVersion && state.prevVersion !== v ? state.prevVersion : "";
  return h("div", { class: "version" },
    h("p", { class: "caption" }, `${t().versionLabel} ${v}`, from ? ` · ${t().updatedFrom} ${from}` : "", " · ",
      h("a", { href: STORE_URL, target: "_blank", rel: "noopener" }, t().checkUpdates)),
    h("p", { class: "caption" }, t().autoUpdateHint));
}
function openSettings() {
  push({ kind: "settings", refresh: false, backLabel: t().appTitle, build: () => {
    const s = state.settings;
    const themeSeg = segmented({ label: t().theme, value: state.theme, onChange: async (id) => { applyTheme(id); await saveSettings({ theme: id }); },
      items: [["auto", t().themeAuto], ["light", t().themeLight], ["dark", t().themeDark]].map(([id, text]) => ({ id, text })) });
    const langSeg = segmented({ label: t().language, value: state.lang, onChange: (id) => setLanguage(id),
      items: [{ id: "ru", text: "Русский" }, { id: "en", text: "English" }] });
    const checkMode = switchRow(t().useFetch, s.useFetch, (v) => saveSettings({ useFetch: v }), t().useFetchHint);
    checkMode.querySelector(".row-cap").classList.add("wrap");
    const savings = switchRow(t().showSavingsPanel, s.showSavingsPanel, setSavingsVisibility);
    savings.classList.add("savings-setting");
    const field = (label, control) => h("div", { class: "row row-field" }, h("span", { class: "row-main" }, h("span", { class: "row-title" }, label)), h("span", { class: "row-end grow" }, control));
    return [
      h("h1", { class: "title" }, t().settingsTitle),
      sectionTitle(t().secCheck),
      group(numberRow(t().interval, s.checkIntervalMinutes, { min: 30, max: 1440, onChange: (v) => saveSettings({ checkIntervalMinutes: v }) }),
        checkMode,
        switchRow(t().globalPause, s.globalPause, (v) => saveSettings({ globalPause: v }))),
      sectionTitle(t().secCharts),
      group(switchRow(t().showRegular, s.showRegularPrice, (v) => saveSettings({ showRegularPrice: v }))),
      sectionTitle(t().secStores),
      group(h("div", { class: "row row-field" }, h("span", { class: "row-main" }, h("span", { class: "row-title" }, t().aeRow), h("span", { class: "row-cap wrap" }, state.ae ? t().aeEnabled : t().aeHint)),
        h("button", { class: "pill tint small", type: "button", onclick: () => (state.ae ? disableAe() : enableAe()) }, state.ae ? t().aeDisable : t().aeOn)),
        switchRow(t().sharedSwitch, state.shared === true, (v) => setShared(v), t().sharedHint)),
      sectionTitle(t().secLook), group(field(t().theme, themeSeg.el), field(t().language, langSeg.el), savings),
      sectionTitle(t().secData),
      group(h("button", { class: "row action", type: "button", onclick: async () => { try { download(`price-tracker-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(await send("EXPORT_DATA"))); } catch { /* ignore */ } } }, h("span", { class: "row-title" }, t().export)),
        h("button", { class: "row action", type: "button", onclick: pickImportFile }, h("span", { class: "row-title" }, t().import))),
      h("p", { class: "hint-text" }, t().exportHint),
      versionFooter(),
    ];
  } });
}

/* ================================================== refresh everything, share */
function updateStopButton() {
  const button = rootScreen.content.querySelector(".stop-checks");
  if (button) button.hidden = !state.refreshingAll && !state.failedRetry?.running;
}

async function stopChecks() {
  await send("STOP_CHECKS");
  await syncBatchStatus();
}

let batchTimer, batchRevision = 0;
async function syncBatchStatus() {
  const revision = ++batchRevision;
  clearTimeout(batchTimer);
  const status = await send("GET_STATUS").catch(() => null);
  if (revision !== batchRevision) return;
  if (status && state.refreshingAll !== status.running) {
    state.refreshingAll = status.running;
    updateStopButton();
    if (status.running) {
      const label = rootScreen.content.querySelector(".status-line");
      if (label) label.textContent = t().checkingAll;
    } else await reload();
  }
  // Poll only the worker flag. Rebuilding every row and reading the entire
  // history every two seconds stalls large lists and interrupts scrolling.
  if (revision === batchRevision && state.refreshingAll) batchTimer = setTimeout(syncBatchStatus, 1500);
}

async function refreshAll() {
  await send("REFRESH_ALL");
  await syncBatchStatus();
}

const SHARE_MIN_PRODUCTS = 2, SHARE_MIN_DAYS = 3, SHARE_SNOOZE_DAYS = 60;
async function loadShareState() {
  try {
    const s = await chrome.storage.local.get(["firstRunAt", "shareDismissed", "shareHiddenUntil", "rateDone", "previousVersion"]);
    if (s.previousVersion) { state.prevVersion = String(s.previousVersion); chrome.storage.local.remove("previousVersion").catch(() => {}); }
    state.rate.done = s.rateDone === true;
    let first = Number(s.firstRunAt);
    if (!Number.isFinite(first) || first <= 0) { first = Date.now(); await chrome.storage.local.set({ firstRunAt: first }); }
    state.share = { firstRunAt: first, dismissed: s.shareDismissed === true, hiddenUntil: Number(s.shareHiddenUntil) || 0 };
  } catch { /* storage unavailable: the line simply stays hidden */ }
}
function shareVisible() {
  const s = state.share, now = Date.now();
  return !s.dismissed && s.firstRunAt > 0 && now - s.firstRunAt >= SHARE_MIN_DAYS * DAY && now >= s.hiddenUntil && state.products.length >= SHARE_MIN_PRODUCTS;
}
async function snoozeShare() { state.share.hiddenUntil = Date.now() + SHARE_SNOOZE_DAYS * DAY; try { await chrome.storage.local.set({ shareHiddenUntil: state.share.hiddenUntil }); } catch { /* ignore */ } }
async function dismissShare() { state.share.dismissed = true; try { await chrome.storage.local.set({ shareDismissed: true }); } catch { /* ignore */ } renderRoot(); }
/* Review prompt: one banner, once. Any of «Оценить», «Позже» or × sets rateDone and it never returns. */
const rateVisible = () => shouldShowRate({ trackedCount: state.products.length, firstRunAt: state.share.firstRunAt, done: state.rate.done });
async function closeRate() { state.rate.done = true; try { await chrome.storage.local.set({ rateDone: true }); } catch { /* ignore */ } renderRoot(); }
function rateCard() {
  if (!rateVisible()) return null;
  return h("section", { class: "card rate", role: "region", "aria-label": t().rateText },
    h("div", { class: "rate-head" },
      h("p", { class: "caption" }, t().rateText),
      h("button", { class: "rate-x", type: "button", "aria-label": t().rateClose, onclick: closeRate }, "×")),
    h("div", { class: "pills-row" },
      h("button", { class: "pill primary small", type: "button", onclick: () => { try { chrome.tabs.create({ url: reviewUrl(chrome.runtime.id) }); } catch { /* ignore */ } closeRate(); } }, t().rateGo),
      h("button", { class: "pill tint small", type: "button", onclick: closeRate }, t().rateLater)));
}

function shareLine() {
  if (!shareVisible()) return null;
  const enc = encodeURIComponent;
  const tg = `https://t.me/share/url?url=${enc(STORE_URL)}&text=${enc(t().shareText)}`;
  const vk = `https://vk.com/share.php?url=${enc(STORE_URL)}`;
  const link = (label, url) => h("a", { class: "share-link", href: url, target: "_blank", rel: "noopener noreferrer", onclick: async (e) => { e.preventDefault(); await snoozeShare(); chrome.tabs.create({ url }); renderRoot(); } }, label);
  const copyBtn = h("button", { class: "share-link", type: "button" }, t().shareCopy);
  copyBtn.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(STORE_URL); } catch {
      copyBtn.textContent = t().copyFail; setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = t().shareCopy; }, 1800); return;
    }
    await snoozeShare(); copyBtn.textContent = t().copied; setTimeout(() => { if (copyBtn.isConnected) renderRoot(); }, 1300);
  });
  return h("div", { class: "share" }, h("span", { class: "share-msg" }, t().shareMsg), link("Telegram", tg), link("VK", vk), copyBtn, link(t().shareReview, `${STORE_URL}/reviews`),
    h("button", { class: "share-x round small", type: "button", title: t().shareDismiss, "aria-label": t().shareDismiss, onclick: dismissShare }, icon("close")));
}

/* ================================================================ window size */
const boundedSize = (axis, value) => clamp(Math.round(value), ...SIZE_LIMITS[axis]);
let updateResizeLabels = () => {};
async function setupResize(root) {
  if (IN_TAB) { document.body.classList.add("tab"); return; }
  document.body.classList.add("toolbar-popup");
  const { popupSize } = await chrome.storage.local.get("popupSize").catch(() => ({}));
  const axes = ["w", "h"];
  let preferred = Object.fromEntries(axes.map((axis) => {
    const saved = popupSize?.[axis];
    return [axis, Number.isFinite(saved) && saved > 0 ? boundedSize(axis, saved) : DEFAULT_SIZE[axis]];
  }));
  const apply = (size) => {
    preferred = size;
    for (const axis of axes) document.documentElement.style.setProperty(`--${axis}`, `${size[axis]}px`);
  };
  const save = () => chrome.storage.local.set({ popupSize: preferred }).catch(() => {});
  const reset = () => { apply(DEFAULT_SIZE); save(); };
  const renderedSize = () => ({ w: root.clientWidth, h: root.clientHeight });
  let resizing = null;
  const finish = (commit) => {
    if (!resizing) return;
    const { before } = resizing;
    resizing = null;
    if (!commit) apply(before);
    else if (axes.some((axis) => before[axis] !== preferred[axis])) save();
  };
  apply(preferred);
  const handles = [
    { css: "resize-width", label: "resizeWidth", axis: "w", x: 1, y: 0 },
    { css: "resize-height", label: "resizeHeight", axis: "h", x: 0, y: 1 },
    { css: "grip left", label: "resizeBoth", x: -1, y: 1 },
    { css: "grip right", label: "resizeBoth", x: 1, y: 1 },
  ].map(({ css, label, axis, x, y }) => {
    const attrs = axis ? { role: "separator", "aria-controls": root.id, "aria-orientation": axis === "w" ? "vertical" : "horizontal" } : { role: "group" };
    const handle = h("div", { class: `resize-handle ${css}`, tabindex: "0", ...attrs });
    handle.addEventListener("pointerdown", (e) => {
      if (resizing || !e.isPrimary || e.button !== 0) return;
      resizing = { id: e.pointerId, before: preferred, rendered: renderedSize(), startX: e.screenX, startY: e.screenY, x, y };
      handle.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    handle.addEventListener("dblclick", reset);
    handle.addEventListener("keydown", (e) => {
      if (resizing) {
        if (e.key === "Escape") { e.preventDefault(); finish(false); }
        return;
      }
      const step = e.shiftKey ? 40 : 10;
      const arrow = { ArrowRight: ["w", x], ArrowLeft: ["w", -x], ArrowDown: ["h", y], ArrowUp: ["h", -y] }[e.key];
      if (arrow?.[1]) {
        const [dimension, direction] = arrow;
        apply({ ...preferred, [dimension]: boundedSize(dimension, renderedSize()[dimension] + step * direction) });
      } else if (axis && (e.key === "Home" || e.key === "End")) {
        apply({ ...preferred, [axis]: SIZE_LIMITS[axis][e.key === "Home" ? 0 : 1] });
      } else return;
      e.preventDefault();
      save();
    });
    root.append(handle);
    return { handle, axis, label };
  });
  // Keep receiving events in the popup when a resize moves the handle away from the pointer.
  window.addEventListener("pointermove", (e) => {
    if (resizing?.id !== e.pointerId) return;
    if (!e.buttons && e.pointerType === "mouse") { finish(false); return; }
    const { before, rendered, startX, startY, x, y } = resizing;
    const dw = Math.round(x * (e.screenX - startX));
    const dh = Math.round(y * (e.screenY - startY));
    apply({ w: dw ? boundedSize("w", rendered.w + dw) : before.w, h: dh ? boundedSize("h", rendered.h + dh) : before.h });
  });
  window.addEventListener("pointerup", (e) => { if (resizing?.id === e.pointerId) finish(true); });
  window.addEventListener("pointercancel", (e) => { if (resizing?.id === e.pointerId) finish(false); });
  window.addEventListener("blur", () => finish(false));
  updateResizeLabels = () => {
    for (const { handle, label } of handles) {
      handle.setAttribute("aria-label", t()[label]);
      handle.title = `${t()[label]}. ${t().resetSize}`;
    }
  };
  updateResizeLabels();
  new ResizeObserver(() => {
    const actual = renderedSize();
    for (const { handle, axis } of handles) {
      if (!axis) continue;
      handle.setAttribute("aria-valuemin", Math.min(SIZE_LIMITS[axis][0], actual[axis]));
      handle.setAttribute("aria-valuemax", SIZE_LIMITS[axis][1]);
      handle.setAttribute("aria-valuenow", actual[axis]);
    }
  }).observe(root);
}

/* ======================================================================= boot */
(async function init() {
  const root = document.getElementById("root");
  const resizingReady = setupResize(root);
  app.append(stage, tabbar, layer);
  stage.append(rootScreen.el);
  root.append(app);
  try { chrome.action.setBadgeText({ text: "" }); } catch { /* ignore */ }
  renderTabbar(); renderRoot();
  const { language, showSavingsPanel, ...stored } = await chrome.storage.sync.get({ ...DEFAULTS, language: "ru" });
  await refreshAe();
  state.shared = (await chrome.storage.sync.get("sharedHistory").catch(() => ({}))).sharedHistory;
  state.tabKind = await detectTab();
  state.lang = language === "en" ? "en" : "ru"; setLang(state.lang); document.documentElement.lang = state.lang;
  await resizingReady;
  updateResizeLabels();
  Object.assign(state.settings, stored);
  state.settings.useFetch = stored.useFetch !== false;
  if (!savingsStorageObserved) applySavingsVisibility(showSavingsPanel);
  applyTheme(stored.theme);
  await Promise.all([loadShareState(), loadFailedRetry()]);
  renderTabbar(); await loadProducts(); renderRoot();
  void syncBatchStatus();
  // deep links from the toolbar popup (it cannot go fullscreen): open straight on the chart that was meant
  const link = new URLSearchParams(location.search);
  const wantGroup = link.get("group"), wantDetail = link.get("detail") ?? link.get("chart");
  if (wantGroup && state.folders.some((f) => f.id === wantGroup)) openGroup(wantGroup);
  else if (wantDetail && state.products.some((p) => p.id === wantDetail)) openDetail(wantDetail);
})();
