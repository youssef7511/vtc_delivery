import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { db } from "./db";
import type { Role } from "./model";
import { readBoundedJson, trustedClientIp } from "./request-limits";

const derive = promisify(scrypt);
export const cookie = "kours_tn_delivery_session";
export const tokenPattern = /^[a-zA-Z0-9_-]{43}$/;
const sessionSeconds = 12 * 60 * 60;
export const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export function checkInvite(candidate: string, expected: string) {
  return timingSafeEqual(Buffer.from(digest(candidate), "hex"), Buffer.from(digest(expected), "hex"));
}

export type Account = { id: string; name: string; role: Role; approved: boolean; online: boolean; shop_id: string | null };

export class DeliveryError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const hash = await derive(password, salt, 32) as Buffer;
  return salt + ":" + hash.toString("hex");
}

export async function checkPassword(password: string, stored?: string) {
  const valid = !!stored && /^[a-f0-9]{32}:[a-f0-9]{64}$/.test(stored);
  const [salt, expected] = valid ? stored.split(":") : ["0".repeat(32), "0".repeat(64)];
  const hash = await derive(password, salt, 32) as Buffer;
  return valid && timingSafeEqual(hash, Buffer.from(expected, "hex"));
}

export async function limit(key: string, max: number, minutes = 15) {
  const { rows } = await db.query<{ count: number }>(
    `INSERT INTO login_limits(key,count,resets_at) VALUES ($1,1,now()+$2*interval '1 minute')
     ON CONFLICT (key) DO UPDATE SET count=CASE WHEN login_limits.resets_at<=now() THEN 1 ELSE login_limits.count+1 END,
       resets_at=CASE WHEN login_limits.resets_at<=now() THEN now()+$2*interval '1 minute' ELSE login_limits.resets_at END RETURNING count`,
    [digest(key), minutes],
  );
  if (rows[0].count > max) throw new DeliveryError(429, "Réessayez dans quelques minutes.");
}

export async function limitSessionAttempts(request: Request, email: string) {
  const ip = trustedClientIp(request, process.env.DELIVERY_TRUST_PROXY_IP === "1");
  await limit("session:global", 600, 1);
  if (ip) await limit(`session:ip:${ip}`, 60, 5);
  await limit(`session:${email}`, 12);
}

export function readToken(request: Request) {
  const bearer = request.headers.get("authorization")?.match(/^Bearer ([a-zA-Z0-9_-]{43})$/)?.[1];
  const fromCookie = request.headers.get("cookie")?.split(";").map((entry) => entry.trim())
    .find((entry) => entry.startsWith(cookie + "="))?.slice(cookie.length + 1);
  const token = bearer ?? fromCookie;
  return token && tokenPattern.test(token) ? token : null;
}

export async function auth(request: Request): Promise<Account> {
  const token = readToken(request);
  if (!token) throw new DeliveryError(401, "Connectez-vous.");
  const { rows } = await db.query<Account>(
    `SELECT a.id,a.name,a.role,a.approved,a.online,a.shop_id
     FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=$1 AND s.expires_at>now()`,
    [digest(token)],
  );
  if (!rows[0]) throw new DeliveryError(401, "Reconnectez-vous.");
  return rows[0];
}

export async function newSession(id: string) {
  const token = randomBytes(32).toString("base64url");
  await db.query("INSERT INTO sessions(token_hash,account_id,expires_at) VALUES($1,$2,now()+$3*interval '1 second')",
    [digest(token), id, sessionSeconds]);
  return token;
}

export function cookieValue(token: string) {
  return `${cookie}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? sessionSeconds : 0}` +
    (process.env.DELIVERY_ORIGIN?.startsWith("https:") ? "; Secure" : "");
}

export function requireRole(account: Account, role: Role, needsApproval = true) {
  if (account.role !== role || (needsApproval && !account.approved)) throw new DeliveryError(403, "Cet accès n’est pas autorisé.");
}

export function crossOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return origin && ["capacitor://localhost", "https://localhost"].includes(origin) ? origin : null;
}

export async function body(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== (process.env.DELIVERY_ORIGIN || new URL(request.url).origin) && !crossOrigin(request)) {
    throw new DeliveryError(403, "Origine non autorisée.");
  }
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") throw new DeliveryError(415, "Format JSON requis.");
  return readBoundedJson(request, 32_000);
}
