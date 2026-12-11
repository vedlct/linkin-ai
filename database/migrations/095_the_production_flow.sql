-- =============================================================================
--  Linkin AI ERP  ·  Migration 095  ·  The production flow
-- -----------------------------------------------------------------------------
--  The factory's master flowchart (IE-PF-SWT-001, Rev 01), box for box:
--
--    01  Planning & size set      05   Washing
--    02  Knitting                 05B  Attachment (style-dependent)
--    03  Linking                  06   Sewing
--    04  Trimming, bartack &      07   PQC, pressing & measurement
--        mending                  08A  Finishing & packing
--                                 08B  Final inspection & shipment
--
--  Which boxes exist, in what order, and what each quality decision's NO
--  branches are called lives in App\Services\Production\ProductionFlow. The
--  database keeps three things:
--
--    prod_flow_routes   per order: the style-dependent and "if applicable"
--                       boxes it goes through (attachment, winding, …)
--    prod_flow_setups   the once-per-order boxes: the knitting program, the
--                       PP meeting, the accessories requisition …
--    prod_flow_entries  every quantity recorded at a box. A quality decision
--                       records pass (YES), repair (NO → re-inspect), reject
--                       (not repairable) and repaired (back for re-inspection).
--
--  What is waiting at a box is worked out from the entries, never stored:
--  a box can only take what the box before it let through, so rejected goods
--  never move to the next section.
--
--  Depends  : 008, 016
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS prod_flow_routes (
    po_id               BIGINT UNSIGNED  NOT NULL,
    company_id          TINYINT UNSIGNED NOT NULL,
    attachment_required TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Phase 05B: half moon, zipper, embroidery …',
    yarn_winding        TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Phase 01: yarn winding / preparation (if applicable)',
    inline_sewing_qc    TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Phase 06: in-process sewing QC (if applicable)',
    poly_sticker        TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Phase 08A: poly / barcode sticker (if required)',
    blister_packing     TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Phase 08A: blister packing (if required)',
    fg_warehouse        TINYINT(1) NOT NULL DEFAULT 0 COMMENT 'Phase 08B: transfer to FG warehouse (when required)',
    updated_by          BIGINT UNSIGNED  NULL,
    updated_at          TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (po_id),
    KEY idx_pfr_company (company_id),
    CONSTRAINT fk_pfr_po      FOREIGN KEY (po_id)      REFERENCES purchase_orders (po_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_pfr_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_pfr_user    FOREIGN KEY (updated_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='The boxes of the production flowchart one order goes through.';

CREATE TABLE IF NOT EXISTS prod_flow_setups (
    setup_id    BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    company_id  TINYINT UNSIGNED NOT NULL,
    po_id       BIGINT UNSIGNED  NOT NULL,
    step_code   VARCHAR(40) NOT NULL COMMENT 'A once-per-order box of ProductionFlow',
    status      ENUM('Done','Not applicable') NOT NULL DEFAULT 'Done',
    done_on     DATE NOT NULL,
    note        VARCHAR(500) NULL,
    done_by     BIGINT UNSIGNED NULL,
    created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (setup_id),
    UNIQUE KEY uq_pfs_step (po_id, step_code),
    KEY idx_pfs_company (company_id),
    CONSTRAINT fk_pfs_po      FOREIGN KEY (po_id)      REFERENCES purchase_orders (po_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_pfs_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_pfs_user    FOREIGN KEY (done_by)    REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Once-per-order boxes of the production flowchart, ticked off.';

CREATE TABLE IF NOT EXISTS prod_flow_entries (
    entry_id     BIGINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    company_id   TINYINT UNSIGNED NOT NULL,
    po_id        BIGINT UNSIGNED  NOT NULL,
    section_code VARCHAR(20) NOT NULL COMMENT 'planning, knitting, linking, trimming, washing, attachment, sewing, pqc, finishing, shipment',
    step_code    VARCHAR(40) NOT NULL COMMENT 'A box of ProductionFlow',
    outcome      ENUM('done','pass','repair','reject','repaired') NOT NULL DEFAULT 'done'
                 COMMENT 'done at a work box; pass / repair / reject / repaired at a quality decision',
    qty          INT UNSIGNED NOT NULL COMMENT 'Pieces',
    entry_date   DATE NOT NULL,
    shift        ENUM('A','B','General') NOT NULL DEFAULT 'General',
    remarks      VARCHAR(500) NULL,
    recorded_by  BIGINT UNSIGNED NULL,
    created_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (entry_id),
    KEY idx_pfe_po_step (po_id, step_code, outcome),
    KEY idx_pfe_company_date (company_id, entry_date),
    KEY idx_pfe_section_date (section_code, entry_date),
    CONSTRAINT fk_pfe_po      FOREIGN KEY (po_id)       REFERENCES purchase_orders (po_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_pfe_company FOREIGN KEY (company_id)  REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_pfe_user    FOREIGN KEY (recorded_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT chk_pfe_qty CHECK (qty > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Quantities recorded at the boxes of the production flowchart.';

-- ----------------------------------------------------------------- the screens
--
-- The flow, its daily report, and one board per section. Knitting's Daily
-- Progress sheet is replaced by the flow and leaves the menu — retired, not
-- deleted, so no role setting points at a row that has gone.

INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, s.route, s.screen_name, NULL, s.sort_order
FROM (
    SELECT '/production/flow' AS route, 'Production Flow' AS screen_name, 1 AS sort_order
    UNION ALL SELECT '/production/daily-report',      'Daily Production Report',        2
    UNION ALL SELECT '/production/flow/planning',     'Planning & Size Set',            3
    UNION ALL SELECT '/production/flow/knitting',     'Knitting Section',               4
    UNION ALL SELECT '/production/flow/linking',      'Linking Section',                5
    UNION ALL SELECT '/production/flow/trimming',     'Trimming & Mending Section',     6
    UNION ALL SELECT '/production/flow/washing',      'Washing Section',                7
    UNION ALL SELECT '/production/flow/attachment',   'Attachment Section',             8
    UNION ALL SELECT '/production/flow/sewing',       'Sewing Section',                 9
    UNION ALL SELECT '/production/flow/pqc',          'PQC & Pressing Section',         9
    UNION ALL SELECT '/production/flow/finishing',    'Finishing & Packing Section',    9
    UNION ALL SELECT '/production/flow/shipment',     'Final Inspection & Shipment',    9
) AS s
JOIN modules m ON m.module_key = 'production'
ON DUPLICATE KEY UPDATE screen_name = VALUES(screen_name), module_id = VALUES(module_id),
                        sort_order = VALUES(sort_order), is_active = 1;

UPDATE screens SET is_active = 0 WHERE route = '/production/knitting/daily';

UPDATE modules SET base_route = '/production/flow' WHERE module_key = 'production';

-- Each floor role keeps to its own sections, as it already keeps to its own
-- floor: knitting works planning and knitting, linking works linking, and
-- finishing works everything from trimming to the truck.
INSERT INTO role_screens (role_id, screen_id, is_allowed)
SELECT r.role_id, s.screen_id, 0
FROM roles r
JOIN screens s ON (
       (r.role_code = 'knitting_user'  AND s.route IN ('/production/flow/linking', '/production/flow/trimming',
            '/production/flow/washing', '/production/flow/attachment', '/production/flow/sewing',
            '/production/flow/pqc', '/production/flow/finishing', '/production/flow/shipment'))
    OR (r.role_code = 'linking_user'   AND s.route IN ('/production/flow/planning', '/production/flow/knitting',
            '/production/flow/trimming', '/production/flow/washing', '/production/flow/attachment',
            '/production/flow/sewing', '/production/flow/pqc', '/production/flow/finishing', '/production/flow/shipment'))
    OR (r.role_code = 'finishing_user' AND s.route IN ('/production/flow/planning', '/production/flow/knitting',
            '/production/flow/linking'))
)
ON DUPLICATE KEY UPDATE is_allowed = 0;

SELECT route, screen_name, is_active FROM screens WHERE route LIKE '/production/%' ORDER BY sort_order, route;
