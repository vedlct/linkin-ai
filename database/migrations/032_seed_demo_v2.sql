-- =============================================================================
--  Linkin AI ERP  ·  Migration 032  ·  Demo Data for the Rev 4 Modules  (OPTIONAL)
-- -----------------------------------------------------------------------------
--  Sample rows so a fresh install has something to look at in the new screens:
--  users for the four new roles, bank accounts, machines and their monthly
--  capacity, and a versioned consumption sheet.
--
--  Excluded from the production installer. As with migration 015, the password
--  hash is a placeholder and must be replaced before this database is exposed to
--  anyone.
--
--  Depends  : 031
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  Users for the roles added in migration 017
-- -----------------------------------------------------------------------------
INSERT INTO users (employee_code, full_name, email, password_hash, role_id, department, designation)
SELECT x.code, x.name, x.email, '$2y$12$REPLACE.THIS.PLACEHOLDER.WITH.A.REAL.BCRYPT.HASH.VALUE',
       r.role_id, x.dept, x.title
  FROM (
      SELECT 'EMP-007' AS code, 'GM Boss'         AS name, 'gm@linkin.ai'         AS email, 'gm_boss'         AS role, 'Management'    AS dept, 'General Manager'        AS title UNION ALL
      SELECT 'EMP-008', 'Commercial User', 'commercial@linkin.ai', 'commercial_user', 'Commercial',   'Commercial Officer'     UNION ALL
      SELECT 'EMP-009', 'Quality User',    'qc@linkin.ai',         'qc_user',         'Quality',      'QC Inspector'           UNION ALL
      SELECT 'EMP-010', 'Sourcing User',   'sourcing@linkin.ai',   'sourcing_user',   'Merchandising','Sourcing Executive'
  ) x
  JOIN roles r ON r.role_code = x.role;

-- Every user may work in either company, defaulting to BWSL.
INSERT INTO user_companies (user_id, company_id, is_default)
SELECT u.user_id, c.company_id, IF(c.company_code = 'BWSL', 1, 0)
  FROM users u CROSS JOIN companies c
 WHERE NOT EXISTS (SELECT 1 FROM user_companies uc
                    WHERE uc.user_id = u.user_id AND uc.company_id = c.company_id);


-- -----------------------------------------------------------------------------
--  Company bank accounts
-- -----------------------------------------------------------------------------
INSERT INTO company_bank_accounts (company_id, bank_id, account_no, account_name, currency_code, is_default)
SELECT c.company_id, b.bank_id, x.acct, x.acct_name, x.ccy, x.is_default
  FROM (
      SELECT 'BWSL' AS comp, 'BRAC' AS bank, '1501203456789' AS acct, 'Best Wool Sweaters Ltd. — USD'      AS acct_name, 'USD' AS ccy, 1 AS is_default UNION ALL
      SELECT 'BWSL', 'BRAC', '1501203456790', 'Best Wool Sweaters Ltd. — BDT',       'BDT', 0 UNION ALL
      SELECT 'DISL', 'CITY', '2201987654321', 'Dynamic Sweater Industries Ltd. — USD','USD', 1 UNION ALL
      SELECT 'DISL', 'CITY', '2201987654322', 'Dynamic Sweater Industries Ltd. — BDT','BDT', 0
  ) x
  JOIN companies c ON c.company_code = x.comp
  JOIN banks     b ON b.bank_code    = x.bank;


-- -----------------------------------------------------------------------------
--  Machines
--  A machine serves one gauge, which is why capacity has to be tracked per gauge
--  rather than as a single factory figure.
-- -----------------------------------------------------------------------------
INSERT INTO machines (company_id, unit_id, machine_code, machine_name, gauge_id, prod_stage_id,
                      brand, model, status, daily_minutes, efficiency_pct)
SELECT c.company_id, u.unit_id, x.code, x.name, g.gauge_id, ps.prod_stage_id,
       x.brand, x.model, x.status, x.minutes, x.eff
  FROM (
      SELECT 'BWSL' AS comp, 'BWSL' AS unit, 'KM-B-01' AS code, 'Knitting Machine B-01' AS name, '12GG' AS gauge, 'Knitting' AS pstage, 'Shima Seiki' AS brand, 'SSG122SV' AS model, 'Running' AS status, 960 AS minutes, 88.00 AS eff UNION ALL
      SELECT 'BWSL','BWSL','KM-B-02','Knitting Machine B-02','12GG','Knitting','Shima Seiki','SSG122SV','Running',960,88.00 UNION ALL
      SELECT 'BWSL','BWSL','KM-B-03','Knitting Machine B-03','7GG', 'Knitting','Stoll',      'CMS 530', 'Running',960,85.00 UNION ALL
      SELECT 'BWSL','BWSL','KM-B-04','Knitting Machine B-04','7GG', 'Knitting','Stoll',      'CMS 530', 'Running',960,85.00 UNION ALL
      SELECT 'BWSL','BWSL','KM-B-05','Knitting Machine B-05','5GG', 'Knitting','Stoll',      'CMS 502', 'Maintenance',960,82.00 UNION ALL
      SELECT 'BWSL','BWSL','LM-B-01','Linking Machine B-01', '12GG','Linking', 'Complett',   'MR-12',   'Running',960,90.00 UNION ALL
      SELECT 'DISL','DISL','KM-D-01','Knitting Machine D-01','12GG','Knitting','Shima Seiki','SSG122SV','Running',960,86.00 UNION ALL
      SELECT 'DISL','DISL','KM-D-02','Knitting Machine D-02','5GG', 'Knitting','Stoll',      'CMS 502', 'Running',960,84.00 UNION ALL
      SELECT 'DISL','DISL','KM-D-03','Knitting Machine D-03','3GG', 'Knitting','Stoll',      'CMS 330', 'Running',960,80.00 UNION ALL
      SELECT 'DISL','DISL','LM-D-01','Linking Machine D-01', '5GG', 'Linking', 'Complett',   'MR-08',   'Running',960,89.00
  ) x
  JOIN companies        c  ON c.company_code = x.comp
  JOIN production_units u  ON u.unit_code    = x.unit
  JOIN gauges           g  ON g.gauge_code   = x.gauge
  JOIN production_stages ps ON ps.stage_code = x.pstage;


-- -----------------------------------------------------------------------------
--  Monthly capacity per gauge
--  total_minutes is machines x working days x shifts x minutes per shift; the
--  available figure applies the efficiency, and free minutes follow from what is
--  booked against it.
-- -----------------------------------------------------------------------------
INSERT INTO machine_capacities (company_id, unit_id, gauge_id, prod_stage_id, capacity_month,
                                machine_count, working_days, shifts_per_day, minutes_per_shift,
                                efficiency_pct, total_minutes)
SELECT m.company_id, m.unit_id, m.gauge_id, m.prod_stage_id, d.month_start,
       COUNT(*)                                   AS machine_count,
       26                                         AS working_days,
       2                                          AS shifts_per_day,
       480                                        AS minutes_per_shift,
       ROUND(AVG(m.efficiency_pct), 2)            AS efficiency_pct,
       COUNT(*) * 26 * 2 * 480                    AS total_minutes
  FROM machines m
  CROSS JOIN (
      SELECT DATE '2026-08-01' AS month_start UNION ALL
      SELECT DATE '2026-09-01' UNION ALL
      SELECT DATE '2026-10-01' UNION ALL
      SELECT DATE '2026-11-01' UNION ALL
      SELECT DATE '2026-12-01'
  ) d
 WHERE m.status = 'Running' AND m.prod_stage_id IS NOT NULL
 GROUP BY m.company_id, m.unit_id, m.gauge_id, m.prod_stage_id, d.month_start;


-- -----------------------------------------------------------------------------
--  Standard minutes per garment
-- -----------------------------------------------------------------------------
INSERT INTO style_sam (style_id, prod_stage_id, gauge_id, sam_minutes, measured_at, remarks)
SELECT s.style_id, ps.prod_stage_id, s.gauge_id, x.sam, DATE '2026-07-01', x.note
  FROM (
      SELECT 'ST-4410' AS style_no, 'Knitting'  AS pstage, 42.500 AS sam, 'Crew neck, 12GG'      AS note UNION ALL
      SELECT 'ST-4410', 'Linking',   18.000, 'Crew neck linking'    UNION ALL
      SELECT 'ST-4410', 'Finishing', 12.000, 'Press, trim, pack'    UNION ALL
      SELECT 'ST-4411', 'Knitting',  68.000, 'Cable knit, 7GG'      UNION ALL
      SELECT 'ST-4411', 'Linking',   24.000, 'Cardigan linking'     UNION ALL
      SELECT 'ST-4412', 'Knitting',  75.000, 'Roll neck, 5GG heavy' UNION ALL
      SELECT 'ST-4413', 'Knitting',  36.000, 'Kids hoodie, 12GG'
  ) x
  JOIN styles            s  ON s.style_no    = x.style_no
  JOIN production_stages ps ON ps.stage_code = x.pstage;


-- -----------------------------------------------------------------------------
--  A versioned consumption sheet for one style
--  Version 1 is superseded by version 2, which is what the versioning is for:
--  a requirement raised under version 1 can still be explained afterwards.
-- -----------------------------------------------------------------------------
-- is_current is NULL, not 0 — see uq_sc_one_current in migration 019.
INSERT INTO style_consumptions (company_id, style_id, version_no, is_current, status,
                                effective_from, prepared_by, submitted_at, approved_by, approved_at)
SELECT NULL, s.style_id, 1, NULL, 'Superseded', DATE '2026-06-01',
       (SELECT user_id FROM users WHERE email = 'design@linkin.ai'), NOW(),
       (SELECT user_id FROM users WHERE email = 'merch@linkin.ai'), NOW()
  FROM styles s WHERE s.style_no = 'ST-4410';

INSERT INTO style_consumption_items (consumption_id, material_id, type_id, uom_id,
                                     consumption_per_unit, wastage_pct)
SELECT sc.consumption_id, m.material_id, m.type_id, m.uom_id, x.per_unit, x.wastage
  FROM (
      SELECT 'YRN-001' AS mat, 0.40000 AS per_unit, 5.00 AS wastage UNION ALL
      SELECT 'ACC-001', 1.00000, 2.00 UNION ALL
      SELECT 'ACC-002', 1.00000, 2.00
  ) x
  JOIN materials m ON m.material_code = x.mat
  JOIN style_consumptions sc ON sc.version_no = 1
  JOIN styles s ON s.style_id = sc.style_id AND s.style_no = 'ST-4410';

-- Version 2 — the designer revised the yarn figure upward after the sample.
INSERT INTO style_consumptions (company_id, style_id, version_no, is_current, status,
                                effective_from, supersedes_id, revision_reason,
                                prepared_by, submitted_at, approved_by, approved_at)
SELECT NULL, s.style_id, 2, 1, 'Approved', DATE '2026-07-15',
       (SELECT consumption_id FROM style_consumptions sc2
         JOIN styles s2 ON s2.style_id = sc2.style_id
        WHERE s2.style_no = 'ST-4410' AND sc2.version_no = 1),
       'Yarn consumption raised after the approved sample came out heavier than planned',
       (SELECT user_id FROM users WHERE email = 'design@linkin.ai'), NOW(),
       (SELECT user_id FROM users WHERE email = 'merch@linkin.ai'), NOW()
  FROM styles s WHERE s.style_no = 'ST-4410';

INSERT INTO style_consumption_items (consumption_id, material_id, type_id, uom_id,
                                     consumption_per_unit, wastage_pct)
SELECT sc.consumption_id, m.material_id, m.type_id, m.uom_id, x.per_unit, x.wastage
  FROM (
      SELECT 'YRN-001' AS mat, 0.42000 AS per_unit, 5.00 AS wastage UNION ALL
      SELECT 'ACC-001', 1.00000, 2.00 UNION ALL
      SELECT 'ACC-002', 1.00000, 2.00 UNION ALL
      SELECT 'ACC-004', 1.00000, 3.00
  ) x
  JOIN materials m ON m.material_code = x.mat
  JOIN style_consumptions sc ON sc.version_no = 2
  JOIN styles s ON s.style_id = sc.style_id AND s.style_no = 'ST-4410';
