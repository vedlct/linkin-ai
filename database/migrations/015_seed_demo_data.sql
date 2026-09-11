-- =============================================================================
--  Linkin AI ERP  ·  Migration 015  ·  Demo Data  (OPTIONAL)
-- -----------------------------------------------------------------------------
--  Sample buyers, suppliers, materials, users and one worked purchase order, so
--  a fresh install has something to look at. Skip this file on a production
--  deployment — install.sql runs it, install_production.sql does not.
--
--  SECURITY: password_hash below is a placeholder, not a usable credential.
--  Generate real hashes before exposing this database to anyone:
--
--      PHP    : password_hash('…', PASSWORD_BCRYPT)
--      Node   : await bcrypt.hash('…', 12)
--      Python : bcrypt.hashpw(b'…', bcrypt.gensalt(12))
--
--  Depends  : 014_seed_reference_data.sql
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  Demo users — one per role, matching the frontend's demo sign-ins.
-- -----------------------------------------------------------------------------
INSERT INTO users (employee_code, full_name, email, password_hash, role_id, department, designation)
SELECT x.code, x.name, x.email, '$2y$12$REPLACE.THIS.PLACEHOLDER.WITH.A.REAL.BCRYPT.HASH.VALUE', r.role_id, x.dept, x.title
  FROM (
      SELECT 'EMP-001' AS code, 'System Admin'       AS name, 'admin@linkin.ai'      AS email, 'super_admin'        AS role, 'Administration' AS dept, 'System Administrator' AS title UNION ALL
      SELECT 'EMP-002', 'Merchandising User',  'merch@linkin.ai',      'merchandising_user', 'Merchandising', 'Senior Merchandiser'  UNION ALL
      SELECT 'EMP-003', 'Design User',         'design@linkin.ai',     'design_user',        'Design',        'Design Executive'     UNION ALL
      SELECT 'EMP-004', 'Yarn User',           'yarn@linkin.ai',       'yarn_user',          'Yarn',          'Yarn Store In-charge'  UNION ALL
      SELECT 'EMP-005', 'Store User',          'store@linkin.ai',      'store_user',         'Store',         'Store In-charge'       UNION ALL
      SELECT 'EMP-006', 'Management User',     'management@linkin.ai', 'management_user',    'Management',    'General Manager'
  ) x
  JOIN roles r ON r.role_code = x.role;


-- -----------------------------------------------------------------------------
--  Buyers and their contacts
-- -----------------------------------------------------------------------------
INSERT INTO buyers (buyer_code, buyer_name, country, default_currency, default_scale_id, payment_terms)
SELECT x.code, x.name, x.country, x.ccy, s.scale_id, x.terms
  FROM (
      SELECT 'BYR-001' AS code, 'Northwind Apparel'  AS name, 'United Kingdom' AS country, 'GBP' AS ccy, 'ALPHA-ADULT' AS scale, 'TT 60 days' AS terms UNION ALL
      SELECT 'BYR-002', 'Vega Fashion Group',  'Germany',       'EUR', 'EU-NUM',      'LC at sight' UNION ALL
      SELECT 'BYR-003', 'Harbour & Co.',       'United States', 'USD', 'ALPHA-ADULT', 'TT 45 days'  UNION ALL
      SELECT 'BYR-004', 'Lumen Kidswear',      'Netherlands',   'EUR', 'KIDS-AGE',    'LC 90 days'
  ) x
  LEFT JOIN size_scales s ON s.scale_code = x.scale;

INSERT INTO party_contacts (party_type, party_id, contact_person, designation, phone, email, is_primary)
SELECT 'buyer', b.buyer_id, x.person, x.title, x.phone, x.email, 1
  FROM (
      SELECT 'BYR-001' AS code, 'Alex Whitfield' AS person, 'Sourcing Manager' AS title, '+44 20 7946 0102' AS phone, 'alex@northwind.example'  AS email UNION ALL
      SELECT 'BYR-002', 'Marta Keller',   'Buying Director',  '+49 30 5550 1188', 'marta@vega.example'      UNION ALL
      SELECT 'BYR-003', 'Dana Reyes',     'Product Manager',  '+1 212 555 0147',  'dana@harbourco.example'  UNION ALL
      SELECT 'BYR-004', 'Sanne de Vries', 'Head of Sourcing', '+31 20 555 0193',  'sanne@lumen.example'
  ) x
  JOIN buyers b ON b.buyer_code = x.code;


-- -----------------------------------------------------------------------------
--  Suppliers
-- -----------------------------------------------------------------------------
INSERT INTO suppliers (supplier_code, supplier_name, supplier_type, country, default_currency, lead_time_days, rating) VALUES
    ('SUP-001', 'Meridian Yarn Mills',      'Yarn',        'Bangladesh', 'USD', 30, 4.40),
    ('SUP-002', 'Anatolia Fibre Co.',       'Yarn',        'Turkey',     'EUR', 45, 4.10),
    ('SUP-003', 'Crestline Trims Ltd.',     'Accessories', 'China',      'USD', 21, 3.90),
    ('SUP-004', 'Delta Packaging & Labels', 'Accessories', 'Bangladesh', 'BDT', 14, 4.60),
    ('SUP-005', 'Summit Spinning House',    'Both',        'India',      'USD', 35, 4.20);


-- -----------------------------------------------------------------------------
--  Colours and materials
-- -----------------------------------------------------------------------------
INSERT INTO colours (colour_code, colour_name, hex_value) VALUES
    ('COL-BLK', 'Black',         '#111111'),
    ('COL-NVY', 'Navy',          '#1F3864'),
    ('COL-CRM', 'Cream',         '#F2E8D5'),
    ('COL-CHR', 'Charcoal',      '#4A4A4A'),
    ('COL-BRG', 'Burgundy',      '#6E1F2E'),
    ('COL-FOR', 'Forest Green',  '#25503B');

INSERT INTO materials (material_code, material_name, material_category, composition, count_or_spec, colour_id, uom_id, reorder_level)
SELECT x.code, x.name, x.cat, x.comp, x.spec, c.colour_id, u.uom_id, x.reorder
  FROM (
      SELECT 'YRN-001' AS code, 'Merino Wool 2/28 — Navy'   AS name, 'Yarn'      AS cat, '100% Merino Wool'      AS comp, '2/28 Nm' AS spec, 'COL-NVY' AS col, 'KG'  AS uom,  500.000 AS reorder UNION ALL
      SELECT 'YRN-002', 'Cotton Blend 2/30 — Cream',   'Yarn',      '60% Cotton 40% Acrylic', '2/30 Nm', 'COL-CRM', 'KG',  400.000 UNION ALL
      SELECT 'YRN-003', 'Lambswool 1/15 — Charcoal',   'Yarn',      '100% Lambswool',         '1/15 Nm', 'COL-CHR', 'KG',  350.000 UNION ALL
      SELECT 'YRN-004', 'Acrylic 2/32 — Black',        'Yarn',      '100% Acrylic',           '2/32 Nm', 'COL-BLK', 'KG',  600.000 UNION ALL
      SELECT 'ACC-001', 'Woven Main Label',            'Accessory', NULL,                     '45x20mm', NULL,      'PCS', 5000.000 UNION ALL
      SELECT 'ACC-002', 'Care Label — Multi-language', 'Accessory', NULL,                     '30x60mm', NULL,      'PCS', 5000.000 UNION ALL
      SELECT 'ACC-003', 'Horn Button 18L',             'Accessory', NULL,                     '18 Ligne',NULL,      'PCS', 8000.000 UNION ALL
      SELECT 'ACC-004', 'Polybag 300x400mm',           'Packaging', NULL,                     '300x400', NULL,      'PCS', 3000.000 UNION ALL
      SELECT 'ACC-005', 'Export Carton 5-ply',         'Packaging', NULL,                     '60x40x35',NULL,      'PCS',  500.000
  ) x
  LEFT JOIN colours c ON c.colour_code = x.col
  JOIN units_of_measure u ON u.uom_code = x.uom;


-- -----------------------------------------------------------------------------
--  Styles
-- -----------------------------------------------------------------------------
INSERT INTO styles (style_no, style_name, buyer_id, season_id, gauge_id, quality)
SELECT x.style_no, x.style_name, b.buyer_id, s.season_id, g.gauge_id, x.quality
  FROM (
      SELECT 'ST-4410' AS style_no, 'Crew Neck Pullover'    AS style_name, 'BYR-001' AS buyer, 'AW26' AS season, '12GG' AS gauge, '100% Merino Wool'       AS quality UNION ALL
      SELECT 'ST-4411', 'Cable Knit Cardigan',        'BYR-002', 'AW26', '7GG',  '60% Cotton 40% Acrylic' UNION ALL
      SELECT 'ST-4412', 'Roll Neck Sweater',          'BYR-003', 'AW26', '5GG',  '100% Lambswool'         UNION ALL
      SELECT 'ST-4413', 'Kids Zip Hoodie',            'BYR-004', 'SS27', '12GG', '100% Acrylic'
  ) x
  JOIN buyers  b ON b.buyer_code  = x.buyer
  JOIN seasons s ON s.season_code = x.season
  JOIN gauges  g ON g.gauge_code  = x.gauge;


-- -----------------------------------------------------------------------------
--  Pre-bookings
-- -----------------------------------------------------------------------------
INSERT INTO pre_bookings (booking_no, buyer_id, style_id, season_id, gauge_id, booking_month,
                          booking_qty, confirmed_qty, status, created_by)
SELECT CONCAT('PB-2026-', LPAD(ROW_NUMBER() OVER (ORDER BY x.style_no), 4, '0')),
       b.buyer_id, st.style_id, se.season_id, g.gauge_id, x.month, x.booked, x.confirmed, x.status,
       (SELECT user_id FROM users WHERE email = 'merch@linkin.ai')
  FROM (
      SELECT 'ST-4410' AS style_no, 'BYR-001' AS buyer, 'AW26' AS season, '12GG' AS gauge, DATE '2026-03-01' AS month, 12000.00 AS booked, 9500.00  AS confirmed, 'Partially Confirmed' AS status UNION ALL
      SELECT 'ST-4411', 'BYR-002', 'AW26', '7GG',  DATE '2026-03-01',  8000.00, 8000.00, 'Confirmed'           UNION ALL
      SELECT 'ST-4412', 'BYR-003', 'AW26', '5GG',  DATE '2026-04-01', 15000.00, 6000.00, 'Partially Confirmed' UNION ALL
      SELECT 'ST-4413', 'BYR-004', 'SS27', '12GG', DATE '2026-05-01', 10000.00,     0.00, 'Pending'
  ) x
  JOIN buyers  b  ON b.buyer_code   = x.buyer
  JOIN styles  st ON st.style_no    = x.style_no
  JOIN seasons se ON se.season_code = x.season
  JOIN gauges  g  ON g.gauge_code   = x.gauge;


-- -----------------------------------------------------------------------------
--  Purchase orders
--
--  order_qty and confirmed_qty are left at 0 here: the po_items trigger fills
--  them from the size breakdown inserted below, which is exactly the behaviour
--  this seed is meant to demonstrate.
-- -----------------------------------------------------------------------------
INSERT INTO purchase_orders (po_number, buyer_id, style_id, season_id, production_unit_id, gauge_id,
                             status_id, currency_code, unit_price, order_date, delivery_date,
                             item_name_code, created_by)
SELECT x.po_number, b.buyer_id, st.style_id, se.season_id, pu.unit_id, g.gauge_id,
       ps.status_id, x.ccy, x.price, x.order_date, x.delivery_date, x.item_code,
       (SELECT user_id FROM users WHERE email = 'merch@linkin.ai')
  FROM (
      SELECT 'PO-2026-00001' AS po_number, 'BYR-001' AS buyer, 'ST-4410' AS style, 'AW26' AS season, 'BWSL' AS unit, '12GG' AS gauge, 'STORE_READY'      AS status, 'GBP' AS ccy, 24.5000 AS price, DATE '2026-02-10' AS order_date, DATE '2026-08-15' AS delivery_date, 'CREW-NAVY'  AS item_code UNION ALL
      SELECT 'PO-2026-00002', 'BYR-002', 'ST-4411', 'AW26', 'BWSL', '7GG',  'YARN_PROCESSING',  'EUR', 31.0000, DATE '2026-02-18', DATE '2026-09-01', 'CABLE-CRM'  UNION ALL
      SELECT 'PO-2026-00003', 'BYR-003', 'ST-4412', 'AW26', 'DISL', '5GG',  'SENT_TO_DESIGN',   'USD', 28.7500, DATE '2026-03-05', DATE '2026-09-20', 'ROLL-CHR'   UNION ALL
      SELECT 'PO-2026-00004', 'BYR-004', 'ST-4413', 'SS27', 'BWSL', '12GG', 'CREATED',          'EUR', 16.2000, DATE '2026-03-22', DATE '2026-10-10', 'KIDS-BLK'
  ) x
  JOIN buyers            b  ON b.buyer_code   = x.buyer
  JOIN styles            st ON st.style_no    = x.style
  JOIN seasons           se ON se.season_code = x.season
  JOIN production_units  pu ON pu.unit_code   = x.unit
  JOIN gauges            g  ON g.gauge_code   = x.gauge
  JOIN po_statuses       ps ON ps.status_code = x.status;


-- -----------------------------------------------------------------------------
--  Size breakdown. Inserting these fires trg_po_items_ai, which rolls the
--  quantities up onto the order header.
--
--  The rows are staged in a temporary table first. MySQL refuses to let a
--  trigger update a table that the statement invoking it already reads, so an
--  INSERT ... SELECT that joined purchase_orders here would fail with error
--  1442. Resolving the po_number lookups up front keeps the second statement
--  free of any reference to purchase_orders. Ordinary application inserts pass
--  po_id directly and never hit this.
-- -----------------------------------------------------------------------------
CREATE TEMPORARY TABLE tmp_po_items (
    po_id     BIGINT UNSIGNED NOT NULL,
    colour_id BIGINT UNSIGNED NOT NULL,
    size_id   SMALLINT UNSIGNED NOT NULL,
    qty       DECIMAL(14,2) NOT NULL
) ENGINE = InnoDB;

INSERT INTO tmp_po_items (po_id, colour_id, size_id, qty)
SELECT po.po_id, c.colour_id, sz.size_id, x.qty
  FROM (
      SELECT 'PO-2026-00001' AS po_num, 'COL-NVY' AS col, 'ALPHA-ADULT' AS scale, 'S'   AS size, 1200.00 AS qty UNION ALL
      SELECT 'PO-2026-00001', 'COL-NVY', 'ALPHA-ADULT', 'M',   2400.00 UNION ALL
      SELECT 'PO-2026-00001', 'COL-NVY', 'ALPHA-ADULT', 'L',   2400.00 UNION ALL
      SELECT 'PO-2026-00001', 'COL-NVY', 'ALPHA-ADULT', 'XL',  1500.00 UNION ALL
      SELECT 'PO-2026-00001', 'COL-BLK', 'ALPHA-ADULT', 'M',   1000.00 UNION ALL
      SELECT 'PO-2026-00001', 'COL-BLK', 'ALPHA-ADULT', 'L',   1000.00 UNION ALL

      SELECT 'PO-2026-00002', 'COL-CRM', 'EU-NUM', '38', 1600.00 UNION ALL
      SELECT 'PO-2026-00002', 'COL-CRM', 'EU-NUM', '40', 2400.00 UNION ALL
      SELECT 'PO-2026-00002', 'COL-CRM', 'EU-NUM', '42', 2400.00 UNION ALL
      SELECT 'PO-2026-00002', 'COL-BRG', 'EU-NUM', '40', 1600.00 UNION ALL

      SELECT 'PO-2026-00003', 'COL-CHR', 'ALPHA-ADULT', 'M',  2000.00 UNION ALL
      SELECT 'PO-2026-00003', 'COL-CHR', 'ALPHA-ADULT', 'L',  2500.00 UNION ALL
      SELECT 'PO-2026-00003', 'COL-FOR', 'ALPHA-ADULT', 'L',  1500.00 UNION ALL

      SELECT 'PO-2026-00004', 'COL-BLK', 'KIDS-AGE', '4-5', 2500.00 UNION ALL
      SELECT 'PO-2026-00004', 'COL-BLK', 'KIDS-AGE', '6-7', 2500.00 UNION ALL
      SELECT 'PO-2026-00004', 'COL-NVY', 'KIDS-AGE', '6-7', 2000.00
  ) x
  JOIN purchase_orders po ON po.po_number  = x.po_num
  JOIN colours         c  ON c.colour_code = x.col
  JOIN size_scales     ss ON ss.scale_code = x.scale
  JOIN sizes           sz ON sz.scale_id   = ss.scale_id AND sz.size_label = x.size;

INSERT INTO po_items (po_id, colour_id, size_id, order_qty, confirmed_qty)
SELECT po_id, colour_id, size_id, qty, qty FROM tmp_po_items;

DROP TEMPORARY TABLE tmp_po_items;


-- -----------------------------------------------------------------------------
--  Link the confirmed orders back to their pre-bookings so the Booking vs
--  Confirmed report reconciles rather than relying on typed figures.
-- -----------------------------------------------------------------------------
INSERT INTO pre_booking_orders (booking_id, po_id, applied_qty)
SELECT pb.booking_id, po.po_id, po.confirmed_qty
  FROM purchase_orders po
  JOIN styles s       ON s.style_id  = po.style_id
  JOIN pre_bookings pb ON pb.style_id = s.style_id
 WHERE po.po_number IN ('PO-2026-00001','PO-2026-00002','PO-2026-00003');


-- -----------------------------------------------------------------------------
--  A Design consumption sheet for the two orders that have passed Design.
-- -----------------------------------------------------------------------------
INSERT INTO design_consumption_requests (po_id, revision_no, is_current, status,
                                         requested_by, prepared_by, submitted_at)
SELECT po.po_id, 1, 1, 'Approved',
       (SELECT user_id FROM users WHERE email = 'merch@linkin.ai'),
       (SELECT user_id FROM users WHERE email = 'design@linkin.ai'),
       NOW()
  FROM purchase_orders po
 WHERE po.po_number IN ('PO-2026-00001','PO-2026-00002');

INSERT INTO design_consumption_items (request_id, material_id, uom_id, consumption_per_unit, wastage_pct)
SELECT dcr.request_id, m.material_id, m.uom_id, x.per_unit, x.wastage
  FROM (
      SELECT 'PO-2026-00001' AS po_num, 'YRN-001' AS mat, 0.42000 AS per_unit, 5.00 AS wastage UNION ALL
      SELECT 'PO-2026-00001', 'ACC-001', 1.00000, 2.00 UNION ALL
      SELECT 'PO-2026-00001', 'ACC-002', 1.00000, 2.00 UNION ALL
      SELECT 'PO-2026-00001', 'ACC-004', 1.00000, 3.00 UNION ALL
      SELECT 'PO-2026-00002', 'YRN-002', 0.55000, 6.00 UNION ALL
      SELECT 'PO-2026-00002', 'ACC-003', 6.00000, 4.00 UNION ALL
      SELECT 'PO-2026-00002', 'ACC-001', 1.00000, 2.00
  ) x
  JOIN purchase_orders po ON po.po_number = x.po_num
  JOIN design_consumption_requests dcr ON dcr.po_id = po.po_id AND dcr.is_current = 1
  JOIN materials m ON m.material_code = x.mat;


-- -----------------------------------------------------------------------------
--  Opening stock, posted as ledger movements — the only sanctioned way to
--  create a balance. sp_post_stock_movement creates each lot on first receipt.
-- -----------------------------------------------------------------------------
SET @admin_id = (SELECT user_id FROM users WHERE email = 'yarn@linkin.ai');
SET @yarn_loc = (SELECT location_id FROM stock_locations WHERE location_code = 'YS-MAIN');
SET @acc_loc  = (SELECT location_id FROM stock_locations WHERE location_code = 'AS-MAIN');

CALL sp_post_stock_movement((SELECT material_id FROM materials WHERE material_code = 'YRN-001'),
     @yarn_loc, 'LOT-N2401', 'receipt', 1850.000, NULL,
     (SELECT supplier_id FROM suppliers WHERE supplier_code = 'SUP-001'),
     'opening_balance', NULL, @admin_id, 'Opening stock', @mv);

CALL sp_post_stock_movement((SELECT material_id FROM materials WHERE material_code = 'YRN-002'),
     @yarn_loc, 'LOT-C2402', 'receipt', 920.000, NULL,
     (SELECT supplier_id FROM suppliers WHERE supplier_code = 'SUP-002'),
     'opening_balance', NULL, @admin_id, 'Opening stock', @mv);

CALL sp_post_stock_movement((SELECT material_id FROM materials WHERE material_code = 'YRN-003'),
     @yarn_loc, 'LOT-L2403', 'receipt', 310.000, NULL,
     (SELECT supplier_id FROM suppliers WHERE supplier_code = 'SUP-005'),
     'opening_balance', NULL, @admin_id, 'Opening stock — below reorder level', @mv);

CALL sp_post_stock_movement((SELECT material_id FROM materials WHERE material_code = 'ACC-001'),
     @acc_loc, 'LOT-LBL01', 'receipt', 24000.000, NULL,
     (SELECT supplier_id FROM suppliers WHERE supplier_code = 'SUP-003'),
     'opening_balance', NULL, @admin_id, 'Opening stock', @mv);

CALL sp_post_stock_movement((SELECT material_id FROM materials WHERE material_code = 'ACC-003'),
     @acc_loc, 'LOT-BTN01', 'receipt', 60000.000, NULL,
     (SELECT supplier_id FROM suppliers WHERE supplier_code = 'SUP-003'),
     'opening_balance', NULL, @admin_id, 'Opening stock', @mv);

CALL sp_post_stock_movement((SELECT material_id FROM materials WHERE material_code = 'ACC-004'),
     @acc_loc, 'LOT-PLY01', 'receipt', 15000.000, NULL,
     (SELECT supplier_id FROM suppliers WHERE supplier_code = 'SUP-004'),
     'opening_balance', NULL, @admin_id, 'Opening stock', @mv);

-- Issue a little yarn to the knitting floor so the stock card shows movement
-- in both directions rather than a single opening line.
CALL sp_post_stock_movement((SELECT material_id FROM materials WHERE material_code = 'YRN-001'),
     @yarn_loc, 'LOT-N2401', 'issue', 380.000,
     (SELECT po_id FROM purchase_orders WHERE po_number = 'PO-2026-00001'),
     NULL, 'opening_balance', NULL, @admin_id, 'Issued to knitting floor', @mv);


-- -----------------------------------------------------------------------------
--  Production activity on the order that has reached the floor.
-- -----------------------------------------------------------------------------
INSERT INTO production_plans (po_id, prod_stage_id, unit_id, planned_qty,
                              planned_start_date, planned_end_date, status, created_by)
SELECT po.po_id, ps.prod_stage_id, po.production_unit_id, po.confirmed_qty,
       DATE '2026-06-01', DATE '2026-07-15', 'In Progress',
       (SELECT user_id FROM users WHERE email = 'merch@linkin.ai')
  FROM purchase_orders po
  JOIN production_stages ps ON ps.stage_code = 'Knitting'
 WHERE po.po_number = 'PO-2026-00001';

-- Staged through a temporary table for the same reason as po_items above:
-- trg_progress_ai writes to production_plans, so the inserting statement must
-- not itself read production_plans.
CREATE TEMPORARY TABLE tmp_progress (
    po_id         BIGINT UNSIGNED   NOT NULL,
    prod_stage_id TINYINT UNSIGNED  NOT NULL,
    plan_id       BIGINT UNSIGNED   NOT NULL,
    unit_id       TINYINT UNSIGNED      NULL,
    production_date DATE            NOT NULL,
    produced_qty  DECIMAL(14,2)     NOT NULL,
    rejected_qty  DECIMAL(14,2)     NOT NULL,
    manpower      SMALLINT UNSIGNED     NULL,
    hours         DECIMAL(8,2)          NULL,
    recorded_by   BIGINT UNSIGNED       NULL
) ENGINE = InnoDB;

INSERT INTO tmp_progress (po_id, prod_stage_id, plan_id, unit_id, production_date,
                          produced_qty, rejected_qty, manpower, hours, recorded_by)
SELECT po.po_id, ps.prod_stage_id, pl.plan_id, po.production_unit_id, x.pdate,
       x.produced, x.rejected, x.manpower, x.hours,
       (SELECT user_id FROM users WHERE email = 'merch@linkin.ai')
  FROM (
      SELECT DATE '2026-06-01' AS pdate, 420.00 AS produced, 8.00 AS rejected, 24 AS manpower, 176.00 AS hours UNION ALL
      SELECT DATE '2026-06-02', 465.00, 5.00,  24, 176.00 UNION ALL
      SELECT DATE '2026-06-03', 480.00, 11.00, 26, 190.00 UNION ALL
      SELECT DATE '2026-06-04', 455.00, 6.00,  25, 184.00 UNION ALL
      SELECT DATE '2026-06-05', 498.00, 4.00,  26, 190.00
  ) x
  JOIN purchase_orders po ON po.po_number = 'PO-2026-00001'
  JOIN production_stages ps ON ps.stage_code = 'Knitting'
  JOIN production_plans pl ON pl.po_id = po.po_id AND pl.prod_stage_id = ps.prod_stage_id;

INSERT INTO production_progress (po_id, prod_stage_id, plan_id, unit_id, production_date,
                                 produced_qty, rejected_qty, manpower_count, machine_hours, recorded_by)
SELECT po_id, prod_stage_id, plan_id, unit_id, production_date,
       produced_qty, rejected_qty, manpower, hours, recorded_by
  FROM tmp_progress;

DROP TEMPORARY TABLE tmp_progress;


-- -----------------------------------------------------------------------------
--  Align the document sequences with the numbers already used above, so the
--  first generated number does not collide with the demo data.
-- -----------------------------------------------------------------------------
UPDATE document_sequences SET last_number = 4, current_year = 2026 WHERE sequence_key = 'PO';
UPDATE document_sequences SET last_number = 4, current_year = 2026 WHERE sequence_key = 'PREBOOK';
