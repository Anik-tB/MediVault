-- The table definitions of MediVault version 1, with a few rows, for the upgrade test.
CREATE TABLE IF NOT EXISTS users (
  id           BIGSERIAL PRIMARY KEY,
  firebase_uid VARCHAR(128) UNIQUE,           -- Maps DB profile to Firebase Auth user
  email        VARCHAR(255) UNIQUE NOT NULL,
  full_name    VARCHAR(150),
  phone        VARCHAR(30),
  role         VARCHAR(20) NOT NULL DEFAULT 'user',
  created_at   TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Added via user_profile_settings.sql (kept here for reference)
ALTER TABLE users ADD COLUMN IF NOT EXISTS department   VARCHAR(120);
ALTER TABLE users ADD COLUMN IF NOT EXISTS blood_group  VARCHAR(10);
ALTER TABLE users ADD COLUMN IF NOT EXISTS allergies    TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at   TIMESTAMP NOT NULL DEFAULT NOW();
CREATE TABLE IF NOT EXISTS medicines (
  id            BIGSERIAL PRIMARY KEY,
  name          VARCHAR(255) NOT NULL,
  rx            BOOLEAN DEFAULT FALSE,
  certificate   BOOLEAN DEFAULT FALSE,
  category      VARCHAR(100),
  category_icon VARCHAR(50),
  description   TEXT,
  stock         INT DEFAULT 0,
  expiry_date   DATE,                          -- Stored as DATE (matches live DB)
  created_at    TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Side table: stores pricing and clinical dose intervals
CREATE TABLE IF NOT EXISTS medicine_details (
  medicine_id        BIGINT PRIMARY KEY REFERENCES medicines(id) ON DELETE CASCADE,
  price              NUMERIC(10, 2) DEFAULT 0.00,
  dose_interval_days INT DEFAULT 0
);

-- ============================================================
CREATE TABLE IF NOT EXISTS cart_items (
  id BIGSERIAL PRIMARY KEY,
  user_id VARCHAR(128) NOT NULL, -- References firebase_uid
  medicine_id BIGINT REFERENCES medicines(id) ON DELETE CASCADE,
  quantity INT NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, medicine_id)
);
-- View: cart_items_view
-- Joins cart_items with medicines to display medicine name alongside cart data.
-- Use this view in pgAdmin for easy human-readable cart inspection.

CREATE OR REPLACE VIEW cart_items_view AS
  SELECT 
    c.id,
    c.user_id,
    c.medicine_id,
    m.name AS medicine_name,
    c.quantity,
    c.created_at
  FROM cart_items c
  JOIN medicines m ON c.medicine_id = m.id;
CREATE TABLE IF NOT EXISTS prescriptions (
  id              BIGSERIAL PRIMARY KEY,
  user_id         VARCHAR(128) NOT NULL,
  file_name       VARCHAR(255) NOT NULL,
  file_type       VARCHAR(120) NOT NULL,
  file_size_bytes BIGINT NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 5242880),
  storage_url     TEXT,
  status          VARCHAR(40) NOT NULL DEFAULT 'submitted',
  review_notes    TEXT,
  reviewed_at     TIMESTAMP,
  created_at      TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMP NOT NULL DEFAULT NOW(),
  patient_name    VARCHAR(150),           -- For guest orders or manual entry
  patient_email   VARCHAR(255),
  medicines_text  TEXT,                   -- Comma-separated medicine names from prescription
  CONSTRAINT prescriptions_status_check
    CHECK (status IN ('submitted', 'under_review', 'approved', 'rejected'))
);

-- Safe ALTER for existing databases
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS patient_name   VARCHAR(150);
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS patient_email  VARCHAR(255);
ALTER TABLE prescriptions ADD COLUMN IF NOT EXISTS medicines_text TEXT;
CREATE TABLE IF NOT EXISTS orders (
  id               BIGSERIAL PRIMARY KEY,
  user_id          VARCHAR(128) NOT NULL,
  status           VARCHAR(50) NOT NULL DEFAULT 'pending_pickup',
  prescription_id  BIGINT,                           -- FK added after prescriptions table created
  pickup_time      TIMESTAMP,
  rejection_reason TEXT,
  updated_at       TIMESTAMP NOT NULL DEFAULT NOW(),
  total_amount     NUMERIC(10, 2) DEFAULT 0.00,
  created_at       TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS order_items (
  id            BIGSERIAL PRIMARY KEY,
  order_id      BIGINT REFERENCES orders(id) ON DELETE CASCADE,
  medicine_id   BIGINT REFERENCES medicines(id) ON DELETE SET NULL,
  medicine_name VARCHAR(255),
  quantity      INT NOT NULL,
  unit_price    NUMERIC(10, 2) DEFAULT 0.00,
  created_at    TIMESTAMP NOT NULL DEFAULT NOW()
);

-- Side tables (for backward compatibility with older code)
CREATE TABLE IF NOT EXISTS order_details (
  order_id     BIGINT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  total_amount NUMERIC(10, 2) DEFAULT 0.00
);

CREATE TABLE IF NOT EXISTS order_item_details (
  order_item_id BIGINT PRIMARY KEY REFERENCES order_items(id) ON DELETE CASCADE,
  unit_price    NUMERIC(10, 2) DEFAULT 0.00
);

-- Safe ALTER for existing databases (idempotent — safe to re-run)
ALTER TABLE orders ADD COLUMN IF NOT EXISTS total_amount     NUMERIC(10, 2)  DEFAULT 0.00;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS pickup_time      TIMESTAMP;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS prescription_id  BIGINT;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS updated_at       TIMESTAMP NOT NULL DEFAULT NOW();

ALTER TABLE order_items ADD COLUMN IF NOT EXISTS unit_price  NUMERIC(10, 2)  DEFAULT 0.00;
-- Adds profile columns to users table
ALTER TABLE users ADD COLUMN IF NOT EXISTS department  VARCHAR(120);
ALTER TABLE users ADD COLUMN IF NOT EXISTS blood_group VARCHAR(10);
ALTER TABLE users ADD COLUMN IF NOT EXISTS allergies   TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at  TIMESTAMP NOT NULL DEFAULT NOW();

-- Per-user notification and UI preferences
CREATE TABLE IF NOT EXISTS user_settings (
  user_id          VARCHAR(128) PRIMARY KEY,
  order_alerts     BOOLEAN NOT NULL DEFAULT TRUE,
  low_stock_alerts BOOLEAN NOT NULL DEFAULT TRUE,
  expiry_alerts    BOOLEAN NOT NULL DEFAULT TRUE,
  weekly_reports   BOOLEAN NOT NULL DEFAULT FALSE,
  theme            VARCHAR(20) NOT NULL DEFAULT 'light',
  sidebar_density  VARCHAR(20) NOT NULL DEFAULT 'default',
  created_at       TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMP NOT NULL DEFAULT NOW(),
  CONSTRAINT user_settings_theme_check CHECK (theme IN ('light', 'dark', 'system')),
  CONSTRAINT user_settings_sidebar_density_check
    CHECK (sidebar_density IN ('compact', 'default', 'relaxed'))
);
CREATE TABLE IF NOT EXISTS notifications (
  id         BIGSERIAL PRIMARY KEY,
  user_id    VARCHAR(128) NOT NULL,
  type       VARCHAR(40) NOT NULL,
  title      VARCHAR(120) NOT NULL,
  message    TEXT NOT NULL,
  is_read    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_notification_user
    FOREIGN KEY (user_id)
    REFERENCES users(firebase_uid)
    ON DELETE CASCADE
);
-- ============================================================
-- admin_web.sql — MediVault Pharmacist Admin Portal
-- ============================================================
-- Migration Order (run in this sequence):
--   1. users.sql
--   2. medicines.sql
--   3. cart_items.sql
--   4. cart_items_view.sql
--   5. prescriptions.sql
--   6. orders.sql
--   7. user_profile_settings.sql
--   8. notifications.sql
--   9. admin_web.sql   <-- this file
-- ============================================================

-- ============================================================
-- TABLES: Staff authentication and drug interaction tracking
-- ============================================================

CREATE TABLE IF NOT EXISTS staff_users (
  id               BIGSERIAL PRIMARY KEY,
  full_name        VARCHAR(150) NOT NULL,
  email            VARCHAR(255) UNIQUE NOT NULL,
  employee_id      VARCHAR(50) UNIQUE,
  phone            VARCHAR(30),
  department       VARCHAR(120) NOT NULL DEFAULT 'Pharmacy & Dispensary',
  role             VARCHAR(50)  NOT NULL DEFAULT 'System Administrator',
  password_hash    VARCHAR(256) NOT NULL,
  password_salt    VARCHAR(128) NOT NULL,
  is_active        BOOLEAN NOT NULL DEFAULT TRUE,
  order_alerts     BOOLEAN NOT NULL DEFAULT TRUE,
  low_stock_alerts BOOLEAN NOT NULL DEFAULT TRUE,
  expiry_alerts    BOOLEAN NOT NULL DEFAULT TRUE,
  weekly_reports   BOOLEAN NOT NULL DEFAULT FALSE,
  theme            VARCHAR(20)  NOT NULL DEFAULT 'light',
  sidebar_density  VARCHAR(20)  NOT NULL DEFAULT 'default',
  created_at       TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMP NOT NULL DEFAULT NOW(),
  CONSTRAINT staff_users_theme_check
    CHECK (theme IN ('light', 'dark', 'system')),
  CONSTRAINT staff_users_sidebar_density_check
    CHECK (sidebar_density IN ('compact', 'default', 'relaxed'))
);

CREATE TABLE IF NOT EXISTS staff_sessions (
  id         BIGSERIAL PRIMARY KEY,
  staff_id   BIGINT NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
  token_hash VARCHAR(128) UNIQUE NOT NULL,
  expires_at TIMESTAMP NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS drug_interactions (
  id                   BIGSERIAL PRIMARY KEY,
  medicine_a_id        BIGINT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
  medicine_b_id        BIGINT NOT NULL REFERENCES medicines(id) ON DELETE CASCADE,
  severity             VARCHAR(20) NOT NULL,
  clinical_description TEXT NOT NULL,
  created_at           TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMP NOT NULL DEFAULT NOW(),
  CONSTRAINT drug_interactions_severity_check
    CHECK (severity IN ('mild', 'moderate', 'severe')),
  CONSTRAINT drug_interactions_pair_check
    CHECK (medicine_a_id <> medicine_b_id),
  CONSTRAINT drug_interactions_unique_pair
    UNIQUE (medicine_a_id, medicine_b_id)
);

-- ============================================================
INSERT INTO medicines (name, rx, category, stock, expiry_date) VALUES ('Metformin', true, 'Diabetes', 500, '2090-06-30'), ('Ibuprofen', false, 'Painkiller', 20, '2090-11-20'), ('Warfarin', true, 'Anticoagulant', 0, '2090-11-20');
INSERT INTO medicine_details VALUES (1, 45, 5);
INSERT INTO users (firebase_uid, email, full_name) VALUES ('fb1', 'old@example.com', 'Old Patient');
INSERT INTO orders (user_id, status) VALUES ('fb1', 'completed');
INSERT INTO order_items (order_id, medicine_id, medicine_name, quantity) VALUES (1, 1, 'Metformin', 1);
INSERT INTO order_details VALUES (1, 47.25);
INSERT INTO notifications (user_id, type, title, message) VALUES ('fb1', 'order', 'Order Ready for Pickup', 'Your order ORD-0038 (Ibuprofen) is now ready to be picked up at the counter.'), ('fb1', 'order_update', 'Real one', 'Your order ORD-0001 is ready.');
INSERT INTO drug_interactions (medicine_a_id, medicine_b_id, severity, clinical_description) VALUES (2, 3, 'mild', 'Azithromycin can prolong the QT interval. Combining with Warfarin increases risk of serious cardiac arrhythmias.');
