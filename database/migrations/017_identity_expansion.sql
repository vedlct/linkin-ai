-- =============================================================================
--  Linkin AI ERP  ·  Migration 017  ·  Identity Expansion
-- -----------------------------------------------------------------------------
--  CLIENT ANSWERS THIS MIGRATION IMPLEMENTS
--
--    Q3  "2 company te thakbe. common user hoite pare"
--        → A user may hold access to one company or both. So the link between
--          user and company is a table, not a column.
--    Q32 "Sobar alda account thakbe. alada role thakbe"
--        → Every person gets their own account and their own role. Quality
--          Control, Commercial and GM Boss become roles in their own right
--          rather than being folded into Yarn, Store or Merchandising.
--    Q13 "Aro thakte pare. apatato GM boss"
--        → GM Boss approves today, but others may later. Approval authority is
--          therefore data: a rule table seeded with one row, extendable without
--          a schema change.
--
--  Depends  : 016
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  New roles and modules (Q32)
-- -----------------------------------------------------------------------------
INSERT INTO roles (role_code, role_name, description) VALUES
    ('gm_boss',        'GM Boss',        'Sets per-style budgets and approves supplier Performa Invoices'),
    ('commercial_user','Commercial User','Handles LC, RTGS payment, material receipt and export shipment'),
    ('qc_user',        'QC User',        'Quality control across yarn, accessories and production'),
    ('sourcing_user',  'Sourcing User',  'Raw material requirement, supplier sourcing and PI intake');

INSERT INTO modules (module_key, module_name, base_route, sort_order) VALUES
    ('sample',     'Sample',     '/sample/dashboard',     7),
    ('sourcing',   'Sourcing',   '/sourcing/dashboard',   8),
    ('budget',     'Budget',     '/budget/dashboard',     9),
    ('commercial', 'Commercial', '/commercial/dashboard', 10),
    ('quality',    'Quality',    '/quality/dashboard',    11),
    ('capacity',   'Capacity',   '/capacity/planning',    12);

-- Super admin keeps everything.
INSERT INTO role_modules (role_id, module_id, can_read, can_write)
SELECT r.role_id, m.module_id, 1, 1
  FROM roles r CROSS JOIN modules m
 WHERE r.role_code = 'super_admin'
   AND NOT EXISTS (SELECT 1 FROM role_modules rm
                    WHERE rm.role_id = r.role_id AND rm.module_id = m.module_id);

INSERT INTO role_modules (role_id, module_id, can_read, can_write)
SELECT r.role_id, m.module_id, 1, x.can_write
  FROM (
      SELECT 'gm_boss'         AS role, 'dashboard'   AS module_key, 0 AS can_write UNION ALL
      SELECT 'gm_boss',              'budget',      1 UNION ALL
      SELECT 'gm_boss',              'reports',     0 UNION ALL
      SELECT 'commercial_user',      'dashboard',   0 UNION ALL
      SELECT 'commercial_user',      'commercial',  1 UNION ALL
      SELECT 'qc_user',              'dashboard',   0 UNION ALL
      SELECT 'qc_user',              'quality',     1 UNION ALL
      SELECT 'sourcing_user',        'dashboard',   0 UNION ALL
      SELECT 'sourcing_user',        'sourcing',    1 UNION ALL
      SELECT 'merchandising_user',   'sample',      1 UNION ALL
      SELECT 'merchandising_user',   'sourcing',    1 UNION ALL
      SELECT 'merchandising_user',   'capacity',    1 UNION ALL
      SELECT 'design_user',          'sample',      1 UNION ALL
      SELECT 'management_user',      'budget',      0 UNION ALL
      SELECT 'management_user',      'capacity',    0
  ) x
  JOIN roles   r ON r.role_code  = x.role
  JOIN modules m ON m.module_key = x.module_key;


-- -----------------------------------------------------------------------------
--  user_companies  (Q3)
--  Replaces the idea of one company per user. A person with access to both
--  works in one at a time; is_default decides where they land at sign-in.
-- -----------------------------------------------------------------------------
CREATE TABLE user_companies (
    user_id           BIGINT UNSIGNED   NOT NULL,
    company_id        TINYINT UNSIGNED  NOT NULL,
    is_default        BOOLEAN           NOT NULL DEFAULT 0            COMMENT 'Company selected at sign-in',
    role_id           TINYINT UNSIGNED      NULL                      COMMENT 'Optional per-company role override',
    granted_by        BIGINT UNSIGNED       NULL,
    granted_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (user_id, company_id),
    KEY idx_uc_company (company_id),

    CONSTRAINT fk_uc_user
        FOREIGN KEY (user_id)    REFERENCES users (user_id)         ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_uc_company
        FOREIGN KEY (company_id) REFERENCES companies (company_id)  ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_uc_role
        FOREIGN KEY (role_id)    REFERENCES roles (role_id)         ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_uc_granted_by
        FOREIGN KEY (granted_by) REFERENCES users (user_id)         ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Which companies each user may work in; a user may hold one or both.';

-- Existing users get both companies, BWSL as the default.
INSERT INTO user_companies (user_id, company_id, is_default)
SELECT u.user_id, c.company_id, IF(c.company_code = 'BWSL', 1, 0)
  FROM users u CROSS JOIN companies c;

-- The signed-in company travels on the session, so a user who holds both
-- cannot see one company's data while acting in the other.
ALTER TABLE user_sessions
    ADD COLUMN active_company_id TINYINT UNSIGNED NULL
        COMMENT 'Company this session is operating in' AFTER user_id,
    ADD KEY idx_sessions_company (active_company_id),
    ADD CONSTRAINT fk_sessions_company
        FOREIGN KEY (active_company_id) REFERENCES companies (company_id) ON DELETE RESTRICT ON UPDATE CASCADE;


-- -----------------------------------------------------------------------------
--  approval_authorities  (Q13 — "Aro thakte pare. apatato GM boss")
--  Who may approve what, and up to what value. Seeded with GM Boss alone and
--  no ceiling, which is today's rule; adding a delegate later is an INSERT.
-- -----------------------------------------------------------------------------
CREATE TABLE approval_authorities (
    authority_id      SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id        TINYINT UNSIGNED      NULL                      COMMENT 'NULL = applies to both companies',
    approval_type     ENUM('supplier_pi','budget_allocation','budget_revision','sample_release')
                                        NOT NULL,
    role_id           TINYINT UNSIGNED      NULL                      COMMENT 'Role permitted to approve',
    user_id           BIGINT UNSIGNED       NULL                      COMMENT 'Or one named person',
    max_amount_usd    DECIMAL(16,2)         NULL                      COMMENT 'NULL = no ceiling',
    buyer_id          BIGINT UNSIGNED       NULL                      COMMENT 'NULL = any buyer',
    priority          SMALLINT UNSIGNED NOT NULL DEFAULT 100          COMMENT 'Lowest matching rule wins',
    is_active         BOOLEAN           NOT NULL DEFAULT 1,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (authority_id),
    KEY idx_authority_lookup (approval_type, is_active, priority),
    KEY idx_authority_company (company_id),

    CONSTRAINT fk_authority_company
        FOREIGN KEY (company_id) REFERENCES companies (company_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    -- RESTRICT, not CASCADE: MySQL forbids a CHECK on a column carrying a
    -- referential action, and chk_authority_who -- which guarantees every rule
    -- names either a role or a person -- matters more. Neither roles nor users
    -- are ever hard-deleted anyway (users carry deleted_at).
    CONSTRAINT fk_authority_role
        FOREIGN KEY (role_id)    REFERENCES roles (role_id)        ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_authority_user
        FOREIGN KEY (user_id)    REFERENCES users (user_id)        ON DELETE RESTRICT ON UPDATE RESTRICT,
    CONSTRAINT fk_authority_buyer
        FOREIGN KEY (buyer_id)   REFERENCES buyers (buyer_id)      ON DELETE CASCADE  ON UPDATE CASCADE,

    CONSTRAINT chk_authority_who   CHECK (role_id IS NOT NULL OR user_id IS NOT NULL),
    CONSTRAINT chk_authority_limit CHECK (max_amount_usd IS NULL OR max_amount_usd > 0)
) ENGINE = InnoDB
  COMMENT = 'Who may approve what, and up to what value.';

INSERT INTO approval_authorities (company_id, approval_type, role_id, max_amount_usd, priority)
SELECT NULL, t.approval_type, r.role_id, NULL, 10
  FROM (SELECT 'supplier_pi' AS approval_type UNION ALL
        SELECT 'budget_allocation'          UNION ALL
        SELECT 'budget_revision') t
  JOIN roles r ON r.role_code = 'gm_boss';
