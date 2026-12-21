-- Portable SQL: no engine-specific column types, collations, or pragmas.
-- Every business row belongs to a tenant. Keys and links include tenant_id, so a row can only point at its own tenant's rows.
-- Money columns end in _fils: whole minor units, 100 to one unit of the tenant's currency.
-- vat_rate_bp is in basis points (5% = 500). Dates are ISO text. A missing link is NULL.

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  plan TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active','suspended')),
  -- A sample company holds made-up records that may be restored. Real companies cannot be.
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0,1)),
  created_at TEXT NOT NULL
);

-- One JSON document per tenant: profile, currency, lists, stage names, and branding.
CREATE TABLE IF NOT EXISTS tenant_settings (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id),
  data TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS roles (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  -- A customer role belongs to people outside the company, who only ever see their own records.
  kind TEXT NOT NULL CHECK (kind IN ('staff','customer')),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, name)
);

-- Permission keys this tenant has already been offered, so a later release only adds defaults for new ones.
CREATE TABLE IF NOT EXISTS permissions (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  key TEXT NOT NULL,
  PRIMARY KEY (tenant_id, key)
);

CREATE TABLE IF NOT EXISTS role_permissions (
  tenant_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  permission TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('all','own')),
  PRIMARY KEY (tenant_id, role_id, permission),
  FOREIGN KEY (tenant_id, role_id) REFERENCES roles(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, permission) REFERENCES permissions(tenant_id, key)
);

CREATE TABLE IF NOT EXISTS users (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  -- Stored in lower case. One account per email across all tenants.
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL,
  title TEXT NOT NULL,
  customer_id TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  -- A WhatsApp number in international form (+97455512345), or ''. Staff only.
  phone TEXT NOT NULL DEFAULT '',
  -- When the person's agreement to WhatsApp messages was recorded, and who recorded it. '' means no.
  whatsapp_consent_at TEXT NOT NULL DEFAULT '',
  whatsapp_consent_by TEXT NOT NULL DEFAULT '',
  -- When the person turned WhatsApp messages off themselves. While set, only they can turn them back on. NULL means never.
  whatsapp_withdrawn_at TEXT,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, role) REFERENCES roles(tenant_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) DEFERRABLE INITIALLY DEFERRED
);

-- No link to users, so restoring a sample company does not sign everyone out.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  user_id TEXT NOT NULL,
  expires_at BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS customers (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  company TEXT NOT NULL,
  contact TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  address TEXT NOT NULL,
  sector TEXT NOT NULL,
  salesperson_id TEXT NOT NULL,
  -- Never deleted, because orders link to it. A customer that is switched off cannot get new orders.
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, salesperson_id) REFERENCES users(tenant_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS quotations (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  salesperson_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  valid_until TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft','sent','approved','rejected','converted')),
  discount_fils BIGINT NOT NULL CHECK (discount_fils >= 0),
  -- Taken from the company's rate when the quotation is made, and again while it is a draft.
  -- Never changed once it has been sent.
  vat_rate_bp INTEGER NOT NULL DEFAULT 0 CHECK (vat_rate_bp >= 0),
  notes TEXT NOT NULL,
  order_id TEXT,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id, salesperson_id) REFERENCES users(tenant_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS quotation_items (
  tenant_id TEXT NOT NULL,
  quotation_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price_fils BIGINT NOT NULL CHECK (unit_price_fils >= 0),
  unit_cost_fils BIGINT NOT NULL CHECK (unit_cost_fils >= 0),
  technique TEXT NOT NULL,
  -- NULL for a typed product, which reserves no materials.
  product_id TEXT,
  PRIMARY KEY (tenant_id, quotation_id, position),
  FOREIGN KEY (tenant_id, quotation_id) REFERENCES quotations(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id) DEFERRABLE INITIALLY DEFERRED
);

-- A charge, such as printing, is a line on the total. It is not a product, so nothing here touches stock or production.
-- The amount is quantity times rate and is worked out, not stored.
CREATE TABLE IF NOT EXISTS quotation_charges (
  tenant_id TEXT NOT NULL,
  quotation_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  description TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  rate_fils BIGINT NOT NULL CHECK (rate_fils >= 0),
  PRIMARY KEY (tenant_id, quotation_id, position),
  FOREIGN KEY (tenant_id, quotation_id) REFERENCES quotations(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS order_charges (
  tenant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  description TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  rate_fils BIGINT NOT NULL CHECK (rate_fils >= 0),
  PRIMARY KEY (tenant_id, order_id, position),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS orders (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  salesperson_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  delivery_date TEXT NOT NULL,
  delivered_on TEXT,
  stage TEXT NOT NULL CHECK (stage IN ('confirmed','design','artwork_approved','materials','production','qc','packing','ready','out_for_delivery','delivered')),
  discount_fils BIGINT NOT NULL CHECK (discount_fils >= 0),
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
  quotation_id TEXT,
  -- Empty until the order is cancelled.
  cancelled_at TEXT NOT NULL DEFAULT '',
  cancelled_by TEXT NOT NULL DEFAULT '',
  cancel_reason TEXT NOT NULL DEFAULT '',
  -- Empty until the invoice is first opened. Once set, neither changes, even if the order is cancelled later.
  -- One number per company: ux_orders_invoice_no, made in server/data/invoice-upgrade.ts.
  invoice_no TEXT NOT NULL DEFAULT '',
  invoice_date TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, customer_id) REFERENCES customers(tenant_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id, salesperson_id) REFERENCES users(tenant_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id, quotation_id) REFERENCES quotations(tenant_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS order_items (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_price_fils BIGINT NOT NULL CHECK (unit_price_fils >= 0),
  unit_cost_fils BIGINT NOT NULL CHECK (unit_cost_fils >= 0),
  technique TEXT NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN ('pending','design','printing','manufacturing','qc','packing','ready')),
  -- NULL for a typed product, which reserves no materials.
  product_id TEXT,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, order_id, position),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id) DEFERRABLE INITIALLY DEFERRED
);

-- method has no list here: each tenant keeps its own payment methods in its settings.
CREATE TABLE IF NOT EXISTS payments (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  amount_fils BIGINT NOT NULL CHECK (amount_fils > 0),
  date TEXT NOT NULL,
  method TEXT NOT NULL,
  note TEXT NOT NULL,
  recorded_by TEXT NOT NULL,
  -- Empty until the payment is voided.
  voided_at TEXT NOT NULL DEFAULT '',
  voided_by TEXT NOT NULL DEFAULT '',
  void_reason TEXT NOT NULL DEFAULT '',
  -- Orders payments recorded on the same date.
  seq BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS deliveries (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  order_id TEXT NOT NULL,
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
  proof_photo TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS expenses (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  date TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('production','delivery','overhead','supplier')),
  amount_fils BIGINT NOT NULL CHECK (amount_fils > 0),
  note TEXT NOT NULL,
  order_id TEXT,
  supplier_id TEXT,
  purchase_id TEXT,
  recorded_by TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers(tenant_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id, purchase_id) REFERENCES purchases(tenant_id, id) DEFERRABLE INITIALLY DEFERRED
);

-- Append-only history. actor_id is NULL for sample entries. entity_id is usually an order id.
CREATE TABLE IF NOT EXISTS activities (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  at TEXT NOT NULL,
  actor TEXT NOT NULL,
  actor_id TEXT,
  message TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  -- Entries that mention money are hidden from roles that see none.
  is_money INTEGER NOT NULL DEFAULT 0 CHECK (is_money IN (0,1)),
  seq BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS tasks (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  order_id TEXT,
  title TEXT NOT NULL,
  assignee_id TEXT NOT NULL,
  due TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('open','doing','done')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id, assignee_id) REFERENCES users(tenant_id, id) DEFERRABLE INITIALLY DEFERRED
);

-- Stock and purchasing. Quantities are whole numbers of the material's own unit.
CREATE TABLE IF NOT EXISTS suppliers (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  contact TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  category TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

-- What is reserved is not stored here. It is the sum of the held reservations.
CREATE TABLE IF NOT EXISTS stock_items (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  -- Below zero when more was used than had been recorded, which a stock count puts right.
  on_hand INTEGER NOT NULL,
  damaged INTEGER NOT NULL CHECK (damaged >= 0),
  reorder_level INTEGER NOT NULL CHECK (reorder_level >= 0),
  purchase_price_fils BIGINT NOT NULL CHECK (purchase_price_fils >= 0),
  -- A reference price for the material. NULL means none is set. Orders use the product's price, not this.
  selling_price_fils BIGINT CHECK (selling_price_fils >= 0),
  -- 1 while on_hand is an estimate. A stock count clears it.
  on_hand_estimated INTEGER NOT NULL DEFAULT 0 CHECK (on_hand_estimated IN (0,1)),
  supplier_id TEXT,
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, sku),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers(tenant_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS products (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  position INTEGER NOT NULL,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  technique TEXT NOT NULL,
  -- The quantity a new order line starts with.
  default_qty INTEGER NOT NULL CHECK (default_qty > 0),
  unit_price_fils BIGINT NOT NULL CHECK (unit_price_fils >= 0),
  unit_cost_fils BIGINT NOT NULL CHECK (unit_cost_fils >= 0),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, name)
);

-- The bill of materials: what one unit of a product takes.
CREATE TABLE IF NOT EXISTS product_materials (
  tenant_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  stock_id TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  PRIMARY KEY (tenant_id, product_id, stock_id),
  FOREIGN KEY (tenant_id, product_id) REFERENCES products(tenant_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id, stock_id) REFERENCES stock_items(tenant_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS stock_reservations (
  tenant_id TEXT NOT NULL,
  order_id TEXT NOT NULL,
  order_item_id TEXT NOT NULL,
  stock_id TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  status TEXT NOT NULL CHECK (status IN ('held','used','released')),
  PRIMARY KEY (tenant_id, order_item_id, stock_id),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id, order_item_id) REFERENCES order_items(tenant_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id, stock_id) REFERENCES stock_items(tenant_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS purchases (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  supplier_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expected_on TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('sent','partly_received','received','cancelled')),
  note TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, supplier_id) REFERENCES suppliers(tenant_id, id) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS purchase_lines (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  purchase_id TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  stock_id TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  unit_cost_fils BIGINT NOT NULL CHECK (unit_cost_fils >= 0),
  -- Never more than was ordered, so goods cannot be taken in twice.
  received INTEGER NOT NULL CHECK (received >= 0 AND received <= qty),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, purchase_id) REFERENCES purchases(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, stock_id) REFERENCES stock_items(tenant_id, id) DEFERRABLE INITIALLY DEFERRED
);

-- A production manager's ask for the store to buy a material. The status kept here is what a person decided.
-- "Received" is not stored: it is read from the purchase the request was ordered on, so receiving or
-- cancelling a purchase never has to know about requests.
CREATE TABLE IF NOT EXISTS material_requests (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  stock_id TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  needed_by TEXT NOT NULL,
  note TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('requested','ordered','declined','cancelled')),
  requested_by TEXT NOT NULL,
  requested_at TEXT NOT NULL,
  decided_by TEXT NOT NULL DEFAULT '',
  decided_at TEXT NOT NULL DEFAULT '',
  decline_reason TEXT NOT NULL DEFAULT '',
  purchase_id TEXT,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, stock_id) REFERENCES stock_items(tenant_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id, requested_by) REFERENCES users(tenant_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id, purchase_id) REFERENCES purchases(tenant_id, id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX IF NOT EXISTS ix_material_requests_stock ON material_requests (tenant_id, stock_id);

CREATE TABLE IF NOT EXISTS stock_moves (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  stock_id TEXT NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('in','damage','used','returned','count')),
  qty INTEGER NOT NULL CHECK (qty <> 0),
  note TEXT NOT NULL,
  actor TEXT NOT NULL,
  order_id TEXT,
  purchase_id TEXT,
  seq BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, stock_id) REFERENCES stock_items(tenant_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id, purchase_id) REFERENCES purchases(tenant_id, id) DEFERRABLE INITIALLY DEFERRED
);

-- Attendance. Kept apart from tenant_settings, which every signed-in person receives, customers included.
-- One JSON document: start time, grace, weekly days off, holidays, and the weakest location reading accepted.
CREATE TABLE IF NOT EXISTS attendance_rules (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id),
  data TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attendance_offices (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  radius_m INTEGER NOT NULL CHECK (radius_m > 0),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS attendance_people (
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  -- 0 leaves the person out of the absent list.
  tracked INTEGER NOT NULL DEFAULT 1 CHECK (tracked IN (0,1)),
  -- The date a phone was first registered. Absence counts from here. '' means never.
  tracked_from TEXT NOT NULL DEFAULT '',
  -- Until when (ms) an admin allows this person to register a phone. 0 means not allowed.
  setup_until BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, user_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id)
);

-- One phone per person.
CREATE TABLE IF NOT EXISTS passkeys (
  tenant_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  credential_id TEXT NOT NULL UNIQUE,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL,
  transports TEXT NOT NULL,
  registered_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, user_id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id)
);

-- One check in and its check out. Times are UTC instants from the server's clock; date is the company's local date
-- of the check in. The start time and grace in force are kept, so a later change of rules rewrites nothing.
CREATE TABLE IF NOT EXISTS attendance_records (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  in_at TEXT NOT NULL,
  out_at TEXT NOT NULL DEFAULT '',
  -- '' and NULL for a time an admin entered by hand.
  in_office TEXT NOT NULL DEFAULT '',
  in_distance_m INTEGER,
  in_accuracy_m INTEGER,
  out_office TEXT NOT NULL DEFAULT '',
  out_distance_m INTEGER,
  out_accuracy_m INTEGER,
  late_minutes INTEGER NOT NULL DEFAULT 0,
  start_time TEXT NOT NULL,
  grace_minutes INTEGER NOT NULL,
  -- Left open too long. A later check in closes the way for it.
  missed INTEGER NOT NULL DEFAULT 0 CHECK (missed IN (0,1)),
  corrected INTEGER NOT NULL DEFAULT 0 CHECK (corrected IN (0,1)),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS ix_attendance_date ON attendance_records (tenant_id, date);
CREATE INDEX IF NOT EXISTS ix_attendance_user ON attendance_records (tenant_id, user_id, date);
-- Nobody can be checked in twice at once.
CREATE UNIQUE INDEX IF NOT EXISTS ux_attendance_open ON attendance_records (tenant_id, user_id) WHERE out_at = '' AND missed = 0;

-- Refused tries, and the history of corrections. Only ever added to.
CREATE TABLE IF NOT EXISTS attendance_events (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  seq BIGINT NOT NULL,
  at TEXT NOT NULL,
  user_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('refused','correction')),
  action TEXT NOT NULL,
  reason TEXT NOT NULL,
  record_id TEXT NOT NULL DEFAULT '',
  distance_m INTEGER,
  accuracy_m INTEGER,
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id)
);
CREATE INDEX IF NOT EXISTS ix_attendance_events ON attendance_events (tenant_id, kind, seq);

-- The last number handed out, per tenant, kind of record, and year.
CREATE TABLE IF NOT EXISTS counters (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  kind TEXT NOT NULL,
  year INTEGER NOT NULL,
  value INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, kind, year)
);

-- Append-only record of who changed users, roles, and permissions.
CREATE TABLE IF NOT EXISTS audit_log (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  seq BIGINT NOT NULL,
  at TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  old_value TEXT NOT NULL,
  new_value TEXT NOT NULL,
  PRIMARY KEY (tenant_id, id)
);

-- The company's own WhatsApp number, linked by scanning a QR code. One row once linking has started.
CREATE TABLE IF NOT EXISTS whatsapp_links (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id),
  status TEXT NOT NULL CHECK (status IN ('not_linked','connecting','connected','logged_out')),
  -- The linked number with all but its last digits hidden.
  number_hint TEXT NOT NULL DEFAULT '',
  linked_at TEXT NOT NULL DEFAULT '',
  last_error TEXT NOT NULL DEFAULT '',
  hourly_limit INTEGER NOT NULL DEFAULT 30 CHECK (hourly_limit BETWEEN 1 AND 60),
  daily_limit INTEGER NOT NULL DEFAULT 150 CHECK (daily_limit BETWEEN 1 AND 300)
);

-- The WhatsApp session, one encrypted row per key. Never sent to a browser.
CREATE TABLE IF NOT EXISTS whatsapp_auth (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (tenant_id, key)
);

-- Who hears about each stage. No rows means the defaults. target_id is a role id, a user id, or '' for the order's salesperson.
CREATE TABLE IF NOT EXISTS notification_rules (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  stage TEXT NOT NULL,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('role','user','sales_owner')),
  target_id TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL CHECK (enabled IN (0,1)),
  PRIMARY KEY (tenant_id, stage, target_kind, target_id)
);

-- Outgoing WhatsApp stage notices. The phone number is looked up when sending, so it is not copied here.
CREATE TABLE IF NOT EXISTS notifications (
  tenant_id TEXT NOT NULL REFERENCES tenants(id),
  id TEXT NOT NULL,
  seq BIGINT NOT NULL,
  created_at TEXT NOT NULL,
  -- A stage notice is about an order. A test message, sent to check one person's setup, is about none.
  kind TEXT NOT NULL DEFAULT 'stage' CHECK (kind IN ('stage','test')),
  order_id TEXT,
  stage TEXT,
  user_id TEXT NOT NULL,
  body TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','sent','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at TEXT NOT NULL,
  sent_at TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (tenant_id, id),
  CHECK (kind = 'test' OR (order_id IS NOT NULL AND stage IS NOT NULL)),
  FOREIGN KEY (tenant_id, order_id) REFERENCES orders(tenant_id, id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (tenant_id, user_id) REFERENCES users(tenant_id, id) DEFERRABLE INITIALLY DEFERRED
);

-- Platform administrators manage tenants. They are not users of any tenant and have their own sessions.
CREATE TABLE IF NOT EXISTS platform_admins (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_sessions (
  token_hash TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL REFERENCES platform_admins(id),
  expires_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_customers_salesperson ON customers (tenant_id, salesperson_id);
CREATE INDEX IF NOT EXISTS ix_orders_customer ON orders (tenant_id, customer_id);
CREATE INDEX IF NOT EXISTS ix_orders_salesperson ON orders (tenant_id, salesperson_id);
CREATE INDEX IF NOT EXISTS ix_orders_created ON orders (tenant_id, created_at);
CREATE INDEX IF NOT EXISTS ix_quotations_customer ON quotations (tenant_id, customer_id);
-- An order can come from a quotation only once.
CREATE UNIQUE INDEX IF NOT EXISTS ux_orders_quotation ON orders (tenant_id, quotation_id) WHERE quotation_id IS NOT NULL AND quotation_id <> '';
CREATE INDEX IF NOT EXISTS ix_payments_order ON payments (tenant_id, order_id);
CREATE INDEX IF NOT EXISTS ix_payments_date ON payments (tenant_id, date);
CREATE INDEX IF NOT EXISTS ix_deliveries_order ON deliveries (tenant_id, order_id);
CREATE INDEX IF NOT EXISTS ix_expenses_date ON expenses (tenant_id, date);
CREATE INDEX IF NOT EXISTS ix_activities_entity ON activities (tenant_id, entity_id, at);
CREATE INDEX IF NOT EXISTS ix_tasks_assignee ON tasks (tenant_id, assignee_id);
CREATE INDEX IF NOT EXISTS ix_audit_seq ON audit_log (tenant_id, seq);
CREATE INDEX IF NOT EXISTS ix_sessions_user ON sessions (tenant_id, user_id);
CREATE INDEX IF NOT EXISTS ix_reservations_order ON stock_reservations (tenant_id, order_id);
CREATE INDEX IF NOT EXISTS ix_moves_seq ON stock_moves (tenant_id, seq);
CREATE INDEX IF NOT EXISTS ix_notifications_queue ON notifications (tenant_id, status, next_at);
CREATE INDEX IF NOT EXISTS ix_notifications_seq ON notifications (tenant_id, seq);
