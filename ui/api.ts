import { Capacitor, CapacitorHttp } from "@capacitor/core";

export class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export const nativeApp = Capacitor.isNativePlatform();

export function makeApi(origin: string, token: () => string | null) {
  return async function api<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
    const requestToken = token();
    const url = origin.replace(/\/$/, "") + "/api/" + path;
    const headers = { ...(requestToken ? { Authorization: "Bearer " + requestToken } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}) };
    const options = { method: body ? "POST" : "GET", headers };
    let status: number;
    let data: unknown;
    signal?.throwIfAborted();
    if (nativeApp && /^http:\/\/(localhost|127\.0\.0\.1)(?::\d+)?$/.test(origin)) {
      const response = await CapacitorHttp.request({ url, ...options, data: body, connectTimeout: 8000, readTimeout: 12000, disableRedirects: true });
      status = response.status; data = response.data;
      if (typeof data === "string") { try { data = JSON.parse(data); } catch { data = {}; } }
    } else {
      const response = await fetch(url, { ...options, signal, cache: "no-store", body: body ? JSON.stringify(body) : undefined });
      status = response.status; data = await response.json().catch(() => ({}));
    }
    signal?.throwIfAborted();
    if (status < 200 || status >= 300) throw new ApiError(status, (data as { error?: string })?.error || "Action indisponible.");
    return data as T;
  };
}

export type Api = ReturnType<typeof makeApi>;
