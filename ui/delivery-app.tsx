"use client";

import { ArrowRight, Bike, CookingPot, LogOut, MapPin, Package, Store } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Role } from "../lib/model";
import { ApiError, makeApi, nativeApp } from "./api";
import { Customer } from "./customer";
import { Operations } from "./operations";
import { roleLabels, type Workspace } from "./types";

export function DeliveryApp({ role, apiOrigin = "", worker }: { role: Role; apiOrigin?: string; worker?: string }) {
  const token = useRef<string | null>(null);
  const api = useMemo(() => makeApi(apiOrigin, () => token.current), [apiOrigin]);
  const [data, setData] = useState<Workspace | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [register, setRegister] = useState(false);
  const sending = useRef(false);
  const reading = useRef(false);
  const sessionVersion = useRef(0);

  const refresh = useCallback(async (force = false) => {
    if (!force && (sending.current || reading.current)) return;
    reading.current = true;
    const version = sessionVersion.current;
    try {
      const next = await api<Workspace>("workspace");
      if (version !== sessionVersion.current || (!force && sending.current)) return;
      setData(next.account.role === role ? next : null);
    } catch (failure) {
      if (version === sessionVersion.current) {
        if (failure instanceof ApiError && failure.status === 401) { setData(null); token.current = null; }
        else setError(failure instanceof Error ? failure.message : "Connexion indisponible.");
      }
    } finally { reading.current = false; setLoading(false); }
  }, [api, role]);

  useEffect(() => { void refresh(); }, [refresh]);
  const accountId = data?.account.id;
  useEffect(() => {
    if (!accountId) return;
    const sync = () => { if (!document.hidden) void refresh(); };
    const timer = setInterval(sync, nativeApp ? 4000 : 9000);
    const events = nativeApp ? null : new EventSource("/api/events");
    events?.addEventListener("refresh", sync);
    document.addEventListener("visibilitychange",sync);
    return () => { clearInterval(timer); events?.close(); document.removeEventListener("visibilitychange",sync); };
  }, [accountId, refresh]);

  async function send(body: Record<string, unknown>, path = "orders/action") {
    if (sending.current) return false;
    sending.current = true; setBusy(true); setError("");
    try {
      const result = await api<{token?: string}>(path,body);
      if (path === "session") {
        sessionVersion.current++;
        if (body.action === "logout") { token.current = null; setData(null); return true; }
        token.current = result.token ?? null;
      }
      await refresh(true);
      return true;
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Connexion indisponible.");
      return false;
    } finally { sending.current = false; setBusy(false); }
  }

  return <div className="delivery">
    <header className="site-header"><div className="shell top">
      <a className="brand" href={nativeApp ? "#" : "/"} aria-label="Kours Livraison"><img src="/logo-kours.svg" alt="Kours" width="123" /></a>
      <span className="region"><MapPin size={16} /> Bizerte</span>
      {!nativeApp && <nav aria-label="Espaces Kours">
        {([["CUSTOMER","/"],["RESTAURANT","/restaurant"],["COURIER","/coursier"],["ADMIN","/operations"]] as const)
          .map(([item, href]) => <a key={item} aria-current={role === item ? "page" : undefined} href={href}>{roleLabels[item]}</a>)}
      </nav>}
      {data && <button className="secondary logout" type="button" disabled={busy} onClick={() => void send({action:"logout"},"session")}>
        <LogOut size={17} /><span>Déconnexion</span></button>}
    </div></header>
    <main className="shell main stack">
      {error && <div className="error" role="alert">{error}</div>}
      {loading ? <div className="panel loading" role="status"><img src="/logo-kours.svg" alt="Kours" width="106" /> Chargement…</div> :
        data ? (role === "CUSTOMER" ? <Customer {...{ data,api,send,busy,worker }} /> : <Operations {...{ data,api,send,busy,worker }} />) :
        <div className="login-grid">
          <section className="hero">
            <span className="market">Bizerte · Livraison locale</span>
            <h1>{role === "CUSTOMER" ? <>De Bizerte<br />à votre porte.</> : role === "COURIER" ? "Espace coursier" : role === "RESTAURANT" ? "Espace restaurant" : "Opérations Kours"}</h1>
            <p>{role === "CUSTOMER" ? "Choisissez un repas près de chez vous ou envoyez un colis dans la zone pilote."
              : role === "COURIER" ? "Retrouvez vos demandes et vos recettes de livraison."
                : role === "RESTAURANT" ? "Gérez le menu, la préparation et les commandes de votre restaurant."
                  : "Suivez les livraisons, les partenaires et le rapprochement des espèces."}</p>
            <div className="hero-icons"><span><CookingPot /> Repas</span><span><Package /> Colis</span><span><Bike /> Coursiers</span></div>
          </section>
          <section className="panel login stack">
            <div className="square"><Store /></div>
            <h2>{register ? "Créer un compte" : `Connexion ${roleLabels[role].toLowerCase()}`}</h2>
            <form className="stack" onSubmit={(event) => {
              event.preventDefault();
              void send({ ...Object.fromEntries(new FormData(event.currentTarget)), action: register ? "register" : "login", role, native:nativeApp },"session");
            }}>
              {register && <>
                <label>Nom complet<input name="name" autoComplete="name" required maxLength={100} /></label>
                <label>Téléphone<input name="phone" type="tel" autoComplete="tel" required /></label>
              </>}
              <label>Adresse e-mail<input name="email" type="email" autoComplete="email" required /></label>
              <label>Mot de passe<input name="password" type="password" autoComplete={register ? "new-password" : "current-password"} required minLength={12} /></label>
              {register && <label>Code d’invitation<input name="invite" required /></label>}
              <button disabled={busy}>{register ? "Créer mon compte" : "Se connecter"} <ArrowRight size={18} /></button>
            </form>
            {(role === "CUSTOMER" || role === "COURIER") && <button className="secondary" type="button" onClick={() => setRegister(!register)}>
              {register ? "J’ai déjà un compte" : "Créer un compte"}
            </button>}
          </section>
        </div>}
    </main>
    <footer className="shell footer"><span>Kours · Tunisie</span><span>Bizerte · Pilote</span></footer>
  </div>;
}
