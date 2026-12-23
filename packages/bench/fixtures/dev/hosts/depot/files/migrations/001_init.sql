CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE accounts (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug             text NOT NULL UNIQUE,
  name             text NOT NULL,
  timezone         text NOT NULL DEFAULT 'Europe/Amsterdam',
  export_prefix    text NOT NULL DEFAULT 'orders',
  invoice_footer   text,
  notify_customers boolean NOT NULL DEFAULT true,
  suspended_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     uuid NOT NULL REFERENCES accounts (id),
  email          text NOT NULL UNIQUE,
  name           text NOT NULL,
  role           text NOT NULL CHECK (role IN ('member', 'dispatcher', 'admin', 'billing-admin')),
  staff          boolean NOT NULL DEFAULT false,
  password_hash  text,
  deactivated_at timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX users_account ON users (account_id);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE tokens (
  token_hash text PRIMARY KEY,
  user_id    uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  kind       text NOT NULL CHECK (kind IN ('reset', 'invite')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE customers (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts (id),
  name       text NOT NULL,
  email      text,
  phone      text,
  address    text,
  city       text,
  notes      text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customers_account ON customers (account_id, name);

CREATE TABLE orders (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     uuid NOT NULL REFERENCES accounts (id),
  reference      text NOT NULL,
  customer_id    uuid NOT NULL REFERENCES customers (id),
  title          text NOT NULL,
  description    text,
  status         text NOT NULL DEFAULT 'new'
                 CHECK (status IN ('new', 'scheduled', 'in_progress', 'done', 'invoiced', 'paid', 'cancelled')),
  assigned_to    uuid REFERENCES users (id),
  scheduled_for  timestamptz,
  public_notes   text,
  internal_notes text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, reference)
);
CREATE INDEX orders_account_status ON orders (account_id, status);
CREATE INDEX orders_assigned ON orders (assigned_to);

CREATE TABLE order_events (
  id         bigserial PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts (id),
  order_id   uuid NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  kind       text NOT NULL,
  detail     text,
  user_id    uuid REFERENCES users (id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX order_events_order ON order_events (order_id, id);

CREATE TABLE attachments (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES accounts (id),
  order_id     uuid NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  file_name    text NOT NULL,
  content_type text NOT NULL,
  size_bytes   integer NOT NULL,
  stored_as    text NOT NULL,
  uploaded_by  uuid REFERENCES users (id),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attachments_order ON attachments (order_id);

CREATE TABLE invoices (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id     uuid NOT NULL REFERENCES accounts (id),
  order_id       uuid NOT NULL REFERENCES orders (id),
  number         text NOT NULL,
  amount_cents   integer NOT NULL CHECK (amount_cents > 0),
  currency       text NOT NULL DEFAULT 'EUR',
  lines          jsonb NOT NULL,
  paid_at        timestamptz,
  paid_cents     integer NOT NULL DEFAULT 0,
  refunded_cents integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (account_id, number)
);
-- One invoice for each work order, also when two people send it at once.
CREATE UNIQUE INDEX invoices_order ON invoices (order_id);

CREATE TABLE payments (
  provider     text NOT NULL,
  event_id     text NOT NULL,
  invoice_id   uuid NOT NULL REFERENCES invoices (id),
  amount_cents integer NOT NULL,
  currency     text NOT NULL,
  received_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_id)
);

CREATE TABLE refunds (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id   uuid NOT NULL REFERENCES accounts (id),
  invoice_id   uuid NOT NULL REFERENCES invoices (id),
  amount_cents integer NOT NULL CHECK (amount_cents > 0),
  reason       text NOT NULL,
  requested_by uuid NOT NULL REFERENCES users (id),
  provider_ref text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
