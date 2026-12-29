import { sleep } from "./lib.mjs";

export async function until(get, test, label, timeout = 5000) {
  const end = Date.now() + timeout;
  do {
    const value = await get();
    if (test(value)) return value;
    await sleep(20);
  } while (Date.now() < end);
  throw new Error(`Timed out waiting for ${label}`);
}

export async function actionPopup(env, tab, windowId) {
  const outer = await env.ctx.newCDPSession(tab);
  await tab.bringToFront();
  await env.rpc("GET_STATUS");
  const workerUrl = `chrome-extension://${env.extId}/assets/background.js`;
  const worker = await until(() => env.ctx.serviceWorkers().find((candidate) => candidate.url() === workerUrl),
    Boolean, "active extension service worker");
  const views = await worker.evaluate(async (id) => {
    await chrome.action.openPopup(id === undefined ? undefined : { windowId: id });
    return chrome.runtime.getContexts({ contextTypes: ["POPUP"] });
  }, windowId);
  const target = await until(async () => {
    const { targetInfos } = await outer.send("Target.getTargets");
    return targetInfos.find((info) => info.url === views[0]?.documentUrl);
  }, Boolean, "Chrome toolbar popup");
  // Chrome exposes the popup as a DevTools target without adding it to Playwright's page list.
  const { sessionId } = await outer.send("Target.attachToTarget", { targetId: target.targetId, flatten: false });
  let nextId = 0;
  const replies = new Map();
  outer.on("Target.receivedMessageFromTarget", (event) => {
    const message = JSON.parse(event.message);
    replies.get(message.id)?.(message);
  });
  const send = async (method, params = {}) => {
    const id = ++nextId;
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        replies.set(id, (message) => message.error ? reject(new Error(message.error.message)) : resolve(message.result));
        timer = setTimeout(() => reject(new Error(`Popup command timed out: ${method}`)), 5000);
        outer.send("Target.sendMessageToTarget", { sessionId, message: JSON.stringify({ id, method, params }) }).catch(reject);
      });
    } finally { clearTimeout(timer); replies.delete(id); }
  };
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const box = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect().toJSON()`);
  const mouse = (type, x, y, down, clickCount = 1) => send("Input.dispatchMouseEvent", { type, x, y,
    button: type === "mouseMoved" ? "none" : "left", buttons: down ? 1 : 0, clickCount });
  const click = async (selector) => {
    const rect = await until(() => box(selector), Boolean, selector);
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    await mouse("mousePressed", x, y, true);
    await mouse("mouseReleased", x, y, false);
  };
  const touch = (type, x, y) => send("Input.dispatchTouchEvent", {
    type, touchPoints: type === "touchEnd" || type === "touchCancel" ? [] : [{ x, y }],
  });
  const close = async () => {
    await outer.send("Target.closeTarget", { targetId: target.targetId });
    await until(async () => (await outer.send("Target.getTargets")).targetInfos,
      (targets) => !targets.some((info) => info.targetId === target.targetId), "toolbar popup to close");
    await outer.detach();
  };
  return { send, evaluate, box, mouse, click, touch, views, close };
}
