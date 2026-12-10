import type { Role, Stop } from "../lib/model";
import type { Account } from "../lib/auth";

export type Dish = { id: string; name: string; description: string; price: number; price_ht?: number; available?: boolean };
export type Shop = { id: string; name: string; address: string; lat: number; lng: number; hours: string;
  approved?: boolean; open?: boolean; commission_bps?: number; dishes?: Dish[] };
export type Courier = { id: string; name: string; online: boolean; approved: boolean };
export type Order = {
  id: string; kind: "MEAL" | "PARCEL"; status: string; pickup: Stop; destination: Stop; distance: number | null;
  contents: { name: string; quantity: number; note?: string }[] | { description: string } | null;
  subtotal: number; fee: number | null; total: number | null; courierId: string | null; courierShare: number | null; koursShare: number | null;
  restaurantCommission: number | null; restaurantDue: number | null; prepMinutes: number | null;
  code: string | null; cashCollected: number | null; reconciledAt: string | null; createdAt: string; deliveredAt: string | null;
};
export type Workspace = { account: Account; orders: Order[]; offers: Order[]; shops: Shop[]; couriers: Courier[]; dishes: Dish[] };
export type Send = (body: Record<string, unknown>, path?: string) => Promise<boolean>;
export const roleLabels: Record<Role, string> = { CUSTOMER: "Client", RESTAURANT: "Restaurant", COURIER: "Coursier", ADMIN: "Opérations" };

export function millimesFromText(value: FormDataEntryValue | null) {
  const parsed = /^(\d{1,6})(?:[,.](\d{1,3}))?$/.exec(String(value ?? "").trim());
  return parsed ? Number(parsed[1]) * 1000 + Number((parsed[2] ?? "").padEnd(3, "0")) : NaN;
}
