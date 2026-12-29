(function(){"use strict";if (window.__optOzonLoaded) return;
window.__optOzonLoaded = true;
const PRODUCT_PATH=/^\/product\/(?:[^/?#]*-)?(\d{5,20})\/?$/i;
function ozonId(url, base) {
  try {
    const u = new URL(url, base);
    return /^(?:www\.)?ozon\.ru$/i.test(u.hostname) ? u.pathname.match(PRODUCT_PATH)?.[1] ?? null : null;
  } catch { return null; }
}
function b(doc = document, url = location.href) {
  const id = ozonId(url);
  const canonical = ozonId(doc.querySelector('link[rel="canonical"]')?.getAttribute("href"), url);
  const heading = doc.querySelector('[data-widget="webProductHeading"], h1');
  return id && heading && (!canonical || canonical === id) ? id : null;
}
const S = (doc, url) => b(doc, url) !== null;
const OZ_PRICE = '[data-widget="webPrice"], [data-widget^="webPriceV"], [data-widget="webProductPrice"]';
const OZ_NON_PRICE = /рассроч|в месяц|\/мес|кешб|кэшб|балл|достав|купон|промокод|installment|delivery|coupon/i;
function ozonOffers(doc, url) {
  const id = b(doc, url);
  if (!id) return [];
  const heading = (doc.querySelector("h1")?.textContent ?? "").trim();
  const offers = [];
  for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const json = JSON.parse(script.textContent), items = json?.["@graph"] ?? json;
      for (const product of Array.isArray(items) ? items : [items]) {
        if (product?.["@type"] !== "Product") continue;
        const productUrl = product.url ?? product["@id"];
        const productId = productUrl ? ozonId(productUrl, url) : null;
        if (productUrl && productId !== id) continue;
        if (product.sku != null && String(product.sku) !== id) continue;
        for (const offer of Array.isArray(product.offers) ? product.offers : [product.offers]) {
          if (!offer || offer.url && ozonId(offer.url, url) !== id) continue;
          if (!offer.url && !productId && (!heading || product.name?.trim() !== heading)) continue;
          if (offer.sku != null && String(offer.sku) !== id) continue;
          offers.push({ ...offer, identified: productId === id || !!offer.url || String(product.sku) === id });
        }
      }
    } catch { /* malformed or unrelated metadata */ }
  }
  return offers;
}
const P=e=>typeof e=="number"&&Number.isFinite(e)&&e>1&&e<1e8;function d(e){const t=e.replace(/[\u00a0\u2000-\u200b\u202f\u2060]/g," ").replace(/(?:₽|руб\.?)$/i,"").trim();if(!/^\d{1,3}(?:[ .]\d{3})*(?:,\d{1,2})?$|^\d+(?:,\d{1,2})?$/.test(t))return null;const n=Number(t.replace(/[ .]/g,"").replace(",","."));return P(n)?Math.round(n):null}const w=String.raw`(\d{1,3}(?:[ \u00a0\u2000-\u200b\u202f]\d{3})+|\d+)\s*(?:₽|руб\.?)`;function x(e,t){const n=[new RegExp(`${w}[^₽0-9]{0,50}${t}`,"iu"),new RegExp(`${t}[^₽0-9]{0,50}${w}`,"iu")];for(const r of n){const o=r.exec(e)?.[1];if(o){const i=d(`${o} ₽`);if(i)return i}}}function R2(e){const r=new RegExp(w+String.raw`\s*`+w+String.raw`[^₽0-9]{0,20}с\s+другими\s+банками`,"iu").exec(e);return r?d(`${r[1]} ₽`)??void 0:void 0}function O(e){return{ozonCardPrice:x(e,String.raw`с\s+Ozon\s+Карт(?:ой|а|ы)`)??x(e,String.raw`с\s+банками`),regularPrice:x(e,String.raw`без\s+Ozon\s+Карт(?:ы|ой)`)??R2(e)??x(e,String.raw`с\s+другими\s+банками`)}}function $(e){const t=e.match(/rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/i);if(!t)return!1;const n=Number(t[1]),r=Number(t[2]),c=Number(t[3]);return r>=100&&r>n*1.25&&r>c*1.15}
// A green number alone may be a discount, bonus or non-RUB price.
function styledOzonPrices(widget) {
  const prices = [];
  for (const element of widget.querySelectorAll("*")) {
    if (element.closest('s, del, strike, [hidden], [aria-hidden="true"]') || !element.getClientRects().length) continue;
    const label = element.innerText?.trim() ?? "";
    if (label.length > 24 || !/(?:₽|руб\.?)$/i.test(label)) continue;
    const value = d(label);
    if (!value) continue;
    const style = getComputedStyle(element);
    if (style.visibility !== "hidden" && !style.textDecorationLine.includes("line-through")) {
      prices.push({ value, green: $(style.color) });
    }
  }
  const card = prices.find((price) => price.green)?.value;
  if (!card) return {};
  const higher = prices.filter((price) => price.value > card).map((price) => price.value);
  return { ozonCardPrice: card, regularPrice: higher.sort((a, b) => a - b)[0] };
}
function ozonPriceWidgets(doc, id) {
  return [...doc.querySelectorAll(OZ_PRICE)].filter((widget) => {
    if (!/^web(?:Product)?Price(?:V[0-9]+)?$/.test(widget.dataset.widget)) return false;
    const owner = widget.closest("[data-product-id]")?.dataset.productId;
    return !widget.closest(TILE_SEL) && (!owner || owner === id) &&
      !widget.closest('[hidden], [aria-hidden="true"], [aria-busy="true"]');
  });
}
function cleanOzonPrice(widget) {
  const copy = widget.cloneNode(true);
  const isSupplemental = (element) => (element.textContent.match(/₽|руб\./gi) ?? []).length === 1 &&
    OZ_NON_PRICE.test(element.textContent);
  if (isSupplemental(copy)) {
    copy.replaceChildren();
    return copy;
  }
  if (widget.ownerDocument.defaultView) {
    const originals = [...widget.querySelectorAll("*")];
    const clones = [...copy.querySelectorAll("*")];
    for (let index = 0; index < originals.length; index++) {
      const style = widget.ownerDocument.defaultView.getComputedStyle(originals[index]);
      if (style.display === "none" || style.visibility === "hidden" || style.textDecorationLine.includes("line-through")) clones[index].remove();
    }
  }
  for (const element of copy.querySelectorAll(`${TILE_SEL}, [hidden], [aria-hidden="true"], s, del, strike, [style*="line-through"]`)) {
    element.remove();
  }
  for (const element of [...copy.querySelectorAll("*")].reverse()) {
    if (OZ_NON_PRICE.test(element.getAttribute("data-widget") ?? "") ||
        isSupplemental(element)) element.remove();
  }
  return copy;
}
function N(doc, id) {
  for (const widget of ozonPriceWidgets(doc, id)) {
    const clean = cleanOzonPrice(widget);
    const labelled = O(clean.textContent);
    const styled = doc.defaultView && !OZ_NON_PRICE.test(widget.textContent) && !widget.querySelector(TILE_SEL) ? styledOzonPrices(widget) : {};
    const ozonCardPrice = labelled.ozonCardPrice ?? styled.ozonCardPrice;
    const regularPrice = labelled.regularPrice ?? styled.regularPrice;
    if (ozonCardPrice !== undefined || regularPrice !== undefined) return { ozonCardPrice, regularPrice };
  }
  return {};
}
function k(doc, id) {
  const prices = new Set();
  for (const widget of ozonPriceWidgets(doc, id)) {
    const clean = cleanOzonPrice(widget);
    for (const el of [clean, ...clean.querySelectorAll("[itemprop=price], span, strong")]) {
      if (OZ_NON_PRICE.test(el.parentElement?.textContent ?? "")) continue;
      const text = el.textContent.trim();
      const price = /(?:₽|руб\.?)/i.test(text) ? d(text) : null;
      if (price !== null) prices.add(price);
    }
  }
  return prices.size === 1 ? { value: [...prices][0], source: "semantic-dom", confidence: .9 } : null;
}
// A public offer can fill a missing widget, never override a displayed or ambiguous quote.
function publicOffer(doc, url, id) {
  if (ozonPriceWidgets(doc, id).length) return null;
  const buy = doc.querySelector('[data-widget="webAddToCart"] button:not([disabled]):not([aria-disabled="true"])');
  if (!buy || buy.closest(TILE_SEL + ', [hidden], [aria-hidden="true"]') ||
      (buy.closest("[data-product-id]")?.dataset.productId ?? id) !== id) return null;
  const offers = ozonOffers(doc, url);
  const [offer] = offers;
  if (offers.length !== 1 || !offer.identified || offer["@type"] !== "Offer" ||
      offer.priceCurrency !== "RUB" || !/^(?:https?:\/\/schema\.org\/)?InStock$/.test(offer.availability) ||
      offer.priceSpecification || offer.eligibleQuantity || offer.eligibleCustomerType || !/^\d+(?:\.0{1,2})?$/.test(String(offer.price))) return null;
  const value = Number(offer.price);
  return P(value) ? { value, source: "json-ld", confidence: .96 } : null;
}
const OOS_RE=/OutOfStock|SoldOut|Discontinued/i;
const SOLD_RE=/^(?:(?:этот|данный)\s+)?товар(?:\s+сейчас)?\s+(?:закончился|недоступен|распродан)\.?$|^(?:этот\s+)?товара?\s+нет\s+в\s+наличии\.?$|^нет\s+в\s+наличии\.?$/i;
const GONE_RE=/(?:такой\s+страницы\s+не\s+существует|страницы?\s+не\s+(?:найдена|существует)|товар\s+не\s+найден|товар\s+удал[её]н|товар\s+снят\s+с\s+продажи)/i;
const TILE_SEL='a,[data-widget*="skuGrid"],[data-widget*="skuShelf"],[data-widget*="ile"],[data-widget*="arousel"],[data-widget*="ecommend"]';
// Explicit, structured "sold out" markers only: schema.org availability or Ozon's out-of-stock widget.
function isOutOfStock(doc, url) {
  const offers = ozonOffers(doc, url);
  return offers.length > 0 && offers.every((offer) => OOS_RE.test(String(offer.availability ?? ""))) ||
    [...doc.querySelectorAll('[data-widget="webOutOfStock"]')].some((el) => !el.closest(TILE_SEL));
}
// A short text line that matches `re`, ignoring anything inside links/recommendation tiles (other products' badges).
function leafText(root,re){if(!root)return null;const d=root.ownerDocument||document,w=d.createTreeWalker(root,NodeFilter.SHOW_TEXT);let n;while(n=w.nextNode()){const t=n.nodeValue.replace(/\s+/g," ").trim();if(t.length>0&&t.length<=80&&re.test(t)){const q=n.parentElement;if(q&&!q.closest(TILE_SEL)&&!q.closest("script,style,noscript"))return t}}return null}
// Positive "product is not available" signal, or null. A visible price always wins over a text-only signal.
function blocked(doc) {
  return /(captcha|antibot|доступ ограничен|не робот|проверка безопасности)/i.test(doc.title + " " + (doc.body?.innerText ?? "").slice(0,500));
}
function UA(e=document,t=location.href){if(blocked(e))return {blocked:true};let id=null;try{id=b(e,t)}catch{}const path=(()=>{try{return new URL(t).pathname.match(/\/product\/(?:[^/?#]*-)?(\d{5,20})(?:[/?#]|$)/)?.[1]??null}catch{return null}})();if(isOutOfStock(e,t))return{unavailable:!0,reason:"out_of_stock",ozonProductId:id??path};if(v(e,t)!==null)return null;const main=e.querySelector("main")||e.body;if((id??path)&&leafText(main,SOLD_RE))return{unavailable:!0,reason:"out_of_stock",ozonProductId:id??path};if(path&&leafText(e.body,GONE_RE))return{unavailable:!0,reason:"removed",ozonProductId:path};return null}
function v(e=document,t=location.href){if(blocked(e)||!S(e,t))return null;const n=b(e,t),r=k(e,n)??publicOffer(e,t,n),c=N(e,n),o=c.ozonCardPrice?{value:c.ozonCardPrice,source:"ozon-card-dom",confidence:.99}:c.regularPrice?{value:c.regularPrice,source:"semantic-dom",confidence:.9}:r;if(!n||!o)return null;const i=`https://www.ozon.ru/product/${n}/`,a=(e.querySelector("h1")?.textContent??e.querySelector('meta[property="og:title"]')?.content??e.title).trim(),s=e.querySelector('meta[property="og:image"]')?.content,h=new URL(t);return h.search="",h.hash="",{ozonProductId:n,title:a,url:h.toString(),canonicalUrl:i,imageUrl:s,price:o,...c,availability:isOutOfStock(e,t)?"unavailable":"available"}}function q(e){let t=0,n=location.href;const r=()=>{clearTimeout(t),t=window.setTimeout(()=>{n=location.href,e()},600)},c=new MutationObserver(o=>{if(location.href!==n){r();return}o.some(a=>Array.from(a.addedNodes).some(s=>s instanceof Element&&s.id!=="ozon-price-tracker-root"&&(s.matches('h1,[data-widget*="price" i],[itemprop="price"]')||!!s.querySelector('h1,[data-widget*="price" i],[itemprop="price"]'))))&&r()});return c.observe(document.documentElement,{subtree:!0,childList:!0}),window.addEventListener("popstate",r),()=>{c.disconnect(),clearTimeout(t),window.removeEventListener("popstate",r)}}function f(e){return chrome.runtime.sendMessage(e).then(t=>{if(t&&typeof t=="object"&&typeof t.error=="string")throw new Error(t.error);return t})}if(location.protocol==="chrome-extension:"){window.__optSnapshot=v;window.__optUnavailable=UA;return}const p="ozon-price-tracker-root";let u="",l="ru",Z1="",Z2=0;async function m(){const e=v();if(!e){u="",document.getElementById(p)?.remove();const ua=UA();if(ua&&ua.ozonProductId){const k=`${ua.ozonProductId}:gone`;(k!==Z1||Date.now()-Z2>3e5)&&(Z1=k,Z2=Date.now(),f({type:"PAGE_UNAVAILABLE",ozonProductId:ua.ozonProductId,reason:ua.reason}).catch(()=>{}))}return}{const k=`${e.ozonProductId}:${e.price.value}`;(k!==Z1||Date.now()-Z2>3e5)&&(Z1=k,Z2=Date.now(),f({type:"PAGE_OBSERVATION",snapshot:e}).catch(()=>{}))}const t=await f({type:"GET_PRODUCT",ozonProductId:e.ozonProductId}).catch(()=>{}),n=`${e.ozonProductId}:${e.price.value}:${!!t}:${l}`;if(n===u&&document.getElementById(p))return;u=n,document.getElementById(p)?.remove();const r=document.createElement("div");r.id=p,Object.assign(r.style,{position:"fixed",right:"18px",bottom:"18px",zIndex:"2147483647",fontFamily:"Arial,sans-serif"});const c=r.attachShadow({mode:"open"}),o=document.createElement("button"),i=l==="en"?{tracked:"✓ Tracking price",track:"＋ Track price",stop:"Stop tracking price"}:{tracked:"✓ Цена отслеживается",track:"＋ Отслеживать цену",stop:"Отключить отслеживание цены"};o.textContent=t?i.tracked:i.track,o.setAttribute("aria-label",t?i.stop:i.track),o.style.cssText="border:0;border-radius:12px;padding:12px 16px;background:#005bff;color:#fff;font-weight:700;box-shadow:0 4px 18px #0003;cursor:pointer",o.onclick=async()=>{o.disabled=!0;try{t?(await f({type:"UNTRACK_PRODUCT",id:t.id}),o.textContent=i.track):(await f({type:"TRACK_PRODUCT",snapshot:e}),o.textContent=i.tracked),u="",await m()}catch{o.textContent=l==="en"?"Try again":"Повторить"}finally{o.disabled=!1}},c.append(o),document.documentElement.append(r)}chrome.storage.sync.get("language").then(e=>{l=e.language==="en"?"en":"ru",m()}),chrome.storage.onChanged.addListener((e,t)=>{t==="sync"&&e.language&&(l=e.language.newValue==="en"?"en":"ru",u="",m())}),q(()=>{m()}),chrome.runtime.onMessage.addListener((e,t,n)=>{!e||typeof e!="object"||e.type!=="GET_PAGE_SNAPSHOT"||n(v()??UA()??(/(captcha|antibot|доступ ограничен|не робот)/i.test(document.title+" "+(document.body?.innerText||"").slice(0,500))?{blocked:!0}:null))})})();
