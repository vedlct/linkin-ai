-- =============================================================================
--  Linkin AI ERP  ·  Migration 056  ·  Alerts That Led Nowhere
-- -----------------------------------------------------------------------------
--  WHAT WAS WRONG
--
--  Every notification carries a link_url, and the column says what it is for:
--  "In-app route opened when the alert is clicked". Migration 029 filled it in
--  for every event it raised — and six of the seven pointed at routes the
--  application does not have:
--
--      written by 029                the application actually has
--      /sample/{id}                  /sample/rounds
--      /budget/{id}                  /budget/ceilings
--      /budget/approval/{id}         /budget/approvals
--      /commercial/payment/{id}      /commercial/payments
--      /quality/inspection/{id}      /quality/dashboard
--      /ingestion/review/{id}        /merchandise/po-documents/{id}
--
--  So the alert arrived, said the right thing, and took whoever clicked it to a
--  dead page — which is worse than no link at all, because the reader concludes
--  the system is broken rather than that the link is.
--
--  The seventh, /capacity/planning, was right and is left alone.
--
--  THE FIX
--
--  The same triggers with the URLs corrected. Where a record has no screen of
--  its own the link goes to the list it appears on, carrying the id as a query
--  parameter — the screen can use it to scroll to the row, and ignoring it
--  costs nothing. The document review queue does have a per-document screen,
--  so that one becomes a real deep link.
--
--  Existing rows are corrected too. Three of them in the demo data point at
--  /sample/{id}; leaving them would mean the fix only applied to alerts raised
--  from now on, and the ones already in somebody's inbox would still be broken.
--
--  Depends  : 029
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

DELIMITER $$

-- A failed inspection tells Quality and, through the order, Merchandising.
DROP TRIGGER IF EXISTS trg_qc_inspection_au$$
CREATE TRIGGER trg_qc_inspection_au
AFTER UPDATE ON qc_inspections
FOR EACH ROW
BEGIN
    DECLARE v_role  TINYINT UNSIGNED;
    DECLARE v_type  VARCHAR(10);

    IF NEW.verdict = 'Failed' AND OLD.verdict <> 'Failed' THEN
        SELECT notify_role_id, notification_type INTO v_role, v_type
          FROM notification_rules
         WHERE event_key = 'qc.failed' AND is_active = 1
           AND (company_id IS NULL OR company_id = NEW.company_id)
         LIMIT 1;

        IF v_role IS NOT NULL THEN
            INSERT INTO notifications (company_id, role_id, title, message, notification_type,
                                       category, entity_type, entity_id, link_url)
            VALUES (NEW.company_id, v_role, 'Quality inspection failed',
                    CONCAT('Inspection ', NEW.inspection_no, ' failed with ',
                           NEW.rejected_qty, ' rejected of ', NEW.inspected_qty, ' inspected.'),
                    COALESCE(v_type, 'danger'), 'quality', 'qc_inspections', NEW.inspection_id,
                    CONCAT('/quality/dashboard?inspection=', NEW.inspection_id));
        END IF;
    END IF;
END$$


-- -----------------------------------------------------------------------------
--  INVOICES — approval requests and their outcome
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_pi_notify_au$$
CREATE TRIGGER trg_pi_notify_au
AFTER UPDATE ON supplier_pis
FOR EACH ROW
BEGIN
    DECLARE v_role   TINYINT UNSIGNED;
    DECLARE v_type   VARCHAR(10);
    DECLARE v_notify_creator BOOLEAN;

    -- Submitted for a decision
    IF NEW.status IN ('Submitted','Pending Approval') AND OLD.status = 'Draft' THEN
        SELECT notify_role_id, notification_type INTO v_role, v_type
          FROM notification_rules
         WHERE event_key = 'pi.submitted' AND is_active = 1
           AND (company_id IS NULL OR company_id = NEW.company_id)
         LIMIT 1;

        IF v_role IS NOT NULL THEN
            INSERT INTO notifications (company_id, role_id, title, message, notification_type,
                                       category, entity_type, entity_id, link_url)
            VALUES (NEW.company_id, v_role, 'Invoice awaiting approval',
                    CONCAT('Invoice ', NEW.pi_no, ' for ', NEW.currency_code, ' ',
                           FORMAT(NEW.total_amount, 2), ' is waiting for a decision.'),
                    COALESCE(v_type, 'warning'), 'budget', 'supplier_pis', NEW.pi_id,
                    CONCAT('/budget/approvals?pi=', NEW.pi_id));
        END IF;
    END IF;

    -- Approved
    IF NEW.status = 'Approved' AND OLD.status <> 'Approved' THEN
        SELECT notify_role_id, notification_type, notify_creator
          INTO v_role, v_type, v_notify_creator
          FROM notification_rules
         WHERE event_key = 'pi.approved' AND is_active = 1
           AND (company_id IS NULL OR company_id = NEW.company_id)
         LIMIT 1;

        IF v_role IS NOT NULL THEN
            INSERT INTO notifications (company_id, role_id, title, message, notification_type,
                                       category, entity_type, entity_id, link_url)
            VALUES (NEW.company_id, v_role, 'Invoice approved',
                    CONCAT('Invoice ', NEW.pi_no, ' is approved and ready for payment.'),
                    COALESCE(v_type, 'success'), 'commercial', 'supplier_pis', NEW.pi_id,
                    CONCAT('/commercial/payments?pi=', NEW.pi_id));
        END IF;

        IF COALESCE(v_notify_creator, 0) = 1 AND NEW.created_by IS NOT NULL THEN
            INSERT INTO notifications (company_id, user_id, title, message, notification_type,
                                       category, entity_type, entity_id)
            VALUES (NEW.company_id, NEW.created_by, 'Your invoice was approved',
                    CONCAT('Invoice ', NEW.pi_no, ' has been approved.'),
                    'success', 'budget', 'supplier_pis', NEW.pi_id);
        END IF;
    END IF;

    -- Rejected — this one goes to the person who raised it, not to a role
    IF NEW.status = 'Rejected' AND OLD.status <> 'Rejected' AND NEW.created_by IS NOT NULL THEN
        INSERT INTO notifications (company_id, user_id, title, message, notification_type,
                                   category, entity_type, entity_id)
        VALUES (NEW.company_id, NEW.created_by, 'Your invoice was rejected',
                CONCAT('Invoice ', NEW.pi_no, ' was rejected. ',
                       COALESCE(NEW.rejection_reason, 'Raise a new invoice to proceed.')),
                'danger', 'budget', 'supplier_pis', NEW.pi_id);
    END IF;
END$$


-- -----------------------------------------------------------------------------
--  BUDGET — warned as it fills, told when it is spent
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_budget_notify_au$$
CREATE TRIGGER trg_budget_notify_au
AFTER UPDATE ON budgets
FOR EACH ROW
BEGIN
    DECLARE v_role      TINYINT UNSIGNED;
    DECLARE v_threshold DECIMAL(12,2);
    DECLARE v_style     VARCHAR(60);

    IF NEW.utilisation_pct > OLD.utilisation_pct THEN
        SELECT style_no INTO v_style FROM styles WHERE style_id = NEW.style_id;

        -- Exhausted
        IF NEW.remaining_amount <= 0 AND OLD.remaining_amount > 0 THEN
            SELECT notify_role_id INTO v_role
              FROM notification_rules
             WHERE event_key = 'budget.exhausted' AND is_active = 1
               AND (company_id IS NULL OR company_id = NEW.company_id)
             LIMIT 1;

            IF v_role IS NOT NULL THEN
                INSERT INTO notifications (company_id, role_id, title, message, notification_type,
                                           category, entity_type, entity_id, link_url)
                VALUES (NEW.company_id, v_role, 'Budget exhausted',
                        CONCAT('Style ', COALESCE(v_style, NEW.style_id),
                               ' has no budget left. No further invoice can be approved.'),
                        'danger', 'budget', 'budgets', NEW.budget_id,
                        CONCAT('/budget/ceilings?budget=', NEW.budget_id));
            END IF;

        ELSE
            -- Crossing the warning threshold, once
            SELECT notify_role_id, threshold_value INTO v_role, v_threshold
              FROM notification_rules
             WHERE event_key = 'budget.threshold' AND is_active = 1
               AND (company_id IS NULL OR company_id = NEW.company_id)
             LIMIT 1;

            IF v_role IS NOT NULL AND v_threshold IS NOT NULL
               AND NEW.utilisation_pct >= v_threshold AND OLD.utilisation_pct < v_threshold THEN
                INSERT INTO notifications (company_id, role_id, title, message, notification_type,
                                           category, entity_type, entity_id, link_url)
                VALUES (NEW.company_id, v_role, 'Budget nearing its ceiling',
                        CONCAT('Style ', COALESCE(v_style, NEW.style_id), ' has used ',
                               NEW.utilisation_pct, '% of its budget.'),
                        'warning', 'budget', 'budgets', NEW.budget_id,
                        CONCAT('/budget/ceilings?budget=', NEW.budget_id));
            END IF;
        END IF;
    END IF;
END$$


-- -----------------------------------------------------------------------------
--  SAMPLES — sent to the buyer, and the buyer's answer
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_sample_notify_au$$
CREATE TRIGGER trg_sample_notify_au
AFTER UPDATE ON sample_rounds
FOR EACH ROW
BEGIN
    DECLARE v_role  TINYINT UNSIGNED;
    DECLARE v_style VARCHAR(60);

    IF NEW.status = 'Submitted' AND OLD.status <> 'Submitted' THEN
        SELECT notify_role_id INTO v_role
          FROM notification_rules
         WHERE event_key = 'sample.submitted' AND is_active = 1
           AND (company_id IS NULL OR company_id = NEW.company_id)
         LIMIT 1;

        SELECT style_no INTO v_style FROM styles WHERE style_id = NEW.style_id;

        IF v_role IS NOT NULL THEN
            INSERT INTO notifications (company_id, role_id, title, message, notification_type,
                                       category, entity_type, entity_id, link_url)
            VALUES (NEW.company_id, v_role, 'Sample sent to buyer',
                    CONCAT('Round ', NEW.round_number, ' of style ', COALESCE(v_style, NEW.style_id),
                           ' is now with the buyer.'),
                    'info', 'sample', 'sample_rounds', NEW.sample_round_id,
                    CONCAT('/sample/rounds?round=', NEW.sample_round_id));
        END IF;
    END IF;
END$$


DROP TRIGGER IF EXISTS trg_sample_decision_notify_ai$$
CREATE TRIGGER trg_sample_decision_notify_ai
AFTER INSERT ON sample_approvals
FOR EACH ROW
BEGIN
    DECLARE v_role    TINYINT UNSIGNED;
    DECLARE v_company TINYINT UNSIGNED;
    DECLARE v_round   SMALLINT UNSIGNED;
    DECLARE v_style   VARCHAR(60);

    SELECT sr.company_id, sr.round_number, s.style_no
      INTO v_company, v_round, v_style
      FROM sample_rounds sr
      LEFT JOIN styles s ON s.style_id = sr.style_id
     WHERE sr.sample_round_id = NEW.sample_round_id;

    SELECT notify_role_id INTO v_role
      FROM notification_rules
     WHERE event_key = 'sample.decided' AND is_active = 1
       AND (company_id IS NULL OR company_id = v_company)
     LIMIT 1;

    IF v_role IS NOT NULL THEN
        INSERT INTO notifications (company_id, role_id, title, message, notification_type,
                                   category, entity_type, entity_id, link_url)
        VALUES (v_company, v_role,
                CONCAT('Buyer decision: ', NEW.decision),
                CONCAT('Round ', v_round, ' of style ', COALESCE(v_style, '—'), ' was ',
                       LOWER(NEW.decision), '.'),
                CASE NEW.decision WHEN 'Approved' THEN 'success'
                                  WHEN 'Rejected' THEN 'danger'
                                  ELSE 'warning' END,
                'sample', 'sample_rounds', NEW.sample_round_id,
                CONCAT('/sample/rounds?round=', NEW.sample_round_id));
    END IF;
END$$


-- -----------------------------------------------------------------------------
--  INGESTION — a parsed file needs somebody to confirm it
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_staging_notify_ai$$
CREATE TRIGGER trg_staging_notify_ai
AFTER INSERT ON po_staging
FOR EACH ROW
BEGIN
    DECLARE v_role TINYINT UNSIGNED;

    IF NEW.review_status = 'Pending' THEN
        SELECT notify_role_id INTO v_role
          FROM notification_rules
         WHERE event_key = 'ingestion.pending' AND is_active = 1
           AND (company_id IS NULL OR company_id = NEW.company_id)
         LIMIT 1;

        IF v_role IS NOT NULL THEN
            INSERT INTO notifications (company_id, role_id, title, message, notification_type,
                                       category, entity_type, entity_id, link_url)
            VALUES (NEW.company_id, v_role, 'Order waiting for review',
                    CONCAT('A parsed order', IF(NEW.po_number IS NULL, '',
                           CONCAT(' (', NEW.po_number, ')')), ' is waiting to be confirmed.'),
                    'info', 'ingestion', 'po_staging', NEW.staging_id,
                    CONCAT('/merchandise/po-documents/', NEW.staging_id));
        END IF;
    END IF;
END$$


-- -----------------------------------------------------------------------------
--  CAPACITY — a month booked past what it can hold
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_capacity_notify_au$$
CREATE TRIGGER trg_capacity_notify_au
AFTER UPDATE ON machine_capacities
FOR EACH ROW
BEGIN
    DECLARE v_role  TINYINT UNSIGNED;
    DECLARE v_gauge VARCHAR(20);

    IF NEW.free_minutes < 0 AND OLD.free_minutes >= 0 THEN
        SELECT notify_role_id INTO v_role
          FROM notification_rules
         WHERE event_key = 'capacity.overbooked' AND is_active = 1
           AND (company_id IS NULL OR company_id = NEW.company_id)
         LIMIT 1;

        SELECT gauge_code INTO v_gauge FROM gauges WHERE gauge_id = NEW.gauge_id;

        IF v_role IS NOT NULL THEN
            INSERT INTO notifications (company_id, role_id, title, message, notification_type,
                                       category, entity_type, entity_id, link_url)
            VALUES (NEW.company_id, v_role, 'Capacity month overbooked',
                    CONCAT(COALESCE(v_gauge, 'A gauge'), ' for ',
                           DATE_FORMAT(NEW.capacity_month, '%M %Y'), ' is overbooked by ',
                           ABS(NEW.free_minutes), ' minutes.'),
                    'danger', 'capacity', 'machine_capacities', NEW.capacity_id,
                    '/capacity/planning');
        END IF;
    END IF;
END$$

DELIMITER ;


-- -----------------------------------------------------------------------------
--  The alerts already raised
-- -----------------------------------------------------------------------------
UPDATE notifications
   SET link_url = CONCAT('/sample/rounds?round=', entity_id)
 WHERE entity_type = 'sample_rounds' AND link_url LIKE '/sample/%'
   AND link_url NOT LIKE '/sample/rounds%';

UPDATE notifications
   SET link_url = CONCAT('/budget/ceilings?budget=', entity_id)
 WHERE entity_type = 'budgets' AND link_url NOT LIKE '/budget/ceilings%';

UPDATE notifications
   SET link_url = CONCAT('/budget/approvals?pi=', entity_id)
 WHERE entity_type = 'supplier_pis' AND link_url LIKE '/budget/approval/%';

UPDATE notifications
   SET link_url = CONCAT('/commercial/payments?pi=', entity_id)
 WHERE entity_type = 'supplier_pis' AND link_url LIKE '/commercial/payment/%';

UPDATE notifications
   SET link_url = CONCAT('/quality/dashboard?inspection=', entity_id)
 WHERE entity_type = 'qc_inspections' AND link_url LIKE '/quality/inspection/%';

UPDATE notifications
   SET link_url = CONCAT('/merchandise/po-documents/', entity_id)
 WHERE entity_type = 'po_staging' AND link_url LIKE '/ingestion/review/%';
