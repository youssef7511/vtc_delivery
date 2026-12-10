import Redis from "ioredis";

export const channel = "kours:tn:delivery:events";
export const workerHeartbeat = "kours:tn:delivery:worker";
const state = globalThis as typeof globalThis & { koursDeliveryRedis?: Redis };

export function redis() {
  const connection = new Redis(process.env.DELIVERY_REDIS_URL ?? "redis://127.0.0.1:6382", {
    connectTimeout: 1500, commandTimeout: 1800, maxRetriesPerRequest: 1,
  });
  connection.on("error", () => {});
  return connection;
}

export const publisher = () => state.koursDeliveryRedis ??= redis();

export async function notify() {
  await publisher().publish(channel, "refresh").catch(() => {});
}
