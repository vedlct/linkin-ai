-- =============================================================================
--  Linkin AI ERP  ·  Migration 014  ·  Reference Data
-- -----------------------------------------------------------------------------
--  The rows the application cannot run without: roles, modules, workflow stages
--  and statuses, the legal transitions between them, units, locations, document
--  sequences and default settings.
--
--  Values mirror the constants already used by the frontend
--  (src/lib/permissions.ts, src/lib/workflow-status.ts, src/types/auth.ts), so
--  the database and the UI agree on every code and percentage.
--
--  Depends  : all preceding migrations
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  Roles — insertion order fixes super_admin at role_id = 1, which
--  sp_advance_po_status treats as the override role.
-- -----------------------------------------------------------------------------
INSERT INTO roles (role_code, role_name, description) VALUES
    ('super_admin',        'Admin',              'Unrestricted access to every module and administrative function'),
    ('merchandising_user', 'Merchandising User', 'Creates and manages purchase orders through the workflow'),
    ('design_user',        'Design User',        'Records style consumption against submitted orders'),
    ('yarn_user',          'Yarn User',          'Manages yarn procurement, inspection and inventory'),
    ('store_user',         'Store User',         'Manages accessories receiving, inspection and inventory'),
    ('management_user',    'Management User',    'Read-focused cross-department reporting and tracking');


-- -----------------------------------------------------------------------------
--  Modules
-- -----------------------------------------------------------------------------
INSERT INTO modules (module_key, module_name, base_route, sort_order) VALUES
    ('dashboard',   'Dashboard',   '/dashboard',             1),
    ('merchandise', 'Merchandise', '/merchandise/dashboard', 2),
    ('design',      'Design',      '/design/dashboard',      3),
    ('yarn',        'Yarn',        '/yarn/dashboard',        4),
    ('store',       'Store',       '/store',                 5),
    ('reports',     'Management',  '/management',            6);


-- -----------------------------------------------------------------------------
--  Role → module access. Management is granted read-only.
-- -----------------------------------------------------------------------------
INSERT INTO role_modules (role_id, module_id, can_read, can_write)
SELECT r.role_id, m.module_id, 1, 1
  FROM roles r CROSS JOIN modules m
 WHERE r.role_code = 'super_admin';

INSERT INTO role_modules (role_id, module_id, can_read, can_write)
SELECT r.role_id, m.module_id, 1,
       CASE WHEN r.role_code = 'management_user' OR m.module_key = 'dashboard' THEN 0 ELSE 1 END
  FROM roles r JOIN modules m
    ON (r.role_code = 'merchandising_user' AND m.module_key IN ('dashboard','merchandise'))
    OR (r.role_code = 'design_user'        AND m.module_key IN ('dashboard','design'))
    OR (r.role_code = 'yarn_user'          AND m.module_key IN ('dashboard','yarn'))
    OR (r.role_code = 'store_user'         AND m.module_key IN ('dashboard','store'))
    OR (r.role_code = 'management_user'    AND m.module_key IN ('dashboard','reports'));


-- -----------------------------------------------------------------------------
--  Workflow stages
-- -----------------------------------------------------------------------------
INSERT INTO po_stages (stage_code, stage_name, sequence_order, owning_module_id)
SELECT s.code, s.name, s.seq, m.module_id
  FROM (
      SELECT 'Draft'       AS code, 'Draft'         AS name, 1 AS seq, 'merchandise' AS owner_module UNION ALL
      SELECT 'Design',           'Design',            2, 'design'      UNION ALL
      SELECT 'Yarn',             'Yarn',              3, 'yarn'        UNION ALL
      SELECT 'Store',            'Store',             4, 'store'       UNION ALL
      SELECT 'Knitting',         'Knitting',          5, 'merchandise' UNION ALL
      SELECT 'Linking',          'Linking',           6, 'merchandise' UNION ALL
      SELECT 'Finishing',        'Finishing',         7, 'merchandise' UNION ALL
      SELECT 'ReadyToShip',      'Ready to Ship',     8, 'merchandise' UNION ALL
      SELECT 'Completed',        'Completed',         9, 'merchandise'
  ) s
  LEFT JOIN modules m ON m.module_key = s.owner_module;


-- -----------------------------------------------------------------------------
--  Workflow statuses. progress_pct matches workflowProgressByStatus in
--  src/lib/workflow-status.ts exactly.
-- -----------------------------------------------------------------------------
INSERT INTO po_statuses (status_code, status_label, stage_id, sequence_order, progress_pct, badge_tone, is_terminal)
SELECT s.code, s.label, st.stage_id, s.seq, s.pct, s.tone, s.terminal
  FROM (
      SELECT 'DRAFT'                 AS code, 'Draft'                AS label, 'Draft'       AS stage,  1 AS seq,   5 AS pct, 'default' AS tone, 0 AS terminal UNION ALL
      SELECT 'CREATED',                   'Created',                     'Draft',        2,  10, 'default', 0 UNION ALL
      SELECT 'SENT_TO_DESIGN',            'Sent to Design',              'Design',       3,  18, 'info',    0 UNION ALL
      SELECT 'DESIGN_COMPLETED',          'Design Completed',            'Design',       4,  25, 'success', 0 UNION ALL
      SELECT 'SENT_TO_YARN',              'Sent to Yarn',                'Yarn',         5,  32, 'info',    0 UNION ALL
      SELECT 'YARN_PROCESSING',           'Yarn Processing',             'Yarn',         6,  42, 'warning', 0 UNION ALL
      SELECT 'YARN_READY',                'Yarn Ready',                  'Yarn',         7,  52, 'success', 0 UNION ALL
      SELECT 'SENT_TO_STORE',             'Sent to Store',               'Store',        8,  58, 'info',    0 UNION ALL
      SELECT 'STORE_PROCESSING',          'Store Processing',            'Store',        9,  64, 'warning', 0 UNION ALL
      SELECT 'STORE_READY',               'Store Ready',                 'Store',       10,  70, 'success', 0 UNION ALL
      SELECT 'SENT_TO_KNITTING',          'Sent to Knitting',            'Knitting',    11,  76, 'info',    0 UNION ALL
      SELECT 'KNITTING_IN_PROGRESS',      'Knitting In Progress',        'Knitting',    12,  82, 'warning', 0 UNION ALL
      SELECT 'KNITTING_COMPLETED',        'Knitting Completed',          'Knitting',    13,  86, 'success', 0 UNION ALL
      SELECT 'SENT_TO_LINKING',           'Sent to Linking',             'Linking',     14,  89, 'info',    0 UNION ALL
      SELECT 'LINKING_IN_PROGRESS',       'Linking In Progress',         'Linking',     15,  92, 'warning', 0 UNION ALL
      SELECT 'LINKING_COMPLETED',         'Linking Completed',           'Linking',     16,  94, 'success', 0 UNION ALL
      SELECT 'SENT_TO_FINISHING',         'Sent to Finishing',           'Finishing',   17,  96, 'info',    0 UNION ALL
      SELECT 'FINISHING_IN_PROGRESS',     'Finishing In Progress',       'Finishing',   18,  98, 'warning', 0 UNION ALL
      SELECT 'READY_TO_SHIP',             'Ready to Ship',               'ReadyToShip', 19,  99, 'success', 0 UNION ALL
      SELECT 'COMPLETED',                 'Completed',                   'Completed',   20, 100, 'success', 1
  ) s
  JOIN po_stages st ON st.stage_code = s.stage;


-- -----------------------------------------------------------------------------
--  Legal status transitions.
--
--  The happy path runs forward one step at a time, each hop restricted to the
--  department that owns it. Two backward hops are allowed so that a rejected
--  consumption sheet or an unavailable yarn can send an order back rather than
--  stranding it — both require a written reason.
-- -----------------------------------------------------------------------------
INSERT INTO po_status_transitions (from_status_id, to_status_id, required_role_id, requires_remark, description)
SELECT f.status_id, t.status_id, r.role_id, x.remark, x.descr
  FROM (
      SELECT 'DRAFT'             AS f, 'CREATED'               AS t, 'merchandising_user' AS role, 0 AS remark, 'Merchandiser finalises the draft'            AS descr UNION ALL
      SELECT 'CREATED',               'SENT_TO_DESIGN',             'merchandising_user', 0, 'Order released to Design for consumption'      UNION ALL
      SELECT 'SENT_TO_DESIGN',        'DESIGN_COMPLETED',           'design_user',        0, 'Design submits the consumption sheet'          UNION ALL
      SELECT 'SENT_TO_DESIGN',        'CREATED',                    'design_user',        1, 'Design returns the order for correction'       UNION ALL
      SELECT 'DESIGN_COMPLETED',      'SENT_TO_YARN',               'merchandising_user', 0, 'Requirement released to Yarn'                  UNION ALL
      SELECT 'SENT_TO_YARN',          'YARN_PROCESSING',            'yarn_user',          0, 'Yarn begins sourcing and receiving'            UNION ALL
      SELECT 'YARN_PROCESSING',       'YARN_READY',                 'yarn_user',          0, 'Yarn accepted and available in stock'          UNION ALL
      SELECT 'YARN_PROCESSING',       'DESIGN_COMPLETED',           'yarn_user',          1, 'Returned to Design — consumption not workable' UNION ALL
      SELECT 'YARN_READY',            'SENT_TO_STORE',              'yarn_user',          0, 'Accessories requirement released to Store'     UNION ALL
      SELECT 'SENT_TO_STORE',         'STORE_PROCESSING',           'store_user',         0, 'Store begins receiving accessories'            UNION ALL
      SELECT 'STORE_PROCESSING',      'STORE_READY',                'store_user',         0, 'All accessories received and approved'         UNION ALL
      SELECT 'STORE_READY',           'SENT_TO_KNITTING',           NULL,                 0, 'Materials complete — released to production'   UNION ALL
      SELECT 'SENT_TO_KNITTING',      'KNITTING_IN_PROGRESS',       NULL,                 0, 'Knitting floor starts production'              UNION ALL
      SELECT 'KNITTING_IN_PROGRESS',  'KNITTING_COMPLETED',         NULL,                 0, 'Knitting output complete'                      UNION ALL
      SELECT 'KNITTING_COMPLETED',    'SENT_TO_LINKING',            NULL,                 0, 'Handed to the linking floor'                   UNION ALL
      SELECT 'SENT_TO_LINKING',       'LINKING_IN_PROGRESS',        NULL,                 0, 'Linking floor starts'                          UNION ALL
      SELECT 'LINKING_IN_PROGRESS',   'LINKING_COMPLETED',          NULL,                 0, 'Linking complete'                              UNION ALL
      SELECT 'LINKING_COMPLETED',     'SENT_TO_FINISHING',          NULL,                 0, 'Handed to the finishing floor'                 UNION ALL
      SELECT 'SENT_TO_FINISHING',     'FINISHING_IN_PROGRESS',      NULL,                 0, 'Finishing floor starts'                        UNION ALL
      SELECT 'FINISHING_IN_PROGRESS', 'READY_TO_SHIP',              NULL,                 0, 'Garments finished and packed'                  UNION ALL
      SELECT 'READY_TO_SHIP',         'COMPLETED',                  'merchandising_user', 0, 'Shipped and closed'
  ) x
  JOIN po_statuses f ON f.status_code = x.f
  JOIN po_statuses t ON t.status_code = x.t
  LEFT JOIN roles  r ON r.role_code   = x.role;

-- Entry points: an order may be created directly in Draft or Created.
INSERT INTO po_status_transitions (from_status_id, to_status_id, required_role_id, requires_remark, description)
SELECT NULL, t.status_id, r.role_id, 0, 'Order created'
  FROM po_statuses t
  JOIN roles r ON r.role_code = 'merchandising_user'
 WHERE t.status_code IN ('DRAFT','CREATED');


-- -----------------------------------------------------------------------------
--  Currencies, units, seasons, gauges, sizes
-- -----------------------------------------------------------------------------
INSERT INTO currencies (currency_code, currency_name, symbol, is_base_currency) VALUES
    ('USD', 'US Dollar',       '$', 1),
    ('EUR', 'Euro',            '€', 0),
    ('GBP', 'Pound Sterling',  '£', 0),
    ('BDT', 'Bangladeshi Taka','৳', 0);

INSERT INTO units_of_measure (uom_code, uom_name, uom_family, factor_to_base) VALUES
    ('KG',   'Kilogram',      'weight', 1.00000000),
    ('LBS',  'Pound',         'weight', 0.45359237),
    ('GM',   'Gram',          'weight', 0.00100000),
    ('PCS',  'Pieces',        'count',  1.00000000),
    ('DZN',  'Dozen',         'count', 12.00000000),
    ('CONE', 'Cone',          'count',  1.00000000),
    ('SET',  'Set',           'count',  1.00000000),
    ('MTR',  'Metre',         'length', 1.00000000),
    ('YDS',  'Yard',          'length', 0.91440000);

INSERT INTO seasons (season_code, season_name, start_date, end_date) VALUES
    ('AW25', 'Autumn/Winter 2025', '2025-01-01', '2025-06-30'),
    ('SS26', 'Spring/Summer 2026', '2025-07-01', '2025-12-31'),
    ('AW26', 'Autumn/Winter 2026', '2026-01-01', '2026-06-30'),
    ('SS27', 'Spring/Summer 2027', '2026-07-01', '2026-12-31');

INSERT INTO gauges (gauge_code, description, sort_order) VALUES
    ('3GG',  'Chunky knit',      1),
    ('5GG',  'Heavy knit',       2),
    ('7GG',  'Medium knit',      3),
    ('12GG', 'Fine knit',        4),
    ('14GG', 'Extra fine knit',  5);

INSERT INTO size_scales (scale_code, scale_name) VALUES
    ('ALPHA-ADULT', 'Alpha sizing — adult'),
    ('EU-NUM',      'European numeric'),
    ('KIDS-AGE',    'Kids by age');

INSERT INTO sizes (scale_id, size_label, sort_order)
SELECT s.scale_id, x.label, x.ord
  FROM (
      SELECT 'ALPHA-ADULT' AS scale, 'XS'  AS label, 1 AS ord UNION ALL
      SELECT 'ALPHA-ADULT', 'S',   2 UNION ALL
      SELECT 'ALPHA-ADULT', 'M',   3 UNION ALL
      SELECT 'ALPHA-ADULT', 'L',   4 UNION ALL
      SELECT 'ALPHA-ADULT', 'XL',  5 UNION ALL
      SELECT 'ALPHA-ADULT', '2XL', 6 UNION ALL
      SELECT 'ALPHA-ADULT', '3XL', 7 UNION ALL
      SELECT 'EU-NUM',      '36',  1 UNION ALL
      SELECT 'EU-NUM',      '38',  2 UNION ALL
      SELECT 'EU-NUM',      '40',  3 UNION ALL
      SELECT 'EU-NUM',      '42',  4 UNION ALL
      SELECT 'EU-NUM',      '44',  5 UNION ALL
      SELECT 'KIDS-AGE',    '2-3', 1 UNION ALL
      SELECT 'KIDS-AGE',    '4-5', 2 UNION ALL
      SELECT 'KIDS-AGE',    '6-7', 3 UNION ALL
      SELECT 'KIDS-AGE',    '8-9', 4
  ) x
  JOIN size_scales s ON s.scale_code = x.scale;


-- -----------------------------------------------------------------------------
--  Production units, floors and stock locations
-- -----------------------------------------------------------------------------
INSERT INTO production_units (unit_code, unit_name) VALUES
    ('BWSL', 'BWSL Production Unit'),
    ('DISL', 'DISL Production Unit');

INSERT INTO production_stages (stage_code, stage_name, sequence_order, po_stage_id)
SELECT x.code, x.name, x.seq, ps.stage_id
  FROM (
      SELECT 'Knitting'  AS code, 'Knitting Floor'  AS name, 1 AS seq, 'Knitting'  AS po_stage UNION ALL
      SELECT 'Linking',        'Linking Floor',        2, 'Linking'   UNION ALL
      SELECT 'Finishing',      'Finishing Floor',      3, 'Finishing' UNION ALL
      SELECT 'Packing',        'Packing & Dispatch',   4, 'ReadyToShip'
  ) x
  LEFT JOIN po_stages ps ON ps.stage_code = x.po_stage;

INSERT INTO stock_locations (location_code, location_name, location_type, unit_id)
SELECT x.code, x.name, x.type, u.unit_id
  FROM (
      SELECT 'YS-MAIN'   AS code, 'Yarn Store — Main'          AS name, 'yarn_store'        AS type, 'BWSL' AS unit UNION ALL
      SELECT 'AS-MAIN',        'Accessories Store — Main',          'accessories_store', 'BWSL' UNION ALL
      SELECT 'KF-BWSL',        'Knitting Floor — BWSL',             'knitting_floor',    'BWSL' UNION ALL
      SELECT 'KF-DISL',        'Knitting Floor — DISL',             'knitting_floor',    'DISL' UNION ALL
      SELECT 'LF-BWSL',        'Linking Floor — BWSL',              'linking_floor',     'BWSL' UNION ALL
      SELECT 'FF-BWSL',        'Finishing Floor — BWSL',            'finishing_floor',   'BWSL' UNION ALL
      SELECT 'SHIP-01',        'Shipping Bay',                      'shipping',          'BWSL' UNION ALL
      SELECT 'QUAR-01',        'Quarantine — Rejected Material',    'quarantine',        'BWSL'
  ) x
  LEFT JOIN production_units u ON u.unit_code = x.unit;


-- -----------------------------------------------------------------------------
--  Document number sequences
-- -----------------------------------------------------------------------------
INSERT INTO document_sequences (sequence_key, prefix, include_year, padding, description) VALUES
    ('PO',      'PO-',   1, 5, 'Purchase order numbers'),
    ('PREBOOK', 'PB-',   1, 4, 'Pre-booking reference numbers'),
    ('YCR',     'YCR-',  1, 5, 'Yarn check request numbers'),
    ('YSO',     'YSO-',  1, 5, 'Yarn / accessories supplier order numbers'),
    ('YISS',    'YI-',   1, 5, 'Yarn issue note numbers'),
    ('SREQ',    'SRQ-',  1, 5, 'Store requisition numbers'),
    ('SREC',    'SRC-',  1, 5, 'Store accessories receipt numbers'),
    ('SISS',    'SI-',   1, 5, 'Store issue note numbers'),
    ('SWATCH',  'SW-',   1, 4, 'Swatch card numbers'),
    ('TEST',    'TR-',   1, 5, 'Test report numbers'),
    ('TRANSF',  'TRF-',  1, 5, 'Production transfer numbers'),
    ('SHIP',    'SHP-',  1, 4, 'Shipment numbers');


-- -----------------------------------------------------------------------------
--  Default application settings
-- -----------------------------------------------------------------------------
INSERT INTO app_settings (setting_key, setting_value, value_type, setting_group, description) VALUES
    ('company.name',                  'Linkin AI',  'string',  'general',      'Name shown on printed documents'),
    ('company.base_currency',         'USD',        'string',  'general',      'Reporting currency'),
    ('workflow.enforce_transitions',  'true',       'boolean', 'workflow',     'Reject status changes not listed in po_status_transitions'),
    ('workflow.allow_backward',       'true',       'boolean', 'workflow',     'Permit the defined return-for-correction transitions'),
    ('inventory.allow_negative_stock','false',      'boolean', 'inventory',    'Never enable in production — the ledger assumes it is false'),
    ('inventory.default_yarn_location','YS-MAIN',   'string',  'inventory',    'Location yarn receipts default to'),
    ('inventory.default_store_location','AS-MAIN',  'string',  'inventory',    'Location accessories receipts default to'),
    ('notification.retention_days',   '90',         'integer', 'notification', 'Days a read notification is kept'),
    ('audit.retention_months',        '84',         'integer', 'general',      'Months of audit history kept online before archiving');
