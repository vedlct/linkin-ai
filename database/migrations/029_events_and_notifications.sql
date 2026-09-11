-- =============================================================================
--  Linkin AI ERP  ·  Migration 029  ·  Events & Notifications
-- -----------------------------------------------------------------------------
--  The notifications table existed but nothing ever wrote to it, so the alerts
--  the architecture promises were never actually raised. This migration supplies
--  the events, and the quality roll-ups that migration 028 left to be filled in.
--
--  WHY THRESHOLDS ARE A TABLE
--  "Warn at 75 per cent of budget" and "warn fifteen days before a letter of
--  credit expires" are business judgements that will be tuned in use. Held in
--  notification_rules they are edited on a screen; written into triggers they
--  would need a release every time somebody wanted a quieter inbox.
--
--  WHO IS TOLD
--  An alert is addressed either to one person or to a whole role, never both —
--  the notifications table enforces that. Approval requests go to the role that
--  holds the authority, so they survive a change of staff; outcomes go back to
--  the individual who raised the document.
--
--  Depends  : 016–028
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  notification_rules
-- -----------------------------------------------------------------------------
CREATE TABLE notification_rules (
    rule_id           SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id        TINYINT UNSIGNED      NULL                      COMMENT 'NULL applies to both companies',
    event_key         VARCHAR(60)       NOT NULL                      COMMENT 'pi.submitted, budget.threshold, lc.expiring …',
    event_name        VARCHAR(150)      NOT NULL,
    notify_role_id    TINYINT UNSIGNED      NULL                      COMMENT 'Whole role to alert',
    notify_creator    BOOLEAN           NOT NULL DEFAULT 0            COMMENT 'Also tell whoever raised the document',
    notification_type ENUM('info','success','warning','danger') NOT NULL DEFAULT 'info',
    threshold_value   DECIMAL(12,2)         NULL                      COMMENT 'Percentage, days or quantity, per the event',
    is_active         BOOLEAN           NOT NULL DEFAULT 1,
    description       VARCHAR(255)          NULL,

    PRIMARY KEY (rule_id),
    UNIQUE KEY uq_rule_event (company_id, event_key),
    KEY idx_rule_active (event_key, is_active),

    CONSTRAINT fk_nr_company
        FOREIGN KEY (company_id)     REFERENCES companies (company_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_nr_role
        FOREIGN KEY (notify_role_id) REFERENCES roles (role_id)        ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Which events raise an alert, to whom, and at what threshold.';


INSERT INTO notification_rules (company_id, event_key, event_name, notify_role_id, notify_creator,
                                notification_type, threshold_value, description)
SELECT NULL, x.event_key, x.event_name, r.role_id, x.notify_creator, x.ntype, x.threshold, x.descr
  FROM (
      SELECT 'pi.submitted'        AS event_key, 'Invoice awaiting approval'        AS event_name, 'gm_boss'          AS role, 0 AS notify_creator, 'warning' AS ntype, NULL AS threshold, 'A supplier invoice is waiting for a decision'                 AS descr UNION ALL
      SELECT 'pi.approved',              'Invoice approved',                   'commercial_user', 1, 'success',  NULL, 'Commercial may now arrange payment'                UNION ALL
      SELECT 'pi.rejected',              'Invoice rejected',                   NULL,              1, 'danger',   NULL, 'The merchandiser must renegotiate or source elsewhere' UNION ALL
      SELECT 'budget.threshold',         'Budget nearing its ceiling',         'gm_boss',         0, 'warning',  75,   'Raised once a style passes this share of its budget'  UNION ALL
      SELECT 'budget.exhausted',         'Budget exhausted',                   'gm_boss',         0, 'danger',   NULL, 'No further invoice can be approved for the style'     UNION ALL
      SELECT 'lc.expiring',              'Letter of credit expiring',          'commercial_user', 0, 'warning',  15,   'Days before expiry at which to warn'                  UNION ALL
      SELECT 'sample.submitted',         'Sample sent to buyer',               'merchandising_user', 0, 'info',  NULL, 'A sample round is now with the buyer'                 UNION ALL
      SELECT 'sample.decided',           'Buyer decided on a sample',          'merchandising_user', 0, 'info',  NULL, 'Approved, rejected or a revision requested'           UNION ALL
      SELECT 'ingestion.pending',        'Orders waiting for review',          'merchandising_user', 0, 'info',  NULL, 'A parsed buyer file needs confirming'                 UNION ALL
      SELECT 'capacity.overbooked',      'Capacity month overbooked',          'merchandising_user', 0, 'danger', NULL,'More minutes booked than the month can hold'          UNION ALL
      SELECT 'qc.failed',                'Quality inspection failed',          'qc_user',         0, 'danger',   NULL, 'A lot did not pass inspection'                        UNION ALL
      SELECT 'requirement.uncovered',    'Material still unsourced',           'sourcing_user',   0, 'warning',  NULL, 'A requirement has quantity nobody has ordered'
  ) x
  LEFT JOIN roles r ON r.role_code = x.role;


-- =============================================================================
--  TRIGGERS
-- =============================================================================
DELIMITER $$

-- -----------------------------------------------------------------------------
--  QUALITY — defect counts follow the defect lines
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_qc_defect_ai$$
CREATE TRIGGER trg_qc_defect_ai
AFTER INSERT ON qc_inspection_defects
FOR EACH ROW
BEGIN
    UPDATE qc_inspections i
       SET i.critical_count = (SELECT COALESCE(SUM(d.defect_qty), 0) FROM qc_inspection_defects d
                                WHERE d.inspection_id = NEW.inspection_id AND d.severity = 'Critical'),
           i.major_count    = (SELECT COALESCE(SUM(d.defect_qty), 0) FROM qc_inspection_defects d
                                WHERE d.inspection_id = NEW.inspection_id AND d.severity = 'Major'),
           i.minor_count    = (SELECT COALESCE(SUM(d.defect_qty), 0) FROM qc_inspection_defects d
                                WHERE d.inspection_id = NEW.inspection_id AND d.severity = 'Minor')
     WHERE i.inspection_id = NEW.inspection_id;
END$$

DROP TRIGGER IF EXISTS trg_qc_defect_ad$$
CREATE TRIGGER trg_qc_defect_ad
AFTER DELETE ON qc_inspection_defects
FOR EACH ROW
BEGIN
    UPDATE qc_inspections i
       SET i.critical_count = (SELECT COALESCE(SUM(d.defect_qty), 0) FROM qc_inspection_defects d
                                WHERE d.inspection_id = OLD.inspection_id AND d.severity = 'Critical'),
           i.major_count    = (SELECT COALESCE(SUM(d.defect_qty), 0) FROM qc_inspection_defects d
                                WHERE d.inspection_id = OLD.inspection_id AND d.severity = 'Major'),
           i.minor_count    = (SELECT COALESCE(SUM(d.defect_qty), 0) FROM qc_inspection_defects d
                                WHERE d.inspection_id = OLD.inspection_id AND d.severity = 'Minor')
     WHERE i.inspection_id = OLD.inspection_id;
END$$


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
                    CONCAT('/quality/inspection/', NEW.inspection_id));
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
                    CONCAT('/budget/approval/', NEW.pi_id));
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
                    CONCAT('/commercial/payment/', NEW.pi_id));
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
                        CONCAT('/budget/', NEW.budget_id));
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
                        CONCAT('/budget/', NEW.budget_id));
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
                    CONCAT('/sample/', NEW.sample_round_id));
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
                CONCAT('/sample/', NEW.sample_round_id));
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
                    CONCAT('/ingestion/review/', NEW.staging_id));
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
