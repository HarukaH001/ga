// Runs a second, invisible copy of the real game (data.js, engine.js, ai.js, game.js) for the AI to try whole activations on.
// Same rules code as the match on screen, so every number the AI gets comes from the game itself, never from a separate estimate.
// Loaded as a Web Worker by claude-ai.js (importScripts) and by the Node tests / benchmark (vm). No screen, no sound, no waiting:
// `nil` stands in for every DOM object, timers run as soon as the current step is done.
(function (g) {
  "use strict";
  const nil = new Proxy(function () {}, {
    get(_, k) {
      if (k === Symbol.toPrimitive) return () => "";
      if (k === Symbol.iterator) return function* () {};
      if (k === "length" || k === "size") return 0;
      if (k === "then" || k === "contains" || k === "matches") return k === "then" ? undefined : () => false;
      if (k === "isConnected" || k === "paused" || k === "hidden" || k === "checked") return false;
      return nil;
    },
    set() { return true; }, has() { return true; }, deleteProperty() { return true; },
    apply() { return nil; }, construct() { return nil; }
  });
  const queue = [];
  const store = new Map();
  const def = (k, v) => { try { Object.defineProperty(g, k, { value: v, configurable: true, writable: true }); } catch (_) { g[k] = v; } };
  def("window", g); def("GA_HEADLESS", true); def("document", nil);
  for (const k of ["Audio", "Image", "CustomEvent", "MutationObserver", "ResizeObserver", "IntersectionObserver", "Element", "HTMLElement", "SVGElement"]) def(k, function () { return nil; });
  def("localStorage", { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) });
  def("matchMedia", () => nil); def("fetch", () => new Promise(() => {})); def("getComputedStyle", () => nil);
  def("setTimeout", f => { queue.push(f); return queue.length; }); def("clearTimeout", () => {});
  def("setInterval", () => 0); def("clearInterval", () => {}); def("requestAnimationFrame", f => g.setTimeout(f)); def("cancelAnimationFrame", () => {});
  const rootEvents = g.addEventListener;
  def("addEventListener", () => {}); def("removeEventListener", () => {});
  def("GA_SIM_TIMERS", { drain() { let n = 0; while (queue.length) { if (++n > 2000) { queue.length = 0; throw new Error("sim: endless timers"); } queue.shift()(); } }, clear() { queue.length = 0; } });
  if (typeof g.importScripts === "function" && rootEvents) {
    rootEvents.call(g, "message", ({ data }) => {
      if (data.scripts) { g.importScripts(...data.scripts); queue.length = 0; return; }
      let out;
      try { out = { id: data.id, result: g.GA_BRIDGE.sim[data.fn](...data.args) }; } catch (e) { out = { id: data.id, error: String(e?.stack || e) }; }
      g.postMessage(out);
    });
  }
})(typeof self !== "undefined" ? self : globalThis);
