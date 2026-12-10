import { z } from "zod";
import { auth, body, checkInvite, checkPassword, cookieValue, crossOrigin, DeliveryError, digest, hashPassword, limit, limitSessionAttempts, newSession,
  readToken, requireRole, type Account } from "../../../lib/auth";
import { db, transaction } from "../../../lib/db";
import { notify, publisher, reserveLiveSlot, subscribeUpdates, workerHeartbeat } from "../../../lib/live";
import { changeOrder, createOrder, mealQuote, newOrder, orderAction, quoteMeal, workspace } from "../../../lib/orders";
import { roadRoute, searchPlaces, stop } from "../../../lib/maps";
import { inBizerte, roles } from "../../../lib/model";
import { PayloadTooLargeError } from "../../../lib/request-limits";

export const dynamic = "force-dynamic";
type Context = { params: Promise<{ route: string[] }> };
const email = z.string().trim().toLowerCase().email().max(254);
const password = z.string().min(12).max(128);
const name = z.string().trim().min(2).max(100);
const uuid = z.string().uuid();
const authSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("login"), email, password, role: z.enum(roles), native: z.boolean().optional() }),
  z.object({ action: z.literal("register"), email, password, name,
    phone: z.string().trim().regex(/^\+?[0-9 .()-]{8,24}$/), invite: z.string().max(128),
    role: z.enum(["CUSTOMER", "COURIER"]), native: z.boolean().optional() }),
  z.object({ action: z.literal("logout") }),
]);
const settingsSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("online"), online: z.boolean() }),
  z.object({ action: z.literal("approveCourier"), id: uuid, approved: z.boolean() }),
  z.object({ action: z.literal("approveShop"), id: uuid, approved: z.boolean() }),
  z.object({ action: z.literal("shopSettings"), open: z.boolean(), hours: z.string().max(200) }),
  z.object({ action: z.literal("newShop"), name, email, password, pickup: stop, commissionBps: z.number().int().min(1200).max(1500) }),
  z.object({ action: z.literal("saveDish"), id: uuid.optional(), name, description: z.string().max(600),
    price: z.number().int().min(1).max(500_000), priceHt: z.number().int().min(1).max(500_000), available: z.boolean() }),
]);

function headers(request: Request) {
  const result = new Headers({ "Cache-Control": "no-store", Vary: "Origin" });
  const origin = crossOrigin(request);
  if (origin) {
    result.set("Access-Control-Allow-Origin", origin);
    result.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    result.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
  }
  return result;
}

function json(request: Request, value: unknown, status = 200, cookie?: string) {
  const responseHeaders = headers(request);
  if (cookie) responseHeaders.set("Set-Cookie", cookie);
  return Response.json(value, { status, headers: responseHeaders });
}

function failure(request: Request, error: unknown) {
  if (error instanceof DeliveryError) return json(request, { error: error.message }, error.status);
  if (error instanceof PayloadTooLargeError) return json(request, { error: "Requête trop volumineuse." }, 413);
  if (error instanceof z.ZodError || error instanceof SyntaxError) return json(request, { error: "Vérifiez les champs saisis." }, 400);
  const code = (error as { code?: string } | null)?.code;
  if (code === "23505" || code === "40P01") return json(request, { error: "Action en conflit. Actualisez puis réessayez." }, 409);
  console.error("Kours livraison", error instanceof Error ? error.name : "Unknown", code ?? "");
  return json(request, { error: "Service momentanément indisponible." }, 503);
}

export function OPTIONS(request: Request) { return new Response(null, { status: 204, headers: headers(request) }); }

async function session(request: Request, value: unknown) {
  const input = authSchema.parse(value);
  if (input.action === "logout") {
    const token = readToken(request);
    if (token) await db.query("DELETE FROM sessions WHERE token_hash=$1", [digest(token)]);
    return json(request, { ok: true }, 200, cookieValue(""));
  }
  await limitSessionAttempts(request, input.email);
  let account: Account;
  if (input.action === "register") {
    const invite = process.env.DELIVERY_INVITE_CODE;
    if (!invite || !checkInvite(input.invite, invite)) throw new DeliveryError(403, "Un code d’invitation valide est requis.");
    account = (await db.query<Account>(
      "INSERT INTO accounts(email,name,phone,password_hash,role,approved) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,name,role,approved,online,shop_id",
      [input.email,input.name,input.phone,await hashPassword(input.password),input.role,input.role === "CUSTOMER"],
    )).rows[0];
  } else {
    const { rows } = await db.query<Account & { password_hash: string }>(
      "SELECT id,name,role,approved,online,shop_id,password_hash FROM accounts WHERE email=$1", [input.email],
    );
    const found = rows[0];
    if (!(await checkPassword(input.password, found?.password_hash)) || !found || found.role !== input.role) {
      throw new DeliveryError(401, "Identifiants invalides pour cet espace.");
    }
    const { password_hash: _hash, ...safe } = found;
    account = safe;
  }
  const token = await newSession(account.id);
  return json(request, { account, ...(input.native ? { token } : {}) }, input.action === "register" ? 201 : 200,
    input.native ? undefined : cookieValue(token));
}

async function settings(account: Account, value: unknown) {
  const input = settingsSchema.parse(value);
  switch (input.action) {
    case "online":
      requireRole(account, "COURIER");
      await transaction(async (client) => {
        const state = (await client.query<{ approved: boolean }>("SELECT approved FROM accounts WHERE id=$1 FOR NO KEY UPDATE",[account.id])).rows[0];
        if (!state?.approved) throw new DeliveryError(403,"Compte coursier en attente.");
        if (!input.online && (await client.query(
          "SELECT 1 FROM delivery_orders WHERE courier_id=$1 AND status IN ('PREPARING','READY','PICKED_UP')", [account.id],
        )).rowCount) throw new DeliveryError(409, "Terminez ou libérez la livraison en cours.");
        await client.query("UPDATE accounts SET online=$2 WHERE id=$1",[account.id,input.online]);
      });
      break;
    case "approveCourier":
      requireRole(account, "ADMIN");
      if (!(await db.query("UPDATE accounts SET approved=$2,online=online AND $2 WHERE id=$1 AND role='COURIER' AND ($2 OR NOT EXISTS (SELECT 1 FROM delivery_orders WHERE courier_id=$1 AND status IN ('PREPARING','READY','PICKED_UP')))", [input.id,input.approved])).rowCount) {
        throw new DeliveryError(409,"Coursier introuvable ou livraison en cours.");
      }
      break;
    case "approveShop":
      requireRole(account, "ADMIN");
      if (!(await db.query("UPDATE shops SET approved=$2,open=open AND $2 WHERE id=$1",[input.id,input.approved])).rowCount) throw new DeliveryError(404,"Restaurant introuvable.");
      break;
    case "newShop": {
      requireRole(account, "ADMIN");
      const hash = await hashPassword(input.password);
      await transaction(async (client) => {
        const { rows } = await client.query<{id:string}>("INSERT INTO shops(name,address,lat,lng,commission_bps) VALUES($1,$2,$3,$4,$5) RETURNING id",
          [input.name,input.pickup.label,input.pickup.lat,input.pickup.lng,input.commissionBps]);
        await client.query("INSERT INTO accounts(email,name,password_hash,role,approved,shop_id) VALUES($1,$2,$3,'RESTAURANT',true,$4)",
          [input.email,input.name,hash,rows[0].id]);
      });
      break;
    }
    case "shopSettings":
      requireRole(account, "RESTAURANT");
      if (!(await db.query("UPDATE shops SET open=$2,hours=$3 WHERE id=$1 AND (approved OR NOT $2)", [account.shop_id,input.open,input.hours])).rowCount) {
        throw new DeliveryError(403, "Votre restaurant doit être approuvé.");
      }
      break;
    case "saveDish":
      requireRole(account, "RESTAURANT");
      if (input.priceHt > input.price) throw new DeliveryError(400,"Le prix HT dépasse le prix client.");
      if (input.id) {
        if (!(await db.query("UPDATE dishes SET name=$3,description=$4,price=$5,price_ht=$6,available=$7 WHERE id=$1 AND shop_id=$2",
          [input.id,account.shop_id,input.name,input.description,input.price,input.priceHt,input.available])).rowCount) {
          throw new DeliveryError(404,"Article introuvable.");
        }
      } else {
        await db.query("INSERT INTO dishes(shop_id,name,description,price,price_ht,available) VALUES($1,$2,$3,$4,$5,$6)",
          [account.shop_id,input.name,input.description,input.price,input.priceHt,input.available]);
      }
      break;
  }
  await notify();
}

async function events(request: Request) {
  const account = await auth(request);
  if (!account.approved) throw new DeliveryError(403, "Cet accès n’est pas autorisé.");
  const releaseSlot = reserveLiveSlot(account.id);
  if (!releaseSlot) throw new DeliveryError(429, "Trop de connexions en direct.");
  let push = () => {};
  const unsubscribe = await subscribeUpdates(() => push()).catch(() => {
    releaseSlot();
    throw new DeliveryError(503, "Flux momentanément indisponible.");
  });
  const encoder = new TextEncoder();
  let close = () => { unsubscribe(); releaseSlot(); };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      const write = (message: string) => {
        if (!closed && (controller.desiredSize ?? 0) > 0) controller.enqueue(encoder.encode(message));
      };
      const keepAlive = setInterval(() => write(": heartbeat\n\n"), 20_000);
      const expires = setTimeout(() => close(), 120_000);
      close = () => {
        if (closed) return;
        closed = true;
        clearInterval(keepAlive);
        clearTimeout(expires);
        push = () => {};
        unsubscribe();
        releaseSlot();
        request.signal.removeEventListener("abort", close);
        try { controller.close(); } catch { /* Client closed the stream. */ }
      };
      request.signal.addEventListener("abort", close, { once: true });
      if (request.signal.aborted) { close(); return; }
      write("event: refresh\ndata: ready\n\n");
      push = () => write("event: refresh\ndata: changed\n\n");
    },
    cancel() { close(); },
  });
  const response = headers(request);
  response.set("Content-Type", "text/event-stream");
  response.set("Cache-Control", "no-store, no-transform");
  response.set("X-Accel-Buffering", "no");
  return new Response(stream, { headers: response });
}

export async function GET(request: Request, context: Context) {
  try {
    const route = (await context.params).route.join("/");
    if (route === "health") {
      await db.query("SELECT 1 FROM delivery_migrations WHERE version=1");
      return json(request,{ status: "ready", worker: !!await publisher().exists(workerHeartbeat).catch(() => 0) });
    }
    if (route === "events") return await events(request);
    const account = await auth(request);
    const query = new URL(request.url).searchParams;
    if (route === "workspace") return json(request, await workspace(account));
    if (route === "session") return json(request, { account });
    if (route === "catalog") {
      requireRole(account, "CUSTOMER");
      const point = { lat: Number(query.get("lat")), lng: Number(query.get("lng")) };
      if (Math.abs(point.lat) > 90 || Math.abs(point.lng) > 180 || !inBizerte(point)) throw new DeliveryError(400, "Choisissez une adresse dans la zone de Bizerte.");
      const { rows } = await db.query(`
        SELECT shops.id,shops.name,shops.address,shops.lat,shops.lng,shops.hours,
        COALESCE((SELECT json_agg(json_build_object('id',d.id,'name',d.name,'description',d.description,'price',d.price) ORDER BY d.name)
          FROM dishes d WHERE d.shop_id=shops.id AND d.available),'[]'::json) AS dishes
        FROM shops WHERE approved AND open AND ST_DWithin(coordinates,ST_SetSRID(ST_MakePoint($1,$2),4326)::geography,15000)
        ORDER BY name LIMIT 40`,[point.lng,point.lat]);
      return json(request, { shops: rows });
    }
    if (route === "places") {
      await limit(`places:${account.id}`, 150);
      const term = z.string().trim().min(2).max(100).parse(query.get("q"));
      return json(request, { places: await searchPlaces(term) });
    }
    throw new DeliveryError(404, "Page introuvable.");
  } catch (error) { return failure(request, error); }
}

export async function POST(request: Request, context: Context) {
  try {
    const route = (await context.params).route.join("/");
    const value = await body(request);
    if (route === "session") return await session(request, value);
    const account = await auth(request);
    if (route === "quotes/meal") {
      await limit(`quotes:${account.id}`, 60);
      return json(request, await quoteMeal(account, mealQuote.parse(value)));
    }
    if (route === "route") {
      await limit(`route:${account.id}`, 100);
      const points = z.object({pickup:stop,destination:stop}).parse(value);
      return json(request, await roadRoute(points.pickup,points.destination));
    }
    if (route === "orders") return json(request, await createOrder(account, newOrder.parse(value)), 201);
    if (route === "orders/action") { await orderAction(account, changeOrder.parse(value)); return json(request,{ ok:true }); }
    if (route === "settings") { await settings(account,value); return json(request,{ ok:true }); }
    throw new DeliveryError(404, "Page introuvable.");
  } catch (error) { return failure(request, error); }
}
