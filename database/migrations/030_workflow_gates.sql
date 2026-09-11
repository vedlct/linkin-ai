-- =============================================================================
--  Linkin AI ERP  ·  Migration 030  ·  Workflow Gates
-- -----------------------------------------------------------------------------
--  Two rules the system stated but did not enforce.
--
--  1. A bulk order may not be confirmed until a sample round has been approved.
--     The setting sample.require_approval_before_bulk was already set to true
--     and nothing read it, so an order could be confirmed with no approved
--     sample at all — exactly the case the sample stage exists to prevent.
--
--  2. A shipment may not leave while a final quality inspection stands failed.
--     Migration 028 introduced quality.block_shipment_on_failed_qc on the same
--     footing; it is given effect here.
--
--  Both are settings-driven rather than hard-coded, so a business that wants to
--  work differently changes a value instead of asking for a release.
--
--  Depends  : 016–029
-- =============================================================================

USE `linkin_ai_erp`;

DELIMITER $$


-- =============================================================================
--  sp_confirm_bulk_order
--  The sanctioned way to bring a bulk order into effect. Checks that the style
--  has an approved sample round for this buyer, records which round released it,
--  and moves the order on through the workflow engine.
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_confirm_bulk_order$$
CREATE PROCEDURE sp_confirm_bulk_order(
    IN p_po_id   BIGINT UNSIGNED,
    IN p_user_id BIGINT UNSIGNED,
    IN p_remarks VARCHAR(500)
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_company_id  TINYINT UNSIGNED;
    DECLARE v_buyer_id    BIGINT UNSIGNED;
    DECLARE v_style_id    BIGINT UNSIGNED;
    DECLARE v_order_type  VARCHAR(10);
    DECLARE v_status_code VARCHAR(40);
    DECLARE v_require     VARCHAR(10);
    DECLARE v_round_id    BIGINT UNSIGNED;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    SELECT po.company_id, po.buyer_id, po.style_id, po.order_type, ps.status_code
      INTO v_company_id, v_buyer_id, v_style_id, v_order_type, v_status_code
      FROM purchase_orders po
      JOIN po_statuses ps ON ps.status_id = po.status_id
     WHERE po.po_id = p_po_id AND po.deleted_at IS NULL
     FOR UPDATE;

    IF v_company_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Purchase order not found or archived.';
    END IF;

    IF v_order_type <> 'BULK' THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Only a bulk order is confirmed this way.';
    END IF;

    IF v_status_code NOT IN ('DRAFT','CREATED') THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'This order has already been confirmed and moved on.';
    END IF;

    SELECT setting_value INTO v_require
      FROM app_settings WHERE setting_key = 'sample.require_approval_before_bulk';

    IF COALESCE(v_require, 'true') = 'true' THEN
        IF v_style_id IS NULL THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'The order has no style, so its sample approval cannot be checked.';
        END IF;

        -- The most recent approved round for this buyer and style.
        SELECT sr.sample_round_id INTO v_round_id
          FROM sample_rounds sr
          JOIN sample_approvals sa ON sa.sample_round_id = sr.sample_round_id
         WHERE sr.company_id = v_company_id
           AND sr.buyer_id   = v_buyer_id
           AND sr.style_id   = v_style_id
           AND sa.decision   = 'Approved'
         ORDER BY sr.round_number DESC
         LIMIT 1;

        IF v_round_id IS NULL THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'No approved sample for this style and buyer. Get the sample approved first.';
        END IF;

        UPDATE sample_rounds SET is_final = 1 WHERE sample_round_id = v_round_id;
    END IF;

    UPDATE purchase_orders
       SET approved_sample_round_id = COALESCE(v_round_id, approved_sample_round_id),
           updated_by               = p_user_id
     WHERE po_id = p_po_id;

    COMMIT;

    -- Outside the transaction above, so the workflow engine applies its own
    -- transition rules and writes its own history row.
    IF v_status_code = 'DRAFT' THEN
        CALL sp_advance_po_status(p_po_id, 'CREATED', p_user_id, p_remarks);
    END IF;
END$$


-- =============================================================================
--  sp_release_shipment
--  A shipment does not leave while a final inspection stands failed. Where the
--  business chooses to ship anyway, that is a concession recorded against the
--  inspection — not a rule quietly skipped.
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_release_shipment$$
CREATE PROCEDURE sp_release_shipment(
    IN p_shipment_id BIGINT UNSIGNED,
    IN p_user_id     BIGINT UNSIGNED
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_company_id TINYINT UNSIGNED;
    DECLARE v_status     VARCHAR(20);
    DECLARE v_block      VARCHAR(10);
    DECLARE v_failed     INT DEFAULT 0;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    SELECT company_id, status INTO v_company_id, v_status
      FROM shipments WHERE shipment_id = p_shipment_id FOR UPDATE;

    IF v_company_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Shipment not found.';
    END IF;

    IF v_status NOT IN ('Planned','Ready') THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Only a planned or ready shipment can be released.';
    END IF;

    SELECT setting_value INTO v_block
      FROM app_settings WHERE setting_key = 'quality.block_shipment_on_failed_qc';

    IF COALESCE(v_block, 'true') = 'true' THEN
        -- A failure counts only while it stands: a later re-inspection that
        -- passed, or a recorded concession, clears it.
        SELECT COUNT(*) INTO v_failed
          FROM qc_inspections q
          JOIN shipment_items si ON si.po_id = q.po_id
         WHERE si.shipment_id = p_shipment_id
           AND q.verdict = 'Failed'
           AND q.approved_by IS NULL
           AND NOT EXISTS (SELECT 1 FROM qc_inspections later
                            WHERE later.reinspection_of = q.inspection_id
                              AND later.verdict IN ('Passed','Passed With Rework'));

        IF v_failed > 0 THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'An order on this shipment has a failed inspection outstanding.';
        END IF;
    END IF;

    UPDATE shipments
       SET status           = 'Shipped',
           actual_ship_date = COALESCE(actual_ship_date, CURDATE())
     WHERE shipment_id = p_shipment_id;

    COMMIT;
END$$


-- =============================================================================
--  sp_record_qc_inspection
--  Records an inspection and derives its verdict from the counts, so a lot
--  cannot be passed by hand when the numbers say otherwise. The acceptable
--  quality limit comes from the checkpoint, falling back to the defaults.
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_record_qc_inspection$$
CREATE PROCEDURE sp_record_qc_inspection(
    IN  p_inspection_id BIGINT UNSIGNED,
    IN  p_user_id       BIGINT UNSIGNED,
    OUT p_verdict       VARCHAR(20)
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_checkpoint    SMALLINT UNSIGNED;
    DECLARE v_inspected     DECIMAL(14,2);
    DECLARE v_critical      INT UNSIGNED;
    DECLARE v_major         INT UNSIGNED;
    DECLARE v_minor         INT UNSIGNED;
    DECLARE v_rework        DECIMAL(14,2);
    DECLARE v_aql_major     DECIMAL(5,2);
    DECLARE v_aql_minor     DECIMAL(5,2);
    DECLARE v_major_pct     DECIMAL(8,3);
    DECLARE v_minor_pct     DECIMAL(8,3);
    DECLARE v_aql_result    VARCHAR(20);

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    SELECT checkpoint_id, inspected_qty, critical_count, major_count, minor_count, rework_qty
      INTO v_checkpoint, v_inspected, v_critical, v_major, v_minor, v_rework
      FROM qc_inspections WHERE inspection_id = p_inspection_id FOR UPDATE;

    IF v_inspected IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Inspection not found.';
    END IF;

    SELECT aql_major_pct, aql_minor_pct INTO v_aql_major, v_aql_minor
      FROM qc_checkpoints WHERE checkpoint_id = v_checkpoint;

    IF v_aql_major IS NULL THEN
        SELECT CAST(setting_value AS DECIMAL(5,2)) INTO v_aql_major
          FROM app_settings WHERE setting_key = 'quality.default_aql_major_pct';
    END IF;
    IF v_aql_minor IS NULL THEN
        SELECT CAST(setting_value AS DECIMAL(5,2)) INTO v_aql_minor
          FROM app_settings WHERE setting_key = 'quality.default_aql_minor_pct';
    END IF;

    SET v_major_pct = ROUND(v_major / v_inspected * 100, 3);
    SET v_minor_pct = ROUND(v_minor / v_inspected * 100, 3);

    -- One critical defect fails the lot regardless of the limits.
    IF v_critical > 0 THEN
        SET p_verdict    = 'Failed';
        SET v_aql_result = 'Exceeds AQL';
    ELSEIF v_major_pct > COALESCE(v_aql_major, 2.5)
        OR v_minor_pct > COALESCE(v_aql_minor, 4.0) THEN
        SET p_verdict    = 'Failed';
        SET v_aql_result = 'Exceeds AQL';
    ELSEIF v_rework > 0 THEN
        SET p_verdict    = 'Passed With Rework';
        SET v_aql_result = 'Within AQL';
    ELSE
        SET p_verdict    = 'Passed';
        SET v_aql_result = 'Within AQL';
    END IF;

    UPDATE qc_inspections
       SET verdict          = p_verdict,
           aql_result       = v_aql_result,
           inspected_by     = COALESCE(inspected_by, p_user_id),
           rejection_reason = CASE
                                  WHEN p_verdict = 'Failed' AND rejection_reason IS NULL
                                  THEN CONCAT('Critical ', v_critical, ', major ', v_major_pct,
                                              '%, minor ', v_minor_pct, '% against AQL ',
                                              COALESCE(v_aql_major, 2.5), '/', COALESCE(v_aql_minor, 4.0), '%')
                                  ELSE rejection_reason
                              END
     WHERE inspection_id = p_inspection_id;

    COMMIT;
END$$


DELIMITER ;
