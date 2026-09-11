-- =============================================================================
--  Linkin AI ERP  ·  Migration 011  ·  Reporting & Compatibility Views
-- -----------------------------------------------------------------------------
--  Two kinds of view live here.
--
--  Compatibility views (vw_yarn_inventory, vw_store_inventory) present the
--  unified ledger in the module-shaped form the Yarn and Store screens expect,
--  so normalising the storage did not force a rewrite of the UI.
--
--  Reporting views back the Management module. Putting the aggregation in the
--  database means the PO tracker, the order summary and any export all count
--  the same way — a discrepancy between two screens becomes impossible rather
--  than merely unlikely.
--
--  Depends  : all preceding schema migrations
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- =============================================================================
--  COMPATIBILITY VIEWS
-- =============================================================================

-- -----------------------------------------------------------------------------
--  vw_yarn_inventory — the yarn store, in the shape the Yarn module reads.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_yarn_inventory AS
SELECT
    si.stock_item_id                       AS inventory_id,
    si.material_id,
    m.material_code,
    m.material_name,
    m.composition,
    m.count_or_spec,
    c.colour_name,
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
        WHEN m.reorder_level IS NULL              THEN 'Healthy'
        WHEN si.qty_available <= 0                THEN 'Critical'
        WHEN si.qty_available <= m.reorder_level  THEN 'Low'
        ELSE 'Healthy'
    END                                    AS stock_status,
    si.first_received_at,
    si.last_movement_at
FROM stock_items si
JOIN materials         m  ON m.material_id  = si.material_id
JOIN stock_locations   l  ON l.location_id  = si.location_id
JOIN units_of_measure  u  ON u.uom_id       = si.uom_id
LEFT JOIN colours      c  ON c.colour_id    = m.colour_id
LEFT JOIN suppliers    s  ON s.supplier_id  = si.supplier_id
LEFT JOIN purchase_orders po ON po.po_id    = si.po_id
WHERE l.location_type = 'yarn_store';


-- -----------------------------------------------------------------------------
--  vw_store_inventory — the accessories store, same treatment.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_store_inventory AS
SELECT
    si.stock_item_id                       AS inventory_id,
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
        WHEN m.reorder_level IS NULL              THEN 'Healthy'
        WHEN si.qty_available <= 0                THEN 'Critical'
        WHEN si.qty_available <= m.reorder_level  THEN 'Low'
        ELSE 'Healthy'
    END                                    AS stock_status,
    si.last_movement_at
FROM stock_items si
JOIN materials         m  ON m.material_id = si.material_id
JOIN stock_locations   l  ON l.location_id = si.location_id
JOIN units_of_measure  u  ON u.uom_id      = si.uom_id
LEFT JOIN suppliers    s  ON s.supplier_id = si.supplier_id
LEFT JOIN purchase_orders po ON po.po_id   = si.po_id
WHERE l.location_type = 'accessories_store';


-- -----------------------------------------------------------------------------
--  vw_stock_card — the movement history of one lot, running balance included.
--  This is what an auditor asks for when a balance is questioned.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_stock_card AS
SELECT
    sm.movement_id,
    sm.stock_item_id,
    m.material_code,
    m.material_name,
    si.lot_no,
    l.location_code,
    sm.movement_type,
    sm.quantity,
    CASE sm.movement_type
        WHEN 'receipt'      THEN  sm.quantity
        WHEN 'transfer_in'  THEN  sm.quantity
        WHEN 'issue'        THEN -sm.quantity
        WHEN 'transfer_out' THEN -sm.quantity
        WHEN 'adjustment'   THEN  sm.quantity
        ELSE 0
    END                                    AS signed_qty,
    SUM(
        CASE sm.movement_type
            WHEN 'receipt'      THEN  sm.quantity
            WHEN 'transfer_in'  THEN  sm.quantity
            WHEN 'issue'        THEN -sm.quantity
            WHEN 'transfer_out' THEN -sm.quantity
            WHEN 'adjustment'   THEN  sm.quantity
            ELSE 0
        END
    ) OVER (PARTITION BY sm.stock_item_id ORDER BY sm.moved_at, sm.movement_id)
                                           AS running_balance,
    sm.po_id,
    po.po_number,
    sm.source_table,
    sm.source_id,
    sm.moved_at,
    u.full_name                            AS moved_by_name,
    sm.remarks
FROM stock_movements sm
JOIN stock_items       si ON si.stock_item_id = sm.stock_item_id
JOIN materials         m  ON m.material_id    = si.material_id
JOIN stock_locations   l  ON l.location_id    = si.location_id
LEFT JOIN purchase_orders po ON po.po_id      = sm.po_id
LEFT JOIN users        u  ON u.user_id        = sm.moved_by;


-- =============================================================================
--  MANAGEMENT REPORTING VIEWS
-- =============================================================================

-- -----------------------------------------------------------------------------
--  vw_po_detail_tracker — Management > PO Detail Tracker.
--  One row per live order with every label already resolved, so the tracker
--  screen performs no joins of its own.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_po_detail_tracker AS
SELECT
    po.po_id,
    po.po_number,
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
    CASE
        WHEN ps.is_terminal = 1                        THEN 'Closed'
        WHEN po.delivery_date IS NULL                  THEN 'No Date'
        WHEN po.delivery_date <  CURDATE()             THEN 'Overdue'
        WHEN po.delivery_date <= CURDATE() + INTERVAL 7 DAY THEN 'Due Soon'
        ELSE 'On Track'
    END                                    AS delivery_flag,
    DATEDIFF(po.delivery_date, CURDATE())  AS days_to_delivery,
    po.created_at,
    po.updated_at
FROM purchase_orders po
JOIN buyers            b   ON b.buyer_id   = po.buyer_id
JOIN po_statuses       ps  ON ps.status_id = po.status_id
JOIN po_stages         stg ON stg.stage_id = ps.stage_id
LEFT JOIN styles       st  ON st.style_id  = po.style_id
LEFT JOIN seasons      se  ON se.season_id = po.season_id
LEFT JOIN gauges       g   ON g.gauge_id   = po.gauge_id
LEFT JOIN production_units pu ON pu.unit_id = po.production_unit_id
WHERE po.deleted_at IS NULL;


-- -----------------------------------------------------------------------------
--  vw_po_workflow_timeline — the audit trail of one order, human-readable.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_po_workflow_timeline AS
SELECT
    h.history_id,
    h.po_id,
    po.po_number,
    fs.status_label                        AS from_status,
    ts.status_label                        AS to_status,
    tstg.stage_name                        AS to_stage,
    h.changed_at,
    h.duration_seconds,
    ROUND(h.duration_seconds / 86400, 2)   AS days_in_previous_status,
    u.full_name                            AS changed_by_name,
    r.role_name                            AS changed_by_role,
    h.remarks
FROM po_workflow_history h
JOIN purchase_orders po   ON po.po_id      = h.po_id
JOIN po_statuses     ts   ON ts.status_id  = h.to_status_id
JOIN po_stages       tstg ON tstg.stage_id = ts.stage_id
LEFT JOIN po_statuses fs  ON fs.status_id  = h.from_status_id
LEFT JOIN users      u    ON u.user_id     = h.changed_by
LEFT JOIN roles      r    ON r.role_id     = u.role_id;


-- -----------------------------------------------------------------------------
--  vw_order_summary_buyer_wise — Management > Order Booking Summary.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_order_summary_buyer_wise AS
SELECT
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
              AND po.delivery_date < CURDATE() THEN 1 ELSE 0 END)
                                                           AS overdue_orders,
    ROUND(AVG(ps.progress_pct), 1)                         AS avg_progress_pct
FROM buyers b
LEFT JOIN purchase_orders po ON po.buyer_id = b.buyer_id AND po.deleted_at IS NULL
LEFT JOIN po_statuses     ps ON ps.status_id = po.status_id
WHERE b.deleted_at IS NULL
GROUP BY b.buyer_id, b.buyer_code, b.buyer_name;


-- -----------------------------------------------------------------------------
--  vw_order_summary_monthly_status — the monthly status grid.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_order_summary_monthly_status AS
SELECT
    DATE_FORMAT(po.order_date, '%Y-%m')    AS order_month,
    stg.stage_code,
    stg.stage_name,
    stg.sequence_order,
    COUNT(po.po_id)                        AS order_count,
    COALESCE(SUM(po.confirmed_qty), 0)     AS confirmed_qty,
    COALESCE(SUM(po.order_value), 0)       AS order_value
FROM purchase_orders po
JOIN po_statuses ps  ON ps.status_id = po.status_id
JOIN po_stages   stg ON stg.stage_id = ps.stage_id
WHERE po.deleted_at IS NULL
  AND po.order_date IS NOT NULL
GROUP BY DATE_FORMAT(po.order_date, '%Y-%m'), stg.stage_code, stg.stage_name, stg.sequence_order;


-- -----------------------------------------------------------------------------
--  vw_monthly_confirmed_qty — Management > Month-wise Confirmed Quantity.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_monthly_confirmed_qty AS
SELECT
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
JOIN buyers        b  ON b.buyer_id  = po.buyer_id
LEFT JOIN seasons  se ON se.season_id = po.season_id
WHERE po.deleted_at IS NULL
  AND po.order_date IS NOT NULL
GROUP BY DATE_FORMAT(po.order_date, '%Y-%m'), YEAR(po.order_date), MONTH(po.order_date),
         b.buyer_name, se.season_code;


-- -----------------------------------------------------------------------------
--  vw_initial_booking_cfmd_balance — Management > Booking vs Confirmed Balance.
--  Reconciles the pre-booking against the orders actually raised against it,
--  rather than trusting a hand-maintained confirmed figure.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_initial_booking_cfmd_balance AS
SELECT
    pb.booking_id,
    pb.booking_no,
    b.buyer_name,
    se.season_code,
    g.gauge_code,
    pb.booking_month,
    pb.booking_qty,
    pb.confirmed_qty                                       AS declared_confirmed_qty,
    COALESCE(linked.linked_qty, 0)                         AS linked_order_qty,
    pb.balance_qty                                         AS declared_balance_qty,
    pb.booking_qty - COALESCE(linked.linked_qty, 0)        AS actual_balance_qty,
    pb.confirmed_qty - COALESCE(linked.linked_qty, 0)      AS reconciliation_gap,
    CASE
        WHEN pb.booking_qty = 0 THEN 0
        ELSE ROUND(COALESCE(linked.linked_qty, 0) / pb.booking_qty * 100, 2)
    END                                                    AS conversion_pct,
    pb.status,
    pb.inspection_date
FROM pre_bookings pb
JOIN buyers        b  ON b.buyer_id   = pb.buyer_id
LEFT JOIN seasons  se ON se.season_id = pb.season_id
LEFT JOIN gauges   g  ON g.gauge_id   = pb.gauge_id
LEFT JOIN (
    SELECT booking_id, SUM(applied_qty) AS linked_qty
    FROM pre_booking_orders
    GROUP BY booking_id
) linked ON linked.booking_id = pb.booking_id;


-- -----------------------------------------------------------------------------
--  vw_bwsl_disl_production_summary — Management > BWSL & DISL Production.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_bwsl_disl_production_summary AS
SELECT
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
JOIN production_units  pu   ON pu.unit_id      = pp.unit_id
JOIN production_stages pstg ON pstg.prod_stage_id = pp.prod_stage_id
GROUP BY pu.unit_id, pu.unit_code, pu.unit_name, pstg.stage_code,
         DATE_FORMAT(pp.production_date, '%Y-%m');


-- -----------------------------------------------------------------------------
--  vw_po_material_requirement — the requirement Design implies for an order.
--  Consumption is held per unit, so the gross requirement is derived here and
--  stays correct when the order quantity is revised.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_po_material_requirement AS
SELECT
    po.po_id,
    po.po_number,
    b.buyer_name,
    dci.material_id,
    m.material_code,
    m.material_name,
    m.material_category,
    u.uom_code,
    dci.consumption_per_unit,
    dci.wastage_pct,
    dci.gross_per_unit,
    po.confirmed_qty,
    ROUND(dci.gross_per_unit * po.confirmed_qty, 3)        AS required_qty,
    COALESCE(stock.available_qty, 0)                       AS available_qty,
    GREATEST(ROUND(dci.gross_per_unit * po.confirmed_qty, 3) - COALESCE(stock.available_qty, 0), 0)
                                                           AS shortfall_qty
FROM design_consumption_requests dcr
JOIN design_consumption_items dci ON dci.request_id = dcr.request_id
JOIN purchase_orders po ON po.po_id = dcr.po_id
JOIN buyers          b  ON b.buyer_id = po.buyer_id
JOIN materials       m  ON m.material_id = dci.material_id
JOIN units_of_measure u ON u.uom_id = dci.uom_id
LEFT JOIN (
    SELECT material_id, SUM(qty_available) AS available_qty
    FROM stock_items
    GROUP BY material_id
) stock ON stock.material_id = dci.material_id
WHERE dcr.is_current = 1
  AND dcr.status IN ('Submitted','Approved')
  AND po.deleted_at IS NULL;


-- -----------------------------------------------------------------------------
--  vw_supplier_performance — on-time delivery and quality by supplier.
--  Turns the delivery and inspection history into the number a buyer actually
--  negotiates with.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_supplier_performance AS
SELECT
    s.supplier_id,
    s.supplier_code,
    s.supplier_name,
    s.supplier_type,
    COUNT(DISTINCT yso.order_id)                           AS total_orders,
    COALESCE(SUM(yso.ordered_qty), 0)                      AS total_ordered_qty,
    COALESCE(SUM(yso.received_qty), 0)                     AS total_received_qty,
    SUM(CASE WHEN yso.delivery_date IS NOT NULL
              AND yso.expected_arrival IS NOT NULL
              AND yso.delivery_date <= yso.expected_arrival
             THEN 1 ELSE 0 END)                            AS on_time_orders,
    SUM(CASE WHEN yso.delivery_date IS NOT NULL
              AND yso.expected_arrival IS NOT NULL
              AND yso.delivery_date >  yso.expected_arrival
             THEN 1 ELSE 0 END)                            AS late_orders,
    COALESCE(batch.total_batches, 0)                       AS total_batches,
    COALESCE(batch.rejected_batches, 0)                    AS rejected_batches,
    CASE
        WHEN COALESCE(batch.total_batches, 0) = 0 THEN NULL
        ELSE ROUND(batch.rejected_batches / batch.total_batches * 100, 2)
    END                                                    AS batch_reject_pct,
    s.lead_time_days                                       AS agreed_lead_time_days,
    ROUND(AVG(DATEDIFF(yso.delivery_date, DATE(yso.ordered_at))), 1)
                                                           AS actual_avg_lead_time_days
FROM suppliers s
LEFT JOIN yarn_supplier_orders yso ON yso.supplier_id = s.supplier_id
LEFT JOIN (
    SELECT yso2.supplier_id,
           COUNT(ydb.batch_id) AS total_batches,
           SUM(CASE WHEN ydb.inspection_status = 'Rejected' THEN 1 ELSE 0 END) AS rejected_batches
    FROM yarn_delivery_batches ydb
    JOIN yarn_supplier_orders yso2 ON yso2.order_id = ydb.supplier_order_id
    GROUP BY yso2.supplier_id
) batch ON batch.supplier_id = s.supplier_id
WHERE s.deleted_at IS NULL
GROUP BY s.supplier_id, s.supplier_code, s.supplier_name, s.supplier_type,
         s.lead_time_days, batch.total_batches, batch.rejected_batches;


-- -----------------------------------------------------------------------------
--  vw_dashboard_metrics — the KPI tiles, computed once and shared by every
--  dashboard so the executive and department views never disagree.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_dashboard_metrics AS
SELECT
    (SELECT COUNT(*) FROM purchase_orders po
      JOIN po_statuses ps ON ps.status_id = po.status_id
      WHERE po.deleted_at IS NULL AND ps.is_terminal = 0)             AS active_orders,
    (SELECT COUNT(*) FROM purchase_orders po
      JOIN po_statuses ps ON ps.status_id = po.status_id
      WHERE po.deleted_at IS NULL AND ps.is_terminal = 0
        AND po.delivery_date < CURDATE())                             AS overdue_orders,
    (SELECT COALESCE(SUM(confirmed_qty), 0) FROM purchase_orders
      WHERE deleted_at IS NULL)                                       AS total_confirmed_qty,
    (SELECT COALESCE(SUM(balance_qty), 0) FROM purchase_orders
      WHERE deleted_at IS NULL)                                       AS total_balance_qty,
    (SELECT COUNT(*) FROM yarn_check_requests
      WHERE status IN ('Pending','Checking'))                         AS pending_yarn_requests,
    (SELECT COUNT(*) FROM yarn_supplier_orders
      WHERE status IN ('Ordered','In Transit','Partially Received'))  AS open_supplier_orders,
    (SELECT COUNT(*) FROM yarn_delivery_batches
      WHERE inspection_status IN ('Pending','Received'))              AS batches_awaiting_inspection,
    (SELECT COUNT(*) FROM store_requisitions
      WHERE status IN ('Pending','Approved'))                         AS open_store_requisitions,
    (SELECT COUNT(*) FROM swatch_cards
      WHERE approval_status = 'Pending')                              AS swatches_awaiting_approval,
    (SELECT COUNT(*) FROM stock_items si
      JOIN materials m ON m.material_id = si.material_id
      WHERE m.reorder_level IS NOT NULL
        AND si.qty_available <= m.reorder_level)                      AS low_stock_items,
    (SELECT COUNT(*) FROM shipments
      WHERE status IN ('Planned','Ready'))                            AS upcoming_shipments;
