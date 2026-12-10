CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE shops (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  address text NOT NULL,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  coordinates geography(Point,4326) GENERATED ALWAYS AS (
    ST_SetSRID(ST_MakePoint(lng,lat),4326)::geography
  ) STORED,
  commission_bps integer NOT NULL CHECK (commission_bps BETWEEN 1200 AND 1500),
  approved boolean NOT NULL DEFAULT false,
  open boolean NOT NULL DEFAULT false,
  hours text NOT NULL DEFAULT ''
);
CREATE INDEX shops_coordinates_idx ON shops USING gist (coordinates);

CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  phone text,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('CUSTOMER','RESTAURANT','COURIER','ADMIN')),
  approved boolean NOT NULL DEFAULT false,
  online boolean NOT NULL DEFAULT false,
  shop_id uuid REFERENCES shops(id),
  CHECK ((role = 'RESTAURANT') = (shop_id IS NOT NULL))
);
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_expiry ON sessions(expires_at);
CREATE TABLE login_limits (
  key text PRIMARY KEY, count integer NOT NULL, resets_at timestamptz NOT NULL
);

CREATE TABLE dishes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  shop_id uuid NOT NULL REFERENCES shops(id),
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  price integer NOT NULL CHECK (price BETWEEN 1 AND 500000),
  price_ht integer NOT NULL CHECK (price_ht BETWEEN 1 AND price),
  available boolean NOT NULL DEFAULT true
);
CREATE INDEX dishes_shop ON dishes(shop_id);

CREATE TABLE delivery_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  customer_id uuid NOT NULL REFERENCES accounts(id),
  shop_id uuid REFERENCES shops(id),
  courier_id uuid REFERENCES accounts(id),
  kind text NOT NULL CHECK (kind IN ('MEAL','PARCEL')),
  status text NOT NULL CHECK (status IN ('PLACED','PREPARING','QUOTE_PENDING','QUOTED','READY','PICKED_UP','DELIVERED','CANCELLED')),
  pickup jsonb NOT NULL,
  destination jsonb NOT NULL,
  contents jsonb NOT NULL,
  distance_m integer CHECK (distance_m >= 0),
  basket_millimes integer NOT NULL DEFAULT 0 CHECK (basket_millimes >= 0),
  basket_ht_millimes integer NOT NULL DEFAULT 0 CHECK (basket_ht_millimes >= 0),
  restaurant_bps integer,
  restaurant_commission integer NOT NULL DEFAULT 0 CHECK (restaurant_commission >= 0),
  fee integer CHECK (fee >= 0),
  courier_share integer CHECK (courier_share >= 0 AND courier_share <= fee),
  kours_share integer GENERATED ALWAYS AS (fee - courier_share) STORED,
  prep_minutes integer CHECK (prep_minutes BETWEEN 10 AND 30),
  handover_code text NOT NULL,
  failed_codes integer NOT NULL DEFAULT 0,
  cash_collected integer,
  reconciled_at timestamptz,
  reconciled_by uuid REFERENCES accounts(id),
  quoted_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz,
  UNIQUE(customer_id, request_id),
  CHECK ((kind = 'MEAL') = (shop_id IS NOT NULL)),
  CHECK (cash_collected IS NULL OR cash_collected = basket_millimes + fee)
);
CREATE UNIQUE INDEX one_active_delivery ON delivery_orders(courier_id)
  WHERE courier_id IS NOT NULL AND status IN ('PREPARING','READY','PICKED_UP');
CREATE INDEX deliveries_customer ON delivery_orders(customer_id, created_at DESC);
CREATE INDEX deliveries_shop ON delivery_orders(shop_id, created_at DESC);
CREATE INDEX deliveries_offers ON delivery_orders(status, created_at) WHERE courier_id IS NULL;
CREATE TABLE delivery_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES delivery_orders(id),
  actor_id uuid REFERENCES accounts(id),
  action text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX delivery_events_order ON delivery_events(order_id, at);
