-- =============================================================================
--  Linkin AI ERP  ·  Migration 054  ·  An Issue That Forgot What It Was For
-- -----------------------------------------------------------------------------
--  WHAT WAS WRONG
--
--  A floor asks the store for accessories (store_requisitions, with lines), the
--  store hands them over, and the requisition line is supposed to fill up:
--
--      store_requisition_lines.issued_qty   what has gone out against this line
--      store_requisition_lines.pending_qty  generated: requested - issued
--
--  Migration 012 keeps issued_qty with trg_store_issue_lines_ai, and that
--  trigger does the right thing — but only when the issue line says which
--  requisition line it answers:
--
--      IF NEW.requisition_line_id IS NOT NULL THEN
--          UPDATE store_requisition_lines
--             SET issued_qty = issued_qty + NEW.issued_qty
--           WHERE line_id = NEW.requisition_line_id;
--      END IF;
--
--  The only thing that writes an issue line is sp_issue_stock_to_floor
--  (migration 013), and its INSERT names four columns:
--
--      INSERT INTO store_issue_lines (issue_id, stock_item_id, issued_qty, movement_id)
--
--  requisition_line_id is not among them, so it is always NULL, so the trigger
--  always skips, so a requisition never advances. A floor that asked for 5,000
--  buttons and received all 5,000 still reads as 5,000 pending — and the store,
--  reading the same figure, issues them again.
--
--  The stock ledger was never wrong: the movement is posted either way, and the
--  balance is correct. What was wrong is the requisition, which is the document
--  the floor and the store are both looking at.
--
--  THE FIX
--
--  One more parameter on sp_issue_stock_to_floor, carried into the insert. It
--  is the last parameter and may be NULL, which is what yarn passes: a yarn
--  issue is raised against an order rather than against a requisition, and
--  yarn_issue_lines has no requisition column at all.
--
--  Nothing else about the procedure changes. It is reproduced in full because
--  MySQL has no ALTER PROCEDURE for a signature.
--
--  Depends  : 007, 012, 013
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

DELIMITER $$

DROP PROCEDURE IF EXISTS sp_issue_stock_to_floor$$

CREATE PROCEDURE sp_issue_stock_to_floor(
    IN  p_stock_item_id      BIGINT UNSIGNED,
    IN  p_po_id              BIGINT UNSIGNED,
    IN  p_quantity           DECIMAL(16,3),
    IN  p_issue_id           BIGINT UNSIGNED,
    IN  p_is_yarn            BOOLEAN,
    IN  p_user_id            BIGINT UNSIGNED,
    IN  p_remarks            VARCHAR(500),
    -- Which requisition line this answers. NULL for yarn, and for a store
    -- issue raised without a requisition behind it.
    IN  p_requisition_line_id BIGINT UNSIGNED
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
        INSERT INTO store_issue_lines
               (issue_id, stock_item_id, requisition_line_id, issued_qty, movement_id)
        VALUES (p_issue_id, p_stock_item_id, p_requisition_line_id, p_quantity, v_movement_id);
    END IF;

    COMMIT;
END$$

DELIMITER ;
