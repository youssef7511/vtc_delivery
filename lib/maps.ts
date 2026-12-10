import { z } from "zod";
import { DeliveryError } from "./auth";
import { bizerte, inBizerte, type Stop } from "./model";

export const stop = z.object({ label: z.string().trim().min(2).max(140), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).refine(inBizerte);
const road = z.object({
  routes: z.array(z.object({
    distance: z.number().nonnegative(), duration: z.number().nonnegative(),
    geometry: z.object({ coordinates: z.array(z.tuple([z.number(), z.number()])).min(2) }),
  })).min(1),
});

export async function roadRoute(pickup: Stop, destination: Stop) {
  const origin = process.env.DELIVERY_OSRM_URL?.trim();
  if (!origin) throw new DeliveryError(503, "Itinéraire routier indisponible.");
  const route = new URL(`/route/v1/driving/${pickup.lng},${pickup.lat};${destination.lng},${destination.lat}`, origin);
  route.search = new URLSearchParams({ overview: "simplified", geometries: "geojson", radiuses: "300;300" }).toString();
  const response = await fetch(route, { signal: AbortSignal.timeout(4500), cache: "no-store" }).catch(() => null);
  const payload = await response?.json().catch(() => null);
  if (payload?.code === "NoSegment") {
    throw new DeliveryError(422, "Placez chaque repère près d’une route accessible.");
  }
  if (payload?.code === "NoRoute") {
    throw new DeliveryError(422, "Aucun trajet en voiture ne relie ces deux points. Choisissez d’autres adresses.");
  }
  const data = road.safeParse(payload);
  if (!response?.ok || !data.success) throw new DeliveryError(503, "Itinéraire routier indisponible pour ces adresses.");
  const [value] = data.data.routes;
  return { distance: Math.round(value.distance), duration: value.duration, path: value.geometry.coordinates };
}

export async function searchPlaces(query: string): Promise<Stop[]> {
  const url = new URL(process.env.DELIVERY_PHOTON_URL || "https://photon.komoot.io/api/");
  url.search = new URLSearchParams({
    q: query, lang: "fr", limit: "8", lat: String(bizerte.lat), lon: String(bizerte.lng), bbox: "9.70,37.13,10.05,37.42",
  }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(4500), cache: "no-store" }).catch(() => null);
  if (!response?.ok) throw new DeliveryError(502, "Recherche indisponible. Choisissez un repère sur la carte.");
  const result = z.object({ features: z.array(z.object({
    geometry: z.object({ coordinates: z.tuple([z.number(), z.number()]) }),
    properties: z.object({ name: z.string().optional(), city: z.string().optional(), street: z.string().optional() }),
  })) }).safeParse(await response.json().catch(() => null));
  if (!result.success) return [];
  return result.data.features.flatMap(({ geometry: { coordinates: [lng, lat] }, properties }) => {
    const label = [...new Set([properties.name, properties.street, properties.city].filter(Boolean))].join(", ").slice(0, 140);
    return label && inBizerte({ lng, lat }) ? [{ label, lat, lng }] : [];
  }).slice(0, 5);
}
