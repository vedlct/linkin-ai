-- =============================================================================
--  Linkin AI ERP  ·  Migration 055  ·  Accepting Accessories Without Moving Them
-- -----------------------------------------------------------------------------
--  WHAT WAS MISSING
--
--  Yarn has sp_receive_yarn_batch: one call that records the verdict on a lot,
--  posts the accepted quantity to the stock ledger, and links the resulting
--  stock lot back to the batch. Because it is one call, there is no route into
--  the data that accepts yarn without moving it.
--
--  Accessories had no equivalent. store_accessory_receipt_lines carries
--  accepted_qty, two triggers watch that column and keep the store dashboard's
--  per-order snapshot in step — so an UPDATE of accepted_qty alone makes the
--  dashboard report goods on the shelf that the ledger has never seen. The
--  balance and the dashboard then disagree, and the dashboard is the one people
--  read.
--
--  THE FIX
--
--  sp_inspect_store_line, the same shape as the yarn one:
--
--    - locks the line, so two inspectors cannot both settle it
--    - refuses accepted + rejected beyond what the challan says arrived
--    - moves only the DIFFERENCE from what was already accepted. Re-inspecting
--      a line that took 300 into stock and now accepts 500 posts 200, not 500;
--      accepting less than before posts a negative adjustment. The ledger
--      records what physically happened, not what the latest verdict says
--    - keeps each verdict as its own numbered attempt, because a supplier's
--      record is the history of what they were told
--    - writes the resulting stock lot onto the line, which is how an issue two
--      months later is traced back to the challan it came in on
--
--  It calls sp_post_stock_movement the same way sp_receive_yarn_batch does.
--
--  Depends  : 004, 007, 012, 013
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

DELIMITER $$

DROP PROCEDURE IF EXISTS sp_inspect_store_line$$

CREATE PROCEDURE sp_inspect_store_line(
    IN  p_line_id      BIGINT UNSIGNED,
    IN  p_accepted_qty DECIMAL(14,3),
    IN  p_rejected_qty DECIMAL(14,3),
    IN  p_reason       VARCHAR(255),
    IN  p_user_id      BIGINT UNSIGNED,
    IN  p_remarks      VARCHAR(500),
    OUT p_inspection_id BIGINT UNSIGNED
)
    MODIFIES SQL DATA
BEGIN
    DECLARE v_receipt_id   BIGINT UNSIGNED;
    DECLARE v_material_id  BIGINT UNSIGNED;
    DECLARE v_received     DECIMAL(14,3);
    DECLARE v_accepted_now DECIMAL(14,3);
    DECLARE v_delta        DECIMAL(14,3);
    DECLARE v_po_id        BIGINT UNSIGNED;
    DECLARE v_supplier_id  BIGINT UNSIGNED;
    DECLARE v_location_id  SMALLINT UNSIGNED;
    DECLARE v_lot_no       VARCHAR(60);
    DECLARE v_movement_id  BIGINT UNSIGNED;
    DECLARE v_stock_item   BIGINT UNSIGNED;
    DECLARE v_attempt      SMALLINT UNSIGNED;
    DECLARE v_verdict      VARCHAR(20);

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    SELECT l.receipt_id, l.material_id, l.received_qty, l.accepted_qty, l.stock_item_id
      INTO v_receipt_id, v_material_id, v_received, v_accepted_now, v_stock_item
      FROM store_accessory_receipt_lines l
     WHERE l.line_id = p_line_id
     FOR UPDATE;

    IF v_receipt_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Receipt line not found.';
    END IF;

    SELECT r.po_id, r.supplier_id, r.location_id,
           COALESCE(NULLIF(TRIM(r.batch_number), ''), r.receipt_no)
      INTO v_po_id, v_supplier_id, v_location_id, v_lot_no
      FROM store_accessory_receipts r
     WHERE r.receipt_id = v_receipt_id;

    IF p_accepted_qty < 0 OR p_rejected_qty < 0 THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A quantity cannot be negative.';
    END IF;

    IF p_accepted_qty + p_rejected_qty > v_received + 0.001 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Accepted plus rejected quantity exceeds the quantity delivered.';
    END IF;

    IF p_accepted_qty + p_rejected_qty <= 0 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'An inspection has to decide something.';
    END IF;

    IF p_rejected_qty > 0 AND (p_reason IS NULL OR TRIM(p_reason) = '') THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'A rejection needs its reason.';
    END IF;

    --  Only the difference reaches the ledger: what physically moved, not what
    --  the latest verdict says in total.
    SET v_delta = p_accepted_qty - v_accepted_now;

    IF v_delta > 0 THEN
        CALL sp_post_stock_movement(
            v_material_id, v_location_id, v_lot_no, 'receipt', v_delta,
            v_po_id, v_supplier_id, 'store_accessory_receipts', v_receipt_id,
            p_user_id, p_remarks, v_movement_id);

        SELECT stock_item_id INTO v_stock_item
          FROM stock_movements WHERE movement_id = v_movement_id;

    ELSEIF v_delta < 0 THEN
        --  A re-inspection that accepts less than before. The goods were taken
        --  in and are being taken back out again; an adjustment says so without
        --  pretending the first receipt never happened.
        CALL sp_post_stock_movement(
            v_material_id, v_location_id, v_lot_no, 'adjustment', v_delta,
            v_po_id, v_supplier_id, 'store_accessory_receipts', v_receipt_id,
            p_user_id, COALESCE(p_remarks, 'Re-inspection reduced the accepted quantity'),
            v_movement_id);
    END IF;

    SELECT COALESCE(MAX(attempt_no), 0) + 1 INTO v_attempt
      FROM store_inspections WHERE line_id = p_line_id;

    SET v_verdict = CASE
        WHEN p_rejected_qty = 0 THEN 'Approved'
        WHEN p_accepted_qty = 0 THEN 'Rejected'
        ELSE 'Partially Approved'
    END;

    INSERT INTO store_inspections
           (receipt_id, line_id, attempt_no, inspection_status,
            accepted_qty, rejected_qty, rejection_reason,
            inspected_by, inspected_at, remarks)
    VALUES (v_receipt_id, p_line_id, v_attempt, v_verdict,
            p_accepted_qty, p_rejected_qty, NULLIF(TRIM(COALESCE(p_reason, '')), ''),
            p_user_id, NOW(), p_remarks);

    SET p_inspection_id = LAST_INSERT_ID();

    --  Written once rather than incremented: trg_sarl_au moves the store
    --  dashboard's per-order figure by the difference between old and new.
    UPDATE store_accessory_receipt_lines
       SET accepted_qty  = p_accepted_qty,
           rejected_qty  = p_rejected_qty,
           stock_item_id = COALESCE(v_stock_item, stock_item_id)
     WHERE line_id = p_line_id;

    COMMIT;
END$$

DELIMITER ;
