// Gateway client. Base URL is configurable for a separately hosted dashboard
// (VITE_TRIARCH_API, e.g. http://127.0.0.1:8000); by default it is same-origin.
const BASE = (import.meta.env.VITE_TRIARCH_API || "").replace(/\/$/, "");
const params = new URLSearchParams(location.search);
// Device data by default (as the hospital console); ?mode=demo opens the isolated simulation.
export const demo = params.get("mode") === "demo";
export const mode = demo ? "demo" : "live";

export function apiUrl(path, extra = "") {
  return BASE + "/api/" + path + (path.includes("?") ? "&" : "?") + "demo=" + Number(demo) + extra;
}

export function wsUrl() {
  if (BASE) return BASE.replace(/^http/, "ws") + "/ws";
  return (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws";
}

export class GatewayError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export async function api(path, body, { timeout = 8000, method } = {}) {
  let res;
  try {
    res = await fetch(apiUrl(path), {
      method: method || (body === undefined ? "GET" : "POST"),
      cache: "no-store",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
  } catch (e) {
    throw new GatewayError(
      e?.name === "TimeoutError" ? "The gateway did not answer in time." : "The local gateway is unreachable.",
      0,
    );
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const detail = data?.detail;
    throw new GatewayError(
      typeof detail === "string" ? detail : detail?.[0]?.msg || "Gateway request failed (" + res.status + ")",
      res.status,
    );
  }
  return data;
}

// Optional endpoints return null instead of failing the whole view.
export async function optional(path, timeout = 4000) {
  try {
    return await api(path, undefined, { timeout });
  } catch {
    return null;
  }
}
