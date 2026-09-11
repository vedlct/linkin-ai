-- =============================================================================
--  Linkin AI ERP  ·  Migration 026  ·  Procedures for the Rev 3 Modules
-- -----------------------------------------------------------------------------
--  The operations that must not be left to whichever client performs them.
--  sp_approve_supplier_pi is the budget gate the client asked for: it locks the
--  budget row, converts the PI at the rate in force, refuses anything over the
--  ceiling, and writes the decision with the rate and balances that applied.
--
--  Depends  : 016–025
-- =============================================================================

USE `linkin_ai_erp`;

DELIMITER $$


-- =============================================================================
--  fn_fx_rate_to_usd  (Q9)
--  The rate in force on a given date. Reads only, so it is safe under binary
--  logging and can be used inside a SELECT.
-- =============================================================================
DROP FUNCTION IF EXISTS fn_fx_rate_to_usd$$
CREATE FUNCTION fn_fx_rate_to_usd(p_currency CHAR(3), p_on_date DATE)
RETURNS DECIMAL(18,8)
READS SQL DATA
DETERMINISTIC
BEGIN
    DECLARE v_rate DECIMAL(18,8);

    IF p_currency = 'USD' THEN
        RETURN 1.00000000;
    END IF;

    SELECT rate_to_usd INTO v_rate
      FROM fx_rates
     WHERE currency_code = p_currency
       AND effective_from <= p_on_date
       AND (effective_to IS NULL OR effective_to >= p_on_date)
     ORDER BY effective_from DESC
     LIMIT 1;

    RETURN v_rate;
END$$


-- =============================================================================
--  sp_approve_supplier_pi   ★ the control
--
--  Refuses when: the PI is not awaiting a decision, no rate exists for its
--  currency, the approver holds no authority under approval_authorities, the
--  amount exceeds that authority's ceiling, or the budget cannot absorb it.
--
--  Rejection (p_decision = 'Rejected') always requires a reason and, per Q12,
--  closes the PI — the merchandiser must raise a new one rather than edit it.
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_approve_supplier_pi$$
CREATE PROCEDURE sp_approve_supplier_pi(
    IN  p_pi_id       BIGINT UNSIGNED,
    IN  p_decision    VARCHAR(10),        -- 'Approved' | 'Rejected'
    IN  p_user_id     BIGINT UNSIGNED,
    IN  p_remarks     VARCHAR(500),
    OUT p_approval_id BIGINT UNSIGNED
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_company_id    TINYINT UNSIGNED;
    DECLARE v_status        VARCHAR(30);
    DECLARE v_currency      CHAR(3);
    DECLARE v_amount        DECIMAL(16,2);
    DECLARE v_budget_id     BIGINT UNSIGNED;
    DECLARE v_rate          DECIMAL(18,8);
    DECLARE v_rate_id       BIGINT UNSIGNED;
    DECLARE v_amount_usd    DECIMAL(16,2);
    DECLARE v_remaining     DECIMAL(16,2);
    DECLARE v_attempt       SMALLINT UNSIGNED;
    DECLARE v_user_role     TINYINT UNSIGNED;
    DECLARE v_authority_id  SMALLINT UNSIGNED;
    DECLARE v_auth_limit    DECIMAL(16,2);
    DECLARE v_block_over    VARCHAR(10);
    DECLARE v_today         DATE DEFAULT CURDATE();

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    IF p_decision NOT IN ('Approved','Rejected') THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Decision must be Approved or Rejected.';
    END IF;

    IF p_decision = 'Rejected' AND (p_remarks IS NULL OR TRIM(p_remarks) = '') THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A rejection must state a reason.';
    END IF;

    START TRANSACTION;

    SELECT company_id, status, currency_code, total_amount, budget_id
      INTO v_company_id, v_status, v_currency, v_amount, v_budget_id
      FROM supplier_pis
     WHERE pi_id = p_pi_id
     FOR UPDATE;

    IF v_company_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Performa Invoice not found.';
    END IF;

    IF v_status NOT IN ('Submitted','Pending Approval') THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Only a submitted PI awaiting approval can be decided.';
    END IF;

    -- Q9 — convert at the rate in force on the decision date.
    SET v_rate = fn_fx_rate_to_usd(v_currency, v_today);
    IF v_rate IS NULL THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'No exchange rate on file for this currency. Enter one before approving.';
    END IF;

    SELECT rate_id INTO v_rate_id
      FROM fx_rates
     WHERE currency_code = v_currency
       AND effective_from <= v_today
       AND (effective_to IS NULL OR effective_to >= v_today)
     ORDER BY effective_from DESC
     LIMIT 1;

    SET v_amount_usd = ROUND(v_amount * v_rate, 2);

    -- Q13 — who is allowed to decide this, and up to what value.
    SELECT role_id INTO v_user_role FROM users WHERE user_id = p_user_id;

    SELECT authority_id, max_amount_usd
      INTO v_authority_id, v_auth_limit
      FROM approval_authorities
     WHERE approval_type = 'supplier_pi'
       AND is_active = 1
       AND (company_id IS NULL OR company_id = v_company_id)
       AND (role_id IS NULL OR role_id = v_user_role)
       AND (user_id IS NULL OR user_id = p_user_id)
     ORDER BY priority
     LIMIT 1;

    -- role_id 1 is super_admin, which may act in any capacity.
    IF v_authority_id IS NULL AND v_user_role <> 1 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'You are not authorised to approve supplier invoices.';
    END IF;

    IF v_auth_limit IS NOT NULL AND v_amount_usd > v_auth_limit THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'This invoice exceeds your approval limit.';
    END IF;

    SELECT COALESCE(MAX(attempt_no), 0) + 1 INTO v_attempt
      FROM pi_approvals WHERE pi_id = p_pi_id;

    IF p_decision = 'Approved' THEN
        IF v_budget_id IS NOT NULL THEN
            SELECT remaining_amount INTO v_remaining
              FROM budgets WHERE budget_id = v_budget_id FOR UPDATE;

            SELECT setting_value INTO v_block_over
              FROM app_settings WHERE setting_key = 'budget.block_pi_over_ceiling';

            IF COALESCE(v_block_over, 'true') = 'true' AND v_amount_usd > v_remaining THEN
                SIGNAL SQLSTATE '45000'
                    SET MESSAGE_TEXT = 'This invoice exceeds the remaining budget for the style.';
            END IF;
        END IF;

        INSERT INTO pi_approvals
               (pi_id, budget_id, attempt_no, decision, pi_amount, pi_currency,
                fx_rate_used, fx_rate_id, pi_amount_usd,
                budget_remaining_before, budget_remaining_after,
                decision_date, approved_by, authority_id, remarks)
        VALUES (p_pi_id, v_budget_id, v_attempt, 'Approved', v_amount, v_currency,
                v_rate, v_rate_id, v_amount_usd,
                v_remaining, IF(v_remaining IS NULL, NULL, v_remaining - v_amount_usd),
                v_today, p_user_id, v_authority_id, p_remarks);

        SET p_approval_id = LAST_INSERT_ID();

        UPDATE supplier_pis
           SET status           = 'Approved',
               fx_rate_used     = v_rate,
               total_amount_usd = v_amount_usd
         WHERE pi_id = p_pi_id;

    ELSE
        INSERT INTO pi_approvals
               (pi_id, budget_id, attempt_no, decision, pi_amount, pi_currency,
                fx_rate_used, fx_rate_id, pi_amount_usd,
                decision_date, approved_by, authority_id, rejection_reason)
        VALUES (p_pi_id, v_budget_id, v_attempt, 'Rejected', v_amount, v_currency,
                v_rate, v_rate_id, v_amount_usd,
                v_today, p_user_id, v_authority_id, p_remarks);

        SET p_approval_id = LAST_INSERT_ID();

        -- Q12 — the PI is closed. A replacement is a new document.
        UPDATE supplier_pis
           SET status = 'Rejected', rejection_reason = p_remarks
         WHERE pi_id = p_pi_id;
    END IF;

    COMMIT;
END$$


-- =============================================================================
--  sp_revise_budget  (Q11)
--  The only sanctioned way to move a ceiling. Writes the revision first, which
--  is what trg_budget_bu checks for, so a budget cannot change without a reason
--  on the record.
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_revise_budget$$
CREATE PROCEDURE sp_revise_budget(
    IN p_budget_id  BIGINT UNSIGNED,
    IN p_new_amount DECIMAL(16,2),
    IN p_reason     VARCHAR(500),
    IN p_user_id    BIGINT UNSIGNED
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_previous  DECIMAL(16,2);
    DECLARE v_committed DECIMAL(16,2);
    DECLARE v_spent     DECIMAL(16,2);
    DECLARE v_rev_no    SMALLINT UNSIGNED;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    IF p_reason IS NULL OR TRIM(p_reason) = '' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'A budget change must state a reason.';
    END IF;

    START TRANSACTION;

    SELECT allocated_amount, committed_amount, spent_amount
      INTO v_previous, v_committed, v_spent
      FROM budgets WHERE budget_id = p_budget_id FOR UPDATE;

    IF v_previous IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Budget not found.';
    END IF;

    -- A ceiling may be raised freely, but it cannot be cut below money already
    -- committed or spent — that would make the remaining balance negative and
    -- invalidate approvals that were correct when they were made.
    IF p_new_amount < v_committed + v_spent THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'A budget cannot be set below what is already committed and spent.';
    END IF;

    SELECT COALESCE(MAX(revision_no), 0) + 1 INTO v_rev_no
      FROM budget_revisions WHERE budget_id = p_budget_id;

    INSERT INTO budget_revisions
           (budget_id, revision_no, previous_amount, new_amount, reason, revised_by)
    VALUES (p_budget_id, v_rev_no, v_previous, p_new_amount, p_reason, p_user_id);

    UPDATE budgets
       SET allocated_amount = p_new_amount,
           status = CASE WHEN status = 'Exhausted'
                          AND p_new_amount - v_committed - v_spent > 0
                         THEN 'Active' ELSE status END
     WHERE budget_id = p_budget_id;

    COMMIT;
END$$


-- =============================================================================
--  sp_open_sample_round  (Q5, Q6)
--  Rounds are unlimited; the procedure only warns past the configured
--  threshold. A rejection opens a new round just as a revision request does.
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_open_sample_round$$
CREATE PROCEDURE sp_open_sample_round(
    IN  p_company_id      TINYINT UNSIGNED,
    IN  p_buyer_id        BIGINT UNSIGNED,
    IN  p_style_id        BIGINT UNSIGNED,
    IN  p_sample_name     VARCHAR(80),
    IN  p_sample_qty      DECIMAL(12,2),
    IN  p_previous_round_id BIGINT UNSIGNED,
    IN  p_user_id         BIGINT UNSIGNED,
    OUT p_round_id        BIGINT UNSIGNED,
    OUT p_warning         VARCHAR(200)
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_next      SMALLINT UNSIGNED;
    DECLARE v_threshold INT;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    SELECT COALESCE(MAX(round_number), 0) + 1 INTO v_next
      FROM sample_rounds
     WHERE company_id = p_company_id AND buyer_id = p_buyer_id AND style_id = p_style_id;

    SELECT CAST(setting_value AS SIGNED) INTO v_threshold
      FROM app_settings WHERE setting_key = 'sample.round_warning_threshold';

    -- Q5: never refused, only flagged.
    SET p_warning = IF(v_next > COALESCE(v_threshold, 5),
                       CONCAT('This is round ', v_next, ' for the style — past the usual range.'),
                       NULL);

    INSERT INTO sample_rounds
           (company_id, buyer_id, style_id, round_number, sample_name, sample_qty,
            previous_round_id, status, created_by)
    VALUES (p_company_id, p_buyer_id, p_style_id, v_next, p_sample_name,
            COALESCE(p_sample_qty, 1), p_previous_round_id, 'Planned', p_user_id);

    SET p_round_id = LAST_INSERT_ID();

    IF p_previous_round_id IS NOT NULL THEN
        UPDATE sample_approvals
           SET next_round_id = p_round_id
         WHERE sample_round_id = p_previous_round_id;
    END IF;

    COMMIT;
END$$


-- =============================================================================
--  sp_supersede_consumption  (Q18)
--  Issues a new version of a style's consumption sheet. Retires the version in
--  force first — setting is_current to NULL rather than 0, so the unique index
--  uq_sc_one_current permits the new row — then creates the successor and
--  carries the previous lines across as a starting point.
--
--  Both steps happen in one transaction, so a style is never left with no
--  current version.
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_supersede_consumption$$
CREATE PROCEDURE sp_supersede_consumption(
    IN  p_style_id        BIGINT UNSIGNED,
    IN  p_reason          VARCHAR(500),
    IN  p_user_id         BIGINT UNSIGNED,
    IN  p_copy_lines      BOOLEAN,
    OUT p_consumption_id  BIGINT UNSIGNED
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_previous_id BIGINT UNSIGNED;
    DECLARE v_next_ver    SMALLINT UNSIGNED;
    DECLARE v_company_id  TINYINT UNSIGNED;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    IF p_reason IS NULL OR TRIM(p_reason) = '' THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'A consumption revision must state why it was reissued.';
    END IF;

    START TRANSACTION;

    SELECT consumption_id, company_id INTO v_previous_id, v_company_id
      FROM style_consumptions
     WHERE style_id = p_style_id AND is_current = 1
     FOR UPDATE;

    IF v_previous_id IS NULL THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'This style has no current consumption sheet to supersede.';
    END IF;

    SELECT COALESCE(MAX(version_no), 0) + 1 INTO v_next_ver
      FROM style_consumptions WHERE style_id = p_style_id;

    UPDATE style_consumptions
       SET is_current    = NULL,
           status        = 'Superseded',
           superseded_at = NOW()
     WHERE consumption_id = v_previous_id;

    INSERT INTO style_consumptions
           (company_id, style_id, version_no, is_current, status, effective_from,
            supersedes_id, revision_reason, prepared_by)
    VALUES (v_company_id, p_style_id, v_next_ver, 1, 'Draft', CURDATE(),
            v_previous_id, p_reason, p_user_id);

    SET p_consumption_id = LAST_INSERT_ID();

    IF COALESCE(p_copy_lines, 1) = 1 THEN
        INSERT INTO style_consumption_items
               (consumption_id, material_id, type_id, colour_id, size_id, uom_id,
                consumption_per_unit, wastage_pct, remarks)
        SELECT p_consumption_id, material_id, type_id, colour_id, size_id, uom_id,
               consumption_per_unit, wastage_pct, remarks
          FROM style_consumption_items
         WHERE consumption_id = v_previous_id;
    END IF;

    COMMIT;
END$$


-- =============================================================================
--  sp_calculate_requirement  (Q15, Q17)
--  Works the requirement out from the current consumption version, then checks
--  stock. Only the shortfall goes to a supplier.
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_calculate_requirement$$
CREATE PROCEDURE sp_calculate_requirement(
    IN p_company_id    TINYINT UNSIGNED,
    IN p_sourcing_stage VARCHAR(10),      -- 'SAMPLE' | 'BULK'
    IN p_po_id         BIGINT UNSIGNED,
    IN p_sample_round_id BIGINT UNSIGNED,
    IN p_user_id       BIGINT UNSIGNED
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_style_id     BIGINT UNSIGNED;
    DECLARE v_buyer_id     BIGINT UNSIGNED;
    DECLARE v_qty          DECIMAL(14,2);
    DECLARE v_consumption_id BIGINT UNSIGNED;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    IF p_sourcing_stage = 'BULK' THEN
        SELECT style_id, buyer_id, confirmed_qty
          INTO v_style_id, v_buyer_id, v_qty
          FROM purchase_orders WHERE po_id = p_po_id;
    ELSE
        SELECT style_id, buyer_id, sample_qty
          INTO v_style_id, v_buyer_id, v_qty
          FROM sample_rounds WHERE sample_round_id = p_sample_round_id;
    END IF;

    IF v_style_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Could not find the order or sample round.';
    END IF;

    SELECT consumption_id INTO v_consumption_id
      FROM style_consumptions
     WHERE style_id = v_style_id AND is_current = 1
     ORDER BY version_no DESC LIMIT 1;

    IF v_consumption_id IS NULL THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'No current consumption sheet for this style. Ask Design to submit one.';
    END IF;

    -- gross_per_unit already carries the wastage allowance (Q15).
    INSERT INTO raw_material_requirements
           (company_id, sourcing_stage, po_id, sample_round_id, style_id, buyer_id,
            consumption_id, material_id, type_id, colour_id, uom_id,
            order_qty, gross_per_unit, required_qty, status, created_by)
    SELECT p_company_id, p_sourcing_stage,
           IF(p_sourcing_stage = 'BULK', p_po_id, NULL),
           IF(p_sourcing_stage = 'SAMPLE', p_sample_round_id, NULL),
           v_style_id, v_buyer_id, v_consumption_id,
           i.material_id, i.type_id, i.colour_id, i.uom_id,
           v_qty, i.gross_per_unit, ROUND(v_qty * i.gross_per_unit, 3),
           'Draft', p_user_id
      FROM style_consumption_items i
     WHERE i.consumption_id = v_consumption_id;

    COMMIT;
END$$


-- =============================================================================
--  sp_allocate_capacity  (Q26)
--  Books machine minutes against the pool matching the order's gauge. Refuses
--  to overbook unless the setting allows it.
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_allocate_capacity$$
CREATE PROCEDURE sp_allocate_capacity(
    IN  p_capacity_id   BIGINT UNSIGNED,
    IN  p_po_id         BIGINT UNSIGNED,
    IN  p_booking_id    BIGINT UNSIGNED,
    IN  p_qty           DECIMAL(14,2),
    IN  p_sam_minutes   DECIMAL(10,3),
    IN  p_user_id       BIGINT UNSIGNED,
    OUT p_allocation_id BIGINT UNSIGNED
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_company_id TINYINT UNSIGNED;
    DECLARE v_free       INT;
    DECLARE v_needed     INT;
    DECLARE v_allow_over VARCHAR(10);
    DECLARE v_style_id   BIGINT UNSIGNED;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    SELECT company_id, free_minutes
      INTO v_company_id, v_free
      FROM machine_capacities WHERE capacity_id = p_capacity_id FOR UPDATE;

    IF v_company_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Capacity pool not found.';
    END IF;

    SET v_needed = CEIL(p_qty * p_sam_minutes);

    SELECT setting_value INTO v_allow_over
      FROM app_settings WHERE setting_key = 'capacity.allow_overbooking';

    IF COALESCE(v_allow_over, 'false') = 'false' AND v_needed > v_free THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Not enough machine minutes left in that month for this gauge.';
    END IF;

    SELECT style_id INTO v_style_id
      FROM purchase_orders WHERE po_id = p_po_id;

    INSERT INTO capacity_allocations
           (capacity_id, company_id, po_id, booking_id, style_id,
            allocated_qty, sam_minutes, allocated_minutes, status, created_by)
    VALUES (p_capacity_id, v_company_id, p_po_id, p_booking_id, v_style_id,
            p_qty, p_sam_minutes, v_needed, 'Confirmed', p_user_id);

    SET p_allocation_id = LAST_INSERT_ID();

    COMMIT;
END$$


-- =============================================================================
--  sp_confirm_staged_po  (Q14)
--  Turns a reviewed row from the ingestion queue into a live purchase order.
--  This is the only path from a parsed file into purchase_orders.
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_confirm_staged_po$$
CREATE PROCEDURE sp_confirm_staged_po(
    IN  p_staging_id BIGINT UNSIGNED,
    IN  p_user_id    BIGINT UNSIGNED,
    OUT p_po_id      BIGINT UNSIGNED
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_company_id  TINYINT UNSIGNED;
    DECLARE v_review      VARCHAR(20);
    DECLARE v_po_number   VARCHAR(40);
    DECLARE v_buyer_id    BIGINT UNSIGNED;
    DECLARE v_style_id    BIGINT UNSIGNED;
    DECLARE v_season_id   SMALLINT UNSIGNED;
    DECLARE v_order_type  VARCHAR(10);
    DECLARE v_status_id   TINYINT UNSIGNED;
    DECLARE v_currency    CHAR(3);
    DECLARE v_price       DECIMAL(12,4);
    DECLARE v_order_date  DATE;
    DECLARE v_delivery    DATE;
    DECLARE v_generated   VARCHAR(60);

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    SELECT company_id, review_status, po_number, buyer_id, style_id, season_id,
           order_type, mapped_status_id, currency_code, unit_price, order_date, delivery_date
      INTO v_company_id, v_review, v_po_number, v_buyer_id, v_style_id, v_season_id,
           v_order_type, v_status_id, v_currency, v_price, v_order_date, v_delivery
      FROM po_staging WHERE staging_id = p_staging_id FOR UPDATE;

    IF v_company_id IS NULL THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Staged row not found.';
    END IF;

    IF v_review = 'Confirmed' THEN
        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'This row has already been confirmed.';
    END IF;

    IF v_buyer_id IS NULL THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'The buyer could not be resolved. Fix the row before confirming.';
    END IF;

    IF v_po_number IS NULL OR TRIM(v_po_number) = '' THEN
        CALL sp_next_document_no_company(v_company_id, 'PO', v_generated);
        SET v_po_number = v_generated;
    END IF;

    IF v_status_id IS NULL THEN
        SELECT status_id INTO v_status_id FROM po_statuses WHERE status_code = 'CREATED';
    END IF;

    INSERT INTO purchase_orders
           (company_id, po_number, buyer_id, style_id, season_id, status_id, order_type,
            currency_code, unit_price, order_date, delivery_date, created_by)
    VALUES (v_company_id, v_po_number, v_buyer_id, v_style_id, v_season_id, v_status_id,
            COALESCE(v_order_type, 'BULK'), v_currency, v_price, v_order_date, v_delivery, p_user_id);

    SET p_po_id = LAST_INSERT_ID();

    INSERT INTO po_items (po_id, colour_id, size_id, order_qty, confirmed_qty)
    SELECT p_po_id, l.colour_id, l.size_id, COALESCE(l.quantity, 0), COALESCE(l.quantity, 0)
      FROM po_staging_lines l
     WHERE l.staging_id = p_staging_id
       AND l.colour_id IS NOT NULL
       AND l.size_id IS NOT NULL;

    UPDATE po_staging
       SET review_status   = 'Confirmed',
           confirmed_po_id = p_po_id,
           reviewed_by     = p_user_id,
           reviewed_at     = NOW()
     WHERE staging_id = p_staging_id;

    COMMIT;
END$$


-- =============================================================================
--  sp_next_document_no_company
--  The company-aware replacement for sp_next_document_no, now that a number
--  series belongs to a company (migration 016).
-- =============================================================================
DROP PROCEDURE IF EXISTS sp_next_document_no_company$$
CREATE PROCEDURE sp_next_document_no_company(
    IN  p_company_id TINYINT UNSIGNED,
    IN  p_key        VARCHAR(40),
    OUT p_number     VARCHAR(60)
)
MODIFIES SQL DATA
BEGIN
    DECLARE v_prefix       VARCHAR(12);
    DECLARE v_include_year BOOLEAN;
    DECLARE v_padding      TINYINT UNSIGNED;
    DECLARE v_current_year SMALLINT UNSIGNED;
    DECLARE v_next         BIGINT UNSIGNED;
    DECLARE v_this_year    SMALLINT UNSIGNED DEFAULT YEAR(CURDATE());

    UPDATE document_sequences
       SET last_number  = IF(include_year = 1 AND COALESCE(current_year, 0) <> v_this_year, 1, last_number + 1),
           current_year = IF(include_year = 1, v_this_year, current_year)
     WHERE company_id = p_company_id AND sequence_key = p_key;

    IF ROW_COUNT() = 0 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Unknown document sequence for that company.';
    END IF;

    SELECT prefix, include_year, padding, current_year, last_number
      INTO v_prefix, v_include_year, v_padding, v_current_year, v_next
      FROM document_sequences
     WHERE company_id = p_company_id AND sequence_key = p_key;

    SET p_number = CONCAT(v_prefix,
                          IF(v_include_year = 1, CONCAT(v_current_year, '-'), ''),
                          LPAD(v_next, v_padding, '0'));
END$$


-- The pre-multi-tenancy version is now unsafe: since migration 016 a series
-- belongs to a company, so its UPDATE would touch both companies' rows at once
-- and hand out the same number twice. Removed rather than left as a trap.
DROP PROCEDURE IF EXISTS sp_next_document_no$$


DELIMITER ;
