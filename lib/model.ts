export const roles = ["CUSTOMER", "RESTAURANT", "COURIER", "ADMIN"] as const;
export type Role = typeof roles[number];
export type Stop = { label: string; lat: number; lng: number };
export const bizerte = { lat: 37.2744, lng: 9.8739 };
export const addressSamples: Stop[] = [
  { label: "Place du 13 Janvier, Bizerte", lat: 37.2732, lng: 9.8721 },
  { label: "Vieux Port, Bizerte", lat: 37.2768, lng: 9.8738 },
  { label: "Vers la Corniche, Bizerte", lat: 37.299484, lng: 9.869897 },
];
export const statusLabels: Record<string, string> = {
  PLACED: "En attente du restaurant", PREPARING: "En préparation", QUOTE_PENDING: "Devis en préparation",
  QUOTED: "Devis à confirmer", READY: "Prêt à récupérer", PICKED_UP: "En livraison", DELIVERED: "Livré", CANCELLED: "Annulé",
};
const dinar = new Intl.NumberFormat("fr-TN", { style: "currency", currency: "TND", currencyDisplay: "code", minimumFractionDigits: 3 });
export const money = (millimes: number) => dinar.format(millimes / 1_000);
export const reportClock = new Intl.DateTimeFormat("fr-TN", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Tunis" });

export function distanceMeters(a: Pick<Stop, "lat" | "lng">, b: Pick<Stop, "lat" | "lng">) {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat-a.lat)*rad/2)**2 + Math.cos(a.lat*rad)*Math.cos(b.lat*rad)*Math.sin((b.lng-a.lng)*rad/2)**2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const inBizerte = (point: Pick<Stop, "lat" | "lng">) => distanceMeters(bizerte, point) <= 15_000;

export function mealFare(routeMeters: number) {
  if (!Number.isFinite(routeMeters) || routeMeters < 0) throw new RangeError("Distance routière invalide.");
  const fee = Math.max(5_000, Math.round(routeMeters));
  const courierShare = portion(fee, 9_000);
  return { fee, courierShare, koursShare: fee - courierShare };
}

export function portion(millimes: number, bps: number) {
  return Math.floor((millimes * bps + 5_000) / 10_000);
}
