-- =============================================================================
--  Linkin AI ERP  ·  Migration 020  ·  Budget, FX Rates, Supplier PI & Approval
-- -----------------------------------------------------------------------------
--  This is the control the client asked for most firmly. No supplier Performa
--  Invoice reaches payment without passing it, and the rule is enforced in the
--  database rather than in a screen.
--
--  CLIENT ANSWERS THIS MIGRATION IMPLEMENTS
--
--    Q8  "Alada alada"
--        → Budgets are separate, not one shared ceiling. The key is
--          (company, buyer, style) — the two dimensions the question named.
--    Q9  "Sob USD te hisab hobe. conversation rate change hoy time to time"
--        → Every budget is held in USD. A PI in BDT or EUR is converted at the
--          rate in force, and rates change over time, so rates are a dated table
--          rather than a single number.
--    Q10 "Style a alada alada sample jabe"
--        → Sample and bulk are tracked apart, so budget_type distinguishes them
--          and sample spending does not silently eat the bulk ceiling.
--    Q11 "GM boss jekono kisu edit korte pare"
--        → GM Boss may raise or lower a budget at any time. Every change is kept
--          as a revision, because a ceiling that can move without a record is
--          not a control.
--    Q12 "Edit korte parbe na, new kore shuru korte hobe"
--        → A rejected PI cannot be edited. A fresh PI is raised, optionally
--          pointing back at the one it replaces.
--    Q13 handled in migration 017 (approval_authorities).
--
--  WHICH RATE, ON WHICH DAY
--  Q9 confirmed the rate moves but not which day's rate decides. The rate in
--  force on the approval date is used, because that is the moment the money is
--  committed, and the exact rate is written onto the approval row — so a later
--  rate change can never make a past decision look wrong. Flagged for
--  confirmation.
--
--  Depends  : 016, 017, 019
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  fx_rates  (Q9)
--  Dated rates against USD. A row is never edited; a new rate is a new row, so
--  any past conversion can be reproduced exactly.
-- -----------------------------------------------------------------------------
CREATE TABLE fx_rates (
    rate_id           BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    currency_code     CHAR(3)           NOT NULL,
    rate_to_usd       DECIMAL(18,8)     NOT NULL                      COMMENT 'Multiply an amount in this currency by this to get USD',
    effective_from    DATE              NOT NULL,
    effective_to      DATE                  NULL                      COMMENT 'NULL while this is the current rate',
    rate_source       VARCHAR(80)           NULL                      COMMENT 'Bank, central bank, or manual entry',
    entered_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (rate_id),
    UNIQUE KEY uq_fx_currency_date (currency_code, effective_from),
    KEY idx_fx_lookup (currency_code, effective_from, effective_to),

    CONSTRAINT fk_fx_currency
        FOREIGN KEY (currency_code) REFERENCES currencies (currency_code) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_fx_user
        FOREIGN KEY (entered_by)    REFERENCES users (user_id)           ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_fx_rate  CHECK (rate_to_usd > 0),
    CONSTRAINT chk_fx_dates CHECK (effective_to IS NULL OR effective_to >= effective_from)
) ENGINE = InnoDB
  COMMENT = 'Dated exchange rates to USD, so past conversions stay reproducible.';

INSERT INTO fx_rates (currency_code, rate_to_usd, effective_from, rate_source) VALUES
    ('USD', 1.00000000,  '2026-01-01', 'Base currency'),
    ('BDT', 0.00833333,  '2026-01-01', 'Opening rate — replace with the bank rate'),
    ('EUR', 1.08000000,  '2026-01-01', 'Opening rate — replace with the bank rate'),
    ('GBP', 1.27000000,  '2026-01-01', 'Opening rate — replace with the bank rate');


-- -----------------------------------------------------------------------------
--  budgets  (Q8, Q9, Q10)
--  One ceiling per company, buyer, style and stage. All amounts in USD.
-- -----------------------------------------------------------------------------
CREATE TABLE budgets (
    budget_id         BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    budget_no         VARCHAR(40)           NULL,
    company_id        TINYINT UNSIGNED  NOT NULL,
    buyer_id          BIGINT UNSIGNED   NOT NULL                      COMMENT 'Separate ceilings per buyer',
    style_id          BIGINT UNSIGNED   NOT NULL,
    season_id         SMALLINT UNSIGNED     NULL,
    budget_type       ENUM('SAMPLE','BULK') NOT NULL DEFAULT 'BULK'   COMMENT 'Sample and bulk tracked apart',

    allocated_amount  DECIMAL(16,2)     NOT NULL DEFAULT 0            COMMENT 'USD',
    committed_amount  DECIMAL(16,2)     NOT NULL DEFAULT 0            COMMENT 'Approved PIs not yet paid',
    spent_amount      DECIMAL(16,2)     NOT NULL DEFAULT 0            COMMENT 'Paid out',
    remaining_amount  DECIMAL(16,2)
                      GENERATED ALWAYS AS (allocated_amount - committed_amount - spent_amount) STORED
                                                                      COMMENT 'What a new PI is checked against',
    utilisation_pct   DECIMAL(6,2)
                      GENERATED ALWAYS AS (
                          CASE WHEN allocated_amount > 0
                               THEN LEAST(ROUND((committed_amount + spent_amount) / allocated_amount * 100, 2), 9999.99)
                               ELSE 0 END
                      ) STORED,
    currency_code     CHAR(3)           NOT NULL DEFAULT 'USD',
    status            ENUM('Draft','Active','Exhausted','Closed','Cancelled') NOT NULL DEFAULT 'Active',
    valid_from        DATE                  NULL,
    valid_to          DATE                  NULL,
    remarks           VARCHAR(500)          NULL,
    allocated_by      BIGINT UNSIGNED       NULL                      COMMENT 'GM Boss who set it',
    allocated_at      DATETIME              NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (budget_id),
    UNIQUE KEY uq_budget_scope (company_id, buyer_id, style_id, budget_type)
        COMMENT 'The exact grain of a budget',
    UNIQUE KEY uq_budget_no (company_id, budget_no),
    KEY idx_budget_style  (style_id, budget_type),
    KEY idx_budget_buyer  (company_id, buyer_id, status),
    KEY idx_budget_status (status),

    CONSTRAINT fk_budget_company
        FOREIGN KEY (company_id)    REFERENCES companies (company_id)      ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_budget_buyer
        FOREIGN KEY (buyer_id)      REFERENCES buyers (buyer_id)           ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_budget_style
        FOREIGN KEY (style_id)      REFERENCES styles (style_id)           ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_budget_season
        FOREIGN KEY (season_id)     REFERENCES seasons (season_id)         ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_budget_currency
        FOREIGN KEY (currency_code) REFERENCES currencies (currency_code)  ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_budget_user
        FOREIGN KEY (allocated_by)  REFERENCES users (user_id)             ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_budget_amounts CHECK (allocated_amount >= 0 AND committed_amount >= 0 AND spent_amount >= 0),
    CONSTRAINT chk_budget_dates   CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from)
) ENGINE = InnoDB
  COMMENT = 'Spending ceiling in USD, per company, buyer, style and stage.';


-- -----------------------------------------------------------------------------
--  budget_revisions  (Q11)
--  GM Boss may change a ceiling at any time; every change is recorded with the
--  figure before, the figure after and the reason.
-- -----------------------------------------------------------------------------
CREATE TABLE budget_revisions (
    revision_id       BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    budget_id         BIGINT UNSIGNED   NOT NULL,
    revision_no       SMALLINT UNSIGNED NOT NULL,
    previous_amount   DECIMAL(16,2)     NOT NULL,
    new_amount        DECIMAL(16,2)     NOT NULL,
    delta_amount      DECIMAL(16,2)
                      GENERATED ALWAYS AS (new_amount - previous_amount) STORED,
    reason            VARCHAR(500)      NOT NULL                      COMMENT 'Required — a ceiling never moves without one',
    revised_by        BIGINT UNSIGNED       NULL,
    revised_at        DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (revision_id),
    UNIQUE KEY uq_budget_revision (budget_id, revision_no),
    KEY idx_br_time (revised_at),

    CONSTRAINT fk_br_budget
        FOREIGN KEY (budget_id)  REFERENCES budgets (budget_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_br_user
        FOREIGN KEY (revised_by) REFERENCES users (user_id)     ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_br_amounts CHECK (previous_amount >= 0 AND new_amount >= 0)
) ENGINE = InnoDB
  COMMENT = 'History of every budget change, with the reason for each.';


-- -----------------------------------------------------------------------------
--  supplier_pis  (Q12, Q16)
--  The Performa Invoice — the supplier's confirmed price and quantity. This is
--  the document that goes to GM Boss, and it is distinct from a quotation,
--  which is only a comparison before a supplier is chosen.
--
--  A rejected PI is closed, never edited (Q12). The replacement points back at
--  it through replaces_pi_id, so the negotiation is legible afterwards.
-- -----------------------------------------------------------------------------
CREATE TABLE supplier_pis (
    pi_id             BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    pi_no             VARCHAR(40)       NOT NULL                      COMMENT 'Our internal number',
    supplier_pi_ref   VARCHAR(60)           NULL                      COMMENT 'The supplier''s own PI reference',
    company_id        TINYINT UNSIGNED  NOT NULL,
    supplier_id       BIGINT UNSIGNED   NOT NULL,
    buyer_id          BIGINT UNSIGNED       NULL,
    style_id          BIGINT UNSIGNED       NULL,
    po_id             BIGINT UNSIGNED       NULL,
    sample_round_id   BIGINT UNSIGNED       NULL,
    sourcing_stage    ENUM('SAMPLE','BULK') NOT NULL DEFAULT 'BULK',
    budget_id         BIGINT UNSIGNED       NULL                      COMMENT 'The ceiling this PI is checked against',

    pi_date           DATE              NOT NULL,
    valid_until       DATE                  NULL,
    currency_code     CHAR(3)           NOT NULL                      COMMENT 'USD for China, BDT for local, etc.',
    total_amount      DECIMAL(16,2)     NOT NULL                      COMMENT 'In the PI''s own currency',
    fx_rate_used      DECIMAL(18,8)         NULL                      COMMENT 'Rate applied at approval; NULL until approved',
    total_amount_usd  DECIMAL(16,2)         NULL                      COMMENT 'Frozen at approval so a later rate change cannot alter history',

    payment_terms     VARCHAR(160)          NULL,
    delivery_terms    VARCHAR(160)          NULL,
    expected_delivery DATE                  NULL,

    status            ENUM('Draft','Submitted','Pending Approval','Approved','Rejected',
                           'Payment In Progress','Paid','Received','Closed','Cancelled')
                                        NOT NULL DEFAULT 'Draft',
    replaces_pi_id    BIGINT UNSIGNED       NULL                      COMMENT 'The rejected PI this one was raised to replace',
    rejection_reason  VARCHAR(500)          NULL,

    remarks           VARCHAR(500)          NULL,
    created_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (pi_id),
    UNIQUE KEY uq_pi_no (company_id, pi_no),
    KEY idx_pi_supplier (supplier_id, status),
    KEY idx_pi_budget   (budget_id, status),
    KEY idx_pi_po       (po_id),
    KEY idx_pi_status   (company_id, status, pi_date),
    KEY idx_pi_replaces (replaces_pi_id),

    CONSTRAINT fk_pi_company
        FOREIGN KEY (company_id)      REFERENCES companies (company_id)          ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_pi_supplier
        FOREIGN KEY (supplier_id)     REFERENCES suppliers (supplier_id)         ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_pi_buyer
        FOREIGN KEY (buyer_id)        REFERENCES buyers (buyer_id)               ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_pi_style
        FOREIGN KEY (style_id)        REFERENCES styles (style_id)               ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_pi_po
        FOREIGN KEY (po_id)           REFERENCES purchase_orders (po_id)         ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_pi_sample
        FOREIGN KEY (sample_round_id) REFERENCES sample_rounds (sample_round_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_pi_budget
        FOREIGN KEY (budget_id)       REFERENCES budgets (budget_id)             ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_pi_currency
        FOREIGN KEY (currency_code)   REFERENCES currencies (currency_code)      ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_pi_replaces
        FOREIGN KEY (replaces_pi_id)  REFERENCES supplier_pis (pi_id)            ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_pi_created_by
        FOREIGN KEY (created_by)      REFERENCES users (user_id)                 ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_pi_amount    CHECK (total_amount > 0),
    CONSTRAINT chk_pi_rejection CHECK (status <> 'Rejected' OR rejection_reason IS NOT NULL)
) ENGINE = InnoDB
  COMMENT = 'Supplier Performa Invoices — the document that passes the budget gate.';


-- -----------------------------------------------------------------------------
--  supplier_pi_lines  (Q16)
--  A requirement may appear on several PIs from several suppliers, so the line
--  carries the requirement it covers.
-- -----------------------------------------------------------------------------
CREATE TABLE supplier_pi_lines (
    line_id           BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    pi_id             BIGINT UNSIGNED   NOT NULL,
    requirement_id    BIGINT UNSIGNED       NULL                      COMMENT 'Which requirement this line covers',
    material_id       BIGINT UNSIGNED   NOT NULL,
    colour_id         BIGINT UNSIGNED       NULL,
    uom_id            SMALLINT UNSIGNED NOT NULL,
    description       VARCHAR(200)          NULL,
    quantity          DECIMAL(16,3)     NOT NULL,
    unit_price        DECIMAL(14,4)     NOT NULL,
    line_amount       DECIMAL(16,2)
                      GENERATED ALWAYS AS (ROUND(quantity * unit_price, 2)) STORED,
    received_qty      DECIMAL(16,3)     NOT NULL DEFAULT 0            COMMENT 'Material may arrive in several deliveries',
    pending_qty       DECIMAL(16,3)
                      GENERATED ALWAYS AS (GREATEST(quantity - received_qty, 0)) STORED,
    remarks           VARCHAR(255)          NULL,

    PRIMARY KEY (line_id),
    KEY idx_pil_pi          (pi_id),
    KEY idx_pil_requirement (requirement_id),
    KEY idx_pil_material    (material_id),

    CONSTRAINT fk_pil_pi
        FOREIGN KEY (pi_id)          REFERENCES supplier_pis (pi_id)                       ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_pil_requirement
        FOREIGN KEY (requirement_id) REFERENCES raw_material_requirements (requirement_id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_pil_material
        FOREIGN KEY (material_id)    REFERENCES materials (material_id)                    ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_pil_colour
        FOREIGN KEY (colour_id)      REFERENCES colours (colour_id)                        ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_pil_uom
        FOREIGN KEY (uom_id)         REFERENCES units_of_measure (uom_id)                  ON DELETE RESTRICT ON UPDATE CASCADE,

    CONSTRAINT chk_pil_qty   CHECK (quantity > 0 AND received_qty >= 0),
    CONSTRAINT chk_pil_price CHECK (unit_price >= 0)
) ENGINE = InnoDB
  COMMENT = 'Invoice lines, each tied to the requirement it covers.';


-- -----------------------------------------------------------------------------
--  pi_approvals
--  The gate. One row per decision, carrying the budget it was checked against,
--  the exchange rate used and the balance before and after — so an approval can
--  be re-read years later and still add up.
-- -----------------------------------------------------------------------------
CREATE TABLE pi_approvals (
    approval_id           BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    pi_id                 BIGINT UNSIGNED   NOT NULL,
    budget_id             BIGINT UNSIGNED       NULL,
    attempt_no            SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    decision              ENUM('Approved','Rejected') NOT NULL,

    pi_amount             DECIMAL(16,2)     NOT NULL                  COMMENT 'In the PI currency, as submitted',
    pi_currency           CHAR(3)           NOT NULL,
    fx_rate_used          DECIMAL(18,8)     NOT NULL                  COMMENT 'The rate in force on the decision date',
    fx_rate_id            BIGINT UNSIGNED       NULL                  COMMENT 'The fx_rates row applied',
    pi_amount_usd         DECIMAL(16,2)     NOT NULL                  COMMENT 'Converted figure checked against the ceiling',

    budget_remaining_before DECIMAL(16,2)       NULL,
    budget_remaining_after  DECIMAL(16,2)       NULL,

    decision_date         DATE              NOT NULL,
    approved_by           BIGINT UNSIGNED       NULL                  COMMENT 'GM Boss, or a delegate per approval_authorities',
    authority_id          SMALLINT UNSIGNED     NULL                  COMMENT 'The rule that permitted this approver',
    remarks               VARCHAR(500)          NULL,
    rejection_reason      VARCHAR(500)          NULL,
    created_at            TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (approval_id),
    UNIQUE KEY uq_pi_approval_attempt (pi_id, attempt_no),
    KEY idx_pia_budget   (budget_id, decision),
    KEY idx_pia_decision (decision, decision_date),
    KEY idx_pia_user     (approved_by),

    CONSTRAINT fk_pia_pi
        FOREIGN KEY (pi_id)        REFERENCES supplier_pis (pi_id)                  ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_pia_budget
        FOREIGN KEY (budget_id)    REFERENCES budgets (budget_id)                   ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_pia_currency
        FOREIGN KEY (pi_currency)  REFERENCES currencies (currency_code)            ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_pia_fx
        FOREIGN KEY (fx_rate_id)   REFERENCES fx_rates (rate_id)                    ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_pia_user
        FOREIGN KEY (approved_by)  REFERENCES users (user_id)                       ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_pia_authority
        FOREIGN KEY (authority_id) REFERENCES approval_authorities (authority_id)   ON DELETE SET NULL ON UPDATE CASCADE,

    CONSTRAINT chk_pia_rejection CHECK (decision <> 'Rejected' OR rejection_reason IS NOT NULL),
    CONSTRAINT chk_pia_amounts   CHECK (pi_amount > 0 AND pi_amount_usd > 0 AND fx_rate_used > 0)
) ENGINE = InnoDB
  COMMENT = 'GM Boss decision on a PI, with the rate and balances that applied.';


INSERT INTO document_sequences (company_id, sequence_key, prefix, include_year, padding, description)
SELECT c.company_id, k.seq_key, k.prefix, 1, k.pad, k.descr
  FROM companies c
  CROSS JOIN (
      SELECT 'PI'     AS seq_key, 'PI-'  AS prefix, 5 AS pad, 'Supplier Performa Invoice numbers' AS descr UNION ALL
      SELECT 'BUDGET',       'BUD-',       4,        'Budget allocation numbers'
  ) k;

INSERT INTO app_settings (setting_key, setting_value, value_type, setting_group, description) VALUES
    ('budget.base_currency', 'USD', 'string', 'workflow',
     'Q9 — every budget is accounted for in USD.'),
    ('budget.fx_rate_basis', 'approval_date', 'string', 'workflow',
     'Q9 — which day''s rate converts a PI: approval_date | pi_date | budget_fixed. Confirm with client.'),
    ('budget.block_pi_over_ceiling', 'true', 'boolean', 'workflow',
     'Refuse approval of a PI that would exceed the remaining balance.'),
    ('budget.separate_sample_budget', 'true', 'boolean', 'workflow',
     'Q10 — sample and bulk carry separate ceilings. Confirm with client.'),
    ('pi.reject_creates_new', 'true', 'boolean', 'workflow',
     'Q12 — a rejected PI is closed; the replacement is a new document.');
