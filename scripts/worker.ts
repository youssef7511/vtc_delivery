import { db, transaction } from "../lib/db";
import { notify, publisher, workerHeartbeat } from "../lib/live";

let stopping = false;
let current: Promise<void> | undefined;
async function sweep() {
  if (current || stopping) return;
  current = (async () => {
    const expired = await transaction(async (client) => {
      await client.query("DELETE FROM sessions WHERE expires_at <= now()");
      await client.query("DELETE FROM login_limits WHERE resets_at <= now()");
      const { rows } = await client.query<{ id: string }>("UPDATE delivery_orders SET status='QUOTE_PENDING',quoted_until=NULL,updated_at=now() WHERE status='QUOTED' AND quoted_until<=now() RETURNING id");
      for (const { id } of rows) await client.query("INSERT INTO delivery_events(order_id,action) VALUES($1,'QUOTE_EXPIRED')",[id]);
      return rows.length;
    });
    if (expired) await notify();
    await publisher().set(workerHeartbeat, "1", "EX", 75);
  })().catch((error: unknown) => console.error("Worker livraison", error instanceof Error ? error.message : "Unknown"));
  await current;
  current = undefined;
}
const timer = setInterval(() => { void sweep(); }, 30_000);
for (const signal of ["SIGINT","SIGTERM"] as const) process.once(signal, async () => {
  stopping = true; clearInterval(timer); await current;
  await publisher().del(workerHeartbeat).catch(() => {});
  publisher().disconnect(); await db.end();
});
await sweep();
