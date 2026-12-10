import { randomInt } from "node:crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { DeliveryError, requireRole, type Account } from "./auth";
import { db, transaction } from "./db";
import { stop, roadRoute } from "./maps";
import { distanceMeters, mealFare, portion, type Stop } from "./model";
import { notify } from "./live";

const uuid = z.string().uuid();
const currency = z.number().int().min(0).max(200_000_000);
const meal = z.object({ shopId: uuid, destination: stop, items: z.array(z.object({
  id: uuid, quantity: z.number().int().min(1).max(12), note: z.string().trim().max(160).default(""),
})).min(1).max(30).refine((items) => new Set(items.map(({ id }) => id)).size === items.length) });
export const newOrder = z.discriminatedUnion("kind", [
  meal.extend({ kind: z.literal("MEAL"), requestId: uuid, expectedTotal: currency }),
  z.object({ kind: z.literal("PARCEL"), requestId: uuid, pickup: stop, destination: stop,
    description: z.string().trim().min(4).max(320) }),
]);
export const mealQuote = meal;

type Shop = { id: string; name: string; address: string; lat: number; lng: number; commission_bps: number };
type Dish = { id: string; name: string; description: string; price: number; price_ht: number; available: boolean };
type StoredOrder = {
  id: string; customer_id: string; shop_id: string | null; courier_id: string | null;
  kind: "MEAL"|"PARCEL"; status: string; pickup: Stop; destination: Stop; contents: unknown;
  distance_m: number | null; basket_millimes: number; basket_ht_millimes: number; restaurant_commission: number;
  fee: number | null; courier_share: number | null; kours_share: number | null;
  prep_minutes: number | null; handover_code: string; failed_codes: number; cash_collected: number | null;
  reconciled_at: Date | null; quoted_until: Date | null; created_at: Date; delivered_at: Date | null;
};

async function mealBasket(input: z.infer<typeof meal>, client: Pick<PoolClient, "query"> = db, lock = false) {
  const { rows: shops } = await client.query<Shop>(
    `SELECT id,name,address,lat,lng,commission_bps FROM shops WHERE id=$1 AND approved AND open${lock ? " FOR SHARE" : ""}`, [input.shopId],
  );
  const shop = shops[0];
  if (!shop) throw new DeliveryError(409, "Ce restaurant est fermé.");
  if (distanceMeters(shop, input.destination) > 15_000) throw new DeliveryError(400, "Adresse à plus de 15 km du restaurant.");
  const { rows } = await client.query<Dish>(
    `SELECT id,name,price,price_ht FROM dishes WHERE shop_id=$1 AND id=ANY($2::uuid[]) AND available${lock ? " FOR SHARE" : ""}`,
    [shop.id, input.items.map(({id}) => id)],
  );
  const lines = input.items.map((line) => {
    const dish = rows.find(({ id }) => id === line.id);
    if (!dish) throw new DeliveryError(409, "Un article du panier est indisponible.");
    return { ...line, name: dish.name, price: dish.price, priceHt: dish.price_ht };
  });
  const subtotal = lines.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const subtotalHt = lines.reduce((sum, item) => sum + item.priceHt * item.quantity, 0);
  return { shop, lines, subtotal, subtotalHt, pickup: { label: shop.address, lat: shop.lat, lng: shop.lng } };
}

export async function quoteMeal(account: Account, input: z.infer<typeof meal>) {
  requireRole(account, "CUSTOMER");
  const basket = await mealBasket(input);
  const route = await roadRoute(basket.pickup, input.destination);
  const { fee } = mealFare(route.distance);
  return { fee, subtotal: basket.subtotal, total: basket.subtotal + fee, distance: route.distance, path: route.path };
}

async function event(client: PoolClient, orderId: string, actorId: string, action: string) {
  await client.query("INSERT INTO delivery_events(order_id,actor_id,action) VALUES($1,$2,$3)", [orderId, actorId, action]);
}

export async function createOrder(account: Account, input: z.infer<typeof newOrder>) {
  requireRole(account, "CUSTOMER");
  const prior = await db.query<{ id: string }>("SELECT id FROM delivery_orders WHERE customer_id=$1 AND request_id=$2", [account.id, input.requestId]);
  if (prior.rows[0]) return prior.rows[0];
  const initial = input.kind === "MEAL" ? await mealBasket(input) : null;
  const distance = initial ? (await roadRoute(initial.pickup, input.destination)).distance : null;
  const order = await transaction(async (client) => {
    let values: unknown[];
    const common = [account.id, input.requestId, JSON.stringify(input.destination), String(randomInt(1000, 10000))];
    if (input.kind === "MEAL") {
      const current = await mealBasket(input, client, true);
      if (current.pickup.lat !== initial!.pickup.lat || current.pickup.lng !== initial!.pickup.lng) throw new DeliveryError(409, "Actualisez le devis.");
      const fare = mealFare(distance!);
      if (current.subtotal + fare.fee !== input.expectedTotal) throw new DeliveryError(409, "Le prix a changé. Actualisez le devis.");
      values = [...common, "MEAL", "PLACED", current.shop.id, JSON.stringify(current.pickup), JSON.stringify(current.lines),
        distance, current.subtotal, current.subtotalHt, current.shop.commission_bps,
        portion(current.subtotalHt, current.shop.commission_bps), fare.fee, fare.courierShare];
    } else {
      if (distanceMeters(input.pickup, input.destination) < 50) throw new DeliveryError(400, "Choisissez deux adresses distinctes.");
      values = [...common, "PARCEL", "QUOTE_PENDING", null, JSON.stringify(input.pickup), JSON.stringify({ description: input.description }),
        null, 0, 0, null, 0, null, null];
    }
    const result = await client.query<{id: string}>(`INSERT INTO delivery_orders
      (customer_id,request_id,destination,handover_code,kind,status,shop_id,pickup,contents,distance_m,basket_millimes,
        basket_ht_millimes,restaurant_bps,restaurant_commission,fee,courier_share)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
      ON CONFLICT(customer_id,request_id) DO NOTHING RETURNING id`,values);
    if (result.rows[0]) {
      await event(client, result.rows[0].id, account.id, "CREATED");
      return result.rows[0];
    }
    return (await client.query<{id: string}>("SELECT id FROM delivery_orders WHERE customer_id=$1 AND request_id=$2", common.slice(0, 2))).rows[0];
  });
  await notify();
  return order;
}

export const changeOrder = z.discriminatedUnion("action", [
  z.object({ action: z.literal("prepare"), id: uuid, minutes: z.number().int().min(10).max(30) }),
  z.object({ action: z.literal("quote"), id: uuid, fee: currency.min(1), courierShare: currency.min(1) }),
  z.object({ action: z.literal("confirm"), id: uuid, expectedFee: currency }),
  z.object({ action: z.literal("assign"), id: uuid, courierId: uuid }),
  z.object({ action: z.literal("renewCode"), id: uuid }),
  z.object({ action: z.literal("deliver"), id: uuid, code: z.string().regex(/^\d{4}$/), cash: currency }),
  ...(["ready","claim","release","pickup","cancel","reconcile"] as const)
    .map((action) => z.object({ action: z.literal(action), id: uuid })),
]);

function transitionAllowed(condition: unknown, message = "Cette action ne correspond plus à l’état de la livraison.") {
  if (!condition) throw new DeliveryError(409, message);
}

export async function orderAction(actor: Account, change: z.infer<typeof changeOrder>) {
  const deferred = await transaction(async (client) => {
    const account = (await client.query<Account>("SELECT id,name,role,approved,online,shop_id FROM accounts WHERE id=$1 FOR NO KEY UPDATE", [actor.id])).rows[0];
    if (!account?.approved) throw new DeliveryError(404, "Livraison introuvable.");
    if (account.role === "ADMIN" && change.action === "assign") {
      const target = await client.query("SELECT 1 FROM accounts WHERE id=$1 AND role='COURIER' AND approved AND online FOR NO KEY UPDATE", [change.courierId]);
      transitionAllowed(target.rowCount, "Coursier indisponible.");
    }
    const order = (await client.query<StoredOrder>("SELECT * FROM delivery_orders WHERE id=$1 FOR UPDATE", [change.id])).rows[0];
    if (!order) throw new DeliveryError(404, "Livraison introuvable.");
    const admin = account.role === "ADMIN";
    const restaurant = account.role === "RESTAURANT" && account.shop_id === order.shop_id;
    const customer = order.customer_id === account.id;
    const courier = order.courier_id === account.id;
    const assignable = ["PREPARING", "READY"].includes(order.status);
    if (!admin && !restaurant && !customer && !courier &&
        !(change.action === "claim" && account.role === "COURIER" && account.online && assignable && !order.courier_id)) {
      throw new DeliveryError(404, "Livraison introuvable.");
    }
    const update = (columns: string, params: unknown[] = []) =>
      client.query(`UPDATE delivery_orders SET updated_at=now(), ${columns} WHERE id=$1`, [order.id, ...params]);
    switch (change.action) {
      case "prepare":
        transitionAllowed(restaurant && order.status === "PLACED");
        await update("status='PREPARING',prep_minutes=$2", [change.minutes]);
        break;
      case "ready":
        transitionAllowed(restaurant && order.status === "PREPARING");
        await update("status='READY'");
        break;
      case "quote":
        transitionAllowed(admin && order.kind === "PARCEL" && ["QUOTE_PENDING", "QUOTED"].includes(order.status) && change.courierShare <= change.fee);
        await update("status='QUOTED',fee=$2,courier_share=$3,quoted_until=now()+interval '24 hours'", [change.fee, change.courierShare]);
        break;
      case "confirm":
        transitionAllowed(customer && order.status === "QUOTED" && order.quoted_until && order.quoted_until.getTime() > Date.now());
        transitionAllowed(order.fee === change.expectedFee, "Le devis a changé. Vérifiez le nouveau prix.");
        await update("status='READY'");
        break;
      case "claim":
        transitionAllowed(account.role === "COURIER" && account.online && assignable && !order.courier_id);
        await update("courier_id=$2", [account.id]);
        break;
      case "assign":
        transitionAllowed(admin && assignable);
        await update("courier_id=$2", [change.courierId]);
        break;
      case "release":
        transitionAllowed(courier && assignable);
        await update("courier_id=NULL");
        break;
      case "pickup":
        transitionAllowed(courier && order.status === "READY");
        await update("status='PICKED_UP'");
        break;
      case "renewCode": {
        transitionAllowed(admin && order.status === "PICKED_UP");
        const candidate = randomInt(1000, 9999);
        const code = candidate >= Number(order.handover_code) ? candidate + 1 : candidate;
        await update("handover_code=$2,failed_codes=0", [String(code)]);
        break;
      }
      case "deliver":
        transitionAllowed(courier && order.status === "PICKED_UP" && order.fee !== null && change.cash === order.basket_millimes + order.fee,
          "Confirmez le montant exact attendu à la remise.");
        if (order.failed_codes >= 5) return new DeliveryError(429, "Code bloqué. Contactez les opérations.");
        if (order.handover_code !== change.code) {
          await update("failed_codes=failed_codes+1");
          return new DeliveryError(400, "Code de remise incorrect.");
        }
        await update("status='DELIVERED',cash_collected=$2,delivered_at=now()", [change.cash]);
        break;
      case "cancel":
        transitionAllowed((admin || customer || restaurant) && !["PICKED_UP","DELIVERED","CANCELLED"].includes(order.status));
        await update("status='CANCELLED'");
        break;
      case "reconcile":
        transitionAllowed(admin && order.status === "DELIVERED" && order.cash_collected !== null);
        if (order.reconciled_at) return null;
        await update("reconciled_at=now(),reconciled_by=$2", [account.id]);
        break;
    }
    await event(client, order.id, account.id, change.action.toUpperCase());
    return null;
  });
  if (deferred) throw deferred;
  await notify();
}

function present(order: StoredOrder, account: Account) {
  const offer = account.role === "COURIER" && order.courier_id !== account.id;
  return {
    id: order.id, kind: order.kind, status: order.status,
    pickup: offer ? offerZone(order.pickup, "Zone de retrait") : order.pickup,
    destination: offer || account.role === "RESTAURANT" ? offerZone(order.destination, "Zone de livraison") : order.destination,
    contents: offer ? null : order.contents, distance: order.distance_m, subtotal: order.basket_millimes,
    fee: order.fee, total: order.fee === null ? null : order.basket_millimes + order.fee,
    courierId: order.courier_id, courierShare: ["COURIER","ADMIN"].includes(account.role) ? order.courier_share : null,
    koursShare: account.role === "ADMIN" ? order.kours_share : null,
    restaurantCommission: ["RESTAURANT","ADMIN"].includes(account.role) ? order.restaurant_commission : null,
    restaurantDue: ["RESTAURANT","ADMIN"].includes(account.role) ? order.basket_millimes - order.restaurant_commission : null,
    prepMinutes: order.prep_minutes, code: account.id === order.customer_id && order.status === "PICKED_UP" ? order.handover_code : null,
    cashCollected: order.cash_collected, reconciledAt: order.reconciled_at, createdAt: order.created_at, deliveredAt: order.delivered_at,
  };
}

function offerZone({ lat, lng }: Stop, label: string): Stop {
  return { lat: Math.round(lat * 100) / 100, lng: Math.round(lng * 100) / 100, label };
}

export async function workspace(account: Account) {
  const approved = account.approved;
  if (!approved) return { account, orders: [], offers: [], shops: [], couriers: [], dishes: [] };
  const scope = account.role === "CUSTOMER" ? "customer_id=$1" : account.role === "RESTAURANT" ? "shop_id=$1"
    : account.role === "COURIER" ? "courier_id=$1" : "true";
  const orders = await db.query<StoredOrder>(
    `SELECT * FROM delivery_orders WHERE ${scope} ORDER BY created_at DESC LIMIT 100`, scope === "true" ? [] : [account.role === "RESTAURANT" ? account.shop_id : account.id],
  );
  const offers = account.role === "COURIER" && account.online && !orders.rows.some(({ status }) => ["PREPARING","READY","PICKED_UP"].includes(status))
    ? (await db.query<StoredOrder>("SELECT * FROM delivery_orders WHERE courier_id IS NULL AND status IN ('PREPARING','READY') ORDER BY created_at LIMIT 25")).rows : [];
  const { rows: shops } = account.role === "ADMIN" ? await db.query("SELECT id,name,address,lat,lng,approved,open,hours,commission_bps FROM shops ORDER BY name")
    : account.role === "RESTAURANT" ? await db.query("SELECT id,name,address,lat,lng,approved,open,hours,commission_bps FROM shops WHERE id=$1", [account.shop_id]) : { rows: [] };
  const { rows: couriers } = account.role === "ADMIN"
    ? await db.query("SELECT id,name,online,approved FROM accounts WHERE role='COURIER' ORDER BY name") : { rows: [] };
  const { rows: dishes } = account.role === "RESTAURANT" ? await db.query("SELECT id,name,description,price,price_ht,available FROM dishes WHERE shop_id=$1 ORDER BY name", [account.shop_id]) : { rows: [] };
  return { account, orders: orders.rows.map((order) => present(order, account)), offers: offers.map((order) => present(order, account)), shops, couriers, dishes };
}
