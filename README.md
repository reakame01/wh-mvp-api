# wh-mvp-api

Warehouse management MVP API (portfolio / interview demo).

**Stack:** NestJS · Prisma · PostgreSQL · Docker  
**Architecture:** pragmatic Clean Architecture (`domain` / `application` / `infrastructure` / `presentation`)

Companion UI: [wh-mvp-ui](https://github.com/reakame01/wh-mvp-ui)

## Quick start

### Prerequisites

- Node.js 22+
- Docker Desktop (for PostgreSQL)

### 1. Environment

```bash
cp .env.example .env
```

### 2. Start PostgreSQL

```bash
docker compose up -d postgres
```

### 3. Install, migrate, seed, run

```bash
npm install
npx prisma migrate deploy
npx prisma db seed
npm run start:dev
```

- Health: [http://localhost:3000/health](http://localhost:3000/health)
- Default seeded admin (local/demo only):
  - Email: `admin@warehouse.local`
  - Password: `ChangeMeAdmin123!`

### Full stack in Docker (API + Postgres)

```bash
cp .env.example .env
docker compose up --build
```

Optional Redis + RabbitMQ (later tiers):

```bash
docker compose --profile full up -d
```

## Auth & RBAC (Stage 2)

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| POST | `/auth/login` | public | `{ email, password }` → access + refresh |
| POST | `/auth/refresh` | public | rotate refresh token |
| POST | `/auth/logout` | Bearer | revoke refresh |
| GET | `/auth/me` | Bearer | profile + permission codes for role |
| POST | `/users` | `users:write` | create user (Admin in seed matrix) |

Access JWT ~15m; refresh ~7d. Only the refresh-token hash is stored.

Guards accept an access JWT after the signature, the expiry, and `typ = access`. They do not load the user. A deactivated account can keep calling APIs until that access token expires. `GET /auth/me` and `POST /auth/refresh` do load the user and reject an inactive account.

Refresh rotation is two writes, not one transaction: insert the new refresh row, then revoke the old row. Two overlapping refreshes of the same token can both pass the lookup. Login stores the refresh token and `AUTH_LOGIN_SUCCEEDED` in one transaction. Logout revokes the refresh token and writes `AUTH_LOGOUT` in one transaction.

`users:*` is Admin only. `audit:read` is Manager and Admin. Every `*:read` code is Viewer, Staff, Manager, and Admin. `outbound:fulfil` and `transfer:fulfil` are Staff, Manager, and Admin. Other write codes are Manager and Admin. Guards use `@RequirePermissions('…')`. The role map is loaded from `permissions` and `role_permissions` on boot.

## Master data — Warehouses & Locations (Stage 2.3)

| Method | Path | Permission | Notes |
|--------|------|------------|-------|
| GET | `/warehouses` | `warehouses:read` | paginated list (`page`, `pageSize`, `search`, `sort`, `isActive`) |
| POST | `/warehouses` | `warehouses:write` | create |
| GET | `/warehouses/:id` | `warehouses:read` | detail |
| PATCH | `/warehouses/:id` | `warehouses:write` | update / soft deactivate (`isActive`) |
| GET | `/warehouses/:warehouseId/locations` | `locations:read` | locations under warehouse |
| GET/POST | `/locations` | `locations:read` / `write` | list (filter `warehouseId`) / create |
| GET/PATCH | `/locations/:id` | `locations:read` / `write` | detail / update (tree parent, no cycles) |

Location codes are unique per warehouse. Deactivating a warehouse is blocked while it still has active locations.

## Master data — Catalog (Stage 2.4)

| Method | Path | Permission | Notes |
|--------|------|------------|-------|
| GET/POST | `/categories` | `categories:read` / `write` | list / create |
| GET/PATCH | `/categories/:id` | `categories:read` / `write` | detail / update; deactivate blocked if active products |
| GET/POST | `/suppliers` | `suppliers:read` / `write` | list / create |
| GET/PATCH | `/suppliers/:id` | `suppliers:read` / `write` | detail / update / soft deactivate |
| GET/POST | `/products` | `products:read` / `write` | list (`categoryId`, `search` on sku/name/barcode) / create |
| GET/PATCH | `/products/:id` | `products:read` / `write` | detail / update; blank barcode → null; `reorderPoint` and optional `standardCost` as decimal strings |
| GET/POST | `/customers` | `customers:read` / `write` | list / create |
| GET/PATCH | `/customers/:id` | `customers:read` / `write` | detail / update / soft deactivate |

SKU and codes are trimmed/uppercased. Product create/activate requires an **active** category.

## Deactivation guard (Stage 7.5)

`PATCH /products/:id` or `PATCH /locations/:id` with `isActive: false` is rejected while the row is still active and still has stock. Other field changes, re-activation, and deactivating a row that is already inactive are unchanged.

| Code | When | `details` |
|------|------|-----------|
| `409 PRODUCT_HAS_STOCK` | any balance has `onHand` or `reserved` above zero, or a transfer `IN_TRANSIT` line names the product | `{ onHand, reserved, inTransit }` decimal strings |
| `409 LOCATION_HAS_STOCK` | same for the bin; in-transit counts only when the bin is the destination | same |
| `409 PRODUCT_HAS_OPEN_PURCHASE_ORDERS` | a purchase order in `ORDERED` or `PARTIALLY_RECEIVED` still has `receivedQty < orderedQty` for the product, and there is no stock hold | `{ count, purchaseOrderIds }` (at most 10 ids) |

Stock is checked first, so a product with both stock and an open purchase order returns `PRODUCT_HAS_STOCK`. A rejected deactivation writes no audit row. A successful one writes `PRODUCT_UPDATED` or `LOCATION_UPDATED` with `isActive` true → false.

Goods receipts, adjustments, transfer dispatch, transfer receive, and allocation lock the product and bin with `FOR SHARE` and decide `isActive` from that locked read. Dispatch also rejects an inactive destination bin with `409 LOCATION_INACTIVE` (the transfer stays `DRAFT`). Receive still accepts an inactive destination so in-transit stock can land.

## Dashboard (Stage 7.6)

`GET /dashboard/summary` (`stock:read`, every role) returns one snapshot: on-hand value, in-transit value, up to 10 low-stock products, the 10 latest movements, and open document counts. Optional `warehouseId` limits balances, low stock, movements, sales orders, and transfers. Purchase-order counts stay global because a purchase order has no warehouse. An unknown id is `404 WAREHOUSE_NOT_FOUND`. Any other query key is `400`.

`standardCost` is a reference unit cost on the product (decimal string, at most 4 places, default `0.0000`). Stock value is `on_hand × standardCost`, including inactive bins and inactive products, rounded half-up to cents. It is not a costing method and receipts do not change it.

Dashboard low stock is per product: active products with `reorderPoint > 0` whose available quantity in active bins is at or below that point. `GET /stock/balances?lowStock=true` stays per bin (`on_hand <= reorder_point`).

## Stock ledger (Stage 3)

Schema: append-only `stock_movements` + `stock_balances` projection (ADR 0003).

| Method | Path | Permission | Notes |
|--------|------|------------|-------|
| POST | `/stock/adjustments` | `stock:write` | `Idempotency-Key` required. Exactly one of `quantityDelta` or `countedQuantity`, plus `reasonCode` (`DAMAGED`, `LOST`, `MISCOUNT`, `FOUND`, `OTHER`). `note` is required for `OTHER` |
| POST | `/stock/adjustments/:movementId/reversal` | `stock:write` | reverse one plain `ADJUSTMENT`. `note` is required (1–500). No client idempotency header; the stored key is `reversal:<movementId>` |
| GET | `/stock/balances` | `stock:read` | paginated; filters `productId` / `locationId` / `warehouseId` / `lowStock` |
| GET | `/stock/balances/:productId/:locationId` | `stock:read` | `404 STOCK_BALANCE_NOT_FOUND` if no row |
| GET | `/stock/movements` | `stock:read` | paginated ledger; filters include every `type` and `reasonCode`, plus `createdFrom` / `createdTo` |
| GET | `/stock/movements/:id` | `stock:read` | one movement, including reversal links; `404 STOCK_MOVEMENT_NOT_FOUND` |

- **201** first adjustment; **200** when the same user repeats the same key and body. A reused key with a different body is `409 STOCK_IDEMPOTENCY_MISMATCH`.
- A client key must not be blank, longer than 128 characters, or start with `grn:`, `ship:`, `transfer-out:`, `transfer-in:`, or `reversal:`.
- `available` = `onHand - reserved`. Allocation raises `reserved`. `onHand` cannot fall below `reserved` (`409 STOCK_INSUFFICIENT`).
- A counted quantity equal to on-hand is `409 STOCK_NO_VARIANCE`. A second reversal of the same adjustment is `409 STOCK_ADJUSTMENT_ALREADY_REVERSED`. A receipt, issue, or transfer movement is `409 STOCK_ADJUSTMENT_NOT_REVERSIBLE`.
- DB CHECKs and an immutability trigger block updates and deletes of movements.

## Inbound — Purchase orders and goods receipts

`DRAFT` → submit `ORDERED` → partial receipt `PARTIALLY_RECEIVED` → `RECEIVED`. Cancel is only before any receipt.

| Method | Path | Permission | Notes |
|--------|------|------------|-------|
| POST | `/purchase-orders` | `inbound:write` | `Idempotency-Key`; creates `DRAFT` |
| POST | `/purchase-orders/:id/submit` | `inbound:write` | `DRAFT` → `ORDERED` |
| POST | `/purchase-orders/:id/cancel` | `inbound:write` | only before any goods receipt |
| GET | `/purchase-orders` | `inbound:read` | `status`, `supplierId`, plus the shared list query |
| GET | `/purchase-orders/:id` | `inbound:read` | header and lines |
| POST | `/goods-receipts` | `inbound:write` | `Idempotency-Key`; partial receipt posts `RECEIPT` in the same transaction. Over-receipt is rejected |
| GET | `/goods-receipts` | `inbound:read` | filter `purchaseOrderId` |
| GET | `/goods-receipts/:id` | `inbound:read` | one receipt |

Create replay of the same key and body returns **200** instead of **201**.

## Outbound — Sales orders

`DRAFT` → `CONFIRMED` → `ALLOCATED` → `PICKED` → `SHIPPED`. Allocation is all-or-nothing: the API chooses bins in the order's warehouse and raises `reserved`. Ship posts `ISSUE` for the full order and consumes the reservation. Pick and ship require `outbound:fulfil` (Staff, Manager, Admin).

| Method | Path | Permission | Notes |
|--------|------|------------|-------|
| POST | `/sales-orders` | `outbound:write` | `Idempotency-Key`; creates `DRAFT` |
| POST | `/sales-orders/:id/confirm` | `outbound:write` | `DRAFT` → `CONFIRMED` |
| POST | `/sales-orders/:id/allocate` | `outbound:write` | reserve available stock, or reject the whole order |
| POST | `/sales-orders/:id/pick` | `outbound:fulfil` | `ALLOCATED` → `PICKED` |
| POST | `/sales-orders/:id/ship` | `outbound:fulfil` | `PICKED` → `SHIPPED`; posts `ISSUE` |
| POST | `/sales-orders/:id/cancel` | `outbound:write` | releases an active reservation when the status allows cancel |
| GET | `/sales-orders` | `outbound:read` | `status`, `customerId`, `warehouseId` |
| GET | `/sales-orders/:id` | `outbound:read` | header, lines, allocations |
| GET | `/sales-orders/:id/pick-list` | `outbound:read` | bins to pick |

## Transfers

One flow for a move inside a warehouse and a move between warehouses. The client chooses the source and destination bins. `DRAFT` → dispatch `IN_TRANSIT` → receive `RECEIVED`. Dispatch posts `TRANSFER_OUT` and does not reserve stock. Receive posts `TRANSFER_IN` for the full quantity. Cancel is only from `DRAFT`. Dispatch and receive require `transfer:fulfil`.

| Method | Path | Permission | Notes |
|--------|------|------------|-------|
| POST | `/transfers` | `transfer:write` | `Idempotency-Key`; creates `DRAFT` |
| POST | `/transfers/:id/dispatch` | `transfer:fulfil` | all-or-nothing against `available`; posts `TRANSFER_OUT` |
| POST | `/transfers/:id/receive` | `transfer:fulfil` | full receipt only; posts `TRANSFER_IN` |
| POST | `/transfers/:id/cancel` | `transfer:write` | `DRAFT` only |
| GET | `/transfers` | `transfer:read` | `status`, `fromWarehouseId`, `toWarehouseId`, `productId`. `fromWarehouseId` and `toWarehouseId` are combined with AND |
| GET | `/transfers/:id` | `transfer:read` | header and lines |

In-transit quantity is the lines of transfers in `IN_TRANSIT`, not a balance column.

## Audit log (Stage 7.2–7.4)

`audit_logs` is append-only. A database trigger rejects `UPDATE` and `DELETE` with `AUDIT_LOG_IMMUTABLE`. The actor's role is copied from the JWT at write time. `audit:read` is granted to Manager and Admin only (re-run `npm run prisma:seed` on an existing database to grant it).

| Method | Path | Permission | Notes |
|--------|------|------------|-------|
| GET | `/audit-logs` | `audit:read` | filters `entityType`, `entityId`, `actorUserId`, `action`, `requestId`, `from` (inclusive), `to` (exclusive); sort `occurredAt` (default desc) |
| GET | `/audit-logs/:id` | `audit:read` | `404 AUDIT_LOG_NOT_FOUND` |

A successful stock, document, or master-data write inserts exactly one audit row in the same transaction. A replay or a rejected request inserts none, and a unique-constraint conflict rolls the audit row back with the write. `writeAudit` rejects an action that does not belong to the entity type (`AUDIT_ACTION_ENTITY_MISMATCH`) and rolls the transaction back.

A master-data PATCH stores only the fields the client sent. Sending the same value still writes a row. An empty body writes `before` and `after` as `{}`. Deactivating stores `isActive: false` plus any other fields sent in that request.

Login failure is committed in its own transaction, then the response stays `401 AUTH_INVALID_CREDENTIALS` for an unknown email, an inactive user, and a wrong password. The audit metadata is `{ email, reason }` with `reason` of `UNKNOWN_EMAIL`, `USER_INACTIVE`, or `INVALID_CREDENTIALS`. An unknown email has a null actor and a null `entityId`. Logout writes `AUTH_LOGOUT` on every `204`, in the same transaction as the revoke, even when no refresh token is revoked. Refresh rotation writes nothing.

| Write | Action |
|-------|--------|
| Adjustment / reversal | `STOCK_ADJUSTED` / `STOCK_ADJUSTMENT_REVERSED` |
| Purchase order create / submit / cancel | `PURCHASE_ORDER_CREATED` / `SUBMITTED` / `CANCELLED` |
| Goods receipt | `GOODS_RECEIPT_RECORDED` |
| Sales order create / confirm / allocate / pick / ship / cancel | `SALES_ORDER_CREATED` / `CONFIRMED` / `ALLOCATED` / `PICKED` / `SHIPPED` / `CANCELLED` |
| Transfer create / dispatch / receive / cancel | `STOCK_TRANSFER_CREATED` / `DISPATCHED` / `RECEIVED` / `CANCELLED` |
| Category, supplier, customer, warehouse, location, product create / update | `{TYPE}_CREATED` / `{TYPE}_UPDATED` |
| User create | `USER_CREATED` (`email`, `role`, `isActive` only) |
| Login success / failure | `AUTH_LOGIN_SUCCEEDED` / `AUTH_LOGIN_FAILED` |
| Logout | `AUTH_LOGOUT` |

Writes that post a movement or change `reserved` store stock effects. One entry per bin, sorted by `productId` then `locationId`. Quantities are 4-place strings. A bin created in that write starts from zero.

```json
"metadata": {
  "balances": [
    {
      "productId": "…",
      "locationId": "…",
      "before": { "onHand": "10.0000", "reserved": "2.0000" },
      "after": { "onHand": "7.0000", "reserved": "2.0000" }
    }
  ],
  "movementIds": ["…"]
}
```

## Observability (Stage 7.1)

Every response, including `401`, `403`, and `404`, carries `X-Request-Id`. A valid request header (`^[A-Za-z0-9._-]{1,128}$`) is echoed; anything else is replaced with a UUID. One JSON access line is written when the response finishes. It never includes headers, the body, or the query string.

```json
{"requestId":"order-sync.2026-12-05_01","method":"GET","path":"/stock/balances","status":200,"durationMs":12.4,"userId":"8c0e…"}
```

## Scripts

| Script | Description |
|--------|-------------|
| `npm run start:dev` | Watch mode |
| `npm run build` | Compile (`dist/main.js`) |
| `npm test` | Unit tests |
| `npm run test:cov` | Coverage (domain/application + filters/guards; HTTP via Postman) |
| `npm run test:integration` | Real Postgres: parallel stock adjustments never go negative |
| `npm run lint` | ESLint |
| `npm run prisma:deploy` | Apply migrations |
| `npm run prisma:seed` | Seed permissions, role grants, and the admin user |

## Project layout

```
src/
  domain/           # entities, errors, roles
  application/      # use cases + ports
  infrastructure/   # Prisma, bcrypt, JWT
  presentation/     # HTTP controllers, guards, DTOs
```

## License

UNLICENSED — portfolio demo, not a commercial product.
