"use client";

import { Geolocation } from "@capacitor/geolocation";
import { Crosshair, MapPin } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { GeoJSONSource, Map as LibreMap, Marker } from "maplibre-gl";
import { addressSamples, bizerte, inBizerte, type Stop } from "../lib/model";
import { nativeApp, type Api } from "./api";

function lngLat(stop: Pick<Stop,"lng"|"lat">): [number, number] { return [stop.lng, stop.lat]; }

export function RouteMap({ pickup, destination, route, onPick, worker }: {
  pickup?: Stop; destination?: Stop; route?: [number,number][]; onPick?: (point: Stop) => void; worker?: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const map = useRef<LibreMap>(null);
  const callback = useRef(onPick);
  callback.current = onPick;
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let closed = false;
    let observer: ResizeObserver | undefined;
    const timeout = setTimeout(() => setFailed(true), 12_000);
    void import("maplibre-gl").then(({ Map, NavigationControl, setWorkerUrl }) => {
      if (closed || !host.current) return;
      setWorkerUrl(worker ?? new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString());
      const instance = new Map({ container: host.current, style: "https://tiles.openfreemap.org/styles/liberty",
        center: lngLat(bizerte), zoom: 13, scrollZoom: false, dragRotate: false, attributionControl: { compact:true } });
      map.current = instance;
      instance.addControl(new NavigationControl({ showCompass:false }));
      instance.on("click", (event) => callback.current?.({ label: "Repère sur la carte", lat: event.lngLat.lat, lng: event.lngLat.lng }));
      instance.once("load", () => {
        instance.addSource("delivery", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        instance.addLayer({ id: "delivery", type: "line", source: "delivery", paint: { "line-color": "#116b55", "line-width": 4 } });
        clearTimeout(timeout); setReady(true); setFailed(false);
      });
      observer = new ResizeObserver(() => instance.resize());
      observer.observe(host.current);
    }).catch(() => { if (!closed) setFailed(true); });
    return () => { closed = true; clearTimeout(timeout); observer?.disconnect(); map.current?.remove(); map.current = null; };
  }, [worker]);

  useEffect(() => {
    const instance = map.current;
    if (!instance || !ready) return;
    let closed = false;
    let markers: Marker[] = [];
    const points = route ?? (pickup && destination ? [lngLat(pickup),lngLat(destination)] : []);
    instance.getSource<GeoJSONSource>("delivery")?.setData(points.length > 1
      ? { type:"Feature", properties:{}, geometry:{type:"LineString",coordinates:points} }
      : { type:"FeatureCollection", features:[] });
    const endpoints = points.length ? points : [pickup,destination].flatMap((point) => point ? [lngLat(point)] : []);
    if (endpoints.length > 1) instance.fitBounds([
      [Math.min(...endpoints.map(([lng]) => lng)),Math.min(...endpoints.map(([,lat]) => lat))],
      [Math.max(...endpoints.map(([lng]) => lng)),Math.max(...endpoints.map(([,lat]) => lat))],
    ], { padding: 34, maxZoom: 15, duration: 0 });
    else if (endpoints[0]) instance.jumpTo({ center:endpoints[0], zoom:14 });
    void import("maplibre-gl").then(({ Marker }) => {
      if (closed) return;
      markers = [[pickup,"A"],[destination,"B"]].flatMap(([stop,label]) => {
        if (!stop || typeof stop === "string") return [];
        const element = document.createElement("span");
        element.className = "map-dot"; element.textContent = String(label);
        return [new Marker({element}).setLngLat(lngLat(stop)).addTo(instance)];
      });
    }).catch(() => {});
    return () => { closed = true; markers.forEach((item) => item.remove()); };
  }, [ready, pickup, destination, route]);

  return <div className="map" aria-label="Carte de Bizerte">
    <div ref={host} className="map-host" />
    {!ready && <span className="map-overlay">{failed ? "Carte indisponible" : "Chargement de la carte…"}</span>}
  </div>;
}

export function AddressPicker({ label, value, change, api, worker }: {
  label: string; value: Stop; change: (stop: Stop) => void; api: Api; worker?: string;
}) {
  const [text, setText] = useState("");
  const [places, setPlaces] = useState<Stop[]>([]);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState("");
  const [locating, setLocating] = useState(false);
  useEffect(() => {
    if (text.trim().length < 2) { setPlaces([]); return; }
    const controller = new AbortController();
    const timer = setTimeout(() => void api<{places:Stop[]}>("places?q=" + encodeURIComponent(text.trim()), undefined, controller.signal)
      .then((value) => { if (!controller.signal.aborted) setPlaces(value.places); })
      .catch((failure: unknown) => { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : "Recherche indisponible."); }), 350);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [text, api]);

  function choose(stop: Stop) {
    if (!inBizerte(stop)) { setError("Choisissez un point près de Bizerte."); return; }
    setText(""); change(stop); setPlaces([]); setError(""); setPicking(false);
  }

  async function locate() {
    setLocating(true); setError("");
    try {
      if (nativeApp) await Geolocation.requestPermissions();
      const { coords } = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 9000 });
      choose({ label:"Ma position", lat:coords.latitude, lng:coords.longitude });
    } catch { setError("Position indisponible. Sélectionnez une adresse ou un repère."); }
    finally { setLocating(false); }
  }

  return <fieldset className="addresses">
    <legend>{label}</legend>
    <div className="selected-address"><MapPin size={17} /> {value.label}</div>
    <input aria-label={`Rechercher · ${label}`} placeholder="Rechercher une rue ou un lieu" value={text} onChange={(event) => { setText(event.target.value); setError(""); }} />
    {places.length > 0 && <ul className="suggestions">{places.map((place) =>
      <li key={place.label + place.lat}><button className="text-button" type="button" onClick={() => choose(place)}>{place.label}</button></li>)}</ul>}
    <div className="row">
      <select aria-label={`Lieux prédéfinis · ${label}`} value="" onChange={(event) => {
        if (event.target.value !== "") choose(addressSamples[Number(event.target.value)]);
      }}><option value="">Lieux à Bizerte</option>
        {addressSamples.map(({label},index) => <option key={label} value={index}>{label}</option>)}
      </select>
      <button className="secondary" type="button" aria-expanded={picking} onClick={() => setPicking(!picking)}>{picking ? "Fermer la carte" : "Sur la carte"}</button>
      <button className="secondary" type="button" disabled={locating} onClick={() => void locate()}><Crosshair size={16} /> Ma position</button>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {picking && <RouteMap destination={value} onPick={choose} worker={worker} />}
  </fieldset>;
}
