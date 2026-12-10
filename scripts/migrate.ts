import { readFile } from "node:fs/promises";
import { db, transaction } from "../lib/db";

try {
  const sql = await readFile(new URL("../db/001_delivery.sql", import.meta.url), "utf8");
  await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(947520031)");
    await client.query("CREATE TABLE IF NOT EXISTS delivery_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    if ((await client.query("SELECT 1 FROM delivery_migrations WHERE version=1")).rowCount) return;
    await client.query(sql);
    await client.query("INSERT INTO delivery_migrations(version) VALUES (1)");
  });
  console.log("Schéma de livraison Tunisie prêt.");
} finally { await db.end(); }
