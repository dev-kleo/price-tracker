(function () {
  "use strict";
  if (window.__optYmLoaded) return;
  window.__optYmLoaded = true;

  const ROOT_ID = "ym-price-tracker-root";
  const { parseLocation, readPage, sameProduct } = window.__optYm;
  const currentPage = () => readPage(document, location.href);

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

  async function update() {
    const snap = currentPage();
    if (snap?.availability !== "available") {
      renderedKey = "";
      document.getElementById(ROOT_ID)?.remove();
      if (snap?.unavailable) {
        const gone = `${snap.canonicalUrl}:${snap.reason}`;
        if (gone !== lastSentKey || Date.now() - lastSentAt > 3e5) {
          lastSentKey = gone;
          lastSentAt = Date.now();
          send({ type: "PAGE_UNAVAILABLE", ...snap }).catch(() => {});
        }
      }
      return;
    }
    const key0 = `${snap.canonicalUrl}:${snap.price.value}`;
    if (key0 !== lastSentKey || Date.now() - lastSentAt > 3e5) {
      lastSentKey = key0;
      lastSentAt = Date.now();
      send({ type: "YM_OBSERVATION", snapshot: snap }).catch(() => {});
    }
    const tracked = await send({ type: "GET_PRODUCT", ozonProductId: snap.ozonProductId }).catch(() => undefined);
    if (tracked && !sameProduct(parseLocation(tracked.canonicalUrl), parseLocation(snap.canonicalUrl))) {
      document.getElementById(ROOT_ID)?.remove();
      renderedKey = "";
      return;
    }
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
    btn.style.cssText = "border:0;border-radius:12px;padding:12px 16px;background:#fc0;color:#000;font-weight:700;box-shadow:0 4px 18px #0003;cursor:pointer";
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        if (tracked) await send({ type: "UNTRACK_PRODUCT", id: tracked.id });
        else {
          const current = currentPage();
          if (current?.availability !== "available" || current.canonicalUrl !== snap.canonicalUrl) {
            await update();
            return;
          }
          await send({ type: "YM_TRACK", snapshot: current });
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

  const schedule = () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => void update(), 700);
  };

  // Single-page app: react to URL changes and to the title/price nodes appearing.
  new MutationObserver(schedule).observe(document.documentElement, {
    subtree: true, childList: true, characterData: true, attributes: true,
    attributeFilter: ["disabled", "hidden", "aria-disabled", "aria-hidden", "aria-busy", "data-product-id", "data-sku-id"],
  });
  window.addEventListener("popstate", schedule);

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
    if (!msg || typeof msg !== "object" || msg.type !== "GET_YM_SNAPSHOT") return;
    respond(currentPage());
  });
})();
