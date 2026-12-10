"use client";

import { ArrowRight, CookingPot, Package, ShoppingBag, Store, Wallet } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { addressSamples, money, type Stop } from "../lib/model";
import type { Api } from "./api";
import { AddressPicker, RouteMap } from "./map";
import { OrderCard } from "./order-card";
import type { Send, Shop, Workspace } from "./types";

type BasketLine = { id: string; quantity: number; note: string };
type Quote = { subtotal: number; fee: number; total: number; distance: number; path: [number,number][] };

export function Customer({ data, api, send, busy, worker }: {
  data: Workspace; api: Api; send: Send; busy: boolean; worker?: string;
}) {
  const [view, setView] = useState<"meals" | "parcel" | "orders">("meals");
  const [destination, setDestination] = useState<Stop>(addressSamples[1]);
  const [pickup, setPickup] = useState<Stop>(addressSamples[0]);
  const [shopId, setShop] = useState("");
  const [shops, setShops] = useState<Shop[]>();
  const [basket, setBasket] = useState<BasketLine[]>([]);
  const [description, setDescription] = useState("");
  const [quote, setQuote] = useState<Quote>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const key = useRef<string | null>(null);
  const shop = shops?.find(({ id }) => id === shopId) ?? shops?.[0];
  const signature = JSON.stringify({ shopId: shop?.id, destination, basket });
  const currentSignature = useRef(signature);
  currentSignature.current = signature;

  useEffect(() => {
    const controller = new AbortController();
    setShops(undefined);
    void api<{shops:Shop[]}>(`catalog?lat=${destination.lat}&lng=${destination.lng}`, undefined, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setShops(result.shops); })
      .catch((failure: unknown) => { if (!controller.signal.aborted) { setShops([]); setError(failure instanceof Error ? failure.message : "Catalogue indisponible."); } });
    return () => controller.abort();
  }, [api,destination]);

  function resetQuote() { setQuote(undefined); key.current = null; setError(""); }
  function chooseShop(id: string) { setShop(id); setBasket([]); resetQuote(); }
  function chooseAddress(stop: Stop) { setDestination(stop); setBasket([]); resetQuote(); }

  function quantity(id: string, count: number) {
    resetQuote();
    setBasket((items) => count > 0 ? [...items.filter((item) => item.id !== id), { id, quantity:count, note:items.find((item) => item.id === id)?.note ?? "" }]
      : items.filter((item) => item.id !== id));
  }

  async function preview() {
    if (!shop || !basket.length) return;
    const requested = currentSignature.current;
    setLoading(true); setError("");
    try {
      const result = await api<Quote>("quotes/meal", { shopId:shop.id, destination, items:basket });
      if (requested === currentSignature.current) setQuote(result);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Devis indisponible."); }
    finally { setLoading(false); }
  }

  async function submit() {
    key.current ??= crypto.randomUUID();
    if (view === "meals" && (!shop || !quote)) return;
    const order = view === "parcel"
      ? { kind:"PARCEL", requestId:key.current, pickup, destination, description }
      : { kind:"MEAL", requestId:key.current, shopId:shop!.id, destination, items:basket, expectedTotal:quote!.total };
    if (await send(order, "orders")) {
      setView("orders"); setBasket([]); setDescription(""); resetQuote();
    }
  }

  return <>
    <div className="tabs" role="group" aria-label="Services">
      {([["meals","Repas",CookingPot],["parcel","Colis",Package],["orders","Mes commandes",ShoppingBag]] as const)
        .map(([id,label,Icon]) => <button key={id} type="button" aria-pressed={view === id} onClick={() => { setView(id); resetQuote(); }}>
          <Icon size={18} />{label}</button>)}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {view === "orders" ? <div className="stack">
      <h1>Mes commandes</h1>
      {!data.orders.length && <p className="panel empty">Votre première commande s’affichera ici.</p>}
      {data.orders.map((order) => <OrderCard key={order.id} order={order} role="CUSTOMER" api={api} send={send} busy={busy} worker={worker} />)}
    </div> : <div className="columns">
      <section className="panel stack">
        <div className="section-title"><span className="square">{view === "meals" ? <CookingPot /> : <Package />}</span>
          <h1>{view === "meals" ? "Commander un repas" : "Envoyer un colis"}</h1></div>
        {view === "parcel" && <AddressPicker label="Retrait du colis" value={pickup} api={api} worker={worker}
          change={(point) => { setPickup(point); resetQuote(); }} />}
        <AddressPicker label="Adresse de livraison" value={destination} change={chooseAddress} api={api} worker={worker} />
        {view === "meals" ? <>
          <label>Restaurant<select value={shop?.id ?? ""} onChange={(event) => chooseShop(event.target.value)}>
            <option value="" disabled>{shops ? "Choisir un restaurant" : "Recherche des restaurants…"}</option>
            {shops?.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
          {shop ? <>
            <div className="shop-header"><Store size={21} /><div><strong>{shop.name}</strong><p>{shop.hours || shop.address}</p></div></div>
            {shop.dishes?.map((dish) => {
              const selected = basket.find((item) => item.id === dish.id);
              const count = selected?.quantity ?? 0;
              return <div className="dish" key={dish.id}>
                <div className="spread"><div><strong>{dish.name}</strong><p>{dish.description}</p><span>{money(dish.price)}</span></div>
                  <div className="stepper">
                    <button className="secondary" type="button" aria-label={`Retirer ${dish.name}`} disabled={!count} onClick={() => quantity(dish.id,count-1)}>−</button>
                    <output>{count}</output>
                    <button className="secondary" type="button" aria-label={`Ajouter ${dish.name}`} disabled={count >= 12}
                      onClick={() => quantity(dish.id,count+1)}>+</button>
                  </div>
                </div>
                {selected && <input aria-label={`Instructions · ${dish.name}`} placeholder="Instructions facultatives" maxLength={160}
                  value={selected.note} onChange={(event) => { resetQuote(); setBasket(basket.map((line) => line.id === dish.id
                    ? { ...line, note:event.target.value } : line)); }} />}
              </div>;
            })}
            {!shop.dishes?.length && <p>Le menu est momentanément indisponible.</p>}
          </> : shops && <p>Aucun restaurant ouvert pour cette adresse à Bizerte.</p>}
        </> : <label>Description du colis<textarea rows={3} placeholder="Contenu, taille et précautions de remise"
          value={description} maxLength={320} onChange={(event) => { setDescription(event.target.value); resetQuote(); }} /></label>}
      </section>
      <aside className="panel stack summary">
        <h2>{view === "meals" ? "Votre panier" : "Votre trajet"}</h2>
        <RouteMap pickup={view === "meals" ? shop && { label:shop.address,lat:shop.lat,lng:shop.lng } : pickup}
          destination={destination} route={quote?.path} worker={worker} />
        {view === "meals" ? <>
          <div className="spread"><span>Articles sélectionnés</span><strong>{basket.reduce((sum,item) => sum+item.quantity,0)}</strong></div>
          {quote ? <>
            <div className="spread"><span>Repas</span><strong>{money(quote.subtotal)}</strong></div>
            <div className="spread"><span>Livraison · {(quote.distance/1000).toLocaleString("fr-TN")} km</span><strong>{money(quote.fee)}</strong></div>
            <div className="total spread"><span>Total · Espèces</span><strong>{money(quote.total)}</strong></div>
            <button type="button" disabled={busy} onClick={() => void submit()}><Wallet size={17} /> Confirmer la commande</button>
          </> : <button type="button" disabled={loading || busy || !shop || !basket.length} onClick={() => void preview()}>
            {loading ? "Calcul du trajet…" : "Voir le total"} <ArrowRight size={17} />
          </button>}
        </> : <>
          <p>Vous pourrez confirmer le prix proposé par les opérations avant le départ du coursier.</p>
          <button type="button" disabled={busy || description.trim().length < 4} onClick={() => void submit()}>Demander un devis <ArrowRight size={17} /></button>
        </>}
      </aside>
    </div>}
  </>;
}
