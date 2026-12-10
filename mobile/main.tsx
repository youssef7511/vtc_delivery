import { createRoot } from "react-dom/client";
import "maplibre-gl/dist/maplibre-gl.css";
import "../ui/style.css";
import worker from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { DeliveryApp } from "../ui/delivery-app";

createRoot(document.getElementById("root")!).render(<DeliveryApp
  role={import.meta.env.VITE_DELIVERY_ROLE === "COURIER" ? "COURIER" : "CUSTOMER"}
  apiOrigin={import.meta.env.VITE_DELIVERY_API_URL}
  worker={worker}
/>);
