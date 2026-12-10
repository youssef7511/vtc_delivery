"use client";

import { Bike, ClipboardList, ReceiptText, Store, Wallet } from "lucide-react";
import { useState, type FormEvent } from "react";
import { addressSamples, money } from "../lib/model";
import type { Api } from "./api";
import { AddressPicker } from "./map";
import { OrderCard } from "./order-card";
import { millimesFromText, type Dish, type Send, type Workspace } from "./types";

type Props = { data: Workspace; api: Api; send: Send; busy: boolean; worker?: string };
type Tab = "current" | "offers" | "account" | "cash";
const done = ["DELIVERED","CANCELLED"];

function MenuEditor({ dish, send, busy, close }: { dish?: Dish; send: Send; busy: boolean; close: () => void }) {
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (await send({
      action:"saveDish", id:dish?.id, name:form.get("name"), description:form.get("description"),
      price:millimesFromText(form.get("price")), priceHt:millimesFromText(form.get("priceHt")), available:form.has("available"),
    }, "settings")) close();
  }
  return <form className="stack" onSubmit={save}>
    <h3>{dish ? "Modifier le plat" : "Nouveau plat"}</h3>
    <label>Nom<input name="name" defaultValue={dish?.name} required /></label>
    <label>Description<textarea name="description" defaultValue={dish?.description} /></label>
    <div className="row">
      <label>Prix client en TND<input name="price" inputMode="decimal" defaultValue={dish ? (dish.price/1000).toFixed(3) : ""} required /></label>
      <label>Prix HT en TND<input name="priceHt" inputMode="decimal" defaultValue={dish?.price_ht ? (dish.price_ht/1000).toFixed(3) : ""} required /></label>
    </div>
    <label className="check"><input type="checkbox" name="available" defaultChecked={dish?.available ?? true} /> Disponible</label>
    <div className="row"><button disabled={busy}>Enregistrer</button><button type="button" className="secondary" onClick={close}>Fermer</button></div>
  </form>;
}

export function Operations({ data, api, send, busy, worker }: Props) {
  const { account, shops, dishes, couriers, orders, offers } = data;
  const [tab, setTab] = useState<Tab>(account.role === "COURIER" ? "offers" : "current");
  const [editor, edit] = useState<Dish | "new" | null>(null);
  const [shopPickup, setShopPickup] = useState(addressSamples[0]);
  const [newShop, showShop] = useState(false);
  const ownShop = shops[0];
  const role = account.role;
  const liveOrders = orders.filter((order) => !done.includes(order.status));
  const archive = orders.filter((order) => done.includes(order.status));
  const delivered = archive.filter((order) => order.status === "DELIVERED");
  const setting = (command: Record<string, unknown>) => send(command,"settings");

  return <>
    <section className="panel identity">
      <div className="section-title"><span className="square">{role === "COURIER" ? <Bike /> : role === "RESTAURANT" ? <Store /> : <ClipboardList />}</span>
        <div><h1>{role === "RESTAURANT" ? ownShop?.name ?? "Restaurant" : account.name}</h1><p>Bizerte · Livraisons à domicile</p></div>
      </div>
      {role === "COURIER" && <button className={account.online ? "secondary" : ""} disabled={busy || !account.approved}
        role="switch" aria-label="Disponibilité coursier" aria-checked={account.online}
        onClick={() => void setting({ action:"online", online:!account.online })}>{account.online ? "En ligne" : "Passer en ligne"}</button>}
      {role === "RESTAURANT" && ownShop && <span className="pill">{ownShop.open ? "Ouvert" : ownShop.approved ? "Fermé" : "Validation en attente"}</span>}
    </section>
    {!account.approved ? <p className="panel empty">Votre dossier est en attente de validation.</p> : <>
      <div className="tabs" role="group" aria-label="Vues de l’espace">
        {([
          ...(role === "COURIER" ? [{ id:"offers", label:"Demandes", Icon:Bike }] : []),
          { id:"current", label:role === "COURIER" ? "Livraisons" : "Commandes", Icon:ClipboardList },
          { id:"cash", label:role === "ADMIN" ? "Rapprochement" : "Recettes", Icon:Wallet },
          ...(role === "COURIER" ? [] : [{ id:"account", label:role === "RESTAURANT" ? "Catalogue" : "Partenaires", Icon:Store }]),
        ] as const).map(({ id,label,Icon }) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id as Tab)}>
          <Icon size={18} /> {label}
        </button>)}
      </div>
      {tab === "offers" && <div className="stack">
        <h2>Demandes de livraison</h2>
        {!offers.length && <p className="panel empty">{account.online ? "Aucune demande disponible." : "Passez en ligne pour recevoir des demandes."}</p>}
        {offers.map((order) => <OrderCard key={order.id} {...{ order,role,api,busy,worker }} offer
          send={async (body,path) => { const accepted = await send(body,path); if (accepted && body.action === "claim") setTab("current"); return accepted; }} />)}
      </div>}
      {tab === "current" && <div className="stack">
        <h2>{role === "COURIER" ? "En cours" : "À traiter"}</h2>
        {!liveOrders.length && <p className="panel empty">Aucune livraison en cours.</p>}
        {liveOrders.map((order) => <OrderCard key={order.id} {...{ order,role,api,send,busy,worker,couriers }} />)}
        {archive.length > 0 && <><h2>Historique</h2>
          {archive.map((order) => <OrderCard key={order.id} {...{ order,role,api,send,busy,worker }} />)}
        </>}
      </div>}
      {tab === "cash" && <div className="stack">
        <div className="panel earnings">
          <ReceiptText size={25} />
          <div><span>{role === "COURIER" ? "Part coursier" : role === "RESTAURANT" ? "Total dû au restaurant" : "Espèces à rapprocher"}</span>
            <strong>{money(delivered.reduce((sum,order) => sum + (role === "COURIER" ? order.courierShare ?? 0
              : role === "RESTAURANT" ? order.restaurantDue ?? 0 : order.reconciledAt ? 0 : order.cashCollected ?? 0),0))}</strong></div>
          <span>{delivered.length} livraison{delivered.length !== 1 ? "s" : ""} terminée{delivered.length !== 1 ? "s" : ""}</span>
        </div>
        {!delivered.length && <p className="panel empty">Aucune livraison terminée.</p>}
        {delivered.map((order) => <OrderCard key={order.id} {...{ order,role,api,send,busy,worker }} />)}
      </div>}
      {tab === "account" && role === "RESTAURANT" && ownShop && <div className="stack">
        <section className="panel stack">
          <h2>Disponibilité du restaurant</h2>
          <form className="stack" onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            void setting({ action:"shopSettings", hours:form.get("hours"), open:form.has("open") });
          }}>
            <label>Horaires<input name="hours" defaultValue={ownShop.hours} maxLength={200} /></label>
            <label className="check"><input name="open" type="checkbox" defaultChecked={ownShop.open} disabled={!ownShop.approved} /> Accepter les commandes</label>
            <button disabled={busy}>Enregistrer la disponibilité</button>
          </form>
        </section>
        <section className="panel stack">
          <div className="spread"><h2>Menu</h2><button type="button" className="secondary" onClick={() => edit("new")}>Ajouter un plat</button></div>
          {editor && <MenuEditor key={editor === "new" ? editor : editor.id} dish={editor === "new" ? undefined : editor} send={send} busy={busy} close={() => edit(null)} />}
          {dishes.map((dish) => <div className="dish spread" key={dish.id}><div><strong>{dish.name}</strong>
            <p>{money(dish.price)} · {dish.available ? "Disponible" : "Rupture"}</p></div>
            <button type="button" className="secondary" onClick={() => edit(dish)}>Modifier</button></div>)}
        </section>
      </div>}
      {tab === "account" && role === "ADMIN" && <div className="stack">
        <section className="panel stack">
          <div className="spread"><h2>Restaurants</h2><button type="button" className="secondary" onClick={() => showShop(!newShop)}>{newShop ? "Fermer" : "Ajouter un restaurant"}</button></div>
          {newShop && <form className="stack" onSubmit={async (event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            if (await setting({ action:"newShop", name:form.get("name"), email:form.get("email"), password:form.get("password"),
              commissionBps:Math.round(Number(form.get("commission"))*100), pickup:shopPickup })) showShop(false);
          }}>
            <label>Restaurant<input name="name" required /></label>
            <label>Adresse e-mail<input type="email" name="email" required /></label>
            <label>Mot de passe initial<input name="password" type="password" minLength={12} required /></label>
            <label>Commission du restaurant (%)<input name="commission" type="number" min="12" max="15" step=".01" defaultValue="12" /></label>
            <AddressPicker label="Adresse du restaurant" value={shopPickup} change={setShopPickup} api={api} worker={worker} />
            <button disabled={busy}>Créer le restaurant</button>
          </form>}
          {shops.map((shop) => <div className="dish spread" key={shop.id}><div><strong>{shop.name}</strong><p>{shop.address}</p></div>
            <button type="button" className="secondary" disabled={busy} onClick={() => void setting({
              action:"approveShop", id:shop.id, approved:!shop.approved,
            })}>{shop.approved ? "Suspendre" : "Approuver"}</button></div>)}
        </section>
        <section className="panel stack"><h2>Coursiers</h2>
          {couriers.map((courier) => <div className="dish spread" key={courier.id}><div><strong>{courier.name}</strong>
            <p>{courier.approved ? courier.online ? "En ligne" : "Hors ligne" : "En attente"}</p></div>
            <button type="button" className="secondary" disabled={busy} onClick={() => void setting({
              action:"approveCourier", id:courier.id, approved:!courier.approved,
            })}>{courier.approved ? "Suspendre" : "Approuver"}</button></div>)}
        </section>
      </div>}
    </>}
  </>;
}
