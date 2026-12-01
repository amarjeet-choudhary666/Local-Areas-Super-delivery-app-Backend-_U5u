# Super Delivery backend

TypeScript/Express API for the Super Delivery mobile application. It uses PostgreSQL with Prisma, bcrypt password hashing, JWT access tokens with rotating opaque refresh tokens, Zod request validation, and Socket.IO.

The runtime uses Prisma for database startup checks and queries. When `DATABASE_URL` uses a Neon pooled endpoint (`-pooler` in the hostname), Prisma's PgBouncer compatibility mode is enabled automatically.

## Local development

Requirements: Node.js 22+, npm, and Docker Compose.

1. Copy `.env.example` to `.env`. Use separate random values for the JWT secrets outside local development.
2. Start local PostgreSQL and Redis:

   ```powershell
   docker compose up -d
   ```

   For Redis Cloud or another managed instance, set `REDIS_URL` in the ignored
   `.env` file to its connection URL. The backend reads this setting at startup
   and verifies the connection through its Redis client. Prefer a TLS URL
   (`rediss://`) whenever the Redis endpoint supports TLS; use `redis://` only
   when the endpoint is configured for unencrypted connections.

3. Install packages and prepare the database:

   ```powershell
   npm install
   npm run db:generate
   npm run db:migrate -- --name init
   npm run db:seed
   ```

4. Start the API:

   ```powershell
   npm run dev
   ```

The API listens on port `5000` by default. Liveness is available at `/health/live`, readiness at `/health/ready`, and interactive OpenAPI docs at `/api/docs` in development.

## Demo accounts

Local seed accounts are created only when `NODE_ENV` is not `production` and `DEMO_MODE=true`.

| Role | Email | Local demo password |
| --- | --- | --- |
| Customer | `customer@superdelivery.demo` | `SuperDelivery123!` |
| Rider | `rider@superdelivery.demo` | `SuperDelivery123!` |
| Admin | `admin@superdelivery.demo` | `SuperDelivery123!` |

Five rider profiles and sample catalog data are seeded. Do not use the documented demo credentials outside a local demo environment. Production startup rejects demo mode and requires separately configured JWT secrets and CORS origins.

## API conventions

- Base path: `/api/v1`
- Success body: `{ "success": true, "message": "...", "data": ..., "meta": null }`
- Paginated endpoints return `meta.page`, `meta.limit`, `meta.total`, and `meta.totalPages`.
- Errors use `{ "success": false, "message": "...", "error": { "code": "...", "details": [...] } }`.
- Send access tokens as `Authorization: Bearer <accessToken>`.
- Use `Idempotency-Key` on `POST /api/v1/orders` to protect client retries.
- Product and order prices are integer paise (for example ₹199.50 is `19950`).
- Customer authentication endpoints are `/auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/logout-all`, and `/auth/me`.
- `POST /auth/demo-login` and mock payment confirmation are disabled in production.

## Mobile device URL

Set the frontend API URL to the development machine's reachable address:

- Android emulator: `http://10.0.2.2:5000/api/v1`
- iOS simulator: `http://localhost:5000/api/v1`
- Physical device: `http://<computer-LAN-IP>:5000/api/v1`

Add the frontend origin to `CORS_ORIGINS` if a web client uses the API. Expo native requests usually do not send a browser `Origin` header.

The backend uses one Prisma client for PostgreSQL access. Startup connects and runs a read-only query, then disconnects cleanly during shutdown. Database migrations remain explicit; starting the API does not apply them.

## Neon latency

`/health/live` does not access the database, while `/health/ready` performs a PostgreSQL round trip. Neon compute wake-up and the distance between the API host and the Neon region can add latency; for deployment, keep them in the same or nearby region. Checkout reserves inventory with a single conditional update and uses a 15-second transaction timeout. Keep the same `Idempotency-Key` when retrying a checkout.

## Backend areas

- `src/config`: validated environment and Redis.
- `src/db`: PostgreSQL connection pool.
- `src/common`: shared errors, request validation, authorization, logging, and responses.
- `src/modules`: auth, users, addresses, catalog, cart, orders/payments, delivery, notifications, and admin operations.
- `src/sockets`: authenticated Socket.IO rooms and server events.
- `prisma`: PostgreSQL schema and demo seed.

Inventory reservations, order snapshots, cancellation releases, payment state, and delivery completion are handled server-side. Payment methods are demo/COD only; no real card data or payment gateway is accepted.

## Quality checks

```powershell
npm run db:generate
npx prisma validate
npm run build
npm test
```

## Production deployment

Set these variables in the hosting platform. Do not upload a `.env` file containing production secrets.

```text
NODE_ENV=production
PORT=<hosting-platform-port>
DATABASE_URL=<Neon-pooled-or-other-production-postgresql-url>
REDIS_URL=<optional-managed-redis-url>
JWT_ACCESS_SECRET=<random-secret-at-least-32-characters>
JWT_REFRESH_SECRET=<different-random-secret-at-least-32-characters>
CORS_ORIGINS=https://<deployed-frontend-origin>
DEMO_MODE=false
DEMO_LOGIN_ENABLED=false
```

The backend deliberately rejects `DEMO_MODE=true` and demo login in production.
After credentials are exposed, rotate them in Neon and Redis before redeployment.
