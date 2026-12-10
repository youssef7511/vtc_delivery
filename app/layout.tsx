import type { ReactNode } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import "../ui/style.css";

export const metadata = { title: "Kours Livraison · Bizerte", description: "Livraison de repas et colis à Bizerte." };
export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="fr-TN"><body>{children}</body></html>;
}
