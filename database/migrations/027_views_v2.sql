-- =============================================================================
--  Linkin AI ERP  ·  Migration 027  ·  Views for the Rev 3 Modules
-- -----------------------------------------------------------------------------
--  Two jobs. First, the existing reporting views are rebuilt to carry the
--  company, so no screen can show one company's figures to the other. Second,
--  new views back the sample, budget, sourcing, commercial, capacity and
--  ingestion screens.
--
--  Depends  : 016–026
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- =============================================================================
--  REBUILT — existing views, now company-aware
-- =============================================================================

CREATE OR REPLACE VIEW vw_po_detail_tracker AS
SELECT
    po.po_id,
    po.company_id,
    c.company_code,
    po.po_number,
    po.order_type,
    b.buyer_id,
    b.buyer_name,
    st.style_no,
    st.style_name,
    se.season_code,
    g.gauge_code,
    pu.unit_code                           AS production_unit,
    stg.stage_code,
    stg.stage_name,
    ps.status_code,
    ps.status_label,
    ps.progress_pct,
    ps.badge_tone,
    po.order_qty,
    po.confirmed_qty,
    po.shipped_qty,
    po.balance_qty,
    po.currency_code,
    po.order_value,
    po.order_date,
    po.delivery_date,
    sr.round_number                        AS approved_sample_round,
    CASE
        WHEN ps.is_terminal = 1                             THEN 'Closed'
        WHEN po.delivery_date IS NULL                       THEN 'No Date'
        WHEN po.delivery_date <  CURDATE()                  THEN 'Overdue'
        WHEN po.delivery_date <= CURDATE() + INTERVAL 7 DAY  THEN 'Due Soon'
        ELSE 'On Track'
    END                                    AS delivery_flag,
    DATEDIFF(po.delivery_date, CURDATE())  AS days_to_delivery,
    po.created_at,
    po.updated_at
FROM purchase_orders po
JOIN companies         c   ON c.company_id = po.company_id
JOIN buyers            b   ON b.buyer_id   = po.buyer_id
JOIN po_statuses       ps  ON ps.status_id = po.status_id
JOIN po_stages         stg ON stg.stage_id = ps.stage_id
LEFT JOIN styles       st  ON st.style_id  = po.style_id
LEFT JOIN seasons      se  ON se.season_id = po.season_id
LEFT JOIN gauges       g   ON g.gauge_id   = po.gauge_id
LEFT JOIN production_units pu ON pu.unit_id = po.production_unit_id
LEFT JOIN sample_rounds sr ON sr.sample_round_id = po.approved_sample_round_id
WHERE po.deleted_at IS NULL;


CREATE OR REPLACE VIEW vw_yarn_inventory AS
SELECT
    si.stock_item_id                       AS inventory_id,
    l.company_id,
    c.company_code,
    si.material_id,
    m.material_code,
    m.material_name,
    m.composition,
    m.count_or_spec,
    col.colour_name,
    si.lot_no,
    si.supplier_id,
    s.supplier_name,
    si.po_id,
    po.po_number,
    l.location_code,
    l.location_name,
    u.uom_code,
    si.qty_received,
    si.qty_issued,
    si.qty_reserved,
    si.qty_on_hand,
    si.qty_available,
    m.reorder_level,
    CASE
        WHEN m.reorder_level IS NULL             THEN 'Healthy'
        WHEN si.qty_available <= 0               THEN 'Critical'
        WHEN si.qty_available <= m.reorder_level THEN 'Low'
        ELSE 'Healthy'
    END                                    AS stock_status,
    si.first_received_at,
    si.last_movement_at
FROM stock_items si
JOIN materials         m   ON m.material_id = si.material_id
JOIN stock_locations   l   ON l.location_id = si.location_id
JOIN companies         c   ON c.company_id  = l.company_id
JOIN units_of_measure  u   ON u.uom_id      = si.uom_id
LEFT JOIN colours      col ON col.colour_id = m.colour_id
LEFT JOIN suppliers    s   ON s.supplier_id = si.supplier_id
LEFT JOIN purchase_orders po ON po.po_id    = si.po_id
WHERE l.location_type = 'yarn_store';


CREATE OR REPLACE VIEW vw_store_inventory AS
SELECT
    si.stock_item_id                       AS inventory_id,
    l.company_id,
    c.company_code,
    si.material_id,
    m.material_code                        AS item_code,
    m.material_name                        AS item_name,
    m.material_category,
    si.lot_no,
    si.supplier_id,
    s.supplier_name,
    si.po_id,
    po.po_number,
    l.location_code,
    u.uom_code,
    si.qty_received,
    si.qty_issued,
    si.qty_reserved,
    si.qty_on_hand                         AS current_stock,
    si.qty_available                       AS available_qty,
    m.reorder_level,
    CASE
        WHEN m.reorder_level IS NULL             THEN 'Healthy'
        WHEN si.qty_available <= 0               THEN 'Critical'
        WHEN si.qty_available <= m.reorder_level THEN 'Low'
        ELSE 'Healthy'
    END                                    AS stock_status,
    si.last_movement_at
FROM stock_items si
JOIN materials        m  ON m.material_id = si.material_id
JOIN stock_locations  l  ON l.location_id = si.location_id
JOIN companies        c  ON c.company_id  = l.company_id
JOIN units_of_measure u  ON u.uom_id      = si.uom_id
LEFT JOIN suppliers   s  ON s.supplier_id = si.supplier_id
LEFT JOIN purchase_orders po ON po.po_id  = si.po_id
WHERE l.location_type = 'accessories_store';


CREATE OR REPLACE VIEW vw_order_summary_buyer_wise AS
SELECT
    po.company_id,
    c.company_code,
    b.buyer_id,
    b.buyer_code,
    b.buyer_name,
    COUNT(po.po_id)                                        AS total_orders,
    COALESCE(SUM(po.order_qty), 0)                         AS total_ordered_qty,
    COALESCE(SUM(po.confirmed_qty), 0)                     AS total_confirmed_qty,
    COALESCE(SUM(po.shipped_qty), 0)                       AS total_shipped_qty,
    COALESCE(SUM(po.balance_qty), 0)                       AS total_balance_qty,
    COALESCE(SUM(po.order_value), 0)                       AS total_order_value,
    SUM(CASE WHEN ps.is_terminal = 1 THEN 1 ELSE 0 END)    AS completed_orders,
    SUM(CASE WHEN ps.is_terminal = 0
              AND po.delivery_date < CURDATE() THEN 1 ELSE 0 END) AS overdue_orders,
    ROUND(AVG(ps.progress_pct), 1)                         AS avg_progress_pct
FROM purchase_orders po
JOIN companies   c  ON c.company_id  = po.company_id
JOIN buyers      b  ON b.buyer_id    = po.buyer_id
JOIN po_statuses ps ON ps.status_id  = po.status_id
WHERE po.deleted_at IS NULL
GROUP BY po.company_id, c.company_code, b.buyer_id, b.buyer_code, b.buyer_name;


-- Q4 — pre-booking is retained, and now reconciles alongside sample progress.
CREATE OR REPLACE VIEW vw_initial_booking_cfmd_balance AS
SELECT
    pb.booking_id,
    pb.company_id,
    c.company_code,
    pb.booking_no,
    b.buyer_name,
    se.season_code,
    g.gauge_code,
    pb.booking_month,
    pb.booking_qty,
    pb.confirmed_qty                                       AS declared_confirmed_qty,
    COALESCE(linked.linked_qty, 0)                         AS linked_order_qty,
    pb.booking_qty - COALESCE(linked.linked_qty, 0)        AS actual_balance_qty,
    pb.confirmed_qty - COALESCE(linked.linked_qty, 0)      AS reconciliation_gap,
    CASE WHEN pb.booking_qty = 0 THEN 0
         ELSE ROUND(COALESCE(linked.linked_qty, 0) / pb.booking_qty * 100, 2) END
                                                           AS conversion_pct,
    pb.status,
    pb.sample_status,
    sr.round_number                                        AS final_sample_round,
    pb.inspection_date
FROM pre_bookings pb
JOIN companies    c  ON c.company_id  = pb.company_id
JOIN buyers       b  ON b.buyer_id    = pb.buyer_id
LEFT JOIN seasons se ON se.season_id  = pb.season_id
LEFT JOIN gauges  g  ON g.gauge_id    = pb.gauge_id
LEFT JOIN sample_rounds sr ON sr.sample_round_id = pb.final_sample_round_id
LEFT JOIN (
    SELECT booking_id, SUM(applied_qty) AS linked_qty
      FROM pre_booking_orders GROUP BY booking_id
) linked ON linked.booking_id = pb.booking_id;


-- =============================================================================
--  NEW — sample lifecycle
-- =============================================================================
CREATE OR REPLACE VIEW vw_sample_pipeline AS
SELECT
    sr.sample_round_id,
    sr.company_id,
    c.company_code,
    b.buyer_name,
    st.style_no,
    st.style_name,
    se.season_code,
    g.gauge_code,
    sr.round_number,
    sr.sample_name,
    sr.sample_qty,
    IF(sr.sample_po_id IS NULL, 'No document', 'Sample PO') AS document_basis,
    po.po_number                           AS sample_po_number,
    sr.status,
    sr.submitted_date,
    sr.required_by_date,
    sa.decision,
    sa.decision_date,
    sa.remarks                             AS buyer_remarks,
    DATEDIFF(COALESCE(sa.decision_date, CURDATE()), sr.submitted_date) AS days_with_buyer,
    sr.is_final,
    (SELECT COUNT(*) FROM sample_rounds x
      WHERE x.company_id = sr.company_id AND x.buyer_id = sr.buyer_id
        AND x.style_id = sr.style_id)      AS total_rounds_for_style
FROM sample_rounds sr
JOIN companies        c  ON c.company_id = sr.company_id
JOIN buyers           b  ON b.buyer_id   = sr.buyer_id
JOIN styles           st ON st.style_id  = sr.style_id
LEFT JOIN seasons     se ON se.season_id = sr.season_id
LEFT JOIN gauges      g  ON g.gauge_id   = sr.gauge_id
LEFT JOIN purchase_orders po ON po.po_id = sr.sample_po_id
LEFT JOIN sample_approvals sa ON sa.sample_round_id = sr.sample_round_id;


-- =============================================================================
--  NEW — budget control
-- =============================================================================
CREATE OR REPLACE VIEW vw_budget_status AS
SELECT
    bg.budget_id,
    bg.company_id,
    c.company_code,
    bg.budget_no,
    b.buyer_name,
    st.style_no,
    st.style_name,
    se.season_code,
    bg.budget_type,
    bg.allocated_amount,
    bg.committed_amount,
    bg.spent_amount,
    bg.remaining_amount,
    bg.utilisation_pct,
    bg.status,
    CASE
        WHEN bg.allocated_amount = 0        THEN 'Not Set'
        WHEN bg.remaining_amount <= 0       THEN 'Exhausted'
        WHEN bg.utilisation_pct >= 90       THEN 'Critical'
        WHEN bg.utilisation_pct >= 75       THEN 'Warning'
        ELSE 'Healthy'
    END                                    AS budget_health,
    (SELECT COUNT(*) FROM supplier_pis p
      WHERE p.budget_id = bg.budget_id AND p.status = 'Approved')  AS approved_pi_count,
    (SELECT COUNT(*) FROM supplier_pis p
      WHERE p.budget_id = bg.budget_id AND p.status IN ('Submitted','Pending Approval'))
                                                                   AS pending_pi_count,
    (SELECT COUNT(*) FROM budget_revisions r WHERE r.budget_id = bg.budget_id)
                                                                   AS revision_count,
    bg.allocated_at,
    u.full_name                            AS allocated_by_name
FROM budgets bg
JOIN companies    c  ON c.company_id = bg.company_id
JOIN buyers       b  ON b.buyer_id   = bg.buyer_id
JOIN styles       st ON st.style_id  = bg.style_id
LEFT JOIN seasons se ON se.season_id = bg.season_id
LEFT JOIN users   u  ON u.user_id    = bg.allocated_by;


CREATE OR REPLACE VIEW vw_pi_approval_queue AS
SELECT
    p.pi_id,
    p.company_id,
    c.company_code,
    p.pi_no,
    p.supplier_pi_ref,
    s.supplier_name,
    s.supplier_type,
    CASE WHEN s.country IN ('Bangladesh') THEN 'Local' ELSE 'Foreign' END AS supplier_origin,
    b.buyer_name,
    st.style_no,
    p.sourcing_stage,
    p.currency_code,
    p.total_amount,
    ROUND(p.total_amount * fn_fx_rate_to_usd(p.currency_code, CURDATE()), 2) AS amount_usd_today,
    bg.budget_no,
    bg.allocated_amount                    AS budget_allocated,
    bg.remaining_amount                    AS budget_remaining,
    CASE
        WHEN bg.budget_id IS NULL THEN 'No budget set'
        WHEN ROUND(p.total_amount * fn_fx_rate_to_usd(p.currency_code, CURDATE()), 2) > bg.remaining_amount
             THEN 'Over budget'
        ELSE 'Within budget'
    END                                    AS budget_check,
    p.pi_date,
    p.expected_delivery,
    p.status,
    DATEDIFF(CURDATE(), p.pi_date)         AS days_waiting
FROM supplier_pis p
JOIN companies    c  ON c.company_id  = p.company_id
JOIN suppliers    s  ON s.supplier_id = p.supplier_id
LEFT JOIN buyers  b  ON b.buyer_id    = p.buyer_id
LEFT JOIN styles  st ON st.style_id   = p.style_id
LEFT JOIN budgets bg ON bg.budget_id  = p.budget_id
WHERE p.status IN ('Submitted','Pending Approval');


-- =============================================================================
--  NEW — sourcing
-- =============================================================================
CREATE OR REPLACE VIEW vw_requirement_status AS
SELECT
    r.requirement_id,
    r.company_id,
    c.company_code,
    r.requirement_no,
    r.sourcing_stage,
    po.po_number,
    sr.round_number                        AS sample_round,
    st.style_no,
    b.buyer_name,
    m.material_code,
    m.material_name,
    rt.type_name                           AS material_type,
    u.uom_code,
    r.order_qty,
    r.gross_per_unit,
    r.required_qty,
    r.stock_covered_qty,
    r.shortfall_qty,
    r.ordered_qty,
    r.received_qty,
    r.uncovered_qty,
    r.status,
    r.required_by_date,
    CASE
        WHEN r.uncovered_qty <= 0                             THEN 'Covered'
        WHEN r.required_by_date IS NULL                       THEN 'No Date'
        WHEN r.required_by_date < CURDATE()                   THEN 'Overdue'
        WHEN r.required_by_date <= CURDATE() + INTERVAL 14 DAY THEN 'Due Soon'
        ELSE 'On Track'
    END                                    AS sourcing_flag,
    (SELECT COUNT(DISTINCT p.supplier_id)
       FROM supplier_pi_lines l JOIN supplier_pis p ON p.pi_id = l.pi_id
      WHERE l.requirement_id = r.requirement_id)  AS supplier_count,
    sc.version_no                          AS consumption_version
FROM raw_material_requirements r
JOIN companies         c  ON c.company_id  = r.company_id
JOIN styles            st ON st.style_id   = r.style_id
JOIN materials         m  ON m.material_id = r.material_id
JOIN units_of_measure  u  ON u.uom_id      = r.uom_id
LEFT JOIN raw_material_types rt ON rt.type_id = r.type_id
LEFT JOIN buyers       b  ON b.buyer_id    = r.buyer_id
LEFT JOIN purchase_orders po ON po.po_id   = r.po_id
LEFT JOIN sample_rounds sr ON sr.sample_round_id = r.sample_round_id
LEFT JOIN style_consumptions sc ON sc.consumption_id = r.consumption_id;


-- =============================================================================
--  NEW — commercial
-- =============================================================================
CREATE OR REPLACE VIEW vw_payment_pipeline AS
SELECT
    p.pi_id,
    p.company_id,
    c.company_code,
    p.pi_no,
    s.supplier_name,
    CASE WHEN s.country IN ('Bangladesh') THEN 'RTGS' ELSE 'LC' END AS expected_method,
    p.currency_code,
    p.total_amount,
    p.total_amount_usd,
    p.status                               AS pi_status,
    COALESCE(pay.paid_amount, 0)           AS paid_amount,
    p.total_amount - COALESCE(pay.paid_amount, 0) AS outstanding_amount,
    COALESCE(pay.instalment_count, 0)      AS instalments,
    lc.lc_number,
    lc.status                              AS lc_status,
    lc.expiry_date                         AS lc_expiry,
    COALESCE(rec.received_deliveries, 0)   AS deliveries_received,
    apr.decision_date                      AS approved_on,
    au.full_name                           AS approved_by_name
FROM supplier_pis p
JOIN companies  c ON c.company_id  = p.company_id
JOIN suppliers  s ON s.supplier_id = p.supplier_id
LEFT JOIN (
    SELECT pi_id, SUM(amount) AS paid_amount, COUNT(*) AS instalment_count
      FROM supplier_payments WHERE status = 'Paid' GROUP BY pi_id
) pay ON pay.pi_id = p.pi_id
LEFT JOIN lc_pis lp ON lp.pi_id = p.pi_id
LEFT JOIN letters_of_credit lc ON lc.lc_id = lp.lc_id
LEFT JOIN (
    SELECT pi_id, COUNT(*) AS received_deliveries
      FROM material_delivery_receipts GROUP BY pi_id
) rec ON rec.pi_id = p.pi_id
LEFT JOIN pi_approvals apr ON apr.pi_id = p.pi_id AND apr.decision = 'Approved'
LEFT JOIN users au ON au.user_id = apr.approved_by
WHERE p.status NOT IN ('Draft','Cancelled');


CREATE OR REPLACE VIEW vw_lc_status AS
SELECT
    lc.lc_id,
    lc.company_id,
    c.company_code,
    lc.lc_number,
    s.supplier_name,
    ib.bank_name                           AS issuing_bank,
    lc.lc_type,
    lc.currency_code,
    lc.original_amount,
    lc.lc_amount                           AS current_amount,
    lc.utilised_amount,
    lc.available_amount,
    lc.amendment_count,
    lc.issue_date,
    lc.expiry_date,
    lc.latest_shipment_date,
    DATEDIFF(lc.expiry_date, CURDATE())    AS days_to_expiry,
    CASE
        WHEN lc.status IN ('Closed','Cancelled')            THEN 'Closed'
        WHEN lc.expiry_date < CURDATE()                     THEN 'Expired'
        WHEN lc.expiry_date <= CURDATE() + INTERVAL 15 DAY   THEN 'Expiring Soon'
        ELSE 'Active'
    END                                    AS expiry_flag,
    (SELECT COUNT(*) FROM lc_pis x WHERE x.lc_id = lc.lc_id) AS pi_count,
    lc.status
FROM letters_of_credit lc
JOIN companies   c  ON c.company_id  = lc.company_id
JOIN suppliers   s  ON s.supplier_id = lc.supplier_id
LEFT JOIN banks  ib ON ib.bank_id    = lc.issuing_bank_id;


-- =============================================================================
--  NEW — capacity
-- =============================================================================
CREATE OR REPLACE VIEW vw_capacity_utilisation AS
SELECT
    mc.capacity_id,
    mc.company_id,
    c.company_code,
    pu.unit_code,
    g.gauge_code,
    ps.stage_code                          AS production_stage,
    mc.capacity_month,
    mc.machine_count,
    mc.working_days,
    mc.shifts_per_day,
    mc.efficiency_pct,
    mc.total_minutes,
    mc.available_minutes,
    mc.booked_minutes,
    mc.free_minutes,
    mc.utilisation_pct,
    CASE
        WHEN mc.free_minutes < 0        THEN 'Overbooked'
        WHEN mc.utilisation_pct >= 95   THEN 'Full'
        WHEN mc.utilisation_pct >= 80   THEN 'Tight'
        WHEN mc.utilisation_pct >= 40   THEN 'Comfortable'
        ELSE 'Underused'
    END                                    AS capacity_flag,
    (SELECT COUNT(*) FROM capacity_allocations a
      WHERE a.capacity_id = mc.capacity_id AND a.status NOT IN ('Cancelled','Released'))
                                           AS allocation_count
FROM machine_capacities mc
JOIN companies         c  ON c.company_id = mc.company_id
JOIN production_units  pu ON pu.unit_id   = mc.unit_id
JOIN gauges            g  ON g.gauge_id   = mc.gauge_id
LEFT JOIN production_stages ps ON ps.prod_stage_id = mc.prod_stage_id;


-- =============================================================================
--  NEW — ingestion review queue
-- =============================================================================
CREATE OR REPLACE VIEW vw_ingestion_queue AS
SELECT
    stg.staging_id,
    stg.company_id,
    c.company_code,
    sf.file_name,
    sf.file_type,
    sf.received_at,
    bt.template_name,
    b.buyer_name,
    stg.po_number,
    stg.order_type,
    stg.raw_status_text,
    pst.status_label                       AS mapped_status,
    stg.order_qty,
    stg.currency_code,
    stg.delivery_date,
    stg.review_status,
    stg.match_confidence,
    JSON_LENGTH(COALESCE(stg.validation_errors, JSON_ARRAY())) AS error_count,
    (SELECT COUNT(*) FROM po_staging_lines l WHERE l.staging_id = stg.staging_id) AS line_count,
    (SELECT COUNT(*) FROM po_staging_lines l
      WHERE l.staging_id = stg.staging_id
        AND (l.colour_id IS NULL OR l.size_id IS NULL))        AS unresolved_lines,
    u.full_name                            AS reviewed_by_name,
    stg.reviewed_at
FROM po_staging stg
JOIN companies             c   ON c.company_id  = stg.company_id
JOIN source_files          sf  ON sf.file_id    = stg.file_id
LEFT JOIN buyer_templates  bt  ON bt.template_id = stg.template_id
LEFT JOIN buyers           b   ON b.buyer_id    = stg.buyer_id
LEFT JOIN po_statuses      pst ON pst.status_id = stg.mapped_status_id
LEFT JOIN users            u   ON u.user_id     = stg.reviewed_by;


-- =============================================================================
--  REBUILT — dashboard metrics, per company
-- =============================================================================
CREATE OR REPLACE VIEW vw_dashboard_metrics AS
SELECT
    c.company_id,
    c.company_code,
    (SELECT COUNT(*) FROM purchase_orders po
      JOIN po_statuses ps ON ps.status_id = po.status_id
      WHERE po.company_id = c.company_id AND po.deleted_at IS NULL AND ps.is_terminal = 0)
                                                                  AS active_orders,
    (SELECT COUNT(*) FROM purchase_orders po
      JOIN po_statuses ps ON ps.status_id = po.status_id
      WHERE po.company_id = c.company_id AND po.deleted_at IS NULL
        AND ps.is_terminal = 0 AND po.delivery_date < CURDATE())   AS overdue_orders,
    (SELECT COALESCE(SUM(confirmed_qty), 0) FROM purchase_orders
      WHERE company_id = c.company_id AND deleted_at IS NULL)      AS total_confirmed_qty,
    (SELECT COUNT(*) FROM sample_rounds
      WHERE company_id = c.company_id AND status = 'Submitted')    AS samples_with_buyer,
    (SELECT COUNT(*) FROM supplier_pis
      WHERE company_id = c.company_id
        AND status IN ('Submitted','Pending Approval'))            AS pis_awaiting_approval,
    (SELECT COALESCE(SUM(remaining_amount), 0) FROM budgets
      WHERE company_id = c.company_id AND status = 'Active')       AS budget_remaining_usd,
    (SELECT COUNT(*) FROM budgets
      WHERE company_id = c.company_id AND status = 'Exhausted')    AS budgets_exhausted,
    (SELECT COUNT(*) FROM raw_material_requirements
      WHERE company_id = c.company_id AND uncovered_qty > 0)       AS requirements_uncovered,
    (SELECT COUNT(*) FROM supplier_payments
      WHERE company_id = c.company_id AND status IN ('Planned','Initiated'))
                                                                  AS payments_pending,
    (SELECT COUNT(*) FROM letters_of_credit
      WHERE company_id = c.company_id
        AND status NOT IN ('Closed','Cancelled')
        AND expiry_date <= CURDATE() + INTERVAL 15 DAY)            AS lcs_expiring_soon,
    (SELECT COUNT(*) FROM po_staging
      WHERE company_id = c.company_id AND review_status = 'Pending') AS orders_awaiting_review,
    (SELECT COUNT(*) FROM machine_capacities
      WHERE company_id = c.company_id AND free_minutes < 0)        AS capacity_months_overbooked,
    (SELECT COUNT(*) FROM stock_items si
      JOIN stock_locations l ON l.location_id = si.location_id
      JOIN materials m ON m.material_id = si.material_id
      WHERE l.company_id = c.company_id
        AND m.reorder_level IS NOT NULL
        AND si.qty_available <= m.reorder_level)                   AS low_stock_items
FROM companies c;
