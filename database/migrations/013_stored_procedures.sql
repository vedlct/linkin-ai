-- =============================================================================
--  Linkin AI ERP  ·  Migration 013  ·  Stored Procedures & Functions
-- -----------------------------------------------------------------------------
--  These routines exist because three operations must not be left to whichever
--  client happens to perform them:
--
--    · generating a document number  — two users saving at once must not collide
--    · advancing a purchase order    — an illegal status jump must be refused
--    · moving stock                  — a balance must never go negative
--
--  Each runs inside a transaction and takes the row locks it needs, so the rule
--  holds no matter how many API instances are running.
--
--  Depends  : all preceding migrations
-- =============================================================================

USE `linkin_ai_erp`;

DELIMITER $$


-- =============================================================================
--  sp_next_document_no
--  Returns the next number in a series, e.g. 'PO-2026-00042'.
--
--  Deliberately a PROCEDURE, not a FUNCTION. A stored function that writes data
--  is unsafe for statement-based replication, and MySQL refuses to create one
--  while binary logging is on unless the server is loosened with
--  log_bin_trust_function_creators — weakening the server to suit one routine
--  is the wrong trade. A procedure with an OUT parameter is replication-safe by
--  construction.
--
--      CALL sp_next_document_no('PO', @po_number);
--      SELECT @po_number;   -- PO-2026-00042
--
--  The UPDATE takes an exclusive row lock, so concurrent callers queue rather
--  than read the same last_number. The series restarts when the year rolls over
--  if the sequence is configured with include_year.
-- =============================================================================
DROP FUNCTION IF EXISTS fn_next_document_no$$
DROP PROCEDURE IF EXISTS sp_next_document_no$$
CREATE PROCEDURE sp_next_document_no(
    IN  p_key    VARCHAR(40),
    OUT p_number VARCHAR(60)
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_prefix       VARCHAR(12);
    DECLARE v_include_year BOOLEAN;
    DECLARE v_padding      TINYINT UNSIGNED;
    DECLARE v_current_year SMALLINT UNSIGNED;
    DECLARE v_next         BIGINT UNSIGNED;
    DECLARE v_this_year    SMALLINT UNSIGNED DEFAULT YEAR(CURDATE());

    -- Locks the sequence row for the remainder of the transaction.
    UPDATE document_sequences
       SET last_number  = IF(include_year = 1 AND COALESCE(current_year, 0) <> v_this_year, 1, last_number + 1),
           current_year = IF(include_year = 1, v_this_year, current_year)
     WHERE sequence_key = p_key;

    IF ROW_COUNT() = 0 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Unknown document sequence key.';
    END IF;

    SELECT prefix, include_year, padding, current_year, last_number
      INTO v_prefix, v_include_year, v_padding, v_current_year, v_next
      FROM document_sequences
     WHERE sequence_key = p_key;

    SET p_number = CONCAT(v_prefix,
                          IF(v_include_year = 1, CONCAT(v_current_year, '-'), ''),
                          LPAD(v_next, v_padding, '0'));
END$$


-- =============================================================================
--  sp_advance_po_status
--  The only sanctioned way to move an order forward.
--
--  Refuses the move when the transition is not in po_status_transitions, when
--  the caller's role is not the one the transition requires, when the order is
--  already in a terminal status, or when a required remark is missing. The
--  workflow history row is written by trg_po_au, so it is recorded even if a
--  future caller bypasses this procedure.
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_advance_po_status$$
CREATE PROCEDURE sp_advance_po_status(
    IN  p_po_id       BIGINT UNSIGNED,
    IN  p_to_status   VARCHAR(40),
    IN  p_user_id     BIGINT UNSIGNED,
    IN  p_remarks     VARCHAR(500)
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_from_status_id   TINYINT UNSIGNED;
    DECLARE v_to_status_id     TINYINT UNSIGNED;
    DECLARE v_is_terminal      BOOLEAN;
    DECLARE v_required_role    TINYINT UNSIGNED;
    DECLARE v_requires_remark  BOOLEAN;
    DECLARE v_user_role        TINYINT UNSIGNED;
    DECLARE v_transition_count INT DEFAULT 0;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    -- Lock the order so two departments cannot advance it simultaneously.
    SELECT po.status_id, ps.is_terminal
      INTO v_from_status_id, v_is_terminal
      FROM purchase_orders po
      JOIN po_statuses ps ON ps.status_id = po.status_id
     WHERE po.po_id = p_po_id AND po.deleted_at IS NULL
     FOR UPDATE;

    IF v_from_status_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Purchase order not found or archived.';
    END IF;

    IF v_is_terminal = 1 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'This order is closed and cannot be advanced.';
    END IF;

    SELECT status_id INTO v_to_status_id
      FROM po_statuses WHERE status_code = p_to_status;

    IF v_to_status_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Unknown target status.';
    END IF;

    SELECT COUNT(*), MAX(required_role_id), MAX(requires_remark)
      INTO v_transition_count, v_required_role, v_requires_remark
      FROM po_status_transitions
     WHERE from_status_id = v_from_status_id
       AND to_status_id   = v_to_status_id;

    IF v_transition_count = 0 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'That status change is not allowed from the order''s current status.';
    END IF;

    IF v_required_role IS NOT NULL THEN
        SELECT role_id INTO v_user_role FROM users WHERE user_id = p_user_id;
        -- role_id 1 is super_admin, which may perform any transition.
        IF v_user_role IS NULL OR (v_user_role <> v_required_role AND v_user_role <> 1) THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Your role is not permitted to make this status change.';
        END IF;
    END IF;

    IF v_requires_remark = 1 AND (p_remarks IS NULL OR TRIM(p_remarks) = '') THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'This status change requires a reason.';
    END IF;

    -- Hand the actor and reason to the trigger that writes the history row.
    SET @app_user_id      = p_user_id;
    SET @app_status_remark = p_remarks;

    UPDATE purchase_orders
       SET status_id  = v_to_status_id,
           updated_by = p_user_id
     WHERE po_id = p_po_id;

    SET @app_status_remark = NULL;

    COMMIT;
END$$


-- =============================================================================
--  sp_post_stock_movement
--  Posts one ledger entry, creating the stock lot on first receipt.
--
--  An issue is refused when it would drive the lot negative — the check and the
--  write happen under the same row lock, so two concurrent issues cannot both
--  pass a check that only one of them can satisfy.
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_post_stock_movement$$
CREATE PROCEDURE sp_post_stock_movement(
    IN  p_material_id   BIGINT UNSIGNED,
    IN  p_location_id   SMALLINT UNSIGNED,
    IN  p_lot_no        VARCHAR(60),
    IN  p_movement_type VARCHAR(20),
    IN  p_quantity      DECIMAL(16,3),
    IN  p_po_id         BIGINT UNSIGNED,
    IN  p_supplier_id   BIGINT UNSIGNED,
    IN  p_source_table  VARCHAR(60),
    IN  p_source_id     BIGINT UNSIGNED,
    IN  p_user_id       BIGINT UNSIGNED,
    IN  p_remarks       VARCHAR(500),
    OUT p_movement_id   BIGINT UNSIGNED
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_stock_item_id BIGINT UNSIGNED;
    DECLARE v_available     DECIMAL(16,3);
    DECLARE v_uom_id        SMALLINT UNSIGNED;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    SELECT stock_item_id, qty_available
      INTO v_stock_item_id, v_available
      FROM stock_items
     WHERE material_id = p_material_id
       AND location_id = p_location_id
       AND lot_no      = p_lot_no
     FOR UPDATE;

    IF v_stock_item_id IS NULL THEN
        IF p_movement_type NOT IN ('receipt','transfer_in','adjustment') THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Cannot issue from a lot that has never been received.';
        END IF;

        SELECT uom_id INTO v_uom_id FROM materials WHERE material_id = p_material_id;

        INSERT INTO stock_items (material_id, location_id, lot_no, supplier_id, po_id, uom_id)
        VALUES (p_material_id, p_location_id, p_lot_no, p_supplier_id, p_po_id, v_uom_id);

        SET v_stock_item_id = LAST_INSERT_ID();
        SET v_available     = 0;
    END IF;

    IF p_movement_type IN ('issue','transfer_out') AND p_quantity > v_available THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Not enough available stock in this lot to issue that quantity.';
    END IF;

    IF p_movement_type = 'reservation' AND p_quantity > v_available THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Not enough available stock in this lot to reserve that quantity.';
    END IF;

    INSERT INTO stock_movements
           (stock_item_id, movement_type, quantity, po_id,
            source_table, source_id, moved_by, moved_at, remarks)
    VALUES (v_stock_item_id, p_movement_type, p_quantity, p_po_id,
            p_source_table, p_source_id, p_user_id, NOW(), p_remarks);

    SET p_movement_id = LAST_INSERT_ID();

    COMMIT;
END$$


-- =============================================================================
--  sp_receive_yarn_batch
--  Books an inspected delivery lot into stock in one step: it records the
--  accepted quantity on the batch and posts the matching receipt movement, so
--  the two can never disagree.
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_receive_yarn_batch$$
CREATE PROCEDURE sp_receive_yarn_batch(
    IN  p_batch_id     BIGINT UNSIGNED,
    IN  p_accepted_qty DECIMAL(14,3),
    IN  p_rejected_qty DECIMAL(14,3),
    IN  p_location_id  SMALLINT UNSIGNED,
    IN  p_user_id      BIGINT UNSIGNED,
    IN  p_remarks      VARCHAR(500)
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_po_id       BIGINT UNSIGNED;
    DECLARE v_order_id    BIGINT UNSIGNED;
    DECLARE v_material_id BIGINT UNSIGNED;
    DECLARE v_supplier_id BIGINT UNSIGNED;
    DECLARE v_batch_no    VARCHAR(60);
    DECLARE v_quantity    DECIMAL(14,3);
    DECLARE v_movement_id BIGINT UNSIGNED;
    DECLARE v_stock_item  BIGINT UNSIGNED;
    DECLARE v_attempt     SMALLINT UNSIGNED;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    SELECT b.po_id, b.supplier_order_id, b.batch_number, b.quantity,
           o.material_id, o.supplier_id
      INTO v_po_id, v_order_id, v_batch_no, v_quantity, v_material_id, v_supplier_id
      FROM yarn_delivery_batches b
      JOIN yarn_supplier_orders o ON o.order_id = b.supplier_order_id
     WHERE b.batch_id = p_batch_id
     FOR UPDATE;

    IF v_po_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Delivery batch not found.';
    END IF;

    IF p_accepted_qty + p_rejected_qty > v_quantity + 0.001 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Accepted plus rejected quantity exceeds the quantity delivered.';
    END IF;

    IF v_material_id IS NULL THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'The supplier order has no material assigned; set it before receiving stock.';
    END IF;

    SELECT COALESCE(MAX(attempt_no), 0) + 1 INTO v_attempt
      FROM yarn_batch_inspections WHERE batch_id = p_batch_id;

    INSERT INTO yarn_batch_inspections
           (batch_id, attempt_no, verdict, accepted_qty, rejected_qty,
            rejection_reason, inspected_by, inspected_at, remarks)
    VALUES (p_batch_id, v_attempt,
            CASE WHEN p_rejected_qty = 0 THEN 'Accepted'
                 WHEN p_accepted_qty = 0 THEN 'Rejected'
                 ELSE 'Partially Accepted' END,
            p_accepted_qty, p_rejected_qty,
            CASE WHEN p_rejected_qty > 0 THEN COALESCE(NULLIF(TRIM(p_remarks), ''), 'Quantity rejected on inspection') END,
            p_user_id, NOW(), p_remarks);

    IF p_accepted_qty > 0 THEN
        CALL sp_post_stock_movement(
            v_material_id, p_location_id, v_batch_no, 'receipt', p_accepted_qty,
            v_po_id, v_supplier_id, 'yarn_delivery_batches', p_batch_id,
            p_user_id, p_remarks, v_movement_id);

        SELECT stock_item_id INTO v_stock_item
          FROM stock_movements WHERE movement_id = v_movement_id;
    END IF;

    UPDATE yarn_delivery_batches
       SET accepted_qty      = p_accepted_qty,
           rejected_qty      = p_rejected_qty,
           stock_item_id     = COALESCE(v_stock_item, stock_item_id),
           inspection_status = CASE WHEN p_rejected_qty = 0 THEN 'Accepted'
                                    WHEN p_accepted_qty = 0 THEN 'Rejected'
                                    ELSE 'Partially Accepted' END
     WHERE batch_id = p_batch_id;

    COMMIT;
END$$


-- =============================================================================
--  sp_issue_stock_to_floor
--  Issues one lot to a production floor and records the ledger movement, the
--  issue line and the requisition fulfilment together.
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_issue_stock_to_floor$$
CREATE PROCEDURE sp_issue_stock_to_floor(
    IN  p_stock_item_id BIGINT UNSIGNED,
    IN  p_po_id         BIGINT UNSIGNED,
    IN  p_quantity      DECIMAL(16,3),
    IN  p_issue_id      BIGINT UNSIGNED,
    IN  p_is_yarn       BOOLEAN,
    IN  p_user_id       BIGINT UNSIGNED,
    IN  p_remarks       VARCHAR(500)
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_material_id BIGINT UNSIGNED;
    DECLARE v_location_id SMALLINT UNSIGNED;
    DECLARE v_lot_no      VARCHAR(60);
    DECLARE v_movement_id BIGINT UNSIGNED;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    SELECT material_id, location_id, lot_no
      INTO v_material_id, v_location_id, v_lot_no
      FROM stock_items WHERE stock_item_id = p_stock_item_id;

    IF v_material_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Stock lot not found.';
    END IF;

    CALL sp_post_stock_movement(
        v_material_id, v_location_id, v_lot_no, 'issue', p_quantity,
        p_po_id, NULL,
        IF(p_is_yarn = 1, 'yarn_issues', 'store_issues'), p_issue_id,
        p_user_id, p_remarks, v_movement_id);

    IF p_is_yarn = 1 THEN
        INSERT INTO yarn_issue_lines (issue_id, stock_item_id, issued_qty, movement_id)
        VALUES (p_issue_id, p_stock_item_id, p_quantity, v_movement_id);
    ELSE
        INSERT INTO store_issue_lines (issue_id, stock_item_id, issued_qty, movement_id)
        VALUES (p_issue_id, p_stock_item_id, p_quantity, v_movement_id);
    END IF;

    COMMIT;
END$$


-- =============================================================================
--  sp_refresh_overdue_flags
--  Nightly maintenance. Recomputing is_overdue once a night lets the dashboard
--  filter on an indexed column instead of evaluating a date expression across
--  every open supplier order on each page load.
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_refresh_overdue_flags$$
CREATE PROCEDURE sp_refresh_overdue_flags()
MODIFIES SQL DATA
BEGIN
    UPDATE yarn_supplier_orders
       SET is_overdue = CASE
                            WHEN status IN ('Fully Received','Cancelled') THEN 0
                            WHEN expected_arrival IS NOT NULL
                             AND expected_arrival < CURDATE()             THEN 1
                            ELSE 0
                        END
     WHERE status NOT IN ('Fully Received','Cancelled')
        OR is_overdue = 1;
END$$


-- =============================================================================
--  sp_reconcile_stock_balances
--  Integrity check. Recomputes every balance from the ledger and reports any
--  lot whose stored figure has drifted. Under normal operation the result set
--  is empty; a non-empty result means something wrote a balance directly.
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_reconcile_stock_balances$$
CREATE PROCEDURE sp_reconcile_stock_balances()
READS SQL DATA
BEGIN
    SELECT si.stock_item_id,
           m.material_code,
           si.lot_no,
           si.qty_received                       AS stored_received,
           COALESCE(led.received, 0)             AS ledger_received,
           si.qty_issued                         AS stored_issued,
           COALESCE(led.issued, 0)               AS ledger_issued,
           si.qty_adjusted                       AS stored_adjusted,
           COALESCE(led.adjusted, 0)             AS ledger_adjusted
      FROM stock_items si
      JOIN materials m ON m.material_id = si.material_id
      LEFT JOIN (
          SELECT stock_item_id,
                 SUM(CASE WHEN movement_type IN ('receipt','transfer_in')  THEN quantity ELSE 0 END) AS received,
                 SUM(CASE WHEN movement_type IN ('issue','transfer_out')   THEN quantity ELSE 0 END) AS issued,
                 SUM(CASE WHEN movement_type = 'adjustment'                THEN quantity ELSE 0 END) AS adjusted
            FROM stock_movements
           GROUP BY stock_item_id
      ) led ON led.stock_item_id = si.stock_item_id
     WHERE ABS(si.qty_received - COALESCE(led.received, 0)) > 0.001
        OR ABS(si.qty_issued   - COALESCE(led.issued,   0)) > 0.001
        OR ABS(si.qty_adjusted - COALESCE(led.adjusted, 0)) > 0.001;
END$$


DELIMITER ;
