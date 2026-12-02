-- Phase 1 foundation (docs/07_CLAUDE_CODE/03_PHASED_IMPLEMENTATION_PLAN.md):
-- users, customer addresses, service areas and zones, vendors, stores and hubs,
-- categories and an audit log. UUID keys; money columns arrive with Phase 2.
--
-- Older versions of this app created users / categories / serviceable_areas with
-- SERIAL ids from the seeder. Their rows are copied into the new tables below
-- (users keep their password hashes but get new UUID ids, so old tokens stop
-- working and everyone signs in again), then the old tables are dropped.

-- ---------------------------------------------------------------- legacy tables
-- Renaming a table keeps its index names (users_pkey, users_phone_key ...),
-- which the new tables need, so those are renamed too.
DO $$
DECLARE
  old_name TEXT;
  idx RECORD;
BEGIN
  FOREACH old_name IN ARRAY ARRAY['users', 'categories', 'serviceable_areas'] LOOP
    IF to_regclass('public.' || old_name) IS NOT NULL THEN
      FOR idx IN
        SELECT i.relname FROM pg_index x
        JOIN pg_class i ON i.oid = x.indexrelid
        WHERE x.indrelid = to_regclass('public.' || old_name)
      LOOP
        EXECUTE format('ALTER INDEX %I RENAME TO %I', idx.relname, 'legacy_' || idx.relname);
      END LOOP;
      EXECUTE format('ALTER TABLE %I RENAME TO %I', old_name, 'legacy_' || old_name);
    END IF;
  END LOOP;
END $$;

-- Shared trigger: keep updated_at current on every UPDATE.
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------- identity
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(120) NOT NULL,
  email VARCHAR(180),
  phone VARCHAR(20) NOT NULL,
  password_hash TEXT NOT NULL,
  role VARCHAR(30) NOT NULL
    CHECK (role IN ('customer', 'vendor', 'delivery_partner', 'super_admin')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX users_phone_key ON users (phone);
CREATE UNIQUE INDEX users_email_key ON users (LOWER(email)) WHERE email IS NOT NULL;
CREATE INDEX users_role_idx ON users (role);
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------- geography
-- A service area is a town that is operated as configuration (docs D-001:
-- "Configure Bilhaur as a service area, not hard-coded logic").
CREATE TABLE service_areas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(100) NOT NULL,
  slug VARCHAR(120) NOT NULL UNIQUE,
  state VARCHAR(100) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TRIGGER service_areas_updated_at BEFORE UPDATE ON service_areas
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- A zone is a delivery area inside a service area: a town ward/sector served on
-- demand, or a village served on a schedule (docs D-004, D-005). Village days,
-- cut-off times and fees are still pending decisions, so they are not modelled yet.
CREATE TABLE zones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_area_id UUID NOT NULL REFERENCES service_areas (id) ON DELETE RESTRICT,
  name VARCHAR(120) NOT NULL,
  zone_type VARCHAR(20) NOT NULL CHECK (zone_type IN ('town', 'village')),
  delivery_mode VARCHAR(20) NOT NULL CHECK (delivery_mode IN ('on_demand', 'scheduled')),
  pincode VARCHAR(10),
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (service_area_id, name)
);
CREATE TRIGGER zones_updated_at BEFORE UPDATE ON zones
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------- customers
CREATE TABLE customer_addresses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  label VARCHAR(40),
  recipient_name VARCHAR(120) NOT NULL,
  phone VARCHAR(20) NOT NULL,
  address_line TEXT NOT NULL,
  landmark VARCHAR(200),
  zone_id UUID REFERENCES zones (id) ON DELETE SET NULL,
  latitude NUMERIC(9, 6),
  longitude NUMERIC(9, 6),
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX customer_addresses_user_idx ON customer_addresses (user_id);
CREATE UNIQUE INDEX customer_addresses_one_default ON customer_addresses (user_id) WHERE is_default;
CREATE TRIGGER customer_addresses_updated_at BEFORE UPDATE ON customer_addresses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------- supply
-- A vendor is the business behind one or more partner stores.
CREATE TABLE vendors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID UNIQUE REFERENCES users (id) ON DELETE SET NULL,
  business_name VARCHAR(160) NOT NULL,
  owner_name VARCHAR(120) NOT NULL,
  phone VARCHAR(20) NOT NULL,
  email VARCHAR(180),
  gstin VARCHAR(15),
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'suspended', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX vendors_status_idx ON vendors (status);
CREATE TRIGGER vendors_updated_at BEFORE UPDATE ON vendors
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Every place that fulfils orders (docs D-002, hybrid model):
--   source_type 'hub'           platform-owned stock, no vendor
--   source_type 'partner_store' a vendor's shop
-- One table means listings, stock and orders can point at a single
-- "fulfilment source" whatever its type.
CREATE TABLE stores (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type VARCHAR(20) NOT NULL CHECK (source_type IN ('hub', 'partner_store')),
  vendor_id UUID REFERENCES vendors (id) ON DELETE RESTRICT,
  service_area_id UUID NOT NULL REFERENCES service_areas (id) ON DELETE RESTRICT,
  name VARCHAR(160) NOT NULL,
  phone VARCHAR(20),
  address_line TEXT NOT NULL,
  latitude NUMERIC(9, 6),
  longitude NUMERIC(9, 6),
  status VARCHAR(20) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'suspended', 'closed')),
  is_accepting_orders BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT stores_vendor_matches_type CHECK (
    (source_type = 'hub' AND vendor_id IS NULL) OR
    (source_type = 'partner_store' AND vendor_id IS NOT NULL)
  ),
  -- Only an active store may take orders.
  CONSTRAINT stores_accepting_needs_active CHECK (NOT is_accepting_orders OR status = 'active')
);
CREATE INDEX stores_area_status_idx ON stores (service_area_id, status);
CREATE INDEX stores_vendor_idx ON stores (vendor_id);
CREATE TRIGGER stores_updated_at BEFORE UPDATE ON stores
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Which zones a store or hub delivers to.
CREATE TABLE store_service_zones (
  store_id UUID NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  zone_id UUID NOT NULL REFERENCES zones (id) ON DELETE CASCADE,
  PRIMARY KEY (store_id, zone_id)
);
CREATE INDEX store_service_zones_zone_idx ON store_service_zones (zone_id);

-- Weekly opening hours, local time (Asia/Kolkata). 0 = Sunday.
CREATE TABLE store_hours (
  store_id UUID NOT NULL REFERENCES stores (id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week BETWEEN 0 AND 6),
  opens_at TIME NOT NULL,
  closes_at TIME NOT NULL CHECK (closes_at > opens_at),
  PRIMARY KEY (store_id, day_of_week)
);

-- ---------------------------------------------------------------- catalogue
CREATE TABLE categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id UUID REFERENCES categories (id) ON DELETE RESTRICT,
  name VARCHAR(100) NOT NULL,
  slug VARCHAR(120) NOT NULL UNIQUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX categories_parent_idx ON categories (parent_id);
CREATE TRIGGER categories_updated_at BEFORE UPDATE ON categories
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------- audit
-- Who changed what (docs: "Keep audit/history tables for important state changes").
CREATE TABLE audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id UUID REFERENCES users (id) ON DELETE SET NULL,
  action VARCHAR(60) NOT NULL,
  entity_type VARCHAR(60) NOT NULL,
  entity_id UUID,
  before_data JSONB,
  after_data JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX audit_logs_entity_idx ON audit_logs (entity_type, entity_id, created_at DESC);
CREATE INDEX audit_logs_actor_idx ON audit_logs (actor_user_id, created_at DESC);

-- ---------------------------------------------------------------- copy legacy rows
DO $$
BEGIN
  IF to_regclass('public.legacy_users') IS NOT NULL THEN
    INSERT INTO users (name, email, phone, password_hash, role, is_active, created_at, updated_at)
    SELECT name, NULLIF(LOWER(TRIM(email)), ''), phone, password_hash, role, is_active, created_at, updated_at
    FROM legacy_users;
    DROP TABLE legacy_users;
  END IF;

  IF to_regclass('public.legacy_categories') IS NOT NULL THEN
    INSERT INTO categories (name, slug, sort_order, is_active, created_at)
    SELECT name, slug, ROW_NUMBER() OVER (ORDER BY id), is_active, created_at
    FROM legacy_categories;
    DROP TABLE legacy_categories;
  END IF;

  IF to_regclass('public.legacy_serviceable_areas') IS NOT NULL THEN
    INSERT INTO service_areas (name, slug, state, is_active, created_at)
    SELECT town, LOWER(REGEXP_REPLACE(TRIM(town), '\s+', '-', 'g')), state, is_active, created_at
    FROM legacy_serviceable_areas;
    DROP TABLE legacy_serviceable_areas;
  END IF;
END $$;
