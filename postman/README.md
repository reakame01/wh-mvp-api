# Postman — Auth & RBAC smoke tests

Files for manual runs in Postman Desktop and for CI (Jenkins Postman CLI).

## Cloud (already created via Postman MCP)

| Resource | ID / link |
|----------|-----------|
| Workspace **Warehouse MVP** | `3bdd4302-3f1f-4865-8bb5-d0999eff8c57` |
| Collection **Warehouse MVP — Auth & RBAC** | `5006774-8ff6c4f4-df03-4401-b7ce-e7012fc6d2bd` |
| Collection **Warehouse MVP — Warehouses & Locations** | `5006774-ed915980-6124-403f-9a02-065828b24473` |
| Collection **Warehouse MVP — Catalog** | import `warehouse-catalog.postman_collection.json` (Cloud sync optional) |
| Collection **Warehouse MVP — Customers** | import `Warehouse MVP — Customers.postman_collection.json` (Cloud sync optional) |
| Collection **Warehouse MVP — Sales Orders** | import `Warehouse MVP — Sales Orders.postman_collection.json` (Cloud sync optional) |
| Collection **Warehouse MVP — SO Allocation** | import `Warehouse MVP — SO Allocation.postman_collection.json` (Cloud sync optional) |
| Collection **Warehouse MVP — SO Pick & Ship** | import `Warehouse MVP — SO Pick & Ship.postman_collection.json` (Cloud sync optional) |
| Collection **Warehouse MVP — Transfers** | import `Warehouse MVP — Transfers.postman_collection.json` (Cloud sync optional) |
| Collection **Warehouse MVP — Transfer Dispatch & Receive** | import `Warehouse MVP — Transfer Dispatch & Receive.postman_collection.json` (Cloud sync optional) |
| Collection **Warehouse MVP — Deactivation Guard** | import `Warehouse MVP — Deactivation Guard.postman_collection.json` (Cloud sync optional) |
| Collection **Warehouse MVP — Dashboard** | import `Warehouse MVP — Dashboard.postman_collection.json` (Cloud sync optional) |
| Collection **Warehouse MVP — Stock Adjustments** | `5006774-d687351b-7829-4fd0-9cfd-125e00f0a4f5` |
| Collection **Warehouse MVP — Stock Read APIs** | `5006774-5c35ec5d-4fa6-42b6-a488-9fb87889f4fe` |
| Environment **Local (localhost:3000)** | `5006774-8bbc867c-e099-4fd4-8bd7-a68c24db19a5` |
| Open in app | [Warehouse MVP workspace](https://web.postman.co/workspace/3bdd4302-3f1f-4865-8bb5-d0999eff8c57) |

### One-click run (Desktop / Web)

1. Start API on `:3000` (`migrate deploy` + `db seed` + `start:dev`)
2. Open workspace → select env **Local (localhost:3000)**
3. Open collection → **Run** (Collection Runner) → **Run Warehouse MVP — Auth & RBAC**

| File | Purpose |
|------|---------|
| `warehouse-auth.postman_collection.json` | Auth/RBAC smoke (repo mirror) |
| `warehouse-locations.postman_collection.json` | Warehouses/locations smoke (repo mirror) |
| `warehouse-catalog.postman_collection.json` | Categories/suppliers/products smoke (repo mirror) |
| `Warehouse MVP — Customers.postman_collection.json` | Customer create, list, get, deactivate, and staff 403 smoke (repo mirror) |
| `Warehouse MVP — Sales Orders.postman_collection.json` | Sales order create, replay, confirm, cancel, list, get, and staff 403 smoke (repo mirror) |
| `Warehouse MVP — SO Allocation.postman_collection.json` | Allocate, pick list, release on cancel, reserved adjustment, and staff 403 smoke (repo mirror) |
| `Warehouse MVP — SO Pick & Ship.postman_collection.json` | Pick, ship with ISSUE, viewer 403, and cancel-after-ship smoke (repo mirror) |
| `Warehouse MVP — Transfers.postman_collection.json` | Transfer create, replay, same-warehouse, bad bin, cancel, list, get, and staff 403 smoke (repo mirror) |
| `Warehouse MVP — Transfer Dispatch & Receive.postman_collection.json` | Dispatch, receive, viewer 403, repeat and cancel 409, and short-stock 409 smoke (repo mirror) |
| `Warehouse MVP — Deactivation Guard.postman_collection.json` | Deactivate blocked by stock or an open purchase order, rename while stock remains, staff 403, then deactivate after the holds are cleared (repo mirror) |
| `Warehouse MVP — Dashboard.postman_collection.json` | Standard cost, dashboard value, latest movement, invalid cost, unknown warehouse, missing token, and viewer read (repo mirror) |
| `warehouse-stock-adjustments.postman_collection.json` | Stock adjustment + idempotency smoke (repo mirror) |
| `warehouse-stock-read.postman_collection.json` | Stock balances + movements read smoke (repo mirror) |
| `local.postman_environment.json` | Local env (`baseUrl`, admin creds) |
| `Jenkinsfile` | Sample Jenkins pipeline using Postman CLI |

## Run from JSON import (offline)

1. Start API: Postgres up → `npx prisma migrate deploy && npx prisma db seed` → `npm run start:dev`
2. Postman → **Import** both JSON files in this folder
3. Select environment **Warehouse MVP Local**
4. Run collection (**Runner** → select collection → Run)

## Run with Postman CLI (local)

```bash
# install CLI once: https://learning.postman.com/docs/postman-cli/postman-cli-installation/
postman collection run postman/warehouse-auth.postman_collection.json \
  -e postman/local.postman_environment.json \
  --env-var "baseUrl=http://localhost:3000" \
  --env-var "adminEmail=admin@warehouse.local" \
  --env-var "adminPassword=ChangeMeAdmin123!"
```

## Jenkins

1. Create a Pipeline job pointing at `postman/Jenkinsfile` (or copy its contents)
2. Set tool name `YOUR_NODEJS_TOOL_NAME` to match Jenkins Node.js installation
3. Ensure the API under test is reachable from the agent (`BASE_URL` parameter)
4. Prefer **local collection file** in-repo (no cloud UUID required)

To mirror Postman’s cloud sample instead: publish the collection, then uncomment the Login + cloud UUID stages and set `POSTMAN_API_KEY`.

## What the collection checks

1. Admin login → tokens  
2. `GET /auth/me` includes `users:write`  
3. Admin creates a Manager (unique email each run)  
4. Manager login  
5. Manager `POST /users` → `403 AUTH_FORBIDDEN`  
6. Refresh rotates; old refresh → `401`  
7. Logout → `204`
