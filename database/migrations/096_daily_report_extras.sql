-- =============================================================================
--  Linkin AI ERP  ·  Migration 096  ·  The daily production report's own boxes
-- -----------------------------------------------------------------------------
--  The Daily Production Report (BWSL/PRD(LIN)/03/004) reads most of its
--  figures from the production flow. A few boxes at the top of the sheet are
--  counted on the floor for the day as a whole, not order by order, and are
--  typed straight onto the report:
--
--    TRIMMING.MENDING ADDITIONAL REPORT  fatlock / N.K shely, zipper tak,
--                                        hidding, OV tak — for linking,
--                                        trimming and mending
--    G.P.Q. SAMPLE                       per section
--    LINKING SIDE JOINT REPORT
--    OUT REC FOR TRIMMING / MENDING
--
--  prod_daily_extras keeps one number per box per day; the report adds the
--  month up for the TOTAL beside it. prod_report_remarks keeps the REMARK'S
--  column, one note per order.
--
--  Depends  : 095
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS prod_daily_extras (
    company_id  TINYINT UNSIGNED NOT NULL,
    report_date DATE        NOT NULL,
    item_code   VARCHAR(40) NOT NULL COMMENT 'A box of ProductionFlow::REPORT_EXTRAS',
    qty         INT UNSIGNED NOT NULL DEFAULT 0,
    updated_by  BIGINT UNSIGNED NULL,
    updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (company_id, report_date, item_code),
    CONSTRAINT fk_pde_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_pde_user    FOREIGN KEY (updated_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Day counts typed on the daily production report (additional report, GPQ sample, side joint, out rec).';

CREATE TABLE IF NOT EXISTS prod_report_remarks (
    po_id       BIGINT UNSIGNED  NOT NULL,
    company_id  TINYINT UNSIGNED NOT NULL,
    remark      VARCHAR(120) NOT NULL,
    updated_by  BIGINT UNSIGNED NULL,
    updated_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (po_id),
    KEY idx_prr_company (company_id),
    CONSTRAINT fk_prr_po      FOREIGN KEY (po_id)      REFERENCES purchase_orders (po_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_prr_company FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_prr_user    FOREIGN KEY (updated_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='The REMARK''S column of the daily production report, one note per order.';

-- The sheet's heading carries the factory's address.
UPDATE companies SET address = 'JARUN, KONABARI, GAZIPUR'
 WHERE company_code = 'BWSL' AND (address IS NULL OR address = '');
