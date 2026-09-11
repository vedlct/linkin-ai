-- =============================================================================
--  Linkin AI ERP  ·  Migration 025  ·  Triggers for the Rev 3 Modules
-- -----------------------------------------------------------------------------
--  Same three jobs as migration 012: keep roll-ups honest, enforce
--  immutability, and guarantee the audit trail — now across budgets, PIs,
--  requirements, capacity and sample rounds.
--
--  Depends  : 016–024
-- =============================================================================

USE `linkin_ai_erp`;

DELIMITER $$


-- =============================================================================
--  BUDGET — the ceiling follows its approvals and payments, never a typed figure
-- =============================================================================

-- An approval commits money against the budget; a rejection commits nothing.
DROP TRIGGER IF EXISTS trg_pi_approval_ai$$
CREATE TRIGGER trg_pi_approval_ai
AFTER INSERT ON pi_approvals
FOR EACH ROW
BEGIN
    IF NEW.decision = 'Approved' AND NEW.budget_id IS NOT NULL THEN
        UPDATE budgets
           SET committed_amount = committed_amount + NEW.pi_amount_usd,
               status = CASE
                            WHEN allocated_amount - committed_amount - spent_amount - NEW.pi_amount_usd <= 0
                            THEN 'Exhausted' ELSE status
                        END
         WHERE budget_id = NEW.budget_id;
    END IF;

    INSERT INTO audit_logs (entity_type, entity_id, action, changed_by,
                            new_values, ip_address, request_id)
    VALUES ('supplier_pis', NEW.pi_id, 'status_change', COALESCE(NEW.approved_by, NULLIF(@app_user_id, 0)),
            JSON_OBJECT('decision',      NEW.decision,
                        'budget_id',     NEW.budget_id,
                        'amount_usd',    NEW.pi_amount_usd,
                        'fx_rate_used',  NEW.fx_rate_used),
            @app_ip, @app_request_id);
END$$


-- A decision is a record. Changing one after the fact would rewrite the reason
-- money was released, so it is refused.
DROP TRIGGER IF EXISTS trg_pi_approval_bu$$
CREATE TRIGGER trg_pi_approval_bu
BEFORE UPDATE ON pi_approvals
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'A PI approval cannot be altered. Record a new decision instead.';
END$$

DROP TRIGGER IF EXISTS trg_pi_approval_bd$$
CREATE TRIGGER trg_pi_approval_bd
BEFORE DELETE ON pi_approvals
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'A PI approval cannot be deleted.';
END$$


-- Q11: GM Boss may move a ceiling, but every move is written down first.
DROP TRIGGER IF EXISTS trg_budget_bu$$
CREATE TRIGGER trg_budget_bu
BEFORE UPDATE ON budgets
FOR EACH ROW
BEGIN
    IF NEW.allocated_amount <> OLD.allocated_amount THEN
        IF NOT EXISTS (
            SELECT 1 FROM budget_revisions
             WHERE budget_id = NEW.budget_id
               AND previous_amount = OLD.allocated_amount
               AND new_amount = NEW.allocated_amount
        ) THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'Change a budget through sp_revise_budget so the reason is recorded.';
        END IF;
    END IF;
END$$


-- Paying an approved PI turns committed money into spent money.
DROP TRIGGER IF EXISTS trg_payment_au$$
CREATE TRIGGER trg_payment_au
AFTER UPDATE ON supplier_payments
FOR EACH ROW
BEGIN
    DECLARE v_budget_id BIGINT UNSIGNED;
    DECLARE v_usd       DECIMAL(16,2);

    IF NEW.status = 'Paid' AND OLD.status <> 'Paid' THEN
        SELECT budget_id INTO v_budget_id FROM supplier_pis WHERE pi_id = NEW.pi_id;
        SET v_usd = COALESCE(NEW.amount_usd, NEW.amount);

        IF v_budget_id IS NOT NULL THEN
            UPDATE budgets
               SET committed_amount = GREATEST(committed_amount - v_usd, 0),
                   spent_amount     = spent_amount + v_usd
             WHERE budget_id = v_budget_id;
        END IF;

        IF NEW.lc_id IS NOT NULL THEN
            UPDATE letters_of_credit
               SET utilised_amount = utilised_amount + NEW.amount,
                   status = CASE
                                WHEN utilised_amount + NEW.amount >= lc_amount - 0.01 THEN 'Fully Utilised'
                                ELSE 'Partially Utilised'
                            END
             WHERE lc_id = NEW.lc_id;
        END IF;
    END IF;
END$$


-- =============================================================================
--  LC — the face value follows its amendments (Q24)
-- =============================================================================
DROP TRIGGER IF EXISTS trg_lc_amendment_ai$$
CREATE TRIGGER trg_lc_amendment_ai
AFTER INSERT ON lc_amendments
FOR EACH ROW
BEGIN
    IF NEW.status = 'Accepted' THEN
        UPDATE letters_of_credit
           SET lc_amount       = COALESCE(NEW.new_amount, lc_amount),
               expiry_date     = COALESCE(NEW.new_expiry, expiry_date),
               latest_shipment_date = COALESCE(NEW.new_shipment_date, latest_shipment_date),
               amendment_count = amendment_count + 1,
               status          = CASE WHEN status IN ('Applied','Issued') THEN 'Amended' ELSE status END
         WHERE lc_id = NEW.lc_id;
    END IF;
END$$

DROP TRIGGER IF EXISTS trg_lc_amendment_bd$$
CREATE TRIGGER trg_lc_amendment_bd
BEFORE DELETE ON lc_amendments
FOR EACH ROW
BEGIN
    SIGNAL SQLSTATE '45000'
        SET MESSAGE_TEXT = 'LC amendments are retained as history and cannot be deleted.';
END$$


-- =============================================================================
--  REQUIREMENT — ordered and received quantities follow the PI lines (Q16, Q22)
-- =============================================================================
DROP TRIGGER IF EXISTS trg_pi_line_ai$$
CREATE TRIGGER trg_pi_line_ai
AFTER INSERT ON supplier_pi_lines
FOR EACH ROW
BEGIN
    IF NEW.requirement_id IS NOT NULL THEN
        UPDATE raw_material_requirements r
           SET r.ordered_qty = (SELECT COALESCE(SUM(l.quantity), 0)
                                  FROM supplier_pi_lines l
                                  JOIN supplier_pis p ON p.pi_id = l.pi_id
                                 WHERE l.requirement_id = NEW.requirement_id
                                   AND p.status NOT IN ('Rejected','Cancelled','Draft'))
         WHERE r.requirement_id = NEW.requirement_id;
    END IF;
END$$

DROP TRIGGER IF EXISTS trg_pi_line_au$$
CREATE TRIGGER trg_pi_line_au
AFTER UPDATE ON supplier_pi_lines
FOR EACH ROW
BEGIN
    IF NEW.requirement_id IS NOT NULL THEN
        UPDATE raw_material_requirements r
           SET r.ordered_qty  = (SELECT COALESCE(SUM(l.quantity), 0)
                                   FROM supplier_pi_lines l
                                   JOIN supplier_pis p ON p.pi_id = l.pi_id
                                  WHERE l.requirement_id = NEW.requirement_id
                                    AND p.status NOT IN ('Rejected','Cancelled','Draft')),
               r.received_qty = (SELECT COALESCE(SUM(l.received_qty), 0)
                                   FROM supplier_pi_lines l
                                  WHERE l.requirement_id = NEW.requirement_id)
         WHERE r.requirement_id = NEW.requirement_id;
    END IF;
END$$


-- Q22: a goods receipt line advances the PI line, which advances the requirement.
DROP TRIGGER IF EXISTS trg_mdr_line_ai$$
CREATE TRIGGER trg_mdr_line_ai
AFTER INSERT ON material_delivery_receipt_lines
FOR EACH ROW
BEGIN
    IF NEW.pi_line_id IS NOT NULL THEN
        UPDATE supplier_pi_lines
           SET received_qty = received_qty + NEW.accepted_qty
         WHERE line_id = NEW.pi_line_id;
    END IF;
END$$


-- Q17: covering a requirement from stock reduces what has to be purchased.
DROP TRIGGER IF EXISTS trg_rsa_ai$$
CREATE TRIGGER trg_rsa_ai
AFTER INSERT ON requirement_stock_allocations
FOR EACH ROW
BEGIN
    UPDATE raw_material_requirements r
       SET r.stock_covered_qty = (SELECT COALESCE(SUM(a.allocated_qty), 0)
                                    FROM requirement_stock_allocations a
                                   WHERE a.requirement_id = NEW.requirement_id),
           r.stock_checked_at  = NOW(),
           r.status = CASE
                          WHEN (SELECT COALESCE(SUM(a.allocated_qty), 0)
                                  FROM requirement_stock_allocations a
                                 WHERE a.requirement_id = NEW.requirement_id) >= r.required_qty - 0.001
                          THEN 'Covered By Stock'
                          ELSE 'Stock Checked'
                      END
     WHERE r.requirement_id = NEW.requirement_id;
END$$


-- =============================================================================
--  CAPACITY — booked minutes follow the allocations (Q26)
-- =============================================================================
DROP TRIGGER IF EXISTS trg_capacity_alloc_ai$$
CREATE TRIGGER trg_capacity_alloc_ai
AFTER INSERT ON capacity_allocations
FOR EACH ROW
BEGIN
    UPDATE machine_capacities
       SET booked_minutes = (SELECT COALESCE(SUM(a.allocated_minutes), 0)
                               FROM capacity_allocations a
                              WHERE a.capacity_id = NEW.capacity_id
                                AND a.status NOT IN ('Cancelled','Released'))
     WHERE capacity_id = NEW.capacity_id;
END$$

DROP TRIGGER IF EXISTS trg_capacity_alloc_au$$
CREATE TRIGGER trg_capacity_alloc_au
AFTER UPDATE ON capacity_allocations
FOR EACH ROW
BEGIN
    UPDATE machine_capacities
       SET booked_minutes = (SELECT COALESCE(SUM(a.allocated_minutes), 0)
                               FROM capacity_allocations a
                              WHERE a.capacity_id = NEW.capacity_id
                                AND a.status NOT IN ('Cancelled','Released'))
     WHERE capacity_id = NEW.capacity_id;
END$$

DROP TRIGGER IF EXISTS trg_capacity_alloc_ad$$
CREATE TRIGGER trg_capacity_alloc_ad
AFTER DELETE ON capacity_allocations
FOR EACH ROW
BEGIN
    UPDATE machine_capacities
       SET booked_minutes = (SELECT COALESCE(SUM(a.allocated_minutes), 0)
                               FROM capacity_allocations a
                              WHERE a.capacity_id = OLD.capacity_id
                                AND a.status NOT IN ('Cancelled','Released'))
     WHERE capacity_id = OLD.capacity_id;
END$$


-- =============================================================================
--  SAMPLE — the buyer's decision drives the round and the pre-booking (Q5, Q6)
-- =============================================================================
DROP TRIGGER IF EXISTS trg_sample_approval_ai$$
CREATE TRIGGER trg_sample_approval_ai
AFTER INSERT ON sample_approvals
FOR EACH ROW
BEGIN
    DECLARE v_style_id BIGINT UNSIGNED;

    UPDATE sample_rounds
       SET status   = CASE NEW.decision
                          WHEN 'Approved'           THEN 'Approved'
                          WHEN 'Rejected'           THEN 'Rejected'
                          ELSE 'Revision Requested'
                      END,
           is_final = IF(NEW.decision = 'Approved', 1, is_final)
     WHERE sample_round_id = NEW.sample_round_id;

    SELECT style_id INTO v_style_id FROM sample_rounds WHERE sample_round_id = NEW.sample_round_id;

    -- Keep the pre-booking dashboard in step without making either gate the other.
    UPDATE pre_bookings
       SET sample_status = CASE NEW.decision
                               WHEN 'Approved' THEN 'Approved'
                               WHEN 'Rejected' THEN 'Rejected'
                               ELSE 'In Progress'
                           END,
           final_sample_round_id = IF(NEW.decision = 'Approved', NEW.sample_round_id, final_sample_round_id)
     WHERE style_id = v_style_id;

    INSERT INTO audit_logs (entity_type, entity_id, action, changed_by, new_values, ip_address, request_id)
    VALUES ('sample_rounds', NEW.sample_round_id, 'status_change', NULLIF(@app_user_id, 0),
            JSON_OBJECT('decision', NEW.decision, 'decision_date', NEW.decision_date),
            @app_ip, @app_request_id);
END$$


-- =============================================================================
--  CONSUMPTION — only one version may be current (Q18)
--
--  Deliberately NOT a trigger. MySQL forbids a trigger from modifying the table
--  it is defined on, so "supersede the previous version" cannot be written that
--  way. It is enforced instead by uq_sc_one_current in migration 019, which
--  makes a second current version impossible rather than merely tidied up
--  afterwards, and performed by sp_supersede_consumption in migration 026.
-- =============================================================================
DROP TRIGGER IF EXISTS trg_style_consumption_ai$$


-- =============================================================================
--  INGESTION — a staged row may be confirmed once (Q14)
-- =============================================================================
DROP TRIGGER IF EXISTS trg_po_staging_bu$$
CREATE TRIGGER trg_po_staging_bu
BEFORE UPDATE ON po_staging
FOR EACH ROW
BEGIN
    IF OLD.review_status = 'Confirmed' AND OLD.confirmed_po_id IS NOT NULL
       AND NOT (NEW.confirmed_po_id <=> OLD.confirmed_po_id) THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'This staged row has already been confirmed into a purchase order.';
    END IF;
END$$


DELIMITER ;
