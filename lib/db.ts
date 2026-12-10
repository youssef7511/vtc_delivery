import pg, { type PoolClient } from "pg";

function databaseUrl() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  if (!/^\/kours_tn_delivery(?:_test_[a-z0-9]+)?$/.test(url.pathname)) {
    throw new Error("La configuration doit cibler la base de livraison Tunisie.");
  }
  return url.href;
}

const universal = globalThis as typeof globalThis & { koursDeliveryPool?: pg.Pool };
export const db = universal.koursDeliveryPool ??= new pg.Pool({ connectionString: databaseUrl(), max: 8 });

export async function transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally { client.release(); }
}
