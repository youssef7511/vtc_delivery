import { hashPassword } from "../lib/auth";
import { db, transaction } from "../lib/db";

const origin = new URL(process.env.DELIVERY_ORIGIN ?? "");
if (!["localhost","127.0.0.1"].includes(origin.hostname)) throw new Error("Jeu de test local uniquement.");
const admin = process.env.DELIVERY_ADMIN_PASSWORD ?? "";
const test = process.env.DELIVERY_TEST_PASSWORD ?? "";
if (admin.length < 12 || test.length < 12) throw new Error("Configurez DELIVERY_ADMIN_PASSWORD et DELIVERY_TEST_PASSWORD.");

try {
  const [adminHash,testHash] = await Promise.all([hashPassword(admin),hashPassword(test)]);
  const shop = "104f9b73-46c6-463d-b95d-36d92bd75300";
  await transaction(async (client) => {
    await client.query("INSERT INTO shops(id,name,address,lat,lng,commission_bps,approved,open,hours) VALUES($1,$2,$3,37.2732,9.8721,1200,true,true,$4) ON CONFLICT (id) DO NOTHING",
      [shop,"Cuisine du Port · Démo","Place du 13 Janvier, Bizerte","Tous les jours · 11 h – 22 h"]);
    await client.query("INSERT INTO dishes(id,shop_id,name,description,price,price_ht) VALUES($1,$2,$3,$4,12500,11000),($5,$2,$6,$7,7500,6700) ON CONFLICT(id) DO NOTHING",
      ["104f9b73-46c6-463d-b95d-36d92bd75301",shop,"Couscous de la maison","Légumes, pois chiches et sauce maison.",
        "104f9b73-46c6-463d-b95d-36d92bd75302","Brik à l’œuf","Œuf, thon et persil."]);
    for (const entry of [
      ["CUSTOMER","Client Démo","client@kours-delivery.example.test",null,testHash],
      ["RESTAURANT","Cuisine du Port","restaurant@kours-delivery.example.test",shop,testHash],
      ["COURIER","Coursier Démo","coursier@kours-delivery.example.test",null,testHash],
      ["COURIER","Coursier Deux","coursier2@kours-delivery.example.test",null,testHash],
      ["ADMIN","Opérations Bizerte",process.env.DELIVERY_ADMIN_EMAIL, null,adminHash],
    ]) {
      await client.query("INSERT INTO accounts(role,name,email,shop_id,password_hash,approved) VALUES($1,$2,$3,$4,$5,true) ON CONFLICT (email) DO NOTHING",entry);
    }
  });
  console.log("Comptes test de Bizerte prêts.");
} finally { await db.end(); }
