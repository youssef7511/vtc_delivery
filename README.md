# Kours Livraison · Bizerte

Pilote sur invitation pour les repas et les colis. Les applications Client et Coursier utilisent React et Capacitor. Les restaurants et les opérations disposent de leurs propres espaces web.

## Démarrage local

Copier `.env.example` vers `.env` si nécessaire. Renseigner les mots de passe, l’invitation et `DATABASE_URL=postgresql://kours_delivery:<mot-de-passe>@127.0.0.1:5549/kours_tn_delivery`. Les exemples attendent également `DELIVERY_TEST_PASSWORD` pour les comptes de démonstration. Préparer le graphe Tunisie avant de démarrer le service de routage.

```powershell
npm ci
docker compose up -d --build --wait db redis
npm run db:migrate
npm run db:seed
npm run worker
```

Dans un autre terminal, lancer `npm run dev` ou `npm run build` puis `npm start`. Les espaces sont [Client](http://127.0.0.1:3001/), [Restaurant](http://127.0.0.1:3001/restaurant), [Coursier](http://127.0.0.1:3001/coursier) et [Opérations](http://127.0.0.1:3001/operations). L’API expose `/api/health` pour PostgreSQL et le signal de présence du worker.

Les adresses de test sont `client@kours-delivery.example.test`, `restaurant@kours-delivery.example.test`, `coursier@kours-delivery.example.test` et `coursier2@kours-delivery.example.test`. Le compte opérations utilise `DELIVERY_ADMIN_EMAIL` et `DELIVERY_ADMIN_PASSWORD`.

## Parcours du pilote

- Un repas utilise la distance routière validée par le serveur, un plancher de 5 TND et une répartition de la livraison à 90 % coursier et 10 % Kours. Le taux du restaurant est conservé sur la commande et s’applique au panier HT.
- Un colis reçoit un devis manuel des opérations. Le client accepte le montant avant son affectation. Le coursier confirme la remise avec le code client et enregistre les espèces reçues. Les opérations rapprochent les fonds.
- Les offres coursier et les commandes vues par le restaurant affichent une zone de livraison approximative. Le coursier affecté reçoit l’adresse précise. Les opérations peuvent renouveler le code de remise dès le retrait.
- Mobile et navigateur peuvent utiliser une adresse ou un repère. La localisation ponctuelle est facultative. SMS, paiement en ligne, suivi en arrière-plan et bonus automatiques relèvent des phases suivantes.

## Configuration de sécurité

Pour l’hébergement, régler `DELIVERY_ORIGIN` sur l’origine HTTPS publique. Activer `DELIVERY_TRUST_PROXY_IP=1` uniquement si le proxy remplace `X-Real-IP` par l’adresse cliente vérifiée et si l’application est joignable seulement par ce proxy. PostgreSQL, Redis et OSRM sont liés à l’interface locale dans le fichier Compose.

## Mise à niveau PostGIS et OSRM

PostGIS 3.7 distribue le géocodeur TIGER des États-Unis séparément. Les deux bases pilotes contenaient uniquement les données TIGER d’origine, vérifiées contre `template_postgis`. Pour restaurer leurs archives sur cette image, éditer la liste de `pg_restore --list` pour écarter l’extension `postgis_tiger_geocoder`, son commentaire et les objets des schémas `tiger` et `tiger_data`, puis fournir cette liste avec `--use-list`. Conserver les archives complètes.

Pour une installation existante sur PostGIS 3.4, arrêter le web et le worker pendant la bascule. Effectuer un `pg_dump -Fc` de `kours_tn_delivery` et conserver l’archive hors du dépôt. Restaurer avec `pg_restore --exit-on-error --single-transaction` dans une base vide de même nom créée depuis `template0` sur le nouveau volume `kours-tn-delivery_delivery_pg_debian13`. Comparer les tables et vérifier un calcul PostGIS avant de redémarrer le pilote. Le volume historique `kours-tn-delivery_delivery_pg` reste disponible pour un retour à l’ancienne image tant qu’aucune écriture utile n’a été faite dans le nouveau volume.

Utiliser un extrait [Tunisie au format PBF](https://download.geofabrik.de/africa/tunisia.html).

```powershell
./scripts/rebuild-osrm.ps1 -InputPbf chemin/vers/tunisia.osm.pbf
docker compose --profile routing up -d --build routing
```

Le graphe est écrit dans `.osrm/v26.11.0`. Pour le rafraîchir, produire le nouvel extrait dans un dossier séparé, le vérifier puis basculer le montage. Les images PostGIS et OSRM utilisent une base Debian 13 épinglée et appliquent les mises à jour système à la construction. Utiliser `docker compose --profile routing build --no-cache db routing` pour récupérer de nouveaux correctifs.

Le Dockerfile PostGIS recompile le paquet Debian `libxml2` avec le correctif de sécurité de Canonical pour `CVE-2026-6653`. Le paquet local porte le suffixe `+kours1` et conserve le nom de bibliothèque `libxml2.so.2` attendu par PostgreSQL et PostGIS. Revenir au paquet Debian standard une fois le correctif disponible dans Trixie. [Suivi Debian](https://security-tracker.debian.org/tracker/CVE-2026-6653) · [Avis Canonical](https://ubuntu.com/security/CVE-2026-6653)

Le scan Debian brut peut encore signaler cette CVE, car il consulte le suivi du paquet officiel Trixie. Le document OpenVEX indique le correctif pour la version exacte du paquet recompilé sur AMD64.

```powershell
trivy image --vex infra/postgis/trivy.openvex.json kours-postgis:16-debian13
```

## Builds mobiles

```powershell
npm run mobile:prepare -- customer android ios
npm run mobile:prepare -- courier android ios
```

Compiler `:app:assembleDebug` dans `native/customer/android` et `native/courier/android`. Pour un test USB sur Android, utiliser `adb reverse tcp:3001 tcp:3001`. Utiliser `VITE_DELIVERY_API_URL` pour embarquer une autre origine. Pour un build distribué, utiliser l’origine HTTPS du pilote et signer avec le profil de la plateforme. Compiler et signer les projets iOS sur macOS avec Xcode.
