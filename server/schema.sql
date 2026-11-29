-- Money columns end in _fils: integers, 100 to one QAR.
-- vat_rate_bp is in basis points (5% = 500). Dates are ISO text. A missing link is NULL.

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  company TEXT NOT NULL,
  contact TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  address TEXT NOT NULL,
  sector TEXT NOT NULL,
  salesperson_id TEXT NOT NULL REFERENCES users(id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('ceo','admin','sales_manager','sales_executive','accountant','production_manager','designer','production_staff','delivery','store_manager','customer')),
  title TEXT NOT NULL,
  customer_id TEXT REFERENCES customers(id) DEFERRABLE INITIALLY DEFERRED
);

-- No foreign key to users, so reseeding does not sign everyone out.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS quotations (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) DEFERRABLE INITIALLY DEFERRED,
  salesperson_id TEXT NOT NULL REFERENCES users(id) DEFERRABLE INITIALLY DEFERRED,
  created_at TEXT NOT NULL,
  valid_until TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','sent','approved','converted')),
  discount_fils INTEGER NOT NULL CHECK (discount_fils >= 0),
  notes TEXT NOT NULL,
  order_id TEXT REFERENCES orders(id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS quotation_items (
  quotation_id TEXT NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price_fils INTEGER NOT NULL CHECK (unit_price_fils >= 0),
  unit_cost_fils INTEGER NOT NULL CHECK (unit_cost_fils >= 0),
  technique TEXT NOT NULL,
  PRIMARY KEY (quotation_id, position)
);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id) DEFERRABLE INITIALLY DEFERRED,
  salesperson_id TEXT NOT NULL REFERENCES users(id) DEFERRABLE INITIALLY DEFERRED,
  created_at TEXT NOT NULL,
  delivery_date TEXT NOT NULL,
  delivered_on TEXT,
  stage TEXT NOT NULL CHECK (stage IN ('confirmed','design','artwork_approved','materials','production','qc','packing','ready','out_for_delivery','delivered')),
  discount_fils INTEGER NOT NULL CHECK (discount_fils >= 0),
  vat_rate_bp INTEGER NOT NULL CHECK (vat_rate_bp >= 0),
  instructions TEXT NOT NULL,
  address TEXT NOT NULL,
  artwork_status TEXT NOT NULL CHECK (artwork_status IN ('awaiting','in_review','approved','locked')),
  artwork_note TEXT NOT NULL,
  production_team TEXT NOT NULL,
  qc_design INTEGER NOT NULL CHECK (qc_design IN (0,1)),
  qc_quantity INTEGER NOT NULL CHECK (qc_quantity IN (0,1)),
  qc_logo INTEGER NOT NULL CHECK (qc_logo IN (0,1)),
  qc_print INTEGER NOT NULL CHECK (qc_print IN (0,1)),
  qc_damage INTEGER NOT NULL CHECK (qc_damage IN (0,1)),
  qc_packaging INTEGER NOT NULL CHECK (qc_packaging IN (0,1)),
  qc_approved_by TEXT NOT NULL,
  qc_approved_at TEXT,
  quotation_id TEXT REFERENCES quotations(id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price_fils INTEGER NOT NULL CHECK (unit_price_fils >= 0),
  unit_cost_fils INTEGER NOT NULL CHECK (unit_cost_fils >= 0),
  technique TEXT NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN ('pending','design','printing','manufacturing','qc','packing','ready')),
  shortage TEXT NOT NULL,
  UNIQUE (order_id, position)
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) DEFERRABLE INITIALLY DEFERRED,
  amount_fils INTEGER NOT NULL CHECK (amount_fils > 0),
  date TEXT NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('Bank transfer','Cash','Card','Cheque')),
  note TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  -- Empty until the payment is voided. Older databases get these from upgrade.ts.
  voided_at TEXT NOT NULL DEFAULT '',
  voided_by TEXT NOT NULL DEFAULT '',
  void_reason TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS deliveries (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id) DEFERRABLE INITIALLY DEFERRED,
  driver TEXT NOT NULL,
  contact TEXT NOT NULL,
  phone TEXT NOT NULL,
  packages INTEGER NOT NULL CHECK (packages > 0),
  area TEXT NOT NULL,
  scheduled_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('scheduled','out','delivered')),
  delivered_at TEXT,
  proof_note TEXT NOT NULL,
  signature TEXT NOT NULL,
  proof_photo TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('production','delivery','overhead','supplier')),
  amount_fils INTEGER NOT NULL CHECK (amount_fils > 0),
  note TEXT NOT NULL,
  order_id TEXT REFERENCES orders(id) DEFERRABLE INITIALLY DEFERRED,
  -- Suppliers and purchases have no tables yet.
  supplier_id TEXT,
  purchase_id TEXT,
  recorded_by TEXT NOT NULL
);

-- Append-only history. actor_id is NULL for sample entries. entity_id is usually an order id.
CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  actor_id TEXT,
  message TEXT NOT NULL,
  entity_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS activities_entity ON activities (entity_id, at);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  order_id TEXT REFERENCES orders(id) DEFERRABLE INITIALLY DEFERRED,
  title TEXT NOT NULL,
  assignee_id TEXT NOT NULL REFERENCES users(id) DEFERRABLE INITIALLY DEFERRED,
  due TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open','doing','done')),
  created_at TEXT NOT NULL
);
