import Redis from "ioredis";

export const channel = "kours:tn:delivery:events";
export const workerHeartbeat = "kours:tn:delivery:worker";
type DeliverySubscription = { connection: Redis; ready: Promise<void>; callbacks: Set<() => void> };
const state = globalThis as typeof globalThis & { koursDeliveryRedis?: Redis; koursDeliverySubscription?: DeliverySubscription };

const liveCounts = new Map<string, number>();
let liveTotal = 0;

export function reserveLiveSlot(accountId: string): (() => void) | null {
  const count = liveCounts.get(accountId) ?? 0;
  if (count >= 6 || liveTotal >= 512) return null;
  liveCounts.set(accountId, count + 1);
  liveTotal++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const current = liveCounts.get(accountId) ?? 1;
    if (current === 1) liveCounts.delete(accountId);
    else liveCounts.set(accountId, current - 1);
    liveTotal--;
  };
}

export function redis() {
  const connection = new Redis(process.env.DELIVERY_REDIS_URL ?? "redis://127.0.0.1:6382", {
    connectTimeout: 1500, commandTimeout: 1800, maxRetriesPerRequest: 1,
  });
  connection.on("error", () => {});
  return connection;
}

export const publisher = () => state.koursDeliveryRedis ??= redis();

function openSubscription(): DeliverySubscription {
  const connection = redis();
  const callbacks = new Set<() => void>();
  connection.on("message", (name) => {
    if (name === channel) for (const callback of callbacks) callback();
  });
  const ready = connection.subscribe(channel).then(() => {}, (error: unknown) => {
    connection.disconnect();
    delete state.koursDeliverySubscription;
    throw error;
  });
  return { connection, ready, callbacks };
}

export async function subscribeUpdates(callback: () => void) {
  const subscription = state.koursDeliverySubscription ??= openSubscription();
  await subscription.ready;
  if (subscription.connection.status !== "ready") throw new Error("Redis is reconnecting");
  subscription.callbacks.add(callback);
  return () => { subscription.callbacks.delete(callback); };
}

export async function notify() {
  await publisher().publish(channel, "refresh").catch(() => {});
}
