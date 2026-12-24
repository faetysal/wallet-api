# Wallet & Transaction Service

Node.js/Express and PostgreSQL service for NGN wallets, transfers, external deposits and transaction history. The service uses PostgreSQL transactions, double-entry ledger postings and idempotency controls to maintain financial consistency.

## Local setup

Prerequisites: Node.js 20+ (recommended), npm, Docker Compose or PostgreSQL 14+ (recommended), a shell supporting `source`, and OpenSSL for the signed webhook example.

```bash
npm install
```

Dependencies include Express, pg, dotenv, Zod, Helmet and node-pg-migrate. Create `.env` (or copy `.env.example` if available):

```dotenv
PORT=3000
DATABASE_URL=postgresql://wallet_app:YOUR_PASSWORD@localhost:5432/wallet_db
PAYMENTX_WEBHOOK_SECRET=replace-with-local-secret
```

Match the password and port to your Compose configuration.

```bash
npm run db:up
set -a
source .env
set +a
npm run migrate:up
npm start
```

The API checks database connectivity on startup. Verify with `curl http://localhost:3000/health`. Use `npm run db:logs` for database logs and `npm run db:down` to stop the local database.

### Seed data and worker

Create customers and wallets through the API. To fund a wallet, prepare a pending deposit fixture and submit a signed webhook. Do not directly update wallet balances, as this bypasses the ledger.

The outbox schema is available, but a standalone worker and repeatable seed command are not yet implemented.

Run the reconciliation script to check wallet balances and ledger consistency:

```bash
npm run reconcile
```

## Automated integration tests

The integration suite uses Node.js's built-in test runner, Supertest and a real PostgreSQL database. It covers customer and wallet creation, transfers, insufficient funds, concurrent spending, opposing transfers, idempotency, signed webhooks and duplicate events, customer scoping, pagination, ledger constraints, rollback, outbox records and reconciliation. Worker execution is not covered.

### Setup and execution

Run these commands from the repository root. Node.js 20.6+ is required for `--env-file`.

1. Ensure `tests/wallet.integration.test.js` is present in the repository root's `tests/` directory, alongside `src/` and `migrations/`. Install the test dependency:

   ```bash
   npm install --save-dev supertest
   npm run db:up
   ```

2. Create a dedicated test database once (adjust the container name and database user if necessary):

   ```bash
   docker exec -it wallet-db psql -U wallet_app -d wallet_db -c 'CREATE DATABASE wallet_test;'
   ```

   If the database role lacks permission, use a local database administrator.

3. Create `.env.test` in the repository root and replace the password with the local database password:

   ```dotenv
   TEST_DATABASE_URL=postgresql://wallet_app:YOUR_PASSWORD@localhost:5432/wallet_test
   ```

   Add `.env.test` to `.gitignore`. The test suite supplies its own local webhook secret.

4. Apply the migrations to the test database:

   ```bash
   set -a
   source .env.test
   set +a
   DATABASE_URL="$TEST_DATABASE_URL" npm run migrate:up
   ```

5. Add this entry to the existing `scripts` object in `package.json`:

   ```json
   "test": "node --env-file=.env.test --test --test-concurrency=1 tests/wallet.integration.test.js"
   ```

6. Execute the suite:

   ```bash
   npm test
   ```

The API and worker do not need to be started separately. `src/app.js` must export the Express application without listening on a port, and `src/config/database.js` must export the PostgreSQL pool. The pool must allow at least two connections for concurrency tests. Environment loading must not override the test database URL.

**Database safety:** The suite truncates tables before each test and injects database failures. Use only a disposable database named `wallet_test`, never a database containing valuable data. Fixtures are created automatically; no manual seed data is required. The tests run serially at suite level, while individual concurrency cases submit simultaneous requests.

The suite is provided for local verification; passing results and throughput have not been established here. Concurrent integration tests are not a substitute for performance benchmarks.

## API overview

REST API for customer management, NGN wallets, transfers, transaction history and external payment notifications.

**Base URL:** `http://localhost:3000`

- JSON requests use `Content-Type: application/json`.
- Resource identifiers are UUIDs.
- Monetary amounts are integer kobo, represented as strings (e.g. `"25000"` = NGN 250.00).
- Authentication is not implemented. This API is intended for controlled local development and assessment use.

## Endpoint reference

| Method | Path | Required special header |
|---|---|---|
| POST | `/customers` | — |
| POST | `/wallets` | — |
| GET | `/wallets/:id` | — |
| GET | `/wallets/:id/balance` | — |
| POST | `/transfers` | `Idempotency-Key` |
| GET | `/transfers/:id` | `X-Customer-Id` |
| GET | `/wallets/:id/transactions` | `X-Customer-Id` |
| POST | `/webhooks/paymentx` | `x-paymentx-signature` |

A supplementary `GET /health` endpoint checks API availability.

## Customer scoping

Transaction detail and wallet history require `X-Customer-Id`, containing a valid customer UUID. The `requireCustomer` middleware validates this header and populates `req.user.customerId`. Existing service queries filter records by the supplied customer's wallet ownership.

This is **customer filtering, not authentication**. A caller can supply another customer's UUID. Do not expose this implementation to untrusted users. Other endpoints are not protected by this middleware. Production access control must derive customer identity from verified credentials.

## 1. Create customer

`POST /customers`

| Field | Type | Required | Validation |
|---|---|---|---|
| email | string | Yes | Valid email, maximum 255 characters |
| firstName | string | Yes | 2–100 characters |
| lastName | string | Yes | 2–100 characters |

```bash
curl -X POST http://localhost:3000/customers \
  -H 'Content-Type: application/json' \
  -d '{"email":"ada@example.com","firstName":"Ada","lastName":"Okafor"}'
```

**201 Created** — customer record including generated ID, names, email and status. Save the returned ID for wallet creation. Email is normalized and unique irrespective of case.

**Errors:** 400 invalid input; 409 duplicate email.

## 2. Create wallet

`POST /wallets`

| Field | Type | Required |
|---|---|---|
| customerId | UUID | Yes |

```bash
curl -X POST http://localhost:3000/wallets \
  -H 'Content-Type: application/json' \
  -d '{"customerId":"CUSTOMER_UUID"}'
```

**201 Created** — wallet record with generated ID, customer association, NGN currency, active status and zero balance. A corresponding ledger account is created atomically.

**Errors:** 400 invalid UUID; 404 customer not found; 409 inactive customer.

## 3. Retrieve wallet

`GET /wallets/:id`

Path parameter `id`: wallet UUID.

```bash
curl http://localhost:3000/wallets/WALLET_UUID
```

**200 OK** — wallet details, including ID, customer association, currency, balance and status.

**Errors:** 400 invalid UUID; 404 wallet not found.

## 4. Retrieve wallet balance

`GET /wallets/:id/balance`

Path parameter `id`: wallet UUID.

```bash
curl http://localhost:3000/wallets/WALLET_UUID/balance
```

**200 OK** — wallet balance in integer kobo and currency. A balance of `"25000"` represents NGN 250.00.

**Errors:** 400 invalid UUID; 404 wallet not found.

## 5. Transfer funds

`POST /transfers`

Required header: `Idempotency-Key` (non-empty, maximum 150 characters).

| Field | Type | Required | Validation |
|---|---|---|---|
| sourceWalletId | UUID | Yes | Source wallet |
| destinationWalletId | UUID | Yes | Must differ from source |
| amount | string | Yes | Positive integer kobo, within PostgreSQL BIGINT range |
| description | string | No | Maximum 500 characters |

```bash
curl -X POST http://localhost:3000/transfers \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: transfer-demo-001' \
  -d '{"sourceWalletId":"SOURCE_WALLET_UUID","destinationWalletId":"DESTINATION_WALLET_UUID","amount":"25000","description":"Demo transfer"}'
```

**Successful response:** transaction details including generated ID/reference, amount, status and wallet associations. The original successful HTTP status and body are stored for idempotent replay.

The transfer updates both balances, writes balanced ledger entries and creates an outbox event in one database transaction. Both wallets must be active and the source must have sufficient funds.

Retry the same normalized request with the same key after a timeout. The service returns the stored response without another debit. The `Idempotent-Replayed` response header indicates replay status. Reusing a key with a different request returns 409. Keys are scoped to the source wallet's customer.

**Errors:** 400 invalid input or missing key; 404 missing wallet; 409 insufficient funds, inactive wallet/customer or conflicting key reuse.

## 6. Retrieve transaction details

`GET /transfers/:id`

Path parameter `id`: transaction UUID (not the business reference).

Required header: `X-Customer-Id`.

```bash
curl http://localhost:3000/transfers/TRANSACTION_UUID \
  -H 'X-Customer-Id: CUSTOMER_UUID'
```

**200 OK** — response envelope containing `success: true` and the transaction in `data`. The supplied customer must own either the source or destination wallet.

**Errors:** 400 missing/invalid customer header or transaction UUID; 404 transaction absent or outside the supplied customer scope.

## 7. Retrieve wallet transaction history

`GET /wallets/:id/transactions`

Path parameter `id`: wallet UUID. Required header: `X-Customer-Id`.

| Query parameter | Type | Default | Description |
|---|---|---|---|
| limit | integer | 20 | Page size, 1–100 |
| cursor | string | omitted | Opaque continuation token from previous page |

```bash
curl 'http://localhost:3000/wallets/WALLET_UUID/transactions?limit=20' \
  -H 'X-Customer-Id: CUSTOMER_UUID'
```

**200 OK** — example response shape (empty history):

```json
{
  "success": true,
  "data": [],
  "pagination": {
    "hasMore": false,
    "nextCursor": null
  }
}
```

History is ordered by creation timestamp and UUID, descending. Entries include transaction details and direction relative to the wallet (credit/debit). When `hasMore` is true, pass `nextCursor` unchanged:

```bash
curl --get 'http://localhost:3000/wallets/WALLET_UUID/transactions' \
  -H 'X-Customer-Id: CUSTOMER_UUID' \
  --data-urlencode 'limit=20' \
  --data-urlencode 'cursor=RETURNED_CURSOR'
```

The existing SQL ownership filter excludes records outside the supplied customer scope; an unmatched wallet may therefore produce an empty page rather than 404. 

**Errors:** 400 missing/invalid customer header, wallet UUID, limit or cursor.

## 8. PaymentX webhook

`POST /webhooks/paymentx`

Required headers: `Content-Type: application/json`, `x-paymentx-signature`.

Example event:

```json
{
  "event_id": "evt_demo_001",
  "event_type": "payment.successful",
  "data": {
    "reference": "DEP-demo-001",
    "amount": "25000",
    "currency": "NGN",
    "status": "successful"
  }
}
```

The reference must match an existing pending deposit with the same amount and currency. There is currently no public deposit-initiation endpoint; prepare the pending deposit using a controlled development fixture before testing.

### Signed request example

Requires OpenSSL and a shell with `PAYMENTX_WEBHOOK_SECRET` set to the API's configured development secret.

```bash
payload='{"event_id":"evt_demo_001","event_type":"payment.successful","data":{"reference":"DEP-demo-001","amount":"25000","currency":"NGN","status":"successful"}}'
signature=$(printf '%s' "$payload" | openssl dgst -sha256 -hmac "$PAYMENTX_WEBHOOK_SECRET" -hex | awk '{print $NF}')
curl -X POST http://localhost:3000/webhooks/paymentx \
  -H 'Content-Type: application/json' \
  -H "x-paymentx-signature: $signature" \
  --data-binary "$payload"
```

The signature must cover the exact transmitted bytes. The PaymentX integration example uses hexadecimal HMAC-SHA256. Verify the actual provider contract before any production integration.

**200 OK** — acknowledged event. Duplicate event IDs do not credit the wallet again. Non-success events and certain reference/amount mismatches may also be acknowledged without posting funds; inspect the payment event processing status for reconciliation.

**Errors:** 400 malformed/invalid event; 401 missing or invalid signature; 500 unexpected processing failure.

## Health check

```bash
curl http://localhost:3000/health
```

Expected: 200 when the API is running. This is not a guarantee that all downstream dependencies are healthy.

## Error handling

| Status | Meaning |
|---|---|
| 400 | Invalid request, missing required header or invalid parameters |
| 401 | Webhook signature verification failed |
| 404 | Resource not found or transaction outside customer scope |
| 409 | Business conflict, duplicate email, insufficient funds or idempotency conflict |
| 500 | Unexpected server/database error |

Typical error envelope:

```json
{
  "success": false,
  "message": "A valid X-Customer-Id header is required"
}
```

Validation failures may include an `errors` array. Do not retry a failed money-moving request with a new idempotency key when the outcome is uncertain.

## Local verification

1. Start PostgreSQL, apply migrations and start the API.
2. Create two customers and one wallet for each; retain their UUIDs.
3. Fund the source wallet through a valid development deposit fixture and signed webhook (do not directly modify wallet balances).
4. Submit a transfer and repeat it with the same idempotency key.
5. Retrieve both wallet balances and verify the transfer is posted once.
6. Retrieve transaction details and wallet history using the relevant `X-Customer-Id` header.
7. Try an unrelated customer UUID against the transaction detail endpoint and verify 404.
8. Run `npm run reconcile` to check wallet and ledger consistency.
## Generate 100,000 realistic transaction records

The data generation script (`src/scripts/generate-history.js`) creates synthetic transaction history for performance testing. By default, it generates 100,000 transactions across 1,000 customers and wallets, covering approximately six months of deposits, successful transfers and failed transfers.

Successful transactions have matching debit and credit ledger entries and corresponding outbox records. Successful deposits also have payment event records. Failed transfers do not change balances or create ledger entries. Amounts are calculated using `BigInt` in integer kobo. The script checks wallet balances against the ledger and verifies transaction postings before committing the dataset.

### Setup and execution

Run the following commands from the repository root.

1. Ensure `src/scripts/generate-history.js` is present. The script uses the existing `pg` and `dotenv` dependencies.
2. Start PostgreSQL and create a dedicated history database (once):

   ```bash
   npm run db:up
   docker exec -it wallet-db psql -U wallet_app -d wallet_db -c 'CREATE DATABASE wallet_history;'
   ```

3. Add the following variable to `.env`, using the local database password:

   ```dotenv
   HISTORY_DATABASE_URL=postgresql://wallet_app:YOUR_PASSWORD@localhost:5432/wallet_history
   ```

4. Apply migrations to the history database:

   ```bash
   set -a
   source .env
   set +a
   DATABASE_URL="$HISTORY_DATABASE_URL" npm run migrate:up
   ```

5. Add this entry to the existing `scripts` object in `package.json`:

   ```json
   "generate-data": "node src/scripts/generate-history.js"
   ```

6. Generate the dataset:

   ```bash
   npm run generate-data
   ```

   A larger dataset can be generated by supplying a transaction count between 100,000 and 1,000,000:

   ```bash
   npm run generate-data -- 250000
   ```

**Database safety:** Use only an empty, disposable database named `wallet_history`. The script refuses to mix generated records with existing application data. Generation runs within a database transaction and inserts history in batches of 500. To generate another dataset, prepare a fresh empty history database and apply migrations again.

### Verify the dataset

Check the number and distribution of generated transactions:

```bash
docker exec -it wallet-db psql -U wallet_app -d wallet_history -c 'SELECT COUNT(*) FROM transactions;'
docker exec -it wallet-db psql -U wallet_app -d wallet_history -c 'SELECT transaction_type, status, COUNT(*) FROM transactions GROUP BY transaction_type, status;'
```

The default run should contain 100,000 transactions. Check for negative balances (expected count: zero):

```bash
docker exec -it wallet-db psql -U wallet_app -d wallet_history -c 'SELECT COUNT(*) FROM wallets WHERE balance < 0;'
```

Run reconciliation and refresh PostgreSQL statistics before performance testing:

```bash
DATABASE_URL="$HISTORY_DATABASE_URL" npm run reconcile
docker exec -it wallet-db psql -U wallet_app -d wallet_history -c 'ANALYZE;'
```

To run the API against this dataset, stop the existing API instance and start it with the history database URL:

```bash
DATABASE_URL="$HISTORY_DATABASE_URL" npm start
```

These commands assume environment loading does not override an explicitly supplied `DATABASE_URL`. The generator inserts synthetic records directly into PostgreSQL; it does not exercise API concurrency, idempotency or actual background worker delivery. Dataset generation and reconciliation results still need to be verified locally. No throughput results are claimed.
