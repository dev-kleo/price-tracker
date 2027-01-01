import { folderTree, normalizeFolders, mergeFolderBackup, uniqueFolderName, folderNameKey, MAX_FOLDER_DEPTH, MAX_FOLDERS, MAX_FOLDER_NAME } from "./folder-tree.js";
import { DEFAULT_FOLDER_SORT, validFolderSort } from "./product-sort.js";
import { createFailedRetry, FAILED_RETRY_ALARM } from "./failed-retry.js";
import { isTrackingError } from "./product-status.js";
import { checkingTabsReady, ownsCheckingTab, withCheckingTab } from "./checking-tabs.js";
import "./ym-parser.js";
import { marketplaceOf, marketplaceFromUrl } from "./marketplace-ui.js";
import { NOTIFICATION_STORE, createNotificationStore, notificationQueue, priceReasons, priceEvent,
  stockEvent, targetEvent, targetReached } from "./notifications.js";
import{s as j,i as s}from"./history-BX7UDuAK.js";const O="ozon-price-tracker",N=4,y="ozon-price-check",M={checkIntervalMinutes:60},o={products:"products",history:"priceHistory",metadata:"metadata",folders:"folders"};let B;function d(){return B??=new Promise((t,r)=>{const e=indexedDB.open(O,N);e.onupgradeneeded=ev=>{const a=e.result,i=e.transaction;if(a.objectStoreNames.contains(o.products)){const n=i.objectStore(o.products);n.indexNames.contains("ozonProductId")||n.createIndex("ozonProductId","ozonProductId",{unique:!0}),n.indexNames.contains("trackingStatus")||n.createIndex("trackingStatus","trackingStatus")}else{const n=a.createObjectStore(o.products,{keyPath:"id"});n.createIndex("ozonProductId","ozonProductId",{unique:!0}),n.createIndex("trackingStatus","trackingStatus")}if(!a.objectStoreNames.contains(o.history)){const n=a.createObjectStore(o.history,{keyPath:"id"});n.createIndex("productId","productId"),n.createIndex("productTimestamp",["productId","timestamp"])}a.objectStoreNames.contains(o.metadata)||a.createObjectStore(o.metadata,{keyPath:"key"});a.objectStoreNames.contains(o.folders)||a.createObjectStore(o.folders,{keyPath:"id"});if(!a.objectStoreNames.contains(NOTIFICATION_STORE))createNotificationStore(a);if(ev.oldVersion>0&&ev.oldVersion<3){const pc=i.objectStore(o.products).openCursor();pc.onsuccess=()=>{const c=pc.result;c&&(c.value.folderId===void 0&&c.update({...c.value,folderId:null}),c.continue())}}},e.onsuccess=()=>t(e.result),e.onerror=()=>r(e.error),e.onblocked=()=>r(new Error("Database upgrade blocked"))}).catch(t=>{throw B=void 0,t})}async function l(t){return new Promise((r,e)=>{t.onsuccess=()=>r(t.result),t.onerror=()=>e(t.error)})}async function f(t){return new Promise((r,e)=>{t.oncomplete=()=>r(),t.onerror=()=>e(t.error),t.onabort=()=>e(t.error)})}async function I(t,r=0){const e=await d(),a=IDBKeyRange.bound([t,r],[t,Number.MAX_SAFE_INTEGER]);return l(e.transaction(o.history).objectStore(o.history).index("productTimestamp").getAll(a))}const DS={notificationsEnabled:!0,dropPercent:0,notifyLow:!0,notifyStock:!0,globalPause:!1,alertLowDays:0,alertBelowHighPct:0,digestMode:!1};const NE=async()=>(await chrome.storage.sync.get(DS)).notificationsEnabled;const notifications = notificationQueue({ open: d, request: l, committed: f, enabled: NE });

function reportNotificationError(error) {
  P.error("Notification queue failed", error);
}

async function PR(){const t=await d(),r=(await l(t.transaction(o.history).objectStore(o.history).getAll())).sort((i,n)=>i.timestamp-n.timestamp),e=Date.now()-90*864e5,a=new Map,c=[];for(const i of r){if(i.timestamp>=e)continue;const n=`${i.productId}|${i.priceKind??"unknown"}|${Math.floor(i.timestamp/6048e5)}`,g=a.get(n);g&&c.push(g.id),a.set(n,i)}c.length&&await LK(async()=>{const i=t.transaction(o.history,"readwrite");c.forEach(n=>i.objectStore(o.history).delete(n)),await f(i)})}
async function EX() {
  const tx = (await d()).transaction([o.products, o.history, o.folders]);
  const [products, history, folders] = await Promise.all([o.products, o.history, o.folders]
    .map((store) => l(tx.objectStore(store).getAll())));
  return { app: "ozon-price-tracker", version: 3, exportedAt: Date.now(), products, history, folders: normalizeFolders(folders) };
}
const YMU = /^https:\/\/market\.yandex\.ru\//;
const WBU = /^https:\/\/(www\.)?wildberries\.ru\//;
const OZ = /^https:\/\/(www\.)?ozon\.ru\//;
function backupStore(id) {
  if (/^\d{5,20}$/.test(id)) return { host: OZ };
  if (/^wb:\d{5,15}$/.test(id)) return { store: "wb", host: WBU };
  if (/^ym:\d{5,15}$/.test(id)) return { store: "ym", host: YMU };
  if (AEID.test(id)) return { store: "ae", host: AEU };
  return {};
}
const productFreshness = (product) => Math.max(product.updatedAt ?? 0, product.lastCheckedAt ?? 0, product.lastSuccessfulCheckAt ?? 0);
async function IM(data) {
  if (!data || !Array.isArray(data.products) || !Array.isArray(data.history)) throw new Error("Неверный файл экспорта");
  if (data.products.length > 1000 || data.history.length > 200000) throw new Error("Слишком большой файл");
  const result = await LK(async () => {
    const [existingFolders, existingProducts] = await Promise.all([FLs(), p()]);
    const { folders, mapped, writes } = mergeFolderBackup(data.folders, existingFolders);
    const local = new Map(existingProducts.map((item) => [item.id, item]));
    const products = [];
    for (const item of data.products) {
      if (!H(item) || item.id !== item.ozonProductId || typeof item.canonicalUrl !== "string" || typeof item.url !== "string") continue;
      const { store, host } = backupStore(item.id);
      if (!host?.test(item.canonicalUrl) || !host.test(item.url)) continue;
      const current = local.get(item.id);
      const assigned = mapped.has(item.folderId) ? mapped.get(item.folderId) : item.folderId;
      const folderId = item.folderId === null ? null : folders.has(assigned) ? assigned : folders.has(current?.folderId) ? current.folderId : null;
      const available = item.status !== "unavailable";
      const restored = { ...item, store, folderId,
        imageUrl: typeof item.imageUrl === "string" && item.imageUrl.startsWith("https://") ? item.imageUrl : undefined,
        trackingStatus: ["active", "paused", "error"].includes(item.trackingStatus) ? item.trackingStatus : "active",
        status: available ? undefined : "unavailable",
        unavailableSince: !available && Number.isFinite(item.unavailableSince) ? item.unavailableSince : undefined,
        unavailableChecks: available ? 0 : 2,
        availabilityReason: available ? undefined : item.availabilityReason === "removed" ? "removed" : "out_of_stock",
        errorStreak: 0,
      };
      products.push(current && productFreshness(current) > productFreshness(item) ? { ...current, folderId } : restored);
    }
    const ids = new Set(products.map((item) => item.id));
    const history = data.history.filter((point) => point && typeof point.id === "string" && ids.has(point.productId) &&
      s(point.price) && Number.isFinite(point.timestamp));
    const tx = (await d()).transaction([o.products, o.history, o.folders], "readwrite");
    const done = f(tx);
    for (const folder of writes) tx.objectStore(o.folders).put(folder);
    for (const item of products) tx.objectStore(o.products).put(item);
    for (const point of history) tx.objectStore(o.history).put({ id: point.id, productId: point.productId,
      price: point.price, timestamp: point.timestamp, source: point.source ?? "import", priceKind: point.priceKind ?? "unknown" });
    await done;
    return { products: products.length, history: history.length, folders: writes.length };
  });
  if (result.folders || result.products) notifyFolderViews();
  return result;
}

const DAYMS=864e5;
async function HW(id,kind,days){const db=await d(),from=Date.now()-days*DAYMS;return(await l(db.transaction(o.history).objectStore(o.history).index("productTimestamp").getAll(IDBKeyRange.bound([id,from],[id,Number.MAX_SAFE_INTEGER])))).filter(x=>(x.priceKind??"unknown")===kind)}
function SDG(){chrome.alarms.get("ozon-digest").then(a=>{if(a)return;const n=new Date;n.setHours(9,0,0,0),n.getTime()<=Date.now()&&n.setDate(n.getDate()+1),chrome.alarms.create("ozon-digest",{when:n.getTime(),periodInMinutes:1440})})}
const HL = (product, ok, message, code, retryAt) => LK(async () => {
  const store = product.store ?? "ozon";
  const { health = {} } = await chrome.storage.local.get("health");
  const previous = health[store] ?? { fails: 0 };
  const cooldown = Math.max(previous.retryAt ?? 0, retryAt ?? 0);
  const now = Date.now();
  health[store] = ok ? { fails: 0, lastOkAt: now } : {
    fails: previous.fails + 1, lastError: message, lastErrorCode: code, lastFailAt: now, lastOkAt: previous.lastOkAt,
  };
  if (cooldown > now) health[store].retryAt = cooldown;
  await chrome.storage.local.set({ health });
});
function winStats(pts,now,days){const from=now-days*DAYMS;let prev=null;for(const x of pts)x.timestamp<=from&&(prev=x);const seq=[];prev&&seq.push({t:from,p:prev.price});for(const x of pts)x.timestamp>from&&seq.push({t:x.timestamp,p:x.price});if(!seq.length)return null;const items=seq.map((x,i)=>({p:x.p,w:Math.max(1,(i+1<seq.length?seq[i+1].t:now)-x.t)})).sort((a,b)=>a.p-b.p),total=items.reduce((a,b)=>a+b.w,0);let acc=0,median=items.at(-1).p;for(const x of items){acc+=x.w;if(acc>=total/2){median=x.p;break}}return{min:items[0].p,max:items.at(-1).p,median}}
function productInsights(products, history) {
  const byProduct = new Map();
  for (const point of history) {
    if (!byProduct.has(point.productId)) byProduct.set(point.productId, []);
    byProduct.get(point.productId).push(point);
  }
  const now = Date.now(), byId = Object.create(null);
  let totalDrop = 0, dropped = 0, drop30Total = 0, drop30Count = 0;
  for (const product of products) {
    const kind = product.historyPriceKind === "ozon_card" ? "ozon_card" : "unknown";
    const points = (byProduct.get(product.id) ?? []).filter((point) => (point.priceKind ?? "unknown") === kind)
      .sort((a, b) => a.timestamp - b.timestamp);
    if (!points.length || product.status === "unavailable") continue;
    const current = product.currentPrice, span = (now - points[0].timestamp) / DAYMS;
    const w30 = winStats(points, now, 30), w90 = winStats(points, now, 90);
    let buy = "none", discount = "none", pct = 0;
    if (span >= 7 && w30) buy = current <= w30.min && w30.max > current ? "lowest"
      : current <= w30.min * 1.03 && w30.max > current * 1.03 ? "near" : current >= w30.median * 1.05 ? "above" : "fair";
    if (span >= 14 && w90) {
      if (current <= w90.median * .9) { discount = "real"; pct = Math.round((1 - current / w90.median) * 100); }
      else if (product.previousPrice > current && current >= w90.median * .97) {
        discount = "fake"; pct = Math.round((1 - current / product.previousPrice) * 100);
      }
    }
    const drop = points[0].price - current;
    if (drop > 0) { totalDrop += drop; dropped++; }
    const before30 = points.filter((point) => point.timestamp <= now - 30 * DAYMS).at(-1);
    const reference = before30 ?? (span >= 1 ? points[0] : null);
    const base30 = reference ? reference.price : current;
    const hasChangeReference = reference !== null && Number.isFinite(base30) && base30 > 0;
    const chg30 = base30 > 0 ? current / base30 - 1 : 0, d30 = base30 - current;
    if (d30 > 0) { drop30Total += d30; drop30Count++; }
    const start60 = now - 60 * DAYMS;
    const low60 = span >= 60 && Number.isFinite(current) &&
      points.every((point) => point.timestamp < start60 || point.price >= current) &&
      points.some((point) => point.timestamp >= start60 && point.price > current);
    byId[product.id] = { span: Math.round(span * 10) / 10, buy, discount, discountPct: pct,
      median30: w30?.median, median90: w90?.median, min30: w30?.min, max90: w90?.max,
      chg30, hasChangeReference, drop30: d30 > 0 ? d30 : 0, low60 };
  }
  return { byId, summary: { totalDrop, dropped, total: products.length, drop30Total, drop30Count } };
}

async function IN() {
  const tx = (await d()).transaction([o.products, o.history]);
  const [products, history] = await Promise.all([l(tx.objectStore(o.products).getAll()), l(tx.objectStore(o.history).getAll())]);
  return productInsights(products, history);
}

async function folderProductUpdates(ids) {
  const keys = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === "string" && id))];
  const tx = (await d()).transaction([o.products, o.history]);
  const products = tx.objectStore(o.products), history = tx.objectStore(o.history).index("productId");
  const [records, points] = await Promise.all([
    Promise.all(keys.map((id) => l(products.get(id)))),
    Promise.all(keys.map((id) => l(history.getAll(id)))),
  ]);
  const present = records.filter(Boolean);
  return { products: present, insights: productInsights(present, points.flat()).byId };
}

/* ---- folders ---- */
const folderError = (code) => Object.assign(new Error(code), { code });
const notifyFolderViews = () => { void chrome.runtime.sendMessage({ type: "FOLDERS_CHANGED" }).catch(() => {}); };
function notifyFolderProduct({ id, folderId }) {
  if (folderId != null) void chrome.runtime.sendMessage({ type: "FOLDER_PRODUCT_CHECKED", id, folderId }).catch(() => {});
}
async function FLs() {
  const db = await d();
  return normalizeFolders(await l(db.transaction(o.folders).objectStore(o.folders).getAll()))
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
}
function requireFolder(tree, id) {
  const folder = tree.byId.get(id);
  if (!folder) throw folderError("folder_missing");
  return folder;
}
function checkedParent(tree, parentId, id) {
  if (parentId !== null) requireFolder(tree, parentId);
  const path = tree.path(parentId);
  if (id !== undefined && path.some((item) => item.id === id)) throw folderError("folder_cycle");
  if (path.length + (id === undefined ? 1 : tree.height(id)) > MAX_FOLDER_DEPTH) throw folderError("folder_depth");
  return parentId;
}
function checkedName(name, siblings, selfId) {
  const value = typeof name === "string" ? name.replace(/\s+/g, " ").trim() : "";
  if (!value) throw folderError("folder_name_required");
  if (value.length > MAX_FOLDER_NAME) throw folderError("folder_name_long");
  if (siblings.some((item) => item.id !== selfId && folderNameKey(item.name) === folderNameKey(value))) {
    throw folderError("folder_duplicate");
  }
  return value;
}
async function folderMutation(operation) {
  const result = await LK(operation);
  notifyFolderViews();
  return result;
}
async function saveFolder(folder) {
  const tx = (await d()).transaction(o.folders, "readwrite");
  tx.objectStore(o.folders).put(folder);
  await f(tx);
  return folder;
}
function FCreate(name, parentId = null) {
  return folderMutation(async () => {
    const folders = await FLs();
    if (folders.length >= MAX_FOLDERS) throw folderError("folder_limit");
    const tree = folderTree(folders);
    checkedParent(tree, parentId);
    return saveFolder({ id: crypto.randomUUID(), name: checkedName(name, tree.children(parentId)), parentId, createdAt: Date.now() });
  });
}
function FRename(id, name) {
  return folderMutation(async () => {
    const tree = folderTree(await FLs());
    const folder = requireFolder(tree, id);
    return saveFolder({ ...folder, name: checkedName(name, tree.children(folder.parentId), id) });
  });
}
async function setFolderSort(id, mode) {
  if (!validFolderSort(mode)) throw folderError("folder_sort_invalid");
  await LK(async () => {
    const folder = requireFolder(folderTree(await FLs()), id);
    if ((folder.sortMode ?? DEFAULT_FOLDER_SORT) === mode) return;
    await saveFolder({ ...folder, sortMode: mode });
    void chrome.runtime.sendMessage({ type: "FOLDER_SORT_CHANGED", folderId: id, mode }).catch(() => {});
  });
  return { mode };
}
function FMove(id, parentId = null) {
  return folderMutation(async () => {
    const tree = folderTree(await FLs());
    const folder = requireFolder(tree, id);
    if (folder.parentId === parentId) return folder;
    checkedParent(tree, parentId, id);
    checkedName(folder.name, tree.children(parentId));
    return saveFolder({ ...folder, parentId });
  });
}

function folderDeletion(tree, id, products) {
  const folder = requireFolder(tree, id);
  const siblings = tree.children(folder.parentId).filter((child) => child.id !== id);
  const children = tree.children(id).map((child) => {
    const moved = { ...child, parentId: folder.parentId, name: uniqueFolderName(child.name, siblings) };
    siblings.push(moved);
    return { original: child, moved };
  });
  const members = products.filter((p) => p.folderId === id);
  const confirmation = JSON.stringify([folder.id, folder.parentId, folder.name,
    children.map(({ original, moved }) => [original.id, original.name, moved.name]), members.map((p) => p.id)]);
  return { folder, members, children, confirmation };
}
async function previewFolderDelete(id) {
  return LK(async () => {
    const plan = folderDeletion(folderTree(await FLs()), id, await p());
    return { confirmation: plan.confirmation, products: plan.members.length, children: plan.children.length,
      destination: plan.folder.parentId, renamed: plan.children.some(({ original, moved }) => original.name !== moved.name) };
  });
}
const FOLDER_UNDO = "last-folder-deletion";
function FDelete(id, confirmation) {
  return folderMutation(async () => {
    const plan = folderDeletion(folderTree(await FLs()), id, await p());
    if (plan.confirmation !== confirmation) throw folderError("folder_changed");
    const { folder, children, members } = plan;
    const token = crypto.randomUUID();
    const tx = (await d()).transaction([o.folders, o.products, o.metadata], "readwrite");
    const done = f(tx);
    tx.objectStore(o.folders).delete(id);
    for (const { moved } of children) tx.objectStore(o.folders).put(moved);
    for (const member of members) tx.objectStore(o.products).put({ ...member, folderId: folder.parentId });
    tx.objectStore(o.metadata).put({ key: FOLDER_UNDO, token, folder, children, members: members.map((member) => member.id) });
    await done;
    return { token, parentId: folder.parentId };
  });
}
function FRestore(token) {
  return folderMutation(async () => {
    const db = await d();
    const undo = await l(db.transaction(o.metadata).objectStore(o.metadata).get(FOLDER_UNDO));
    if (!undo || undo.token !== token) throw folderError("folder_changed");
    const { folder, children, members } = undo;
    const folders = await FLs();
    const tree = folderTree(folders);
    const parentId = folder.parentId !== null && tree.byId.has(folder.parentId) ? folder.parentId : null;
    const restored = { ...folder, parentId };
    if (tree.byId.has(folder.id)) throw folderError("folder_changed");
    if (folders.length >= MAX_FOLDERS) throw folderError("folder_limit");
    checkedParent(tree, parentId);
    checkedName(folder.name, tree.children(parentId), folder.id);
    const reparent = [];
    for (const { original, moved } of children) {
      const current = tree.byId.get(moved.id);
      if (current?.parentId !== moved.parentId || current.name !== moved.name) continue;
      if (tree.path(parentId).some((item) => item.id === current.id)) throw folderError("folder_changed");
      if (tree.path(parentId).length + 1 + tree.height(current.id) > MAX_FOLDER_DEPTH) throw folderError("folder_depth");
      reparent.push({ ...current, name: original.name, parentId: folder.id });
    }
    const products = await p();
    const wanted = new Set(members);
    const tx = db.transaction([o.folders, o.products, o.metadata], "readwrite");
    const done = f(tx);
    tx.objectStore(o.folders).add(restored);
    for (const child of reparent) tx.objectStore(o.folders).put(child);
    for (const product of products) {
      if (wanted.has(product.id) && (product.folderId ?? null) === folder.parentId) {
        tx.objectStore(o.products).put({ ...product, folderId: folder.id });
      }
    }
    tx.objectStore(o.metadata).delete(FOLDER_UNDO);
    await done;
    return restored;
  });
}
function FSetProduct(id, folderId) {
  return folderMutation(async () => {
    if (folderId !== null && !(await FLs()).some((folder) => folder.id === folderId)) throw folderError("folder_missing");
    const current = await T(id);
    if (!current) throw new Error("Product not found");
    const next = { ...current, folderId };
    await u(next);
    return next;
  });
}

let LQ=Promise.resolve();const LK=t=>{const r=LQ.then(t,t);return LQ=r.catch(()=>{}),r},WK=(t,r)=>LK(async()=>{const e=await T(t);e&&await u(r(e))});async function LO(t,r){const e=await d();return new Promise((a,i)=>{const n=e.transaction(o.history).objectStore(o.history).index("productTimestamp").openCursor(IDBKeyRange.bound([t,0],[t,Number.MAX_SAFE_INTEGER]),"prev");n.onsuccess=()=>{const c=n.result;if(!c)return a(void 0);if((c.value.priceKind??"unknown")===r)return a(c.value);c.continue()},n.onerror=()=>i(n.error)})}async function writeVerifiedPrice(product, source, timestamp, prices, previous) {
  const points = [];
  for (const [priceKind, price] of prices) {
    if (j(await LO(product.id, priceKind), price, timestamp)) {
      points.push({ id: `${product.id}:${timestamp}:${crypto.randomUUID()}`, productId: product.id,
        price, timestamp, source, priceKind });
    }
  }

  const events = [];
  if (previous) {
    const settings = await chrome.storage.sync.get(DS);
    const transition = {
      id: points.find((point) => point.priceKind === product.historyPriceKind)?.id ?? crypto.randomUUID(),
      from: previous.currentPrice,
      at: timestamp,
    };
    if (settings.notificationsEnabled) {
      const reasons = await priceReasons(previous, product, settings,
        (days) => HW(product.id, product.historyPriceKind, days), timestamp);
      if (reasons.length) events.push(priceEvent(product, transition, reasons, settings.digestMode));
      if (settings.notifyStock && previous.availability === "unavailable") {
        events.push(stockEvent(product, transition, settings.digestMode));
      }
    }
    // A legacy product can lack an arm flag. A verified crossing from above still qualifies.
    if (product.targetAlertArmed === undefined && previous.currentPrice > product.targetPrice) product.targetAlertArmed = true;
    if (targetReached(product)) {
      product.targetAlertArmed = false;
      if (settings.notificationsEnabled) events.push(targetEvent(product, transition));
    }
  }

  const db = await d();
  const stores = events.length ? [o.products, o.history, NOTIFICATION_STORE] : [o.products, o.history];
  const tx = db.transaction(stores, "readwrite");
  const done = f(tx);
  tx.objectStore(o.products).put(product);
  for (const point of points) tx.objectStore(o.history).add(point);
  if (events.length) await Promise.all([done, notifications.add(tx, events)]);
  else await done;
  return events.length > 0;
}
async function p(){const t=await d();return l(t.transaction(o.products).objectStore(o.products).getAll())}async function T(t){const r=await d();return l(r.transaction(o.products).objectStore(o.products).get(t))}async function h(t){const r=await d();return l(r.transaction(o.products).objectStore(o.products).index("ozonProductId").get(t))}async function u(t){const r=await d(),e=r.transaction(o.products,"readwrite");e.objectStore(o.products).put(t),await f(e)}async function L(t){return LK(async()=>{const r=await d(),e=r.transaction([o.products,o.history],"readwrite");e.objectStore(o.products).delete(t);const a=e.objectStore(o.history).index("productId").getAllKeys(t);a.onsuccess=()=>a.result.forEach(n=>e.objectStore(o.history).delete(n)),await f(e)})}function priceFields(snapshot, store) {
  const fields = {
    title: snapshot.title, url: snapshot.url, canonicalUrl: snapshot.canonicalUrl,
    ...(snapshot.imageUrl ? { imageUrl: snapshot.imageUrl } : {}), availability: "available",
  };
  if (store === "ym") Object.assign(fields, {
    ymSku: snapshot.ymSku, priceBadge: snapshot.priceBadge, regularPrice: snapshot.regularPrice,
    discountPercent: snapshot.discountPercent, promoCode: snapshot.promoCode, promoPercent: snapshot.promoPercent,
  });
  else if (store === "wb") fields.walletPrice = snapshot.walletPrice;
  else if (store === "ae") fields.variantLabel = snapshot.variantLabel;
  else Object.assign(fields, { ozonCardPrice: snapshot.ozonCardPrice, regularPrice: snapshot.regularPrice });
  return fields;
}

function trackedIdentity(product, snapshot) {
  if (snapshot.ozonProductId !== product.ozonProductId) return false;
  if (product.store !== "ym") return true;
  return sameYmProduct(ymLocation(product.canonicalUrl), ymLocation(snapshot.canonicalUrl)) &&
    (!product.ymSku || snapshot.ymSku === product.ymSku);
}

const priceKind = (snapshot) => snapshot.ozonCardPrice === undefined ? "unknown" : "ozon_card";
const priceSeries = (snapshot) => {
  const kind = priceKind(snapshot);
  const prices = [[kind, snapshot.price.value]];
  if (kind === "ozon_card" && s(snapshot.regularPrice)) prices.push(["unknown", snapshot.regularPrice]);
  return prices;
};

// The percentage triggers verification. The final decision requires an exact match from another page load.
const unusualChange = (price, baseline) => s(baseline) && Math.abs(price - baseline) / baseline > 0.4;
function quoteKey(snapshot) {
  return JSON.stringify([snapshot.ozonProductId, snapshot.ymSku ?? null, snapshot.priceBadge ?? null, snapshot.walletPrice ?? null, priceSeries(snapshot)]);
}
function activeFields(product, now) {
  return {
    trackingStatus: product.trackingStatus === "paused" ? "paused" : "active",
    lastCheckedAt: now, lastSuccessfulCheckAt: now, updatedAt: now, lastError: undefined, lastErrorCode: undefined,
    status: "active", unavailableSince: undefined, unavailableChecks: 0, availabilityReason: undefined, errorStreak: 0,
  };
}

// Called under LK. A deferred candidate changes neither the last verified observation nor any derived price field.
async function savePrice(product, snapshot, source, confirmation) {
  if (!trackedIdentity(product, snapshot) || snapshot.availability !== "available") {
    throw new w("price_not_found", "Не удалось подтвердить предложение на странице товара");
  }
  const now = Date.now();
  const kind = priceKind(snapshot);
  if (product.historyPriceKind === "ozon_card" && kind !== "ozon_card") {
    const next = { ...product, ...activeFields(product, now), availability: "available" };
    await u(next);
    return { product: next, verified: false };
  }
  const key = quoteKey(snapshot);
  if (confirmation && (confirmation !== product.pendingPrice?.token || key !== product.pendingPrice?.quote)) {
    return { product, verified: false };
  }
  const prices = priceSeries(snapshot);
  const currentKind = product.historyPriceKind ?? "unknown";
  const switchesKind = currentKind !== kind;
  let unusual = false;
  for (const [series, price] of prices) {
    const baseline = series === currentKind ? product.currentPrice : (await LO(product.id, series))?.price;
    unusual ||= unusualChange(price, baseline);
  }
  if (unusual && !confirmation) {
    const token = product.pendingPrice?.quote === key && product.pendingPrice.token || crypto.randomUUID();
    const next = { ...product, lastCheckedAt: now, pendingPrice: { value: snapshot.price.value, at: now, quote: key, token } };
    await u(next);
    return { product: next, verified: false, token };
  }
  const price = snapshot.price.value;
  const changed = !switchesKind && product.currentPrice !== price;
  const next = {
    ...product, ...priceFields(snapshot, product.store), ...activeFields(product, now),
    previousPrice: switchesKind ? undefined : changed ? product.currentPrice : product.previousPrice,
    currentPrice: price, historyPriceKind: kind,
    lowestPrice: switchesKind ? price : Math.min(product.lowestPrice, price),
    highestPrice: switchesKind ? price : Math.max(product.highestPrice, price),
    pendingPrice: undefined, lastVerifiedAt: now,
    targetAlertArmed: product.targetPrice !== undefined && price > product.targetPrice ? true : product.targetAlertArmed,
  };
  const queued = await writeVerifiedPrice(next, source, now, prices, product);
  return { product: next, queued, verified: true };
}

async function trackPrice(snapshot, store) {
  if (snapshot.availability !== "available") throw new Error("Invalid product data");
  const result = await LK(async () => {
    const existing = await h(snapshot.ozonProductId);
    if (existing) return savePrice(existing, snapshot, "page");
    const now = Date.now(), price = snapshot.price.value;
    const product = {
      id: snapshot.ozonProductId, ozonProductId: snapshot.ozonProductId, store, ...priceFields(snapshot, store),
      currentPrice: price, historyPriceKind: priceKind(snapshot), lowestPrice: price, highestPrice: price,
      currency: "RUB", trackingStatus: "active", lastCheckedAt: now, lastSuccessfulCheckAt: now,
      lastVerifiedAt: now, createdAt: now, updatedAt: now, targetAlertArmed: true, folderId: null,
    };
    await writeVerifiedPrice(product, "page", now, priceSeries(snapshot));
    return { product };
  });
  if (result.queued) await notifications.flush().catch(reportNotificationError);
  notifyFolderProduct(result.product);
  return result.product;
}

async function observePage(snapshot, own) {
  if (own || checks.has(snapshot.ozonProductId)) return;
  if (snapshot.availability === "unavailable") {
    const product = await h(snapshot.ozonProductId);
    if (product && trackedIdentity(product, snapshot)) {
      const updated = await UN(product, "out_of_stock");
      notifyFolderProduct(updated);
      return updated;
    }
    return;
  }
  if (snapshot.availability !== "available") return;
  const result = await LK(async () => {
    if (checks.has(snapshot.ozonProductId)) return null;
    const product = await h(snapshot.ozonProductId);
    if (!product) return { verified: true };
    if (!trackedIdentity(product, snapshot)) return null;
    return savePrice(product, snapshot, "page");
  });
  if (result?.product) notifyFolderProduct(result.product);
  if (!result?.verified) return result?.product;
  publishVerified(snapshot);
  if (result.queued) await notifications.flush().catch(reportNotificationError);
  return result.product;
}

function publishVerified(snapshot) {
  const ym = ymLocation(snapshot.canonicalUrl);
  if (!snapshot.ymSku && !ym?.sku && !ym?.offer) void SP(snapshot);
}

async function setTarget(id, targetPrice) {
  if (targetPrice !== undefined && !s(targetPrice)) throw new Error("Invalid target price");
  const result = await LK(async () => {
    const product = await T(id);
    if (!product) throw new Error("Product not found");
    if (product.targetPrice === targetPrice) return { product };

    const now = Date.now();
    const next = { ...product, targetPrice, targetAlertArmed: targetPrice === undefined ? undefined : true, updatedAt: now };
    let event;
    if (targetReached(next)) {
      next.targetAlertArmed = false;
      if (await NE()) event = targetEvent(next, { id: crypto.randomUUID(), from: product.currentPrice, at: now });
    }
    if (!event) {
      await u(next);
      return { product: next };
    }
    const tx = (await d()).transaction([o.products, NOTIFICATION_STORE], "readwrite");
    const done = f(tx);
    tx.objectStore(o.products).put(next);
    await Promise.all([done, notifications.add(tx, [event])]);
    return { product: next, queued: true };
  });
  if (result.queued) await notifications.flush().catch(reportNotificationError);
  return result.product;
}

async function recordCheckError(product, error) {
  const updated = await LK(async () => {
    const current = await T(product.id);
    if (!current) return null;
    const now = Date.now();
    const next = { ...current, trackingStatus: current.trackingStatus === "paused" ? "paused" : "error",
      errorStreak: (current.errorStreak || 0) + 1, lastCheckedAt: now, updatedAt: now, lastError: error.message, lastErrorCode: error.code };
    await u(next);
    return next;
  });
  if (updated) notifyFolderProduct(updated);
}
const m=t=>{if(!t||typeof t!="object")return!1;const r=t;return typeof r.ozonProductId=="string"&&/^\d{5,20}$/.test(r.ozonProductId)&&typeof r.title=="string"&&r.title.trim().length>1&&typeof r.canonicalUrl=="string"&&r.canonicalUrl===`https://www.ozon.ru/product/${r.ozonProductId}/`&&s(r.price?.value)&&(r.ozonCardPrice===void 0?["semantic-dom","json-ld"].includes(r.price.source):r.price.source==="ozon-card-dom"&&r.ozonCardPrice===r.price.value)&&(r.regularPrice===void 0||s(r.regularPrice))},H=t=>{if(!t||typeof t!="object")return!1;const r=t;return typeof r.id=="string"&&typeof r.ozonProductId=="string"&&typeof r.title=="string"&&s(r.currentPrice)&&s(r.lowestPrice)&&s(r.highestPrice)},P={debug:(...t)=>{},info:(...t)=>{},warn:(...t)=>console.warn("[OPT]",...t),error:(...t)=>console.error("[OPT]",...t)};async function E(){const t=await d();if(!(await l(t.transaction(o.metadata).objectStore(o.metadata).get("legacy-v1")))?.value)try{const e=await chrome.storage.local.get(["products","trackedProducts"]),a=e.products??e.trackedProducts,i=Array.isArray(a)?a:Object.values(a??{});for(const c of i)H(c)?await u(c):P.warn("Skipped invalid legacy product");const n=t.transaction(o.metadata,"readwrite");n.objectStore(o.metadata).put({key:"legacy-v1",value:!0,completedAt:Date.now()}),await f(n)}catch(e){P.error("Legacy migration failed; source retained",e)}}class w extends Error {
  constructor(code, message) { super(message); this.code = code; this.name = "PriceCheckError"; }
}
const _ = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function V(url) { return new URL(url).pathname.match(/^\/product\/(?:[^/?#]*-)?(\d{5,20})\/?$/i)?.[1]; }
const mw=t=>!!t&&typeof t=="object"&&/^wb:\d{5,15}$/.test(t.ozonProductId)&&typeof t.title=="string"&&t.title.trim().length>1&&t.canonicalUrl===`https://www.wildberries.ru/catalog/${t.ozonProductId.slice(3)}/detail.aspx`&&t.price?.source==="wb-dom"&&s(t.price.value)&&(t.walletPrice===void 0||s(t.walletPrice));
const { parseLocation: ymLocation, sameProduct: sameYmProduct } = globalThis.__optYm;
function my(snapshot) {
  const loc = ymLocation(snapshot?.canonicalUrl);
  return !!loc && snapshot.ozonProductId === `ym:${loc.id}` &&
    snapshot.canonicalUrl === loc.canonical && snapshot.url === loc.canonical &&
    typeof snapshot.title === "string" && snapshot.title.trim().length > 1 &&
    snapshot.availability === "available" && snapshot.price?.source === "ym-dom" && s(snapshot.price.value) &&
    (snapshot.ymSku === undefined || /^\d+$/.test(snapshot.ymSku)) &&
    (!loc.sku || snapshot.ymSku === loc.sku);
}

const AEU=/^https:\/\/(www\.)?aliexpress\.ru\//,AEID=/^ae:\d{6,20}(?::\d{6,25})?$/,AE_HOSTS=["https://aliexpress.ru/*","https://www.aliexpress.ru/*"],AEI=id=>String(id).split(":")[1];
const ma=t=>!!t&&typeof t=="object"&&AEID.test(t.ozonProductId)&&typeof t.title=="string"&&t.title.trim().length>1&&typeof t.canonicalUrl=="string"&&t.canonicalUrl===`https://aliexpress.ru/item/${AEI(t.ozonProductId)}.html${t.ozonProductId.split(":")[2] ? "?sku_id="+t.ozonProductId.split(":")[2] : ""}`&&t.price?.source==="ae-dom"&&s(t.price.value);
/* AliExpress is optional: its host access is requested at runtime, so the content script is registered here only while the access is granted. */
async function AEREG(){try{const ok=await chrome.permissions.contains({origins:AE_HOSTS}),ex=(await chrome.scripting.getRegisteredContentScripts({ids:["ae"]})).length>0;if(ok&&!ex){await chrome.scripting.registerContentScripts([{id:"ae",matches:AE_HOSTS,js:["assets/ae-content.js"],runAt:"document_idle",persistAcrossSessions:!0}]);for(const tab of await chrome.tabs.query({url:AE_HOSTS}))tab.id!==void 0&&await chrome.scripting.executeScript({target:{tabId:tab.id},files:["assets/ae-content.js"]}).catch(()=>{})}else if(!ok&&ex)await chrome.scripting.unregisterContentScripts({ids:["ae"]})}catch(e){P.warn("AliExpress script registration failed",e)}}
chrome.permissions.onAdded.addListener(()=>{AEREG()});chrome.permissions.onRemoved.addListener(()=>{AEREG()});AEREG();
/* ---- Shared price history (opt-in, setting "sharedHistory"). Sends ONLY {store, product_id, price}; reads the history back for the chart. ----
   Public price only: Ozon without the Ozon-card price, Yandex Market without the Yandex Pay price. No account IDs, page URLs, credentials or referrers are sent to the sharing service. */
const SH_URL="https://functions.yandexcloud.net/d4er8jpm5j2k2ugmb2e5",SH_ID=/^[A-Za-z0-9_-]{1,40}$/,SH_THROTTLE=216e5,SH_TTL=108e5,SH_TIMEOUT=8e3;let SHQ=Promise.resolve();
function SHKEY(id){const s=String(id??"");let m,store,pid;if(/^\d{5,20}$/.test(s))store="ozon",pid=s;else if(m=s.match(/^wb:(\d{5,15})$/))store="wb",pid=m[1];else if(m=s.match(/^ym:(\d{5,15})$/))store="ym",pid=m[1];else if(m=s.match(/^ae:(\d{6,20})(?::(\d{6,25}))?$/))store="ali",pid=m[1]+(m[2]?"-"+m[2]:"");else return null;return SH_ID.test(pid)?{store,pid}:null}
function SHP(sn){const id=String(sn.ozonProductId??"");let p;if(/^\d/.test(id))p=sn.ozonCardPrice!==void 0?sn.regularPrice:sn.price?.value;else if(id.startsWith("ym:"))p=sn.priceBadge==="pay"?void 0:sn.price?.value;else p=sn.price?.value;return Number.isInteger(p)&&p>0&&p<1e8?p:null}
async function SHON(){try{return(await chrome.storage.sync.get("sharedHistory")).sharedHistory===!0}catch{return!1}}
async function SHFETCH(url,init){const ac=new AbortController,tm=setTimeout(()=>ac.abort(),SH_TIMEOUT);try{return await fetch(url,{...init,signal:ac.signal,credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store"})}finally{clearTimeout(tm)}}
async function SP(snapshot) {
  try {
    if (snapshot?.availability !== "available") return;
    const keyParts = SHKEY(snapshot.ozonProductId), price = keyParts && SHP(snapshot);
    if (!keyParts || price === null || !await SHON()) return;
    const { store, pid } = keyParts, key = `${store}:${pid}`;
    SHQ = SHQ.then(async () => {
      if (!await SHON()) return;
      const { spSent = {} } = await chrome.storage.local.get("spSent");
      const last = spSent[key], now = Date.now();
      if (last && last[0] === price && now - last[1] < SH_THROTTLE) return;
      spSent[key] = [price, now];
      const keys = Object.keys(spSent);
      if (keys.length > 1500) for (const expired of keys.sort((a, b) => spSent[a][1] - spSent[b][1]).slice(0, 300)) delete spSent[expired];
      await chrome.storage.local.set({ spSent });
      let ok = false;
      try {
        if (await SHON()) {
          const response = await SHFETCH(SH_URL, { method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ store, product_id: pid, price }) });
          ok = response.status < 500;
        }
      } catch { /* Retry a failed submission on a later observation. */ }
      if (!ok) {
        const current = (await chrome.storage.local.get("spSent")).spSent ?? {};
        if (last) current[key] = last;
        else delete current[key];
        await chrome.storage.local.set({ spSent: current });
      }
    }).catch(() => {});
  } catch { /* Sharing never blocks a local price check. */ }
}
async function SHGET(id){try{const k=SHKEY(id);if(!k||!await SHON())return[];const ck=`${k.store}:${k.pid}`,now=Date.now(),{spCache={}}=await chrome.storage.local.get("spCache"),hit=spCache[ck],out=a=>a.map(([timestamp,price])=>({timestamp,price,source:"shared",priceKind:"unknown"}));if(hit&&now-hit.ts<SH_TTL)return out(hit.rows);let rows=null;try{if(!await SHON())return[];const r=await SHFETCH(`${SH_URL}?store=${k.store}&product_id=${encodeURIComponent(k.pid)}`,{method:"GET"});if(r.ok){const j=await r.json();if(Array.isArray(j))rows=j.slice(-1e3).map(x=>[Date.parse(x?.ts),x?.price]).filter(([t,p])=>Number.isFinite(t)&&Number.isInteger(p)&&p>0)}else if(r.status<500)rows=[]}catch{}if(rows===null)return hit?out(hit.rows):[];const cur=(await chrome.storage.local.get("spCache")).spCache??{};cur[ck]={ts:now,rows};const keys=Object.keys(cur);if(keys.length>40)for(const o of keys.sort((a,b)=>cur[a].ts-cur[b].ts).slice(0,keys.length-40))delete cur[o];await chrome.storage.local.set({spCache:cur});return out(rows)}catch{return[]}}
const UREASON = new Set(["out_of_stock", "removed"]);
const BLOCK_PAGE = /<title>[^<]*(?:captcha|antibot|доступ ограничен|проверка безопасности)|<form[^>]+checkcaptcha/i;
const CAPTCHA_URL = /\/(?:showcaptcha|_____tmd_____\/punish)(?:[/?#]|$)/i;
const renderingRequired = () => new w("rendering_required", "Для проверки товара нужно разрешить фоновые вкладки в настройках");
const checkBlocked = () => new w("blocked", "Проверка ограничена магазином (капча или ограничение доступа)");
const temporaryFailure = () => new w("temporary_check_failure", "Временная ошибка проверки: магазин не вернул данные товара");
const badPrice = () => new w("price_not_found", "Не удалось подтвердить наличие и цену товара");
const backgroundOnly = async () => (await chrome.storage.sync.get({ useFetch: false })).useFetch !== false;
async function allowCheckingTab() {
  if (await backgroundOnly()) throw renderingRequired();
}

const renderAdapters = {
  ozon: { type: "GET_PAGE_SNAPSHOT", files: ["assets/content.js"], accepts: m, host: OZ,
    identity: (url) => OZ.test(url) ? V(url) : null },
  wb: { type: "GET_WB_SNAPSHOT", files: ["assets/wb-content.js"], accepts: mw, host: WBU,
    identity: (url) => {
      const id = WBU.test(url) && new URL(url).pathname.match(/^\/catalog\/(\d{5,15})\/detail\.aspx\/?$/i)?.[1];
      return id ? `wb:${id}` : null;
    } },
  ym: { type: "GET_YM_SNAPSHOT", files: ["assets/ym-parser.js", "assets/ym-content.js"], accepts: my, host: YMU,
    identity: (url, product) => sameYmProduct(ymLocation(product.canonicalUrl), ymLocation(url)) ? product.ozonProductId : null },
  ae: { type: "GET_AE_SNAPSHOT", files: ["assets/ae-content.js"], accepts: ma, host: AEU,
    identity: (url) => {
      if (!AEU.test(url)) return null;
      const parsed = new URL(url);
      const item = parsed.pathname.match(/^\/item\/(\d+)\.html(?:\/|$)/)?.[1];
      const sku = parsed.searchParams.get("sku_id");
      return item ? `ae:${item}${sku ? `:${sku}` : ""}` : null;
    } },
};
const marketplace = (product) => product.store || "ozon";

function matchesProduct(product, url) {
  const store = marketplace(product);
  return Object.hasOwn(renderAdapters, store) && marketplaceFromUrl(url) === store &&
    renderAdapters[store].identity(url, product) === product.ozonProductId;
}

// A shortcut opens a user tab, never an extraction lease. Ignore automatic observations until selected.
const shortcutKey = (id) => "priceShortcut:" + id;
const forgetShortcut = (id) => chrome.storage.session.remove(shortcutKey(id));
chrome.tabs.onActivated.addListener(({ tabId }) => forgetShortcut(tabId));
chrome.tabs.onRemoved.addListener((tabId) => forgetShortcut(tabId));
async function openShortcut(id) {
  const product = await T(id);
  if (!product || marketplaceOf(product) !== marketplace(product)) throw badPrice();
  const url = product.url || product.canonicalUrl;
  if (!matchesProduct(product, url)) throw badPrice();
  const win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
  const tab = await chrome.tabs.create({ windowId: win.id, active: false, url: "about:blank" });
  try {
    await chrome.storage.session.set({ [shortcutKey(tab.id)]: true });
    await chrome.tabs.update(tab.id, { url });
  } catch (error) {
    await chrome.tabs.remove(tab.id).catch(() => {});
    throw error;
  }
}

function timeout(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(temporaryFailure()), ms);
  })]).finally(() => clearTimeout(timer));
}

async function verifyRendered(tabId, assertOwned, product, adapter) {
  const deadline = Date.now() + 18000;
  let injected = false;
  let lastShortage;
  while (Date.now() < deadline) {
    assertOwned();
    const tab = await chrome.tabs.get(tabId);
    if (CAPTCHA_URL.test(tab.url ?? "")) throw checkBlocked();
    // A document_idle listener can answer while unrelated images or analytics still load.
    // Never use the previous document during a pending navigation.
    if (!tab.pendingUrl && adapter.host.test(tab.url ?? "")) {
      if (!matchesProduct(product, tab.url)) throw badPrice();
      let result;
      try {
        result = await timeout(chrome.tabs.sendMessage(tabId, { type: adapter.type }), 1500);
      } catch {
        if (!injected && tab.status === "complete") {
          injected = true;
          assertOwned();
          await timeout(chrome.scripting.executeScript({ target: { tabId }, files: adapter.files }), 1500).catch(() => {});
        }
      }
      if (result?.blocked) throw checkBlocked();
      if (result?.unavailable && UREASON.has(result.reason)) {
        const expected = product.ozonProductId;
        if ((result.ozonProductId && result.ozonProductId !== expected) ||
            adapter.identity(result.canonicalUrl ?? tab.url, product) !== expected) throw badPrice();
        if (result.reason === lastShortage) return result;
        lastShortage = result.reason;
      } else {
        lastShortage = undefined;
        if (adapter.accepts(result)) {
          if (!trackedIdentity(product, result)) throw badPrice();
          if (product.historyPriceKind === "ozon_card" && result.availability === "available" &&
              result.ozonCardPrice === undefined) {
            // A regular-only quote cannot verify the tracked payment price. Allow hydration to finish.
            await _(500);
            continue;
          }
          return result;
        }
      }
    }
    await _(500);
  }
  throw badPrice();
}

let offscreenOpening;
let parserUsers = 0;
let idleParser;
const parserContexts = () => chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
// An interrupted worker can leave its parser behind. After startup, active users share one document.
let offscreenClosing = parserContexts().then((contexts) => {
  if (contexts.length) return chrome.offscreen.closeDocument();
}).catch(() => {}).finally(() => { offscreenClosing = undefined; });
function ensureOffscreenParser() {
  offscreenOpening ??= (async () => {
    if (!(await parserContexts()).length) {
      await chrome.offscreen.createDocument({
        url: "offscreen.html", reasons: ["DOM_PARSER"], justification: "Parse product pages without opening tabs",
      });
    }
  })().finally(() => { offscreenOpening = undefined; });
  return offscreenOpening;
}
async function parseBackground(type, html, url) {
  clearTimeout(idleParser);
  parserUsers++;
  try {
    await offscreenClosing;
    await ensureOffscreenParser();
    return await timeout(chrome.runtime.sendMessage({ type, html, url }), 5000);
  } finally {
    if (--parserUsers === 0) idleParser = setTimeout(() => {
      offscreenClosing = chrome.offscreen.closeDocument().catch(() => {}).finally(() => { offscreenClosing = undefined; });
    }, 5000);
  }
}

async function fetchProduct(product, store) {
  if (store !== "ym" && store !== "ozon") throw renderingRequired();
  let response, html;
  try {
    response = await fetch(product.canonicalUrl ?? product.url, {
      credentials: "include", cache: "no-store", headers: { Accept: "text/html" }, signal: AbortSignal.timeout(8000),
    });
    if (response.status === 429) {
      const header = response.headers.get("Retry-After");
      const now = Date.now();
      const retryAt = /^\d+$/.test(header ?? "") ? now + Number(header) * 1000 : Date.parse(header);
      throw Object.assign(checkBlocked(), { retryAt: Math.max(now + 60000, Number.isFinite(retryAt) ? retryAt : 0) });
    }
    if ([401, 403, 498].includes(response.status)) throw checkBlocked();
    if (!response.ok && response.status !== 404) throw temporaryFailure();
    html = await response.text();
  } catch (error) {
    if (error instanceof w) throw error;
    // A cross-origin transport error may be specific to the worker. Never retry an explicit refusal.
    if (!await backgroundOnly()) throw renderingRequired();
    throw temporaryFailure();
  }
  if (CAPTCHA_URL.test(response.url) || BLOCK_PAGE.test(html.slice(0, 32000))) throw checkBlocked();
  if (renderAdapters[store].identity(response.url, product) !== product.ozonProductId) throw renderingRequired();

  const result = await parseBackground(store === "ym" ? "OFFSCREEN_PARSE_YM" : "OFFSCREEN_PARSE", html, response.url)
    .catch(() => { throw renderingRequired(); });
  if (result?.blocked) throw checkBlocked();
  if (result?.unavailable && result.ozonProductId === product.ozonProductId &&
      (store === "ozon" || sameYmProduct(ymLocation(product.canonicalUrl), ymLocation(result.canonicalUrl))) &&
      UREASON.has(result.reason) && (response.ok || result.reason === "removed")) return result;
  if (response.ok && result?.availability === "available" &&
      renderAdapters[store].accepts(result) && trackedIdentity(product, result) &&
      !(store === "ozon" && product.historyPriceKind === "ozon_card" && result.ozonCardPrice === undefined)) return result;
  throw response.ok ? renderingRequired() : temporaryFailure();
}

async function readProduct(product, confirming = false) {
  const store = marketplace(product);
  const adapter = renderAdapters[store];
  const url = product.canonicalUrl ?? product.url;
  if (!matchesProduct(product, url)) throw badPrice();
  if (store === "ae" && !await chrome.permissions.contains({ origins: AE_HOSTS })) {
    throw new w("marketplace_permission", "Нет доступа к AliExpress: включите его в настройках расширения");
  }
  const { health } = await chrome.storage.local.get("health");
  if (health?.[store]?.retryAt > Date.now()) throw checkBlocked();
  // An HTTP denial ends that attempt. On a subsequent check use the normal
  // browser path for this session. Keep explicit no-tab and Retry-After rules.
  const preferTab = store === "ozon" && (product.lastErrorCode === "blocked" ||
    (await chrome.storage.session.get("ozonUseTab")).ozonUseTab === true);
  const preferRenderer = (confirming || preferTab) && !await backgroundOnly();
  if (!preferRenderer) {
    try {
      return await fetchProduct(product, store);
    } catch (error) {
      if (store === "ozon" && error.code === "blocked" && !error.retryAt) {
        await chrome.storage.session.set({ ozonUseTab: true });
      }
      if (!(error instanceof w) || error.code !== "rendering_required") throw error;
    }
  }
  await allowCheckingTab();
  return withCheckingTab(url, allowCheckingTab,
    (id, assertOwned) => verifyRendered(id, assertOwned, product, adapter));
}

async function UN(t,reason){return LK(async()=>{const cur=await T(t.id);if(!cur)return t;const now=Date.now(),n=(cur.unavailableChecks??0)+1,g={...cur,unavailableChecks:n,availabilityReason:UREASON.has(reason)?reason:"out_of_stock",trackingStatus:cur.trackingStatus==="paused"?"paused":"active",lastCheckedAt:now,updatedAt:now,lastError:void 0,lastErrorCode:void 0,errorStreak:0};g.pendingPrice=void 0;if(n>=2){g.status="unavailable";g.unavailableSince=cur.unavailableSince??now;g.availability="unavailable"}await u(g);return g})}
const checks = new Map();
function x(product) {
  let check = checks.get(product.id);
  if (!check) {
    check = checkProduct(product).finally(() => checks.delete(product.id));
    checks.set(product.id, check);
  }
  return check;
}

async function checkProduct(product) {
  try {
    let observation = await readProduct(product);
    if (observation.unavailable || observation.availability === "unavailable") {
      const updated = await UN(product, observation.reason || "out_of_stock");
      await HL(product, true).catch(() => {});
      notifyFolderProduct(updated);
      return updated;
    }
    const save = (snapshot, confirmation) => LK(async () => {
      const current = await T(product.id);
      if (current) return savePrice(current, snapshot, "background", confirmation);
    });
    let result = await save(observation);
    if (result?.token) {
      // Verify using a new navigation or a separate no-store HTTP request, never a repeated page observation.
      const independent = await readProduct(product, true);
      if (independent?.availability === "available" && trackedIdentity(product, independent) &&
          quoteKey(independent) === quoteKey(observation)) {
        observation = independent;
        result = await save(independent, result.token);
      }
    }
    if (result?.verified) {
      publishVerified(observation);
      if (result.queued) await notifications.flush().catch(reportNotificationError);
    }
    await HL(product, true).catch(() => {});
    if (result?.product) notifyFolderProduct(result.product);
    return result?.product;
  } catch (error) {
    const failure = error instanceof w ? error : new w("temporary_check_failure", "Временная ошибка проверки");
    // A mode restriction is a per-product status, not a marketplace outage.
    if (failure.code !== "rendering_required") await HL(product, false, failure.message, failure.code, failure.retryAt).catch(() => {});
    await recordCheckError(product, failure);
    throw failure;
  }
}
// Scheduled, all-product and failed-product batches share two paced slots.
const BATCH_CONCURRENCY = 2;
const waitingForBatchSlot = [];
let batchSlots = 0;
async function withBatchSlot(work) {
  if (batchSlots < BATCH_CONCURRENCY) batchSlots++;
  else await new Promise((resolve) => waitingForBatchSlot.push(resolve));
  try {
    if (await work()) await _(1000 + Math.random() * 3000);
  } finally {
    const next = waitingForBatchSlot.shift();
    if (next) next();
    else batchSlots--;
  }
}
async function runCheckQueue(items, check) {
  async function drain() {
    while (items.length) {
      const item = items.shift();
      const inFlight = checks.get(item.id);
      if (inFlight) await check(item, inFlight);
      else await withBatchSlot(() => check(item));
    }
  }
  const results = await Promise.allSettled(Array.from({ length: Math.min(BATCH_CONCURRENCY, items.length) }, drain));
  const error = results.find((result) => result.status === "rejected");
  if (error) throw error.reason;
}

const checkReference = ({ id, createdAt, lastCheckedAt, errorStreak }) => ({
  id, createdAt: createdAt ?? null, lastCheckedAt: lastCheckedAt ?? null, errorStreak: errorStreak ?? null,
});
function sameCheckReference(product, ref) {
  return product?.id === ref.id && (product.createdAt ?? null) === ref.createdAt &&
    (product.lastCheckedAt ?? null) === ref.lastCheckedAt && (product.errorStreak ?? null) === ref.errorStreak;
}

async function retryFailedProduct(ref, inFlight) {
  let product = await T(ref.id);
  if (!isTrackingError(product) || !sameCheckReference(product, ref)) return "skipped";
  const { health } = await chrome.storage.local.get("health");
  if (health?.[marketplace(product)]?.retryAt > Date.now()) return "limited";
  // A queued product can change while waiting for the store's status read.
  product = await T(ref.id);
  if (!isTrackingError(product) || !sameCheckReference(product, ref)) return "skipped";
  try {
    await (inFlight ?? x(product));
  } catch (error) {
    if (!isTrackingError(await T(ref.id))) return "skipped";
    return error.code === "rendering_required" ? "rendering" : "errors";
  }
  const current = await T(ref.id);
  if (!current || current.trackingStatus === "paused") return "skipped";
  return isTrackingError(current) ? "errors" : "checked";
}

const retryFailed = createFailedRetry({
  products: p, queue: runCheckQueue, check: retryFailedProduct, reference: checkReference, serialize: LK,
  onError: (error) => P.warn("Failed-product retry was interrupted", error),
});

let RUN = 0;
let stopRequested = false;
let LP = 0;
// Views can be idle when an alarm or another view starts a batch.
// They read GET_STATUS on receipt so delayed messages cannot restore stale state.
function notifyBatchStatus() {
  void chrome.runtime.sendMessage({ type: "CHECK_BATCH_CHANGED" }).catch(() => {});
}
async function J(force) {
  if (RUN) return;
  RUN++;
  stopRequested = false;
  try {
    await RD;
    const settings = await chrome.storage.sync.get({ ...DS, checkIntervalMinutes: 60 });
    if (!force && settings.globalPause) return;
    const interval = Math.max(30, Number(settings.checkIntervalMinutes) || 60) * 60000;
    const now = Date.now();
    const eligible = (product) => product && product.trackingStatus !== "paused" && (force || !product.lastCheckedAt ||
      now - product.lastCheckedAt >= (product.status === "unavailable" ? DAYMS :
        product.errorStreak >= 5 ? Math.max(interval / 2, 216e5) : interval / 2));
    const items = (await p()).filter(eligible).map(checkReference);
    if (items.length) notifyBatchStatus();
    const stop = () => { if (stopRequested) items.length = 0; return stopRequested; };
    await runCheckQueue(items, async (ref, inFlight) => {
      if (stop()) return false;
      const product = await T(ref.id);
      if (!eligible(product) || !sameCheckReference(product, ref)) return false;
      const { health } = await chrome.storage.local.get("health");
      if (health?.[marketplace(product)]?.retryAt > Date.now()) return false;
      if (stop()) return false;
      await (inFlight ?? x(product)).catch(() => {});
      return true;
    });
    if (Date.now() - LP > DAYMS) { LP = Date.now(); await PR().catch(() => {}); }
  } finally {
    RUN--;
    notifyBatchStatus();
  }
}
async function Q(id) {
  const product = await T(id);
  if (!product) throw new Error("Product not found");
  return x(product);
}
async function S(){const t=await chrome.storage.sync.get("checkIntervalMinutes"),r=Math.max(30,Number(t.checkIntervalMinutes)||M.checkIntervalMinutes),e=await chrome.alarms.get(y);(!e||e.periodInMinutes!==r)&&await chrome.alarms.create(y,{delayInMinutes:1,periodInMinutes:r})}function resumeFailedRetry() { void RD.then(retryFailed.resume).catch((error) => P.warn("Could not resume failed-product retry", error)); }
function Z() {
  chrome.alarms.onAlarm.addListener(({ name }) => {
    if (name === y) J().catch((error) => P.warn("Scheduled price check failed", error));
    if (name === "ozon-digest") notifications.digest().catch(reportNotificationError);
    if (name === FAILED_RETRY_ALARM) resumeFailedRetry();
  });
}const RD=E().catch(()=>{});void RD.then(()=>notifications.flush()).catch(reportNotificationError);const UNINSTALL_URL="https://forms.yandex.ru/u/6ad331d349af4770feb7c9a3",setUninstall=()=>{try{Promise.resolve(chrome.runtime.setUninstallURL(UNINSTALL_URL)).catch(()=>{})}catch{}};const FRUN=()=>{chrome.storage.local.get("firstRunAt").then(r=>{Number(r.firstRunAt)>0||chrome.storage.local.set({firstRunAt:Date.now()})}).catch(()=>{})};chrome.runtime.onInstalled.addListener(d=>{S(),setUninstall(),FRUN(),AEREG(),d&&d.reason==="install"&&chrome.tabs.create({url:chrome.runtime.getURL("welcome.html")}).catch(()=>{}),d&&d.reason==="update"&&d.previousVersion&&chrome.storage.local.set({previousVersion:d.previousVersion}).catch(()=>{})});chrome.runtime.onStartup.addListener(()=>{S(),setUninstall(),AEREG()});chrome.storage.onChanged.addListener((t,r)=>{r==="sync"&&t.checkIntervalMinutes&&S()});Z();S();SDG();resumeFailedRetry();chrome.runtime.onMessage.addListener((t,r,e)=>(tt(t,r).then(e,a=>e({error:a instanceof Error?a.message:"Unknown error",...(a?.code?{errorCode:a.code}:{})})),!0));async function tt(t,sd){await Promise.all([RD,checkingTabsReady]);const tabId = sd?.tab?.id;
if (t.type === "STOP_CHECKS" && sd.url?.split(/[?#]/)[0] === chrome.runtime.getURL("popup.html")) {
  if (RUN) stopRequested = true;
  await retryFailed.stop();
  return { stopping: true };
}
if (t.type === "OPEN_PRODUCT_SHORTCUT" && sd.url?.split(/[?#]/)[0] === chrome.runtime.getURL("popup.html")) return openShortcut(t.id);
if (tabId && (t.type === "PAGE_UNAVAILABLE" || t.type?.endsWith?.("_OBSERVATION")) &&
    (await chrome.storage.session.get(shortcutKey(tabId)))[shortcutKey(tabId)]) return;
const own=ownsCheckingTab(tabId);switch(t.type){case"GET_PRODUCTS":return p();case"GET_PRODUCT":return h(t.ozonProductId);case"TRACK_PRODUCT":if(!m(t.snapshot))throw new Error("Invalid product data");return trackPrice(t.snapshot);case"UNTRACK_PRODUCT":return L(t.id);case"GET_HISTORY":return I(t.productId,t.since);case"GET_SHARED_HISTORY":return SHGET(t.id);case"REFRESH_PRODUCT":return Q(t.id);case"SET_TARGET":return setTarget(t.id,t.targetPrice);case"PAUSE_PRODUCT":return await WK(t.id,e=>({...e,trackingStatus:t.paused?"paused":"active",updatedAt:Date.now()})),T(t.id);case"RETRY_FAILED_PRODUCTS":return retryFailed.start();case"REFRESH_ALL":return J(!0).catch(()=>{}),{started:!0};case"GET_STATUS":return{running:RUN>0};case"GET_FOLDERS":return FLs();case"CREATE_FOLDER":return FCreate(t.name,t.parentId);case"RENAME_FOLDER":return FRename(t.id,t.name);case"DELETE_FOLDER":return FDelete(t.id,t.confirmation);
case"PREVIEW_FOLDER_DELETE":return previewFolderDelete(t.id);
case"MOVE_FOLDER":return FMove(t.id,t.parentId);
case"RESTORE_FOLDER":return FRestore(t.token);
case"SET_PRODUCT_FOLDER":return FSetProduct(t.id,t.folderId??null);case"GET_INSIGHTS":return IN();
case "SET_FOLDER_SORT":return setFolderSort(t.id,t.mode);
case "GET_FOLDER_PRODUCT_UPDATES":return folderProductUpdates(t.ids);
case"EXPORT_DATA":return EX();case"IMPORT_DATA":return IM(t.data);case "YM_TRACK":
  if (!my(t.snapshot)) throw new Error("Invalid product data");
  return trackPrice(t.snapshot, "ym");
case "YM_OBSERVATION":
  if (my(t.snapshot)) return observePage(t.snapshot, own);
  return;
case "AE_TRACK":
  if (!ma(t.snapshot)) throw new Error("Invalid product data");
  return trackPrice(t.snapshot, "ae");
case "AE_OBSERVATION":
  if (ma(t.snapshot)) return observePage(t.snapshot, own);
  return;
case "WB_TRACK":
  if (!mw(t.snapshot)) throw new Error("Invalid product data");
  return trackPrice(t.snapshot, "wb");
case "WB_OBSERVATION":
  if (mw(t.snapshot)) return observePage(t.snapshot, own);
  return;
case"PAGE_UNAVAILABLE":{const id=t.ozonProductId;if(typeof id!="string"||!/^(\d{5,20}|wb:\d{5,15}|ym:\d{5,15}|ae:\d{6,20}(?::\d{6,25})?)$/.test(id)||!UREASON.has(t.reason))return;if(id.startsWith("ae:")&&!own){const hit=(await p()).filter(x=>AEI(x.id)===AEI(id)&&(id.split(":").length===3?x.id===id:!0));for(const x of hit)await UN(x,t.reason);return}const r=await h(id);if(!r||own)return;
if (id.startsWith("ym:") && !sameYmProduct(ymLocation(r.canonicalUrl), ymLocation(t.canonicalUrl))) return;
return UN(r,t.reason)}case "PAGE_OBSERVATION":
  if (m(t.snapshot)) return observePage(t.snapshot, own);
  return;
}}
