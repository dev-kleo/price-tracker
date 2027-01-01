(function () {
  "use strict";

  const PATH_RE = /^\/(?:card\/[^/]+|product--[^/]+)\/(\d{5,15})\/?$/i;
  const SOLD_RE = /^(?:(?:сейчас\s+)?нет\s+в\s+(?:продаже|наличии)|(?:этот\s+)?товар\s+(?:закончился|недоступен|распродан|разобрали)(?:\s+у\s+всех\s+продавцов)?|(?:этого\s+)?товара\s+(?:сейчас\s+)?нет\s+в\s+наличии|нет\s+у\s+всех\s+продавцов)[.!]?$/i;
  const EXTRA_SOLD_RE = /^(?:(?:этот\s+)?товар\s+(?:временно\s+недоступен|больше\s+не\s+прода[её]тся|сейчас\s+недоступен)|(?:временно|пока)\s+нет\s+в\s+(?:наличии|продаже)|(?:этого\s+)?товара\s+(?:больше\s+)?нет\s+в\s+продаже|все\s+предложения\s+закончились)[.!]?$/i;
  const REMOVED_RE = /^(?:продавец удалил этот товар|товар не найден|страница не найдена)[.!]?$/i;
  const BLOCK_RE = /captcha|капча|не робот|проверка безопасности|доступ ограничен|подтвердите, что вы человек/i;
  const OTHER_WIDGET = /recommend|similar|related|alternative|review|сопутств|похож|рекоменду|suggest|вариант|variants|other[-_ ]?sellers|другие продавцы|у других продавцов|ещ[ёе] предложения|может понравиться|также (?:ищут|покупают)|отзывы/i;
  const AMOUNT = /^(\d+(?:[,.]\d{1,2})?|\d{1,3}(?: \d{3})+(?:[,.]\d{1,2})?)\s*(?:₽|руб\.?)(?:\s+(с (?:картой )?(?:Яндекс )?Пэй))?$/i;
  const PAY = /^(?:с (?:картой )?(?:Яндекс )?Пэй)$/i;
  const NON_PRICE = /сплит|рассроч|в месяц|\/мес|плат[её]ж|кешб|кэшб|балл|достав|купон|промокод|installment|delivery|coupon|cashback|oldprice|discount/i;
  const CURRENT = '[data-auto="snippet-price-current"], [data-auto="currentPrice"], [itemprop="price"]';
  const OLD = 'del, s, strike, [data-auto="snippet-price-old"], [data-auto="oldPrice"]';
  const BUYBOX = '[data-zone-name="offer"], [data-auto="productOffer"], [data-offer-id], [data-product-id], [data-card-id], [data-sku-id]';
  const HIDDEN = '[hidden], [inert], [aria-hidden="true"], template, script, style, noscript';
  const STATE_KEYS = ["props", "pageProps", "initialState", "state", "data", "entities", "collections"];
  const PRODUCT_KEYS = ["product", "productCard", "currentProduct", "products", "productCards"];

  const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
  const list = (value) => Array.isArray(value) ? value : value == null ? [] : [value];
  const numericId = (value) => /^\d+$/.test(String(value ?? "")) ? String(value) : null;

  function parseLocation(url, base) {
    try {
      const u = new URL(url, base);
      if (u.origin !== "https://market.yandex.ru") return null;
      const id = u.pathname.match(PATH_RE)?.[1];
      if (!id) return null;
      const rawSku = u.searchParams.get("sku") ?? u.searchParams.get("sku_id");
      const sku = numericId(rawSku);
      if (rawSku !== null && !sku) return null;
      const path = u.pathname.replace(/\/$/, "");
      const params = new URLSearchParams();
      if (sku) params.set(u.searchParams.has("sku") ? "sku" : "sku_id", sku);
      const offerKey = u.searchParams.has("offerid") ? "offerid" : "offerId";
      const token = u.searchParams.get(offerKey);
      const offer = /^[\w-]{1,100}$/.test(token ?? "") ? token : null;
      if (token !== null && !offer) return null;
      if (offer) params.set(offerKey, offer);
      return { id, sku, offer, canonical: `${u.origin}${path}${params.size ? `?${params}` : ""}` };
    } catch {
      return null;
    }
  }

  function sameProduct(a, b) {
    return !!a && !!b && a.id === b.id && a.sku === b.sku && a.offer === b.offer;
  }

  function availability(value) {
    if (typeof value !== "string") return null;
    const label = value.trim().split(/[\/#:]/).at(-1).replace(/[_ -]/g, "").toLowerCase();
    if (["instock", "limitedavailability", "onlineonly", "available"].includes(label)) return "available";
    if (["outofstock", "soldout", "discontinued", "unavailable"].includes(label)) return "unavailable";
    return null;
  }

  function offerAvailability(statuses) {
    if (statuses.includes("available")) return "available";
    return statuses.length && statuses.every((status) => status === "unavailable") ? "unavailable" : null;
  }

  function rubles(value) {
    if (typeof value === "string" && !/^(?:\d+|\d{1,3}(?: \d{3})+)(?:[,.]\d{1,2})?$/.test(clean(value))) return null;
    const n = typeof value === "string" ? Number(clean(value).replace(/ /g, "").replace(",", ".")) : value;
    return Number.isFinite(n) && n > 1 && n < 1e8 ? Math.round(n) : null;
  }

  function unique(values) {
    const distinct = new Set(values.filter((value) => value !== null && value !== undefined));
    return distinct.size === 1 ? [...distinct][0] : null;
  }

  function moneyNode(el, zone, inPrimary, current) {
    if (!inPrimary(el) || (current && (el.closest(OLD) || el.querySelector(OLD)))) return null;
    for (let node = el; node; node = node.parentElement) {
      if (current && NON_PRICE.test(`${node.dataset.auto ?? ""} ${node.dataset.zoneName ?? ""} ${node.getAttribute("aria-label") ?? ""}`)) return null;
      if (node === zone) break;
    }
    const match = clean(el.innerText ?? el.textContent).match(AMOUNT);
    if (!match) return null;
    const parentText = clean(el.parentElement?.innerText ?? el.parentElement?.textContent);
    // A neighbouring label can qualify the only monetary amount in its wrapper.
    const context = (parentText.match(/₽|руб\./gi) ?? []).length === 1 ? parentText : "";
    if (current && NON_PRICE.test(context)) return null;
    const cur = rubles(match[1]);
    const pay = !!match[2] || PAY.test(clean(el.nextElementSibling?.textContent)) || !!context.match(AMOUNT)?.[2];
    return cur === null ? null : { cur, pay };
  }

  function priceBlock(zone, inPrimary) {
    const marked = [...zone.querySelectorAll(CURRENT)];
    const nodes = marked.length ? marked : [zone, ...zone.querySelectorAll("span, div, strong, b")];
    const candidates = nodes.map((el) => moneyNode(el, zone, inPrimary, true)).filter(Boolean);
    const pay = candidates.some((item) => item.pay);
    const cur = unique(candidates.filter((item) => item.pay === pay).map((item) => item.cur));
    if (cur === null) return null;
    const old = unique([...zone.querySelectorAll(OLD)].map((el) => moneyNode(el, zone, inPrimary, false)?.cur)
      .filter((amount) => amount > cur));
    const pct = old === null ? null : Math.round((old - cur) / old * 100);
    return { cur, pay, old, pct };
  }

  const skuOf = (item) => numericId(item.skuId ?? item.sku ?? item.sku_id);
  const offerOf = (item) => item.offerId ?? item.offerid;
  const claimsProduct = (item, loc) => String(item.productId ?? item.cardId ?? item.productID ?? "") === loc.id;
  const isType = (item, type) => list(item?.["@type"]).some((name) => String(name).split(/[\/#]/).at(-1) === type);

  function structuredProduct(doc, loc, url, selectedSku) {
    const products = [];
    const offers = [];
    for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
      let json;
      try { json = JSON.parse(script.textContent); } catch { continue; }
      for (const item of list(json?.["@graph"] ?? json)) {
        const candidates = isType(item, "ProductGroup") ? list(item.hasVariant) : [item];
        for (const product of candidates) {
          if (!isType(product, "Product")) continue;
          const productUrl = parseLocation(product.url ?? product.mainEntityOfPage?.["@id"] ?? product.mainEntityOfPage ?? product["@id"], url);
          if ((productUrl && (productUrl.id !== loc.id || productUrl.sku && productUrl.sku !== loc.sku ||
              productUrl.offer && productUrl.offer !== loc.offer)) || (loc.sku && skuOf(product) && skuOf(product) !== loc.sku)) continue;
          const productMatches = sameProduct(productUrl, loc) ||
            !productUrl?.sku && (productUrl?.id === loc.id || claimsProduct(product, loc)) &&
            (!loc.sku || skuOf(product) === loc.sku) && (!loc.offer || offerOf(product) === loc.offer);
          if (productMatches) products.push(product);
          const productOffers = list(product.offers).flatMap((offer) =>
            isType(offer, "AggregateOffer") && offer.offers ? list(offer.offers) : list(offer));
          for (const offer of productOffers) {
            if (!offer || typeof offer !== "object") continue;
            const offerUrl = parseLocation(offer.url, url);
            if ((offer.url && !offerUrl) || (offerUrl && offerUrl.id !== loc.id) ||
                (loc.sku && (offerUrl?.sku ?? skuOf(offer)) && (offerUrl?.sku ?? skuOf(offer)) !== loc.sku)) continue;
            const offerId = offerUrl?.offer ?? offerOf(offer) ?? productUrl?.offer ?? offerOf(product);
            if (loc.offer && offerId !== loc.offer || offerUrl?.offer && offerUrl.offer !== loc.offer) continue;
            const belongs = sameProduct(offerUrl, loc) || productMatches && (!offerUrl?.sku || offerUrl.sku === loc.sku) ||
              offerUrl?.id === loc.id && (loc.sku && skuOf(offer) === loc.sku || loc.offer && offerId === loc.offer && !loc.sku);
            if (belongs) {
              offers.push({ offer, sku: offerUrl?.sku ?? skuOf(offer) ?? productUrl?.sku ?? skuOf(product) });
              products.push(product);
            }
          }
        }
      }
    }
    const statuses = offers.length ? offers.map(({ offer }) => availability(offer.availability)) :
      products.map((product) => availability(product.availability));
    const price = unique(offers.filter(({ offer, sku }) =>
      (!selectedSku || sku === selectedSku) && availability(offer.availability) === "available" &&
      (offer.priceCurrency == null || offer.priceCurrency === "RUB")).map(({ offer }) => rubles(offer.price)));
    return { product: products[0], status: offerAvailability(statuses), price };

  }

  function stateAvailability(item) {
    const flag = item.inStock ?? item.isInStock ?? item.isAvailable ?? item.available;
    return availability(item.availability) ?? (flag === true ? "available" : flag === false ? "unavailable" : null);
  }

  function stateProducts(state, id, depth = 0) {
    if (!state || typeof state !== "object" || depth > 7) return [];
    const products = PRODUCT_KEYS.flatMap((key) => {
      const value = state[key];
      if (value && typeof value === "object" && Object.hasOwn(value, id)) {
        return [{ id, ...value[id] }];
      }
      return list(value);
    });
    return products.concat(STATE_KEYS.flatMap((key) => stateProducts(state[key], id, depth + 1)));
  }

  function applicationState(doc, loc, url) {
    const statuses = new Set();
    const prices = [];
    const skus = [];
    let matched = false;
    for (const script of doc.querySelectorAll('script:not([src]):not([type="application/ld+json"])')) {
      const text = script.textContent.trim();
      // Some renders embed JSON in an assignment. Parse the data without evaluating site code.
      const json = script.type === "application/json" ? text :
        text.match(/^(?:window\.)?__(?:INITIAL_STATE|PRELOADED_STATE)__\s*=\s*(\{[\s\S]*\})\s*;?$/)?.[1];
      if (!json) continue;
      let state;
      try { state = JSON.parse(json); } catch { continue; }
      for (const product of stateProducts(state, loc.id)) {
        if (!product || typeof product !== "object") continue;
        const productUrl = parseLocation(product.url, url);
        if (productUrl && (productUrl.id !== loc.id || productUrl.sku && loc.sku && productUrl.sku !== loc.sku ||
            productUrl.offer && productUrl.offer !== loc.offer)) continue;
        if (!(productUrl || claimsProduct(product, loc) || String(product.id) === loc.id)) continue;
        const selected = product.selectedVariant ?? product.selectedSku ?? product.currentSku;
        const selectedSku = selected && typeof selected === "object" ? skuOf(selected) ?? numericId(selected.id) : numericId(selected);
        const variant = loc.sku ?? selectedSku;
        const selection = variant ? list(product.variants ?? product.skus).find((item) =>
          item && (skuOf(item) ?? numericId(item.id)) === variant) : null;
        const selectedRecord = selection ?? (selectedSku && selectedSku === variant && typeof selected === "object" ? selected : null);
        const sameSku = !loc.sku || productUrl?.sku === loc.sku || skuOf(product) === loc.sku;
        if (!sameSku && !selectedRecord) continue;
        if (loc.offer && (offerOf(selectedRecord ?? product) ?? productUrl?.offer) !== loc.offer) continue;
        matched = true;
        const status = (selectedRecord && stateAvailability(selectedRecord)) ?? (sameSku ? stateAvailability(product) : null);
        if (status) statuses.add(status);
        const record = selectedRecord ?? product;
        if (status === "available" && (!record.priceCurrency || record.priceCurrency === "RUB")) {
          // A generic product price is ambiguous when the state selects a different SKU record.
          if (!variant || selectedRecord || productUrl?.sku === variant || skuOf(product) === variant) {
            prices.push(rubles(record.price?.value ?? record.price));
          }
        }
        skus.push(variant ?? skuOf(product) ?? productUrl?.sku);
      }
    }
    const status = statuses.size === 1 ? [...statuses][0] : null;
    return { matched, status, price: status === "available" ? unique(prices) : null, sku: unique(skus) };
  }

  function primaryRegion(root, loc, url) {
    const excluded = new Set(root.querySelectorAll('aside, [role="complementary"], nav, [aria-busy="true"]'));
    for (const tile of root.querySelectorAll('article, [data-auto="snippet"], [data-auto="productSnippet"]')) {
      if (tile.querySelector("h1")) continue;
      for (const anchor of tile.querySelectorAll("a[href]")) {
        const linked = parseLocation(anchor.getAttribute("href"), url);
        if (linked && (linked.id !== loc.id || (linked.sku && linked.sku !== loc.sku) || (linked.offer && linked.offer !== loc.offer))) {
          excluded.add(tile);
          break;
        }
      }
    }
    for (const el of root.querySelectorAll('[data-zone-name], [data-auto], section, [role="region"]')) {
      if (OTHER_WIDGET.test(`${el.dataset.zoneName ?? ""} ${el.dataset.auto ?? ""} ${el.getAttribute("aria-label") ?? ""}`) ||
          el.matches('section, [role="region"]') && OTHER_WIDGET.test(clean(el.querySelector("h2, h3")?.textContent))) {
        excluded.add(el);
      }
    }
    return (el) => {
      if (!el || el.closest(HIDDEN)) return false;
      for (let node = el; node; node = node.parentElement) {
        const cardId = node.getAttribute("data-product-id") ?? node.getAttribute("data-card-id");
        const sku = node.getAttribute("data-sku-id");
        const offer = node.getAttribute("data-offer-id");
        if (excluded.has(node) || node.getAttribute("aria-busy") === "true" || node.style?.display === "none" ||
            node.style?.visibility === "hidden" || (cardId && cardId !== loc.id) || (loc.sku && sku && sku !== loc.sku) ||
            (loc.offer && offer && offer !== loc.offer)) return false;
        if (node.matches("a[href]")) {
          const linked = parseLocation(node.getAttribute("href"), url);
          if (linked && (linked.id !== loc.id || (linked.sku && linked.sku !== loc.sku) || (linked.offer && linked.offer !== loc.offer))) return false;
        }
        if (node === root) return true;
      }
      return false;
    };
  }

  function hasMessage(doc, root, inPrimary, pattern) {
    const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const el = walker.currentNode.parentElement;
      const text = clean(walker.currentNode.nodeValue);
      if (!text || text.length > 100 || !el || el.closest("a, script, style")) continue;
      // The message can be split by inline elements; test the nearest container as well.
      if ((pattern.test(clean(el.textContent)) || pattern.test(clean(el.parentElement?.textContent))) && inPrimary(el)) return true;
    }
    return false;
  }

  function purchaseControls(root, inPrimary) {
    return [...root.querySelectorAll('button, [role="button"], input[type="submit"]')].filter((el) =>
      (/^(?:cartButton|addToCart|buyButton)$/i.test(el.dataset.auto ?? "") ||
        /^(?:(?:добавить\s+)?в корзину|купить(?: сейчас| в один клик)?|оформить заказ)$/i.test(clean(el.getAttribute("aria-label") || el.value || el.textContent))) &&
      inPrimary(el));
  }

  function promoDetails(root, inPrimary) {
    for (const el of root.querySelectorAll('[data-zone-name="profit"][data-zone-data]')) {
      if (!inPrimary(el)) continue;
      try {
        const data = JSON.parse(el.dataset.zoneData);
        if (data.name === "promoCode" && /^[A-Za-z0-9_-]{3,30}$/.test(data.promocode ?? "")) {
          const percent = el.textContent.match(/[−–-]\s*(\d{1,2})\s*%/)?.[1];
          return { promoCode: data.promocode, promoPercent: percent ? Number(percent) : null };
        }
      } catch { /* ignore malformed zone data */ }
    }
    return { promoCode: null, promoPercent: null };
  }

  function readPage(doc, url, fetched = false) {
    if (/\/showcaptcha(?:[/?#]|$)/i.test(url) ||
        BLOCK_RE.test(`${doc.title} ${doc.querySelector("h1")?.textContent ?? ""}`) ||
        doc.querySelector('form[action*="/checkcaptcha"]')) return { blocked: true };

    const loc = parseLocation(url);
    if (!loc || !doc.body || (!fetched && doc.readyState === "loading")) return null;
    const ozonProductId = `ym:${loc.id}`;
    const unavailable = (reason) => ({ unavailable: true, reason, ozonProductId, canonicalUrl: loc.canonical });
    const heading = doc.querySelector('[data-auto="productCardTitle"], h1[itemprop="name"]') ?? doc.querySelector("main h1, h1");
    const root = heading?.closest('main, [role="main"]') ?? doc.querySelector('main, [role="main"]') ?? doc.body;
    const inPrimary = primaryRegion(root, loc, url);
    if (/нет такой страницы/i.test(doc.title) || REMOVED_RE.test(clean(heading?.textContent)) ||
        (!heading && hasMessage(doc, root, inPrimary, REMOVED_RE))) return unavailable("removed");

    const state = applicationState(doc, loc, url);
    const ld = structuredProduct(doc, loc, url, loc.sku ?? state.sku);
    const canonical = parseLocation(doc.querySelector('link[rel="canonical"]')?.getAttribute("href") ??
      doc.querySelector('meta[property="og:url"]')?.content, url);
    // Hydration or SPA navigation can leave another card's metadata and DOM on screen.
    if (canonical && (canonical.id !== loc.id || canonical.sku && canonical.sku !== loc.sku ||
        canonical.offer && canonical.offer !== loc.offer)) return null;
    if ((loc.sku || loc.offer) && !sameProduct(canonical, loc) && !ld.product && !state.matched) return null;

    const cardHeading = inPrimary(heading) ? heading : null;
    const controls = cardHeading ? purchaseControls(root, inPrimary) : [];
    const enabled = controls.filter((el) => !el.matches(":disabled") && !el.closest('[aria-disabled="true"]'));
    const buy = enabled.length > 0;
    const sold = cardHeading && (hasMessage(doc, root, inPrimary, SOLD_RE) ||
      (!buy && state.status !== "available" && ld.status !== "available" &&
        hasMessage(doc, root, inPrimary, EXTRA_SOLD_RE)));
    if (sold || (state.status === "unavailable" && !buy) ||
        (!buy && state.status !== "available" && ld.status === "unavailable")) return unavailable("out_of_stock");
    if (state.status === "unavailable" || !cardHeading || (controls.length && !buy) ||
        (ld.status === "unavailable" && state.status !== "available")) return null;

    const sku = loc.sku ?? state.sku;
    const inCurrentOffer = (el) => {
      const explicitSku = el.closest("[data-sku-id]")?.dataset.skuId;
      return inPrimary(el) && (!explicitSku || explicitSku === sku);
    };
    const blocks = [];
    const zones = [...root.querySelectorAll('[data-zone-name="price"]')].filter(inCurrentOffer);
    for (const zone of zones) {
      const block = priceBlock(zone, inCurrentOffer);
      if (!block) continue;
      const area = zone.closest(BUYBOX);
      const ownedArea = area && area !== root && (area.contains(cardHeading) ||
        (area.dataset.productId ?? area.dataset.cardId) === loc.id ||
        (sku && area.dataset.skuId === sku) || (loc.offer && area.dataset.offerId === loc.offer));
      const tiedToBuy = ownedArea && zones.filter((other) => other.closest(BUYBOX) === area).length === 1 &&
        enabled.some((button) => button.closest(BUYBOX) === area && inCurrentOffer(button));
      // A stand-alone price widget needs corroboration from the exact product/variant's available offer.
      if (tiedToBuy || block.cur === state.price || block.cur === ld.price) blocks.push(block);
    }
    const pay = blocks.some((block) => block.pay);
    const price = unique(blocks.filter((block) => block.pay === pay).map((block) => block.cur));
    const block = blocks.find((item) => item.cur === price && item.pay === pay);
    if (!block || (!buy && state.status !== "available" && (fetched || block.cur !== ld.price))) return null;
    const title = clean(cardHeading.textContent);
    if (price === null || title.length < 2) return null;
    const image = list(ld.product?.image)[0] ?? doc.querySelector('meta[property="og:image"]')?.content;
    return {
      ozonProductId, title, url: loc.canonical, canonicalUrl: loc.canonical,
      imageUrl: typeof image === "string" && image.startsWith("https://") ? image : undefined,
      ymSku: sku ?? undefined,
      price: { value: price, source: "ym-dom", confidence: 0.97 },
      regularPrice: block?.old ?? null,
      discountPercent: block?.pct ?? null,
      priceBadge: block?.pay ? "pay" : null,
      ...promoDetails(root, inPrimary),
      availability: "available",
    };
  }

  globalThis.__optYm = { parseLocation, sameProduct, readPage };
})();
