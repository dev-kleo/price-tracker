(function () {
  "use strict";
  if (window.__optWbLoaded) return;
  window.__optWbLoaded = true;

  const ROOT_ID = "wb-price-tracker-root";
  const ID_RE = /^\/catalog\/(\d{5,15})\/detail\.aspx\/?$/i;
  const BLOCK_RE = /(captcha|капча|вы не робот|подозрительн|доступ ограничен|пройдите проверку)/i;

  const parseRub = (text) => {
    const m = String(text ?? "").replace(/[  -​ ]/g, " ").trim().match(/^(\d{1,3}(?: \d{3})+|\d+)\s*₽$/);
    if (!m) return null;
    const n = Number(m[1].replace(/ /g, ""));
    return Number.isFinite(n) && n > 1 && n < 1e8 ? n : null;
  };
  const textOf = (sel) => document.querySelector(sel)?.textContent?.trim() ?? "";

  function productId(url = location.href) {
    try {
      const u = new URL(url);
      if (!/(^|\.)wildberries\.ru$/i.test(u.hostname)) return null;
      return u.pathname.match(ID_RE)?.[1] ?? null;
    } catch {
      return null;
    }
  }

  // Wildberries may switch the route, metadata and visible card in separate
  // renders. A URL change alone must never reassign an old quote or shortage.
  let routeId = productId();
  let changedCard = false;
  const seenNodes = new WeakMap();
  function ownerId(el) {
    const owner = el?.closest("[data-nm-id], [data-product-id]");
    return owner?.dataset.nmId ?? owner?.dataset.productId;
  }
  function cardIdentity(nm) {
    if (nm !== routeId) {
      changedCard = true;
      routeId = nm;
    }
    if (!nm) return null;
    const canonical = document.querySelector('link[rel="canonical"]')?.href;
    const article = document.title.match(/(?:^|\s)(\d{5,15})\s+купить(?:\s|$)/i)?.[1];
    const header = document.querySelector('[class*="productHeader"], .j-product-header');
    const headerId = ownerId(header);
    if ((canonical && productId(canonical) !== nm) || (article && article !== nm) ||
        (headerId && headerId !== nm)) return null;
    return { header, confirmed: !!(canonical || article || headerId) };
  }

  function belongsToCard(el, nm, card) {
    const owner = ownerId(el);
    if (owner && owner !== nm) return false;
    const prior = seenNodes.get(el);
    const value = el.textContent.trim();
    if (changedCard && !owner && !card.confirmed) return false;
    if (prior && prior.nm !== nm && prior.value === value) return false;
    seenNodes.set(el, { nm, value });
    return true;
  }

  function readTitle(nm) {
    const fromHeader = textOf('[class*="productHeader"] h2') || textOf('[class*="productHeader"]') || textOf(".j-product-header h1");
    if (fromHeader.length > 1) return fromHeader;
    // "<name> <brand> <id> купить за … ₽ в интернет‑магазине Wildberries"
    const t = document.title.split(nm)[0].trim();
    return t.length > 1 ? t : "";
  }

  function readPrices(nm, card) {
    // Look only in the product section that owns the heading, never inside a product tile.
    const { header } = card;
    const root = header?.closest('[class*="productPageContent"], .product-page, [data-nm-id], [data-product-id]') ??
      header?.closest(".j-product-header") ?? header;
    // Split layouts may put the buy box outside the header. Require explicit article ownership there.
    const scope = root?.closest("main") ?? root;
    if (!root) return { price: null };
    const getPrice = (kind, legacy) => {
      const amounts = new Set();
      for (const el of scope.querySelectorAll(`[class*="${kind}"], ${legacy}`)) {
        const id = ownerId(el);
        if ((!root.contains(el) && id !== nm) || (id && id !== nm) ||
            el.closest('a, del, s, strike, article, [aria-hidden="true"], [class*="recommend" i], [class*="installment" i], [aria-busy="true"], [hidden], [class*="product-card"]')) continue;
        const style = getComputedStyle(el);
        if (!el.getClientRects().length || style.visibility === "hidden" || style.textDecorationLine.includes("line-through")) continue;
        const price = parseRub(el.textContent);
        if (price !== null && belongsToCard(el, nm, card)) amounts.add(price);
      }
      return amounts.size === 1 ? [...amounts][0] : null;
    };
    const price = getPrice("priceBlockFinalPrice", ".price-block__final-price");
    const wallet = getPrice("priceBlockWalletPrice", ".price-block__wallet-price");
    return { price, wallet: wallet !== null && price !== null && wallet < price ? wallet : undefined };
  }

  function readImage(nm) {
    const img = Array.from(document.querySelectorAll("img")).map((i) => i.currentSrc || i.src).find((s) => /^(?:https?:)?\/\/[^/]+\/.*\/(\d{5,15})\/images\//.exec(s)?.[1] === nm);
    if (!img) return undefined;
    return img.startsWith("//") ? `https:${img}` : img.startsWith("https://") ? img : undefined;
  }

  function soldOut(nm, card) {
    return [...document.querySelectorAll('[class*="soldOutProduct"]')].some((el) => {
      return belongsToCard(el, nm, card) &&
        el.closest('.j-product-header, [class*="productPageContent"]') && el.getClientRects().length &&
        !el.closest('a, article, [hidden], [aria-hidden="true"], [class*="product-card"], [class*="recommend" i]');
    });
  }

  function snapshot() {
    const nm = productId();
    const card = cardIdentity(nm);
    if (!card || blocked()) return null;
    const title = readTitle(nm);
    const { price, wallet } = readPrices(nm, card);
    if (!title || price === null) return null;
    return {
      ozonProductId: `wb:${nm}`,
      title,
      url: `https://www.wildberries.ru/catalog/${nm}/detail.aspx`,
      canonicalUrl: `https://www.wildberries.ru/catalog/${nm}/detail.aspx`,
      imageUrl: readImage(nm),
      price: { value: price, source: "wb-dom", confidence: 0.9 },
      walletPrice: wallet,
      availability: soldOut(nm, card) ? "unavailable" : "available",
    };
  }

  function blocked() {
    if (textOf('[class*="productHeader"], .j-product-header h1')) return false;
    return !!document.querySelector('script[src*="/__wbaas/challenges/antibot/"]') ||
      BLOCK_RE.test(`${document.title} ${(document.body?.innerText ?? "").slice(0, 600)}`);
  }

  const SOLD_RE = /^(?:нет\s+в\s+наличии|товар\s+закончился|распродан|нет\s+в\s+продаже)\.?$/i;
  const REMOVED_RE = /ничего\s+не\s+найдено|товар\s+не\s+найден|страница\s+не\s+найдена|такой\s+страницы\s+нет/i;

  // A short text line matching `re` inside `root`, ignoring links (other products' tiles carry their own badges).
  function leafMatch(root, re) {
    if (!root) return null;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      const t = n.nodeValue.replace(/\s+/g, " ").trim();
      if (t.length > 0 && t.length <= 60 && re.test(t) && !n.parentElement?.closest("a, script, style")) return n.parentElement;
    }
    return null;
  }

  // Positive "not available" signal, or null. Real pages: sold out = a "soldOutProduct" heading in the product header and no price
  // block; removed = a "nothing found" h1 and no product header.
  function unavailableSignal() {
    const nm = productId();
    const card = cardIdentity(nm);
    if (!card || blocked()) return null;
    const ozonProductId = `wb:${nm}`;
    const { header } = card;
    const label = leafMatch(header, SOLD_RE);
    if (readPrices(nm, card).price === null && (soldOut(nm, card) || (label && belongsToCard(label, nm, card)))) {
      return { unavailable: true, reason: "out_of_stock", ozonProductId };
    }
    const h1 = Array.from(document.querySelectorAll("h1")).map((x) => x.textContent ?? "").join(" ");
    if (!header && !changedCard && REMOVED_RE.test(h1)) return { unavailable: true, reason: "removed", ozonProductId };
    return null;
  }

  const send = (msg) =>
    chrome.runtime.sendMessage(msg).then((res) => {
      if (res && typeof res === "object" && typeof res.error === "string") throw new Error(res.error);
      return res;
    });

  let lang = "ru";
  let renderedKey = "";
  let lastSentKey = "";
  let lastSentAt = 0;
  let timer = 0;

  let revision = 0;
  async function update() {
    const current = ++revision;
    const nm = productId();
    const snap = snapshot();
    const ua = snap ? null : unavailableSignal();
    const id = nm && `wb:${nm}`;
    const key0 = `${id}:${snap?.price.value ?? (ua ? "gone" : "pending")}`;
    if ((snap || ua) && (key0 !== lastSentKey || Date.now() - lastSentAt > 3e5)) {
      lastSentKey = key0;
      lastSentAt = Date.now();
      send(snap ? { type: "WB_OBSERVATION", snapshot: snap }
        : { type: "PAGE_UNAVAILABLE", ozonProductId: id, reason: ua.reason }).catch(() => {});
    }

    // A real card can mount before its price. Keep the action visible, but
    // require a new verified snapshot on click before creating a tracker.
    if (!snap) {
      const card = cardIdentity(nm);
      if (!card || (changedCard && !card.confirmed) || ua || blocked() ||
          !textOf('[class*="productHeader"], .j-product-header h1, main h1')) {
        renderedKey = "";
        document.getElementById(ROOT_ID)?.remove();
        return;
      }
    }
    const tracked = await send({ type: "GET_PRODUCT", ozonProductId: id }).catch(() => undefined);
    if (current !== revision || productId() !== nm) return;
    const key = `${key0}:${!!tracked}:${lang}`;
    if (key === renderedKey && document.getElementById(ROOT_ID)) return;
    renderedKey = key;
    document.getElementById(ROOT_ID)?.remove();

    const L = lang === "en"
      ? { tracked: "✓ Tracking price", track: "＋ Track price", stop: "Stop tracking price", retry: "Try again" }
      : { tracked: "✓ Цена отслеживается", track: "＋ Отслеживать цену", stop: "Отключить отслеживание цены", retry: "Повторить" };
    const host = document.createElement("div");
    host.id = ROOT_ID;
    Object.assign(host.style, { position: "fixed", right: "18px", bottom: "18px", zIndex: "2147483647", fontFamily: "Arial,sans-serif" });
    const shadow = host.attachShadow({ mode: "open" });
    const btn = document.createElement("button");
    btn.textContent = tracked ? L.tracked : L.track;
    btn.setAttribute("aria-label", tracked ? L.stop : L.track);
    btn.style.cssText = "border:0;border-radius:12px;padding:12px 16px;background:#a73afd;color:#fff;font-weight:700;box-shadow:0 4px 18px #0003;cursor:pointer";
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        if (productId() !== nm || !cardIdentity(nm) || document.getElementById(ROOT_ID) !== host) return;
        if (tracked) await send({ type: "UNTRACK_PRODUCT", id: tracked.id });
        else {
          const fresh = snapshot();
          if (!fresh || fresh.ozonProductId !== id) {
            btn.textContent = lang === "en" ? "Price unavailable · Try again" : "Цена недоступна · Повторить";
            btn.setAttribute("aria-label", btn.textContent);
            return;
          }
          await send({ type: "WB_TRACK", snapshot: fresh });
        }
        renderedKey = "";
        await update();
      } catch {
        btn.textContent = L.retry;
      } finally {
        btn.disabled = false;
      }
    };
    shadow.append(btn);
    document.documentElement.append(host);
  }

  // Keep the first deadline even if a carousel continuously changes the DOM.
  let lastUrl = location.href;
  let updating = false, dirty = false;
  const schedule = () => {
    if (location.href !== lastUrl) {
      lastUrl = location.href;
      revision++;
      renderedKey = "";
      document.getElementById(ROOT_ID)?.remove();
    }
    if (updating) { dirty = true; return; }
    if (timer) return;
    timer = window.setTimeout(async () => {
      timer = 0;
      updating = true;
      try { await update(); }
      finally {
        updating = false;
        if (dirty) { dirty = false; schedule(); }
      }
    }, 350);
  };
  new MutationObserver(schedule).observe(document.documentElement, {
    subtree: true, childList: true, characterData: true,
    attributes: true, attributeFilter: ["data-nm-id", "data-product-id", "href"],
  });
  window.addEventListener("popstate", schedule);
  window.addEventListener("pageshow", schedule);
  schedule();

  chrome.storage.sync.get("language").then((s) => {
    lang = s.language === "en" ? "en" : "ru";
    schedule();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "sync" && changes.language) {
      lang = changes.language.newValue === "en" ? "en" : "ru";
      renderedKey = "";
      schedule();
    }
  });

  chrome.runtime.onMessage.addListener((msg, _sender, respond) => {
    if (!msg || typeof msg !== "object" || msg.type !== "GET_WB_SNAPSHOT") return;
    // Give the store's own transient browser check time to finish without reloading it.
    if (blocked() && /проверяем браузер/i.test(document.body?.innerText ?? "") && performance.now() < 10000) {
      respond(null);
      return;
    }
    respond(snapshot() ?? unavailableSignal() ?? (blocked() ? { blocked: true } : null));
  });
})();
