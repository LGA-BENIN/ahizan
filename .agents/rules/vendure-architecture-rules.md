# AHIZAN Marketplace — Règles d'Architecture et Standards Vendure v3

## 1. Principe Fondamental et Règle d'Or : "Construire AVEC Vendure, JAMAIS en Surcouche Artificielle"
Le projet AHIZAN repose intégralement sur **Vendure v3**. Tout développeur ou agent IA travaillant sur ce projet DOIT respecter cette directive absolue :

> **RÈGLE D'OR** : Toujours prioriser, exploiter et construire **AVEC le cœur et les fonctionnalités natives de Vendure** (endpoints, services, mutations, événements, plugins, indexeurs), et **JAMAIS CONTRE lui** par des surcouches artificielles, des tables redondantes ou des contournements SQL isolés.

### Pourquoi ce principe est obligatoire :
1. **Interconnexion native** : Vendure est un système e-commerce hautement optimisé et interconnecté (recherche, gestion des stocks, lignes de commande, factures, transactions, fulfillment). Utiliser les champs natifs (ex: `ProductVariant.sku` comme référence officielle unique) permet à tous les sous-systèmes de fonctionner immédiatement sans latence ni synchronisation fragile.
2. **Performances & Fiabilité** : Évite les requêtes N+1, les bugs de cache/indexation et les anomalies de schéma lors des montées de version.
3. **Pérennité du code** : Toute logique implémentée via les services Vendure (`ProductVariantService`, `ProductService`, `OrderService`, `StockLevelService`, `JobQueueService`, `EventBus`) hérite des validations, des hooks transactionnels et de la sécurité native.

Avant d'écrire ou modifier du code :
1. **Vérifier ce que Vendure propose nativement** pour le besoin (schéma GraphQL, services existants, options de configuration, extensions de plugins).
2. **Utiliser les abstractions natives Vendure** :
   - `ProductVariant.sku` comme référence unique officielle de déclinaison / inventaire.
   - `TransactionalConnection` & `RequestContext` pour toutes les opérations DB.
   - `EventBus` pour la communication asynchrone / découplée.
   - `JobQueueService` pour les tâches en arrière-plan (au lieu de timeouts ou cron externes).
   - `CustomFields` pour étendre les entités existantes sans casser le schéma TypeORM standard.
   - `Plugins` Vendure pour encapsuler de nouvelles fonctionnalités (Services, Resolvers GraphQL, Entities, Strategies).
   - `Channels` et `Roles/Permissions` pour l'isolation multi-vendeurs et la multi-boutique.

---

## 2. Multi-Vendor Marketplace (Modèle Officiel Vendure)
Vendure implémente le modèle multi-vendeur via :
- **Entité `Seller`** : Représente chaque vendeur/marchand.
- **Entité `Channel`** : Chaque vendeur a son propre `Channel` associé à son `Seller`, avec son propre slug/token de channel (`vendure-token` header).
- **Isolation des Données** : Les produits, variantes, commandes et stocks assignés au Channel d'un vendeur sont automatiquement filtrés par le `ChannelService` et les `RequestContext` channel-aware.
- **Multi-Vendor Order Processing** : Gestion des commandes multi-vendeurs avec partitionnement automatique ou fulfillment séparé par vendeur via les strategies de commande (`OrderSellerStrategy`, `ShippingLineAssignmentStrategy`).

---

## 3. Services et Couche Données Vendure
- **`RequestContext` obligatoire** : Toujours passer le `ctx: RequestContext` dans toutes les méthodes de service et appels `connection.getRepository(ctx, Entity)`.
- **Transactions** : Utiliser `this.connection.withTransaction(ctx, async ctx => { ... })` pour garantir l'atomicité.
- **Hydration d'entités** : Utiliser `EntityHydrator` (`this.entityHydrator.hydrate(ctx, entity, { relations: [...] })`) pour charger proprement les relations sans requêtes N+1.
- **Requêtes personnalisées avec pagination** : Utiliser `ListQueryBuilder` pour construire des listes paginées/filtrées/triées conformes aux standards GraphQL Vendure.

---

## 4. Extensions GraphQL & Dashboard
- **Extension du Schéma GraphQL** : Définir les types et mutations dans `schema.graphql` ou `gql` tag, puis implémenter les Resolvers avec `@Resolver()`, `@Query()`, `@Mutation()`, `@Ctx()`, et `@Args()`.
- **Permissions** : Protéger chaque mutation/query avec `@Allow(Permission.SuperAdmin)` ou une permission personnalie `@Allow(CustomPermission.VendorAccess)`.
- **Dashboard UI** : Développer les extensions Dashboard via `@vendure/dashboard` (Vite/React) en utilisant les composants de formulaire officiels, `CustomFieldControl`, et les hooks d'API GraphQL.

---

## 5. Storefront & Seller App Integration
- **Storefront (Client)** : Consomme l'API `/shop-api` avec le header de Channel par défaut ou dynamique.
- **Espace Vendeur (Seller)** : Consomme l'API `/admin-api` avec le header `vendure-token: <channel-token>` du vendeur et le token d'authentification vendeur.
- **Codegen** : Toujours exécuter ou maintenir à jour le GraphQL Codegen pour garantir un typage TypeScript strict côté frontend et backend.

---

## 6. Exploitation Production, Docker, PostgreSQL & Qualité Code

### A. Déploiement Docker & Nginx Proxy
1. **Rafraîchissement DNS `nginx-proxy` obligatoire** : `nginx-proxy` met en cache les IP des conteneurs au démarrage. Après tout `docker compose up -d` recréant `vendure`, `storefront`, `seller` ou `auth`, exécuter impérativement :
   ```bash
   docker exec nginx-proxy nginx -s reload
   ```
   Sans cela, les appels vers `/assets/*`, `/shop-api` ou `/admin-api` risquent de renvoyer `500` ou `504`.
2. **Builds Next.js `standalone`** : `Storefront`, `seller` et `auth` doivent conserver `output: 'standalone'` dans `next.config.ts`, avec des Dockerfiles ne copiant que `public/`, `.next/standalone` et `.next/static` afin de maintenir une empreinte RAM minimale (~30–60 MiB par conteneur).
3. **Worker Vendure dédié** : Les tâches `JobQueue` tournent dans le conteneur `vendure_worker` (`ahizan_worker` via `npm run start:worker`). Ne pas réintroduire `child_process.fork()` dans `backend/src/index.ts`.

### B. PostgreSQL, Indexation & Migrations
1. **Limite B-tree PostgreSQL (8 191 octets)** : Ne jamais poser d'index B-tree sur des colonnes texte potentiellement longues (ex. `search_index_item.description`, champs `simple-json`, descriptions produits), sous peine d'erreur `54000` bloquant le `JobQueue` `update-search-index`. Utiliser `pg_trgm` (`USING gin (<colonne> gin_trgm_ops)`).
2. **Intégrité `simple-json` & Migrations** : Toute évolution de schéma ou correction de données doit passer par une migration TypeORM idempotente dans `backend/src/migrations/` (`DB_SYNCHRONIZE=false` en production).

### C. Qualité Code & Checklist Avant Production
1. **Gestion d'erreurs & Logs** : Interdiction des `catch (...) {}` silencieux et des `console.log` en production backend — utiliser `Logger` de `@vendure/core` avec un contexte explicite.
2. **Validation pré-déploiement** :
   - `backend` : `npm run build` (`tsc`) doit passer avec `exit 0`.
   - `docker-compose.yml` : `docker compose config --quiet` doit passer avec `exit 0`.
   - Après redémarrage : vérifier `docker ps`, `docker stats --no-stream`, les logs de `ahizan_backend` / `ahizan_worker` (aucune erreur `54000` ni `TypeORM Patch`), et tester les URLs publiques (`ahizan.com`, `seller.ahizan.com`, `administrator.ahizan.com`, `api.ahizan.com/health`, `auth.ahizan.com`, `ai.ahizan.com/api/health`).
