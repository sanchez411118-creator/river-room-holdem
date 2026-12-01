if (typeof globalThis === "undefined") window.globalThis = window;

if (!Object.hasOwn) {
  Object.hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
}

if (!Array.prototype.toReversed) {
  Object.defineProperty(Array.prototype, "toReversed", {
    configurable: true, writable: true,
    value: function () { return Array.from(this).reverse(); },
  });
}

if (!Array.prototype.findLastIndex) {
  Object.defineProperty(Array.prototype, "findLastIndex", {
    configurable: true, writable: true,
    value: function (predicate, thisArg) {
      for (let index = this.length - 1; index >= 0; index--) {
        if (predicate.call(thisArg, this[index], index, this)) return index;
      }
      return -1;
    },
  });
}

if (!globalThis.queueMicrotask) {
  globalThis.queueMicrotask = action => {
    Promise.resolve().then(action).catch(error => setTimeout(() => { throw error; }, 0));
  };
}

if (typeof AbortSignal.timeout !== "function") {
  AbortSignal.timeout = milliseconds => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), milliseconds);
    return controller.signal;
  };
}

if (typeof Response.json !== "function") {
  Response.json = (value, options = {}) => {
    const headers = new Headers(options.headers);
    headers.set("Content-Type", "application/json");
    return new Response(JSON.stringify(value), { ...options, headers });
  };
}

if (!globalThis.structuredClone) {
  // River Room's serialized table state consists of JSON values.
  globalThis.structuredClone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

if (!crypto.randomUUID) {
  crypto.randomUUID = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const text = Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
    return [text.slice(0, 8), text.slice(8, 12), text.slice(12, 16), text.slice(16, 20), text.slice(20)].join("-");
  };
}

if (!Element.prototype.replaceChildren) {
  Element.prototype.replaceChildren = function (...children) {
    while (this.firstChild) this.removeChild(this.firstChild);
    this.append(...children);
  };
}
