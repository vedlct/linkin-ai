-- =============================================================================
--  Linkin AI ERP  ·  Migration 097  ·  Knitting IE: blocks, machines, KPIs
-- -----------------------------------------------------------------------------
--  The IE department's knitting workbook ("All Summary") kept by hand today:
--
--    BWSL/IE/03/018  Knitting block wise production & time analysis
--    BWSL/IE/03/019  Knitting performance evaluation (day by supervisor)
--    BWSL/IE/03/021  Knitting machine utilization (%) — and its summary
--    BWSL/IE/03/022  Knitting inspection KPI
--    BWSL/IE/03/015  Costing SMV vs production SMV
--    BWSL/QMS(GOAL)/03/002  IE goal for efficiency % improvement
--    Knitting production status, idle machine status by gauge
--
--  What the floor types each day:
--
--    knit_floors        the knitting floors (4th, 5th …) and the average SMV
--                       the idle-machine sheet turns lost minutes into pieces with
--    knit_blocks        each floor's blocks: gauge, shift A and B supervisors
--    knit_block_days    per block, shift and day: target, achieve, available
--                       minutes, earned minutes
--    knit_machine_days  per floor and day: how the machines were used (body,
--                       size set, inline, lab test, development, SMS, component,
--                       alter, off, servicing) and the idle machines by gauge
--    knit_inspection_days  per inspector and day: target and achieve
--    style_smv          per order: machine brand, sample (costing) SMV,
--                       production SMV, remarks
--    ie_goals           per year, section and floor: the efficiency goal, the
--                       root causes of the weak months and the steps to take
--
--  Every report is worked out from these; nothing is stored twice.
--
--  Depends  : 008, 016, 095
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS knit_floors (
    floor_id    INT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id  TINYINT UNSIGNED NOT NULL,
    floor_name  VARCHAR(40) NOT NULL,
    avg_smv     DECIMAL(8,2) NULL COMMENT 'Minutes per piece, for idle minutes → lost pieces',
    incharge_a  VARCHAR(60) NULL COMMENT 'Shift A incharge',
    incharge_b  VARCHAR(60) NULL COMMENT 'Shift B incharge',
    sort_order  SMALLINT NOT NULL DEFAULT 0,
    is_active   TINYINT(1) NOT NULL DEFAULT 1,
    created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (floor_id),
    UNIQUE KEY uq_kf_name (company_id, floor_name),
    CONSTRAINT fk_kf_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Knitting floors.';

CREATE TABLE IF NOT EXISTS knit_blocks (
    block_id     INT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id   TINYINT UNSIGNED NOT NULL,
    floor_id     INT UNSIGNED NOT NULL,
    block_name   VARCHAR(40) NOT NULL,
    gauge        VARCHAR(20) NOT NULL,
    supervisor_a VARCHAR(60) NULL,
    supervisor_b VARCHAR(60) NULL,
    sort_order   SMALLINT NOT NULL DEFAULT 0,
    is_active    TINYINT(1) NOT NULL DEFAULT 1,
    created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (block_id),
    UNIQUE KEY uq_kb_name (floor_id, block_name),
    KEY idx_kb_company (company_id),
    CONSTRAINT fk_kb_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_kb_floor   FOREIGN KEY (floor_id)   REFERENCES knit_floors (floor_id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Knitting blocks of a floor, with their gauge and shift supervisors.';

CREATE TABLE IF NOT EXISTS knit_block_days (
    company_id  TINYINT UNSIGNED NOT NULL,
    block_id    INT UNSIGNED NOT NULL,
    report_date DATE NOT NULL,
    shift       ENUM('A','B') NOT NULL,
    supervisor  VARCHAR(60) NULL,
    target      DECIMAL(10,2) NOT NULL DEFAULT 0,
    achieve     INT UNSIGNED NOT NULL DEFAULT 0,
    avl_min     INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Available minutes',
    earn_min    INT UNSIGNED NOT NULL DEFAULT 0 COMMENT 'Earned minutes',
    updated_by  BIGINT UNSIGNED NULL,
    updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (block_id, report_date, shift),
    KEY idx_kbd_company_date (company_id, report_date),
    CONSTRAINT fk_kbd_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_kbd_block   FOREIGN KEY (block_id)   REFERENCES knit_blocks (block_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_kbd_user    FOREIGN KEY (updated_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='A knitting block''s day: target, achieve, available and earned minutes, by shift.';

CREATE TABLE IF NOT EXISTS knit_machine_days (
    company_id  TINYINT UNSIGNED NOT NULL,
    floor_id    INT UNSIGNED NOT NULL,
    report_date DATE NOT NULL,
    body        SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    size_set    SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    inline_mc   SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    lab_test    SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    development SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    sms         SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    component   SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    alter_mc    SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    off_mc      SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    servicing   SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    idle_by_gauge JSON NULL COMMENT 'Idle machines by gauge, e.g. {"12GG":3,"7GG":5}',
    updated_by  BIGINT UNSIGNED NULL,
    updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (floor_id, report_date),
    KEY idx_kmd_company_date (company_id, report_date),
    CONSTRAINT fk_kmd_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_kmd_floor   FOREIGN KEY (floor_id)   REFERENCES knit_floors (floor_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_kmd_user    FOREIGN KEY (updated_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='How a knitting floor''s machines were used on a day.';

CREATE TABLE IF NOT EXISTS knit_inspection_days (
    company_id   TINYINT UNSIGNED NOT NULL,
    floor_id     INT UNSIGNED NOT NULL,
    report_date  DATE NOT NULL,
    auditor_no   VARCHAR(20) NOT NULL COMMENT 'The inspector''s ID no.',
    auditor_name VARCHAR(60) NOT NULL,
    target       INT UNSIGNED NOT NULL DEFAULT 0,
    achieve      INT UNSIGNED NOT NULL DEFAULT 0,
    updated_by   BIGINT UNSIGNED NULL,
    updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (floor_id, report_date, auditor_no),
    KEY idx_kid_company_date (company_id, report_date),
    CONSTRAINT fk_kid_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_kid_floor   FOREIGN KEY (floor_id)   REFERENCES knit_floors (floor_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_kid_user    FOREIGN KEY (updated_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='A knitting inspector''s day: pieces to inspect and inspected.';

CREATE TABLE IF NOT EXISTS style_smv (
    po_id          BIGINT UNSIGNED  NOT NULL,
    company_id     TINYINT UNSIGNED NOT NULL,
    floor_id       INT UNSIGNED NULL COMMENT 'The knitting floor that ran it',
    mc_brand       VARCHAR(40) NULL COMMENT 'Production machine brand (Fengfan, Shima …)',
    sample_smv     DECIMAL(8,2) NULL COMMENT 'Costing / sample SMV',
    production_smv DECIMAL(8,2) NULL,
    remarks        VARCHAR(255) NULL,
    updated_by     BIGINT UNSIGNED NULL,
    updated_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (po_id),
    KEY idx_ssmv_company (company_id, updated_at),
    CONSTRAINT fk_ssmv_po      FOREIGN KEY (po_id)      REFERENCES purchase_orders (po_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_ssmv_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_ssmv_floor   FOREIGN KEY (floor_id)   REFERENCES knit_floors (floor_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_ssmv_user    FOREIGN KEY (updated_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Costing SMV against production SMV, per order.';

CREATE TABLE IF NOT EXISTS ie_goals (
    goal_id     INT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id  TINYINT UNSIGNED NOT NULL,
    goal_year   SMALLINT UNSIGNED NOT NULL,
    section     ENUM('jacquard','linking','finishing') NOT NULL,
    floor_id    INT UNSIGNED NULL COMMENT 'NULL = the whole building',
    goal_pct    DECIMAL(5,2) NULL COMMENT 'The efficiency % to reach this year',
    monthly     JSON NULL COMMENT 'Efficiency % typed per month (1–12) where it is not counted here',
    causes      JSON NULL COMMENT 'Root cause per month (1–12) of a weak month',
    steps       JSON NULL COMMENT '[{step, responsible, follow_up}]',
    updated_by  BIGINT UNSIGNED NULL,
    updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (goal_id),
    UNIQUE KEY uq_ieg (company_id, goal_year, section, floor_id),
    CONSTRAINT fk_ieg_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_ieg_floor   FOREIGN KEY (floor_id)   REFERENCES knit_floors (floor_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_ieg_user    FOREIGN KEY (updated_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='IE efficiency goals, per year, section and floor.';

INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, s.route, s.screen_name, NULL, s.sort_order
FROM (
    SELECT '/production/ie' AS route, 'IE Reports (Knitting)' AS screen_name, 20 AS sort_order
    UNION ALL SELECT '/production/ie/daily', 'IE Daily Entry (Knitting)', 21
    UNION ALL SELECT '/production/ie/smv',   'Style SMV',                 22
    UNION ALL SELECT '/production/ie/goals', 'IE Efficiency Goals',       23
    UNION ALL SELECT '/production/ie/setup', 'Knitting Floors & Blocks',  24
) AS s
JOIN modules m ON m.module_key = 'production'
ON DUPLICATE KEY UPDATE screen_name = VALUES(screen_name), module_id = VALUES(module_id),
                        sort_order = VALUES(sort_order), is_active = 1;

-- The IE sheets are the knitting floor's; linking and finishing read the
-- reports but do not fill them.
INSERT INTO role_screens (role_id, screen_id, is_allowed)
SELECT r.role_id, s.screen_id, 0
FROM roles r
JOIN screens s ON s.route IN ('/production/ie/daily', '/production/ie/smv', '/production/ie/goals', '/production/ie/setup')
WHERE r.role_code IN ('linking_user', 'finishing_user')
ON DUPLICATE KEY UPDATE is_allowed = 0;
