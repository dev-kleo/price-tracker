chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (sender.id !== chrome.runtime.id || !["OFFSCREEN_PARSE", "OFFSCREEN_PARSE_YM"].includes(msg?.type)) return;
  try {
    const doc = new DOMParser().parseFromString(String(msg.html), "text/html");
    const url = String(msg.url);
    if (msg.type === "OFFSCREEN_PARSE_YM") respond(window.__optYm.readPage(doc, url, true));
    else respond(window.__optUnavailable(doc, url) ?? window.__optSnapshot(doc, url) ?? null);
  } catch {
    respond(null);
  }
});
