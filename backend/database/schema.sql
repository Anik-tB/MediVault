-- MediVault database. Safe to run again: it creates what is missing and upgrades
-- a version 1 database without deleting rows. Run it with `npm run migrate`.

CREATE TABLE IF NOT EXISTS schema_steps (
  name    TEXT PRIMARY KEY,
  done_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ------------------------------------------------------------------ patients
CREATE TABLE IF NOT EXISTS users (
  id           BIGSERIAL PRIMARY KEY,
  firebase_uid VARCHAR(128) UNIQUE,
  email        VARCHAR(255) UNIQUE NOT NULL,
  full_name    VARCHAR(150),
  phone        VARCHAR(30),
  role         VARCHAR(20) NOT NULL DEFAULT 'user',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS department    VARCHAR(120);
ALTER TABLE users ADD COLUMN IF NOT EXISTS blood_group   VARCHAR(10);
ALTER TABLE users ADD COLUMN IF NOT EXISTS allergies     TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT;   -- built-in accounts only

CREATE TABLE IF NOT EXISTS user_settings (
  user_id          VARCHAR(128) PRIMARY KEY,
  order_alerts     BOOLEAN NOT NULL DEFAULT TRUE,
  low_stock_alerts BOOLEAN NOT NULL DEFAULT TRUE,
  expiry_alerts    BOOLEAN NOT NULL DEFAULT TRUE,
  weekly_reports   BOOLEAN NOT NULL DEFAULT FALSE,
  theme            VARCHAR(20) NOT NULL DEFAULT 'light',
  sidebar_density  VARCHAR(20) NOT NULL DEFAULT 'default',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS patient_sessions (
  token_hash VARCHAR(64) PRIMARY KEY,
  user_id    VARCHAR(128) NOT NULL REFERENCES users(firebase_uid) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------- medicines
CREATE TABLE IF NOT EXISTS medicines (
  id            BIGSERIAL PRIMARY KEY,
  name          VARCHAR(255) NOT NULL,
  rx            BOOLEAN DEFAULT FALSE,
  certificate   BOOLEAN DEFAULT FALSE,
  category      VARCHAR(100),
  category_icon VARCHAR(50),
  description   TEXT,
  stock         INT DEFAULT 0,      -- version 1 only; stock now lives in medicine_batches
  expiry_date   DATE,               -- version 1 only
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE medicines ADD COLUMN IF NOT EXISTS price              NUMERIC(10,2) NOT NULL DEFAULT 0;
ALTER TABLE medicines ADD COLUMN IF NOT EXISTS dose_interval_days INT NOT NULL DEFAULT 0;
ALTER TABLE medicines ADD COLUMN IF NOT EXISTS ingredient         VARCHAR(150);
ALTER TABLE medicines ADD COLUMN IF NOT EXISTS drug_class         VARCHAR(80);
ALTER TABLE medicines ADD COLUMN IF NOT EXISTS pack_size          VARCHAR(80);
ALTER TABLE medicines ADD COLUMN IF NOT EXISTS max_per_order      INT NOT NULL DEFAULT 10;
ALTER TABLE medicines ADD COLUMN IF NOT EXISTS reorder_level      INT NOT NULL DEFAULT 50;
ALTER TABLE medicines ADD COLUMN IF NOT EXISTS is_active          BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS medicine_batches (
  id          BIGSERIAL PRIMARY KEY,
  medicine_id BIGINT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
  batch_no    VARCHAR(60) NOT NULL,
  expiry_date DATE,
  quantity    INT NOT NULL CHECK (quantity >= 0),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (medicine_id, batch_no)
);
CREATE INDEX IF NOT EXISTS medicine_batches_medicine ON medicine_batches (medicine_id, expiry_date);

-- What may be handed out: a pack that expires today is not sold any more.
CREATE OR REPLACE VIEW medicine_stock AS
  SELECT m.id AS medicine_id,
         COALESCE(SUM(b.quantity) FILTER (WHERE b.expiry_date IS NULL OR b.expiry_date > CURRENT_DATE), 0)::INT AS stock,
         COALESCE(SUM(b.quantity) FILTER (WHERE b.expiry_date <= CURRENT_DATE), 0)::INT AS expired,
         MIN(b.expiry_date) FILTER (WHERE b.quantity > 0 AND b.expiry_date > CURRENT_DATE) AS next_expiry
  FROM medicines m LEFT JOIN medicine_batches b ON b.medicine_id = m.id
  GROUP BY m.id;

CREATE TABLE IF NOT EXISTS stock_watches (
  user_id     VARCHAR(128) NOT NULL REFERENCES users(firebase_uid) ON DELETE CASCADE,
  medicine_id BIGINT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, medicine_id)
);

CREATE TABLE IF NOT EXISTS cart_items (
  id          BIGSERIAL PRIMARY KEY,
  user_id     VARCHAR(128) NOT NULL,
  medicine_id BIGINT REFERENCES medicines(id) ON DELETE CASCADE,
  quantity    INT NOT NULL DEFAULT 1,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, medicine_id)
);

-- --------------------------------------------------------------------- staff
CREATE TABLE IF NOT EXISTS staff_users (
  id               BIGSERIAL PRIMARY KEY,
  full_name        VARCHAR(150) NOT NULL,
  email            VARCHAR(255) UNIQUE NOT NULL,
  employee_id      VARCHAR(50) UNIQUE,
  phone            VARCHAR(30),
  department       VARCHAR(120) NOT NULL DEFAULT 'Pharmacy & Dispensary',
  role             VARCHAR(50) NOT NULL DEFAULT 'Assistant',
  password_hash    VARCHAR(256) NOT NULL,
  password_salt    VARCHAR(128) NOT NULL,
  is_active        BOOLEAN NOT NULL DEFAULT TRUE,
  order_alerts     BOOLEAN NOT NULL DEFAULT TRUE,
  low_stock_alerts BOOLEAN NOT NULL DEFAULT TRUE,
  expiry_alerts    BOOLEAN NOT NULL DEFAULT TRUE,
  weekly_reports   BOOLEAN NOT NULL DEFAULT FALSE,
  theme            VARCHAR(20) NOT NULL DEFAULT 'light',
  sidebar_density  VARCHAR(20) NOT NULL DEFAULT 'default',
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE staff_users ALTER COLUMN role SET DEFAULT 'Assistant';

CREATE TABLE IF NOT EXISTS staff_sessions (
  id         BIGSERIAL PRIMARY KEY,
  staff_id   BIGINT NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  token_hash VARCHAR(128) UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Invitations and password resets. Only a hash of the code is kept.
CREATE TABLE IF NOT EXISTS one_time_codes (
  code_hash  VARCHAR(64) PRIMARY KEY,
  kind       VARCHAR(20) NOT NULL CHECK (kind IN ('staff_invite', 'staff_reset', 'patient_reset')),
  email      VARCHAR(255) NOT NULL,
  role       VARCHAR(50),
  created_by BIGINT REFERENCES staff_users(id) ON DELETE SET NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id          BIGSERIAL PRIMARY KEY,
  staff_id    BIGINT REFERENCES staff_users(id) ON DELETE SET NULL,
  staff_name  VARCHAR(150),
  action      VARCHAR(60) NOT NULL,
  target      VARCHAR(80),
  detail      TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS audit_log_time ON audit_log (created_at DESC);

-- ------------------------------------------------------------- prescriptions
CREATE TABLE IF NOT EXISTS prescriptions (
  id              BIGSERIAL PRIMARY KEY,
  user_id         VARCHAR(128) NOT NULL,
  file_name       VARCHAR(255) NOT NULL,
  file_type       VARCHAR(120) NOT NULL,
  file_size_bytes BIGINT NOT NULL,
  storage_url     TEXT,             -- version 1 only: a public address
  status          VARCHAR(40) NOT NULL DEFAULT 'submitted',
  review_notes    TEXT,
  reviewed_at     TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  patient_name    VARCHAR(150),
  patient_email   VARCHAR(255),
  medicines_text  TEXT
);
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS patient_name   VARCHAR(150);
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS patient_email  VARCHAR(255);
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS medicines_text TEXT;
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS storage_key    TEXT;
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS doctor_name    VARCHAR(150);
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS valid_until    DATE;
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS reviewed_by    BIGINT REFERENCES staff_users(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS prescriptions_user ON prescriptions (user_id, created_at DESC);

-- What the pharmacist read on the paper, and how many packs it covers in total.
CREATE TABLE IF NOT EXISTS prescription_items (
  prescription_id  BIGINT NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
  medicine_id      BIGINT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
  quantity_allowed INT NOT NULL CHECK (quantity_allowed > 0),
  directions       VARCHAR(200),
  PRIMARY KEY (prescription_id, medicine_id)
);

-- -------------------------------------------------------------------- orders
CREATE TABLE IF NOT EXISTS orders (
  id               BIGSERIAL PRIMARY KEY,
  user_id          VARCHAR(128) NOT NULL,
  status           VARCHAR(50) NOT NULL DEFAULT 'pending_pickup',
  prescription_id  BIGINT,
  pickup_time      TIMESTAMPTZ,
  rejection_reason TEXT,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  total_amount     NUMERIC(10,2) DEFAULT 0,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS total_amount     NUMERIC(10,2) DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pickup_time      TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS prescription_id  BIGINT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pickup_code      VARCHAR(6);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS hold_until       TIMESTAMPTZ;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS warnings         JSONB NOT NULL DEFAULT '[]';
ALTER TABLE orders ADD COLUMN IF NOT EXISTS patient_note     VARCHAR(500);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS completed_at     TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS orders_user   ON orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_status ON orders (status, created_at DESC);

CREATE TABLE IF NOT EXISTS order_items (
  id            BIGSERIAL PRIMARY KEY,
  order_id      BIGINT REFERENCES orders(id) ON DELETE CASCADE,
  medicine_id   BIGINT REFERENCES medicines(id) ON DELETE SET NULL,
  medicine_name VARCHAR(255),
  quantity      INT NOT NULL,
  unit_price    NUMERIC(10,2) DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS unit_price NUMERIC(10,2) DEFAULT 0;
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS rx         BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS order_items_order ON order_items (order_id);

-- Which packs were put aside for an order, so they can go back to the right batch.
CREATE TABLE IF NOT EXISTS order_allocations (
  order_item_id BIGINT NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  batch_id      BIGINT NOT NULL REFERENCES medicine_batches(id) ON DELETE CASCADE,
  quantity      INT NOT NULL CHECK (quantity > 0),
  PRIMARY KEY (order_item_id, batch_id)
);

CREATE TABLE IF NOT EXISTS stock_movements (
  id          BIGSERIAL PRIMARY KEY,
  medicine_id BIGINT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
  batch_no    VARCHAR(60),
  change      INT NOT NULL,
  reason      VARCHAR(30) NOT NULL,
  order_id    BIGINT REFERENCES orders(id) ON DELETE SET NULL,
  staff_id    BIGINT REFERENCES staff_users(id) ON DELETE SET NULL,
  note        VARCHAR(300),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS stock_movements_medicine ON stock_movements (medicine_id, created_at DESC);

CREATE TABLE IF NOT EXISTS drug_interactions (
  id                   BIGSERIAL PRIMARY KEY,
  medicine_a_id        BIGINT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
  medicine_b_id        BIGINT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
  severity             VARCHAR(20) NOT NULL CHECK (severity IN ('mild', 'moderate', 'severe')),
  clinical_description TEXT NOT NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (medicine_a_id <> medicine_b_id),
  UNIQUE (medicine_a_id, medicine_b_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id         BIGSERIAL PRIMARY KEY,
  user_id    VARCHAR(128) NOT NULL REFERENCES users(firebase_uid) ON DELETE CASCADE,
  type       VARCHAR(40) NOT NULL,
  title      VARCHAR(120) NOT NULL,
  message    TEXT NOT NULL,
  is_read    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS notifications_user ON notifications (user_id, created_at DESC);

-- ---------------------------------------------------- upgrade from version 1
DO $$
DECLARE c RECORD;
BEGIN
  -- Times were stored without a zone. The cart view would block the change.
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'users'
               AND column_name = 'created_at' AND data_type = 'timestamp without time zone') THEN
    DROP VIEW IF EXISTS cart_items_view;
    FOR c IN SELECT col.table_name, col.column_name FROM information_schema.columns col
             JOIN information_schema.tables t USING (table_schema, table_name)
             WHERE col.table_schema = 'public' AND t.table_type = 'BASE TABLE'
               AND col.data_type = 'timestamp without time zone'
               AND col.table_name IN ('users','user_settings','medicines','cart_items','staff_users','staff_sessions',
                                      'prescriptions','orders','order_items','drug_interactions','notifications')
    LOOP
      EXECUTE format('ALTER TABLE %I ALTER COLUMN %I TYPE TIMESTAMPTZ', c.table_name, c.column_name);
    END LOOP;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM schema_steps WHERE name = 'v2-stock') THEN
    IF to_regclass('public.medicine_details') IS NOT NULL THEN
      UPDATE medicines m SET price = COALESCE(d.price, 0), dose_interval_days = COALESCE(d.dose_interval_days, 0)
      FROM medicine_details d WHERE d.medicine_id = m.id;
    END IF;
    INSERT INTO medicine_batches (medicine_id, batch_no, expiry_date, quantity)
      SELECT id, 'OPENING', expiry_date, stock FROM medicines WHERE COALESCE(stock, 0) > 0
      ON CONFLICT DO NOTHING;
    INSERT INTO stock_movements (medicine_id, batch_no, change, reason)
      SELECT medicine_id, batch_no, quantity, 'opening' FROM medicine_batches WHERE batch_no = 'OPENING';
    INSERT INTO schema_steps (name) VALUES ('v2-stock');
  END IF;

  IF NOT EXISTS (SELECT 1 FROM schema_steps WHERE name = 'v2-orders') THEN
    IF to_regclass('public.order_details') IS NOT NULL THEN
      UPDATE orders o SET total_amount = d.total_amount
      FROM order_details d WHERE d.order_id = o.id AND COALESCE(o.total_amount, 0) = 0;
    END IF;
    IF to_regclass('public.order_item_details') IS NOT NULL THEN
      UPDATE order_items i SET unit_price = d.unit_price
      FROM order_item_details d WHERE d.order_item_id = i.id AND COALESCE(i.unit_price, 0) = 0;
    END IF;
    UPDATE order_items i SET rx = COALESCE(m.rx, FALSE) FROM medicines m WHERE m.id = i.medicine_id;
    INSERT INTO schema_steps (name) VALUES ('v2-orders');
  END IF;

  -- In version 1 anybody could open a pharmacist account on the sign-up page. They
  -- are switched off here; an administrator switches the real ones on again.
  IF NOT EXISTS (SELECT 1 FROM schema_steps WHERE name = 'v2-staff') THEN
    UPDATE staff_users SET is_active = FALSE WHERE role = 'Pharmacist';
    DELETE FROM staff_sessions;
    INSERT INTO schema_steps (name) VALUES ('v2-staff');
  END IF;

  -- The demo notifications of version 1 told patients about orders they never placed.
  IF NOT EXISTS (SELECT 1 FROM schema_steps WHERE name = 'v2-notifications') THEN
    DELETE FROM notifications WHERE
      (type = 'order' AND message LIKE 'Your order ORD-0038 (Ibuprofen)%') OR
      (type = 'prescription' AND message LIKE 'Your recent prescription upload has been reviewed%');
    INSERT INTO schema_steps (name) VALUES ('v2-notifications');
  END IF;

  -- The version 1 text for this pair was wrong: the concern is bleeding, not heart rhythm.
  IF NOT EXISTS (SELECT 1 FROM schema_steps WHERE name = 'v2-interactions') THEN
    UPDATE drug_interactions SET severity = 'moderate', updated_at = NOW(),
      clinical_description = 'Azithromycin may strengthen the effect of Warfarin and raise the risk of bleeding. Check the INR during and after the course.'
    WHERE clinical_description LIKE 'Azithromycin can prolong the QT interval. Combining with Warfarin%';
    INSERT INTO schema_steps (name) VALUES ('v2-interactions');
  END IF;
END $$;
