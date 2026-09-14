-- =============================================================================
--  Linkin AI ERP  ·  Migration 053  ·  Three Reports That Added The Two
--                                      Companies Together
-- -----------------------------------------------------------------------------
--  WHAT WAS WRONG
--
--  Migration 011 wrote the management reporting views. Migration 016 then added
--  the company dimension — "the company is a boundary, not a filter" — and
--  revised the views it knew about. Three were missed, and they have been
--  summing across both companies ever since:
--
--      vw_monthly_confirmed_qty          buyer and month, both companies in one row
--      vw_order_summary_monthly_status   month and stage, both companies in one row
--      vw_bwsl_disl_production_summary   per unit, but with no company to filter on
--
--  The first two are not a visibility leak but a wrong figure. "Confirmed
--  quantity for BESTSELLER in March" returned BWSL plus DISL added together,
--  under a heading that says neither. A management user reading it would have
--  no way to tell, because the number looks exactly like the number they
--  expected — just larger.
--
--  The third separates correctly, since it groups by unit and a unit belongs to
--  one company, but it exposes no company column, so a caller cannot scope it
--  and a BWSL manager is shown DISL's floors beside their own.
--
--  THE FIX
--
--  company_id and company_code added to all three, and to the GROUP BY of the
--  two that aggregate. Every other column is unchanged, so anything reading
--  these views keeps working and simply gains a column it can filter on.
--
--  The figures change for anyone who was reading the first two — that is the
--  point. They were wrong.
--
--  Depends  : 011, 016
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  Management > Month-wise Confirmed Quantity
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_monthly_confirmed_qty AS
SELECT
    po.company_id,
    c.company_code,
    DATE_FORMAT(po.order_date, '%Y-%m')    AS booking_month,
    YEAR(po.order_date)                    AS booking_year,
    MONTH(po.order_date)                   AS booking_month_no,
    b.buyer_name,
    se.season_code,
    COUNT(po.po_id)                        AS order_count,
    COALESCE(SUM(po.confirmed_qty), 0)     AS confirmed_qty,
    COALESCE(SUM(po.shipped_qty), 0)       AS shipped_qty,
    COALESCE(SUM(po.order_value), 0)       AS order_value
FROM purchase_orders po
JOIN companies     c  ON c.company_id = po.company_id
JOIN buyers        b  ON b.buyer_id   = po.buyer_id
LEFT JOIN seasons  se ON se.season_id = po.season_id
WHERE po.deleted_at IS NULL
  AND po.order_date IS NOT NULL
GROUP BY po.company_id, c.company_code,
         DATE_FORMAT(po.order_date, '%Y-%m'), YEAR(po.order_date), MONTH(po.order_date),
         b.buyer_name, se.season_code;


-- -----------------------------------------------------------------------------
--  Management > Order Booking Summary, by month and stage
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_order_summary_monthly_status AS
SELECT
    po.company_id,
    c.company_code,
    DATE_FORMAT(po.order_date, '%Y-%m')    AS order_month,
    stg.stage_code,
    stg.stage_name,
    stg.sequence_order,
    COUNT(po.po_id)                        AS order_count,
    COALESCE(SUM(po.confirmed_qty), 0)     AS confirmed_qty,
    COALESCE(SUM(po.order_value), 0)       AS order_value
FROM purchase_orders po
JOIN companies   c   ON c.company_id = po.company_id
JOIN po_statuses ps  ON ps.status_id = po.status_id
JOIN po_stages   stg ON stg.stage_id = ps.stage_id
WHERE po.deleted_at IS NULL
  AND po.order_date IS NOT NULL
GROUP BY po.company_id, c.company_code,
         DATE_FORMAT(po.order_date, '%Y-%m'), stg.stage_code, stg.stage_name, stg.sequence_order;


-- -----------------------------------------------------------------------------
--  Management > BWSL / DISL Production Summary
--
--  Already separated by unit; it simply had no company to be filtered on. The
--  report is meant to be read across both companies as well as within one, so
--  the column is added rather than the view being scoped.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_bwsl_disl_production_summary AS
SELECT
    pu.company_id,
    c.company_code,
    pu.unit_id,
    pu.unit_code,
    pu.unit_name,
    pstg.stage_code                        AS production_stage,
    DATE_FORMAT(pp.production_date, '%Y-%m') AS production_month,
    COUNT(DISTINCT pp.po_id)               AS orders_worked,
    SUM(pp.produced_qty)                   AS total_produced_qty,
    SUM(pp.rejected_qty)                   AS total_rejected_qty,
    SUM(pp.good_qty)                       AS total_good_qty,
    CASE
        WHEN SUM(pp.produced_qty) = 0 THEN 0
        ELSE ROUND(SUM(pp.rejected_qty) / SUM(pp.produced_qty) * 100, 2)
    END                                    AS reject_pct,
    SUM(pp.machine_hours)                  AS total_machine_hours,
    CASE
        WHEN SUM(pp.machine_hours) IS NULL OR SUM(pp.machine_hours) = 0 THEN NULL
        ELSE ROUND(SUM(pp.good_qty) / SUM(pp.machine_hours), 2)
    END                                    AS output_per_machine_hour
FROM production_progress pp
JOIN production_units  pu   ON pu.unit_id       = pp.unit_id
JOIN companies         c    ON c.company_id     = pu.company_id
JOIN production_stages pstg ON pstg.prod_stage_id = pp.prod_stage_id
GROUP BY pu.company_id, c.company_code, pu.unit_id, pu.unit_code, pu.unit_name,
         pstg.stage_code, DATE_FORMAT(pp.production_date, '%Y-%m');
