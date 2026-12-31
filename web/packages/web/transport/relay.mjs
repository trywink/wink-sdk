// The requests to a channel of Wink Cloud.

// Said as a session opens, so that Wink Cloud can ask a version that is too old to update.
export const CLIENT = "?client=web/0.1.3";

// Nothing of the page goes with a request, and no redirect is followed.
const isolated = { redirect: "error", credentials: "omit", cache: "no-store", referrerPolicy: "no-referrer" };

export const decodeBase64URL = text => {
  if (!/^[\w-]+$/.test(text) || text.length % 4 === 1) throw new Error("bad base64url");
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
};

// Whether a Wink Cloud answers at an address. Its root has no page, and it says so with words of its own.
export async function isReachable(origin) {
  const response = await fetch(origin + "/", { ...isolated, signal: AbortSignal.timeout(8000) });
  return response.status === 404 && (await response.json()).error === "unknown";
}

// Asks for something, and gives the response only when it is good. Any other is an error with its status and its code.
export async function requestRelay(url, { method, body, token }) {
  const headers = {};
  if (token) headers.Authorization = "Bearer " + token;
  let payload = body;
  if (body != null) {
    const isBinary = body instanceof Uint8Array;
    headers["Content-Type"] = isBinary ? "application/octet-stream" : "application/json";
    if (!isBinary) payload = JSON.stringify(body);
  }
  const response = await fetch(url, { ...isolated, method, headers, body: payload, signal: AbortSignal.timeout(20000) });
  if (response.ok) return response;
  throw await relayRefusal(response);
}

// A part sent directly to the relay has the same refusal and retry deadline as a channel request.
export async function relayRefusal(response) {
  const data = await response.json().catch(() => ({}));
  if (response.status === 429 && data && typeof data === "object") {
    const seconds = Number(response.headers.get("Retry-After"));
    if (Number.isSafeInteger(seconds) && seconds > 0) data.retryAt = Math.max(data.retryAt || 0, Date.now() + seconds * 1000);
  }
  return Object.assign(new Error("relay refused"), { status: response.status, code: data?.error, data });
}

export const isAccessRefusal = ({ status, code }) => (status === 403 && code === "inactive") || (status === 429 && code === "suspended");

// A pause that doubles with each failure, up to a minute, and is never the same in two browsers.
export const pauseAfter = failures => Math.min(60000, 1000 * 2 ** Math.min(failures, 6)) * (0.75 + Math.random() / 2);

// Whether Wink Cloud refused for good. With no answer, a fault of its own or a time to come back, it did not.
export const isRefusedForGood = error => Boolean(error.status) && error.status < 500 && !error.data?.retryAt;
