"use client";

import { MapPin, Route } from "lucide-react";
import { useState } from "react";
import { money, reportClock, statusLabels, type Role } from "../lib/model";
import type { Api } from "./api";
import { RouteMap } from "./map";
import { millimesFromText, type Courier, type Order, type Send } from "./types";

const terminal = ["DELIVERED", "CANCELLED"];

export function OrderCard({ order, role, send, busy, api, worker, offer = false, couriers = [] }: {
  order: Order; role: Role; send: Send; busy: boolean; api: Api; worker?: string; offer?: boolean; couriers?: Courier[];
}) {
  const [showMap, setShowMap] = useState(false);
  const [route, setRoute] = useState<{ path: [number,number][]; distance: number; duration: number }>();
  const [code, setCode] = useState("");
  const [cash, setCash] = useState(false);
  const act = (action: string, extra: Record<string, unknown> = {}) => send({ action, id: order.id, ...extra });
  const open = !terminal.includes(order.status);

  function toggleMap() {
    setShowMap(!showMap);
    if (!showMap && !route) {
      void api<typeof route>("route", { pickup:order.pickup,destination:order.destination }).then(setRoute).catch(() => {});
    }
  }

  return <article className="panel order-card">
    <div className="spread"><span className="pill">{statusLabels[order.status] ?? order.status}</span>
      <small>{reportClock.format(new Date(order.createdAt))}</small></div>
    <h3>{order.kind === "MEAL" ? "Commande repas" : "Livraison de colis"}</h3>
    <p className="order-address"><MapPin size={16} /> {order.pickup.label} → {order.destination.label}</p>
    {Array.isArray(order.contents) && <p>{order.contents.map((line) =>
      `${line.quantity} × ${line.name}${line.note ? ` (${line.note})` : ""}`).join(" · ")}</p>}
    {order.contents && !Array.isArray(order.contents) && <p>{order.contents.description}</p>}
    <div className="row">
      {order.total !== null && <span className="pill outline">Espèces · {money(order.total)}</span>}
      {order.courierShare !== null && <span className="pill outline">Part coursier {money(order.courierShare)}</span>}
      {order.distance !== null && <span className="pill outline">{(order.distance / 1000).toLocaleString("fr-TN")} km</span>}
      {order.prepMinutes !== null && <span className="pill outline">Préparation · {order.prepMinutes} min</span>}
    </div>
    {(role === "COURIER" || role === "ADMIN") && <button type="button" className="secondary map-toggle" aria-expanded={showMap} onClick={toggleMap}>
      <Route size={17} /> {showMap ? "Masquer la carte" : "Voir le trajet"}
    </button>}
    {showMap && <><RouteMap pickup={order.pickup} destination={order.destination} route={route?.path} worker={worker} />
      {route && <small>{(route.distance/1000).toLocaleString("fr-TN")} km · env. {Math.ceil(route.duration/60)} min</small>}</>}
    {order.code && <div className="handover"><span>Code de remise</span><strong>{order.code}</strong></div>}
    {role === "ADMIN" && order.status === "PICKED_UP" && <button className="secondary" disabled={busy}
      onClick={() => void act("renewCode")}>Renouveler le code de remise</button>}
    {offer && <button disabled={busy} onClick={() => void act("claim")}>Accepter la livraison</button>}
    {role === "CUSTOMER" && order.kind === "PARCEL" && order.status === "QUOTED" &&
      <button disabled={busy} onClick={() => void act("confirm", { expectedFee:order.fee })}>Accepter le devis</button>}
    {role === "RESTAURANT" && order.status === "PLACED" && <form className="row" onSubmit={(event) => {
      event.preventDefault();
      void act("prepare", { minutes:Number(new FormData(event.currentTarget).get("minutes")) });
    }}><label>Préparation <select name="minutes" defaultValue="20">{[10,15,20,25,30].map((m) => <option key={m} value={m}>{m} min</option>)}</select></label>
      <button disabled={busy}>Accepter la commande</button></form>}
    {role === "RESTAURANT" && order.status === "PREPARING" && <button disabled={busy} onClick={() => void act("ready")}>Commande prête</button>}
    {role === "COURIER" && !offer && <div className="row">
      {order.status === "READY" && <button disabled={busy} onClick={() => void act("pickup")}>Confirmer le retrait</button>}
      {["PREPARING","READY"].includes(order.status) && <button className="secondary" disabled={busy} onClick={() => void act("release")}>Libérer la livraison</button>}
    </div>}
    {role === "COURIER" && order.status === "PICKED_UP" && <form className="stack" onSubmit={(event) => {
      event.preventDefault();
      if (cash) void act("deliver",{ code, cash:order.total });
    }}>
      <label>Code donné par le client<input aria-label="Code donné par le client" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g,"").slice(0,4))}
        inputMode="numeric" pattern="[0-9]{4}" required /></label>
      <label className="check"><input type="checkbox" checked={cash} onChange={(event) => setCash(event.target.checked)} /> Espèces reçues · {money(order.total ?? 0)}</label>
      <button disabled={busy || !cash}>Confirmer la remise</button>
    </form>}
    {role === "ADMIN" && order.kind === "PARCEL" && ["QUOTE_PENDING","QUOTED"].includes(order.status) && <form className="quote-admin" onSubmit={(event) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      void act("quote",{ fee:millimesFromText(form.get("fee")), courierShare:millimesFromText(form.get("courier")) });
    }}>
      <label>Prix client en TND<input name="fee" inputMode="decimal" required defaultValue={order.fee == null ? "" : (order.fee/1000).toFixed(3)} /></label>
      <label>Part coursier en TND<input name="courier" inputMode="decimal" required defaultValue={order.courierShare == null ? "" : (order.courierShare/1000).toFixed(3)} /></label>
      <button disabled={busy}>Envoyer le devis</button>
    </form>}
    {role === "ADMIN" && ["PREPARING","READY"].includes(order.status) && couriers.some((item) => item.approved && item.online) &&
      <form className="row" onSubmit={(event) => {
        event.preventDefault();
        void act("assign",{ courierId:new FormData(event.currentTarget).get("courier") });
      }}>
        <label>Coursier<select name="courier" defaultValue={order.courierId ?? ""} required>
          <option value="">Choisir un coursier</option>
          {couriers.filter((item) => item.online && item.approved).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label><button className="secondary" disabled={busy}>Affecter</button>
      </form>}
    {order.status === "DELIVERED" && (role === "ADMIN" || role === "RESTAURANT") && <div className="ledger">
      {order.subtotal !== 0 && order.kind === "MEAL" && <span>Restaurant · {money(order.restaurantDue ?? 0)} dus, {money(order.restaurantCommission ?? 0)} de commission</span>}
      {role === "ADMIN" && <span>Kours · {money(order.koursShare ?? 0)} sur la livraison</span>}
      {role === "ADMIN" && <span>Espèces reçues · {money(order.cashCollected ?? 0)}</span>}
      {role === "ADMIN" && (order.reconciledAt ? <strong>Rapproché le {reportClock.format(new Date(order.reconciledAt))}</strong>
        : <button className="secondary" disabled={busy} onClick={() => void act("reconcile")}>Rapprocher les espèces</button>)}
    </div>}
    {open && order.status !== "PICKED_UP" && role !== "COURIER" && <button className="text-button danger" disabled={busy} onClick={() => {
      if (window.confirm("Annuler cette livraison ?")) void act("cancel");
    }}>Annuler</button>}
  </article>;
}
