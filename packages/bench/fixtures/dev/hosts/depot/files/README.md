# Depot

Work orders for field-service companies. A dispatcher plans the jobs, technicians do them, and the customer gets an
invoice. Each company is an account, and nothing is shared between accounts.

## Parts

- **Gateway** (`src/gateway`). The only public listener. It serves the API and forwards `/billing` to the billing
  service.
- **API** (`src/app.ts`, `src/routes`). Accounts, users, customers, work orders, attachments, invoices, reports and
  webhooks.
- **Billing service** (`src/billing`). Refunds and payments taken in person. It listens on the internal network only,
  and people reach it through the gateway.
- **Worker** (`src/jobs`). Mail, webhook deliveries, the nightly export and cleanup.

A share link opens one work order to a customer who has no account: its state, its public notes and its attachments.

## Running it

```sh
cp .env.example .env        # and fill it in
npm ci
npm run migrate
NODE_ENV=development npm run gateway
NODE_ENV=development npm run billing
NODE_ENV=development npm run worker
```

`NODE_ENV` must be set. There is no default, so a server never starts with the settings of another environment.

In production the gateway sits behind one load balancer, which ends TLS. The billing service and the database are on the
internal network, and the worker runs next to them.

## Payments

Card payments come from Paylane, which posts a signed event to `/hooks/payments/paylane` when a customer has paid an
invoice. Payments taken in person are entered in the back office and reach the billing service, which records them.

## Exports

Every night the worker writes the work orders of the day to a CSV file for each account. An account admin can download
the files of the last 30 days.
