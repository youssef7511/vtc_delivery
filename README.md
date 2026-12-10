# Kours Livraison · Bizerte

Pilote sur invitation pour les repas et les colis. Les applications Client et Coursier utilisent React et Capacitor. Les restaurants et les opérations disposent de leurs propres espaces web.

## Démarrage local

Copier `.env.example` vers `.env` si nécessaire. Renseigner les mots de passe, l’invitation et `DATABASE_URL=postgresql://kours_delivery:<mot-de-passe>@127.0.0.1:5549/kours_tn_delivery`. Les exemples attendent également `DELIVERY_TEST_PASSWORD` pour les comptes de démonstration. Le routeur lit les fichiers OSRM MLD Tunisie dans `.osrm`. L’extrait préparé du pilote peut être copié depuis le dossier cartographique VTC archivé.

```powershell
npm ci
docker compose up -d --wait db redis
docker compose --profile routing up -d routing
npm run db:migrate
npm run db:seed
npm run worker
```

Dans un autre terminal, lancer `npm run dev` ou `npm run build` puis `npm start`. Les espaces sont [Client](http://127.0.0.1:3001/), [Restaurant](http://127.0.0.1:3001/restaurant), [Coursier](http://127.0.0.1:3001/coursier) et [Opérations](http://127.0.0.1:3001/operations). L’API expose `/api/health` pour PostgreSQL et le signal de présence du worker.

Les adresses de test sont `client@kours-delivery.example.test`, `restaurant@kours-delivery.example.test`, `coursier@kours-delivery.example.test` et `coursier2@kours-delivery.example.test`. Le compte opérations utilise `DELIVERY_ADMIN_EMAIL` et `DELIVERY_ADMIN_PASSWORD`.

## Parcours du pilote

- Un repas utilise la distance routière validée par le serveur, un plancher de 5 TND et une répartition de la livraison à 90 % coursier et 10 % Kours. Le taux du restaurant est conservé sur la commande et s’applique au panier HT.
- Un colis reçoit un devis manuel des opérations. Le client accepte le montant avant son affectation. Le coursier confirme la remise avec le code client et enregistre les espèces reçues. Les opérations rapprochent les fonds.
- Mobile et navigateur peuvent utiliser une adresse ou un repère. La localisation ponctuelle est facultative. SMS, paiement en ligne, suivi en arrière-plan et bonus automatiques relèvent des phases suivantes.

## Builds mobiles

```powershell
npm run mobile:prepare -- customer android ios
npm run mobile:prepare -- courier android ios
```

Compiler `:app:assembleDebug` dans `native/customer/android` et `native/courier/android`. Pour un test USB sur Android, utiliser `adb reverse tcp:3001 tcp:3001`. Utiliser `VITE_DELIVERY_API_URL` pour embarquer une autre origine. Pour un build distribué, utiliser l’origine HTTPS du pilote et signer avec le profil de la plateforme. Compiler et signer les projets iOS sur macOS avec Xcode.
