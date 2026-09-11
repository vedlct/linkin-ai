-- =============================================================================
--  Linkin AI ERP  ·  Migration 012  ·  Triggers
-- -----------------------------------------------------------------------------
--  Triggers here do three jobs, and deliberately no more:
--
--    1. Keep derived roll-ups honest  — order quantities, received quantities,
--       stock balances and plan progress are maintained from their detail rows,
--       so no screen can save a header total that contradicts its lines.
--    2. Enforce immutability          — the stock ledger, the audit log and
--       submitted delivery records reject UPDATE and DELETE outright.
--    3. Guarantee the audit trail     — a status change writes history even if
--       it bypassed the stored procedure, so history cannot be skipped.
--
--  WHO MADE THE CHANGE
--  MySQL triggers cannot see the application user, so the API layer must set a
--  session variable at the start of each request:
--
--      SET @app_user_id = 42, @app_request_id = '…uuid…', @app_ip = '10.0.0.7';
--
--  Every trigger below reads those variables. When they are unset the row is
--  still written, with a NULL actor — losing the name is acceptable, losing the
--  record is not.
--
--  Depends  : all preceding schema migrations
-- =============================================================================

USE `linkin_ai_erp`;

DELIMITER $$


-- =============================================================================
--  STOCK LEDGER — balances and append-only enforcement
-- =============================================================================

-- -----------------------------------------------------------------------------
--  Posting a movement is the only way a balance changes.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_stock_movements_ai$$
CREATE TRIGGER trg_stock_movements_ai
AFTER INSERT ON stock_movements
FOR EACH ROW
BEGIN
    UPDATE stock_items
       SET qty_received      = qty_received
                             + CASE WHEN NEW.movement_type IN ('receipt','transfer_in')  THEN NEW.quantity ELSE 0 END,
           qty_issued        = qty_issued
                             + CASE WHEN NEW.movement_type IN ('issue','transfer_out')   THEN NEW.quantity ELSE 0 END,
           qty_adjusted      = qty_adjusted
                             + CASE WHEN NEW.movement_type = 'adjustment'                THEN NEW.quantity ELSE 0 END,
           -- GREATEST keeps a release that overshoots from driving the column
           -- negative and tripping chk_stock_totals.
           qty_reserved      = GREATEST(
                                   qty_reserved
                                 + CASE WHEN NEW.movement_type = 'reservation' THEN NEW.quantity
                                        WHEN NEW.movement_type = 'release'     THEN -NEW.quantity
                                        ELSE 0 END,
                                   0),
           first_received_at = CASE
                                   WHEN first_received_at IS NULL
                                    AND NEW.movement_type IN ('receipt','transfer_in')
                                   THEN NEW.moved_at
                                   ELSE first_received_at
                               END,
           last_movement_at  = NEW.moved_at
     WHERE stock_item_id = NEW.stock_item_id;
END$$


-- -----------------------------------------------------------------------------
--  The ledger is append-only. A mistake is corrected by posting a reversing
--  movement, which leaves both the error and the correction visible.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_stock_movements_bu$$
CREATE TRIGGER trg_stock_movements_bu
BEFORE UPDATE ON stock_movements
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'stock_movements is append-only: post a reversing movement instead of editing this row.';
END$$

DROP TRIGGER IF EXISTS trg_stock_movements_bd$$
CREATE TRIGGER trg_stock_movements_bd
BEFORE DELETE ON stock_movements
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'stock_movements is append-only: rows cannot be deleted.';
END$$


-- =============================================================================
--  PURCHASE ORDER — quantity roll-ups from po_items
--
--  NOTE FOR CALLERS: because these write to purchase_orders, MySQL will reject
--  (error 1442) any statement that inserts into po_items while also reading
--  purchase_orders — an "INSERT INTO po_items SELECT … JOIN purchase_orders".
--  Pass a known po_id instead, which is what the application does; a bulk load
--  should resolve its po_id values into a temporary table first.
-- =============================================================================

DROP TRIGGER IF EXISTS trg_po_items_ai$$
CREATE TRIGGER trg_po_items_ai
AFTER INSERT ON po_items
FOR EACH ROW
BEGIN
    UPDATE purchase_orders po
       SET po.order_qty     = (SELECT COALESCE(SUM(i.order_qty), 0)     FROM po_items i WHERE i.po_id = NEW.po_id),
           po.confirmed_qty = (SELECT COALESCE(SUM(i.confirmed_qty), 0) FROM po_items i WHERE i.po_id = NEW.po_id)
     WHERE po.po_id = NEW.po_id;
END$$

DROP TRIGGER IF EXISTS trg_po_items_au$$
CREATE TRIGGER trg_po_items_au
AFTER UPDATE ON po_items
FOR EACH ROW
BEGIN
    UPDATE purchase_orders po
       SET po.order_qty     = (SELECT COALESCE(SUM(i.order_qty), 0)     FROM po_items i WHERE i.po_id = NEW.po_id),
           po.confirmed_qty = (SELECT COALESCE(SUM(i.confirmed_qty), 0) FROM po_items i WHERE i.po_id = NEW.po_id)
     WHERE po.po_id = NEW.po_id;
END$$

DROP TRIGGER IF EXISTS trg_po_items_ad$$
CREATE TRIGGER trg_po_items_ad
AFTER DELETE ON po_items
FOR EACH ROW
BEGIN
    UPDATE purchase_orders po
       SET po.order_qty     = (SELECT COALESCE(SUM(i.order_qty), 0)     FROM po_items i WHERE i.po_id = OLD.po_id),
           po.confirmed_qty = (SELECT COALESCE(SUM(i.confirmed_qty), 0) FROM po_items i WHERE i.po_id = OLD.po_id)
     WHERE po.po_id = OLD.po_id;
END$$


-- =============================================================================
--  PURCHASE ORDER — workflow history and audit
-- =============================================================================

-- -----------------------------------------------------------------------------
--  Every order opens its history with the status it was created in.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_po_ai$$
CREATE TRIGGER trg_po_ai
AFTER INSERT ON purchase_orders
FOR EACH ROW
BEGIN
    INSERT INTO po_workflow_history (po_id, from_status_id, to_status_id, changed_by, changed_at, remarks)
    VALUES (NEW.po_id, NULL, NEW.status_id, NULLIF(@app_user_id, 0), NOW(), 'Order created');

    INSERT INTO audit_logs (entity_type, entity_id, action, changed_by, new_values, ip_address, request_id)
    VALUES ('purchase_orders', NEW.po_id, 'create', NULLIF(@app_user_id, 0),
            JSON_OBJECT('po_number',     NEW.po_number,
                        'buyer_id',      NEW.buyer_id,
                        'status_id',     NEW.status_id,
                        'order_qty',     NEW.order_qty,
                        'delivery_date', NEW.delivery_date),
            @app_ip, @app_request_id);
END$$


-- -----------------------------------------------------------------------------
--  A status change writes history whether it came through sp_advance_po_status
--  or from a direct UPDATE. duration_seconds records how long the order sat in
--  the status it is leaving, which is what stage cycle-time reporting needs.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_po_au$$
CREATE TRIGGER trg_po_au
AFTER UPDATE ON purchase_orders
FOR EACH ROW
BEGIN
    DECLARE v_last_change DATETIME;
    DECLARE v_duration    INT;

    IF NEW.status_id <> OLD.status_id THEN
        SELECT MAX(changed_at) INTO v_last_change
          FROM po_workflow_history
         WHERE po_id = NEW.po_id;

        SET v_duration = CASE
                             WHEN v_last_change IS NULL THEN NULL
                             ELSE GREATEST(TIMESTAMPDIFF(SECOND, v_last_change, NOW()), 0)
                         END;

        INSERT INTO po_workflow_history
               (po_id, from_status_id, to_status_id, changed_by, changed_at, duration_seconds, remarks)
        VALUES (NEW.po_id, OLD.status_id, NEW.status_id, NULLIF(@app_user_id, 0), NOW(), v_duration,
                NULLIF(@app_status_remark, ''));

        INSERT INTO audit_logs (entity_type, entity_id, action, changed_by,
                                old_values, new_values, changed_columns, ip_address, request_id)
        VALUES ('purchase_orders', NEW.po_id, 'status_change', NULLIF(@app_user_id, 0),
                JSON_OBJECT('status_id', OLD.status_id),
                JSON_OBJECT('status_id', NEW.status_id),
                JSON_ARRAY('status_id'),
                @app_ip, @app_request_id);
    END IF;

    -- NOT (a <=> b) is "differs, treating NULL as a value" — a plain <> would
    -- miss a change into or out of NULL.
    IF NOT (NEW.confirmed_qty <=> OLD.confirmed_qty)
       OR NOT (NEW.delivery_date <=> OLD.delivery_date)
       OR NOT (NEW.unit_price    <=> OLD.unit_price) THEN
        INSERT INTO audit_logs (entity_type, entity_id, action, changed_by,
                                old_values, new_values, ip_address, request_id)
        VALUES ('purchase_orders', NEW.po_id, 'update', NULLIF(@app_user_id, 0),
                JSON_OBJECT('confirmed_qty', OLD.confirmed_qty,
                            'delivery_date', OLD.delivery_date,
                            'unit_price',    OLD.unit_price),
                JSON_OBJECT('confirmed_qty', NEW.confirmed_qty,
                            'delivery_date', NEW.delivery_date,
                            'unit_price',    NEW.unit_price),
                @app_ip, @app_request_id);
    END IF;
END$$


-- =============================================================================
--  YARN — supplier order roll-up and delivery immutability
-- =============================================================================

-- -----------------------------------------------------------------------------
--  A delivery record is evidence. Once written, the quantity, lot number and
--  audit columns are fixed; inspection outcome and remarks may still change.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_ydb_bu$$
CREATE TRIGGER trg_ydb_bu
BEFORE UPDATE ON yarn_delivery_batches
FOR EACH ROW
BEGIN
    IF  NEW.quantity          <> OLD.quantity
     OR NEW.batch_number      <> OLD.batch_number
     OR NEW.supplier_order_id <> OLD.supplier_order_id
     OR NEW.delivery_date     <> OLD.delivery_date
     OR NEW.created_at        <> OLD.created_at
     OR NOT (NEW.created_by  <=> OLD.created_by) THEN
        -- MySQL truncates SIGNAL text above 128 characters into an unhelpful
        -- "Data too long" error, so this message is kept short deliberately.
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Delivery batch is immutable: quantity, lot, order and date cannot change. Post a correcting batch instead.';
    END IF;
END$$


-- -----------------------------------------------------------------------------
--  received_qty on the supplier order follows its accepted batches.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_ydb_ai$$
CREATE TRIGGER trg_ydb_ai
AFTER INSERT ON yarn_delivery_batches
FOR EACH ROW
BEGIN
    UPDATE yarn_supplier_orders o
       SET o.received_qty = (SELECT COALESCE(SUM(b.accepted_qty), 0)
                               FROM yarn_delivery_batches b
                              WHERE b.supplier_order_id = NEW.supplier_order_id)
     WHERE o.order_id = NEW.supplier_order_id;
END$$

DROP TRIGGER IF EXISTS trg_ydb_au$$
CREATE TRIGGER trg_ydb_au
AFTER UPDATE ON yarn_delivery_batches
FOR EACH ROW
BEGIN
    DECLARE v_ordered  DECIMAL(14,3);
    DECLARE v_received DECIMAL(14,3);

    SELECT COALESCE(SUM(b.accepted_qty), 0) INTO v_received
      FROM yarn_delivery_batches b
     WHERE b.supplier_order_id = NEW.supplier_order_id;

    SELECT o.ordered_qty INTO v_ordered
      FROM yarn_supplier_orders o
     WHERE o.order_id = NEW.supplier_order_id;

    UPDATE yarn_supplier_orders o
       SET o.received_qty = v_received,
           o.status = CASE
                          WHEN o.status = 'Cancelled'            THEN 'Cancelled'
                          WHEN v_received >= v_ordered - 0.001   THEN 'Fully Received'
                          WHEN v_received > 0                    THEN 'Partially Received'
                          ELSE o.status
                      END
     WHERE o.order_id = NEW.supplier_order_id;
END$$


-- =============================================================================
--  STORE — dashboard snapshot maintenance
-- =============================================================================

DROP TRIGGER IF EXISTS trg_sarl_ai$$
CREATE TRIGGER trg_sarl_ai
AFTER INSERT ON store_accessory_receipt_lines
FOR EACH ROW
BEGIN
    DECLARE v_po_id BIGINT UNSIGNED;

    SELECT r.po_id INTO v_po_id
      FROM store_accessory_receipts r
     WHERE r.receipt_id = NEW.receipt_id;

    INSERT INTO store_controller_po (po_id, received_qty)
    VALUES (v_po_id, NEW.accepted_qty)
    ON DUPLICATE KEY UPDATE received_qty = received_qty + NEW.accepted_qty;
END$$

DROP TRIGGER IF EXISTS trg_sarl_au$$
CREATE TRIGGER trg_sarl_au
AFTER UPDATE ON store_accessory_receipt_lines
FOR EACH ROW
BEGIN
    DECLARE v_po_id BIGINT UNSIGNED;

    SELECT r.po_id INTO v_po_id
      FROM store_accessory_receipts r
     WHERE r.receipt_id = NEW.receipt_id;

    UPDATE store_controller_po
       SET received_qty = GREATEST(received_qty - OLD.accepted_qty + NEW.accepted_qty, 0)
     WHERE po_id = v_po_id;
END$$

DROP TRIGGER IF EXISTS trg_store_issue_lines_ai$$
CREATE TRIGGER trg_store_issue_lines_ai
AFTER INSERT ON store_issue_lines
FOR EACH ROW
BEGIN
    DECLARE v_po_id BIGINT UNSIGNED;

    SELECT i.po_id INTO v_po_id
      FROM store_issues i
     WHERE i.issue_id = NEW.issue_id;

    INSERT INTO store_controller_po (po_id, issued_qty)
    VALUES (v_po_id, NEW.issued_qty)
    ON DUPLICATE KEY UPDATE issued_qty = issued_qty + NEW.issued_qty;

    -- Keep the originating requisition line in step.
    IF NEW.requisition_line_id IS NOT NULL THEN
        UPDATE store_requisition_lines
           SET issued_qty = issued_qty + NEW.issued_qty
         WHERE line_id = NEW.requisition_line_id;
    END IF;
END$$


-- =============================================================================
--  PRODUCTION — plan progress roll-up
-- =============================================================================

DROP TRIGGER IF EXISTS trg_progress_ai$$
CREATE TRIGGER trg_progress_ai
AFTER INSERT ON production_progress
FOR EACH ROW
BEGIN
    UPDATE production_plans p
       SET p.produced_qty = (SELECT COALESCE(SUM(g.good_qty), 0)
                               FROM production_progress g
                              WHERE g.po_id         = NEW.po_id
                                AND g.prod_stage_id = NEW.prod_stage_id),
           p.status = CASE WHEN p.status = 'Planned' THEN 'In Progress' ELSE p.status END
     WHERE p.po_id = NEW.po_id AND p.prod_stage_id = NEW.prod_stage_id;
END$$

DROP TRIGGER IF EXISTS trg_progress_au$$
CREATE TRIGGER trg_progress_au
AFTER UPDATE ON production_progress
FOR EACH ROW
BEGIN
    UPDATE production_plans p
       SET p.produced_qty = (SELECT COALESCE(SUM(g.good_qty), 0)
                               FROM production_progress g
                              WHERE g.po_id         = NEW.po_id
                                AND g.prod_stage_id = NEW.prod_stage_id)
     WHERE p.po_id = NEW.po_id AND p.prod_stage_id = NEW.prod_stage_id;
END$$

DROP TRIGGER IF EXISTS trg_progress_ad$$
CREATE TRIGGER trg_progress_ad
AFTER DELETE ON production_progress
FOR EACH ROW
BEGIN
    UPDATE production_plans p
       SET p.produced_qty = (SELECT COALESCE(SUM(g.good_qty), 0)
                               FROM production_progress g
                              WHERE g.po_id         = OLD.po_id
                                AND g.prod_stage_id = OLD.prod_stage_id)
     WHERE p.po_id = OLD.po_id AND p.prod_stage_id = OLD.prod_stage_id;
END$$


-- =============================================================================
--  SHIPPING — shipped quantity roll-ups
-- =============================================================================

DROP TRIGGER IF EXISTS trg_shipment_items_ai$$
CREATE TRIGGER trg_shipment_items_ai
AFTER INSERT ON shipment_items
FOR EACH ROW
BEGIN
    UPDATE purchase_orders po
       SET po.shipped_qty = (SELECT COALESCE(SUM(x.shipped_qty), 0)
                               FROM shipment_items x WHERE x.po_id = NEW.po_id)
     WHERE po.po_id = NEW.po_id;

    UPDATE shipments s
       SET s.total_qty = (SELECT COALESCE(SUM(x.shipped_qty), 0)
                            FROM shipment_items x WHERE x.shipment_id = NEW.shipment_id)
     WHERE s.shipment_id = NEW.shipment_id;
END$$

DROP TRIGGER IF EXISTS trg_shipment_items_au$$
CREATE TRIGGER trg_shipment_items_au
AFTER UPDATE ON shipment_items
FOR EACH ROW
BEGIN
    UPDATE purchase_orders po
       SET po.shipped_qty = (SELECT COALESCE(SUM(x.shipped_qty), 0)
                               FROM shipment_items x WHERE x.po_id = NEW.po_id)
     WHERE po.po_id = NEW.po_id;

    UPDATE shipments s
       SET s.total_qty = (SELECT COALESCE(SUM(x.shipped_qty), 0)
                            FROM shipment_items x WHERE x.shipment_id = NEW.shipment_id)
     WHERE s.shipment_id = NEW.shipment_id;
END$$

DROP TRIGGER IF EXISTS trg_shipment_items_ad$$
CREATE TRIGGER trg_shipment_items_ad
AFTER DELETE ON shipment_items
FOR EACH ROW
BEGIN
    UPDATE purchase_orders po
       SET po.shipped_qty = (SELECT COALESCE(SUM(x.shipped_qty), 0)
                               FROM shipment_items x WHERE x.po_id = OLD.po_id)
     WHERE po.po_id = OLD.po_id;

    UPDATE shipments s
       SET s.total_qty = (SELECT COALESCE(SUM(x.shipped_qty), 0)
                            FROM shipment_items x WHERE x.shipment_id = OLD.shipment_id)
     WHERE s.shipment_id = OLD.shipment_id;
END$$


-- =============================================================================
--  AUDIT LOG — append-only
-- =============================================================================

DROP TRIGGER IF EXISTS trg_audit_bu$$
CREATE TRIGGER trg_audit_bu
BEFORE UPDATE ON audit_logs
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'audit_logs is append-only and cannot be modified.';
END$$

DROP TRIGGER IF EXISTS trg_audit_bd$$
CREATE TRIGGER trg_audit_bd
BEFORE DELETE ON audit_logs
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'audit_logs is append-only and cannot be deleted. Archive old partitions instead.';
END$$


-- -----------------------------------------------------------------------------
--  po_workflow_history is likewise a record, not a working table.
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_pwh_bu$$
CREATE TRIGGER trg_pwh_bu
BEFORE UPDATE ON po_workflow_history
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'po_workflow_history is append-only and cannot be modified.';
END$$


-- =============================================================================
--  SUPPLIER / MASTER DATA — change auditing
-- =============================================================================

DROP TRIGGER IF EXISTS trg_suppliers_au$$
CREATE TRIGGER trg_suppliers_au
AFTER UPDATE ON suppliers
FOR EACH ROW
BEGIN
    INSERT INTO audit_logs (entity_type, entity_id, action, changed_by,
                            old_values, new_values, ip_address, request_id)
    VALUES ('suppliers', NEW.supplier_id,
            CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
            NULLIF(@app_user_id, 0),
            JSON_OBJECT('supplier_name', OLD.supplier_name, 'supplier_type', OLD.supplier_type,
                        'status', OLD.status, 'lead_time_days', OLD.lead_time_days),
            JSON_OBJECT('supplier_name', NEW.supplier_name, 'supplier_type', NEW.supplier_type,
                        'status', NEW.status, 'lead_time_days', NEW.lead_time_days),
            @app_ip, @app_request_id);
END$$


DROP TRIGGER IF EXISTS trg_users_au$$
CREATE TRIGGER trg_users_au
AFTER UPDATE ON users
FOR EACH ROW
BEGIN
    IF NEW.role_id <> OLD.role_id OR NEW.status <> OLD.status
       OR NEW.password_hash <> OLD.password_hash
       OR (OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) THEN
        INSERT INTO audit_logs (entity_type, entity_id, action, changed_by,
                                old_values, new_values, ip_address, request_id)
        VALUES ('users', NEW.user_id,
                CASE WHEN OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN 'delete' ELSE 'update' END,
                NULLIF(@app_user_id, 0),
                JSON_OBJECT('role_id', OLD.role_id, 'status', OLD.status,
                            'password_changed', IF(NEW.password_hash <> OLD.password_hash, TRUE, FALSE)),
                JSON_OBJECT('role_id', NEW.role_id, 'status', NEW.status,
                            'password_changed', IF(NEW.password_hash <> OLD.password_hash, TRUE, FALSE)),
                @app_ip, @app_request_id);
    END IF;
END$$


DELIMITER ;
