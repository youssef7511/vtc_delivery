import { notFound } from "next/navigation";
import { DeliveryApp } from "../../ui/delivery-app";
import type { Role } from "../../lib/model";

const spaces: Record<string, Role> = { restaurant:"RESTAURANT", coursier:"COURIER", operations:"ADMIN" };
export default async function Space({ params }: { params: Promise<{space:string}> }) {
  const role = spaces[(await params).space];
  if (!role) notFound();
  return <DeliveryApp role={role} />;
}
