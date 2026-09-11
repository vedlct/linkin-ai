-- =============================================================================
--  Linkin AI ERP  ·  Migration 001  ·  Identity & Access Control
-- -----------------------------------------------------------------------------
--  Creates the database and the authentication / authorisation foundation:
--  roles, the department modules each role may open, user accounts, sessions,
--  and password-recovery tokens.
--
--  Target   : MySQL 8.0.16+ (CHECK constraints are enforced from 8.0.16)
--  Engine   : InnoDB          Charset : utf8mb4 / utf8mb4_unicode_ci
--  Depends  : —
-- =============================================================================

CREATE DATABASE IF NOT EXISTS `linkin_ai_erp`
    DEFAULT CHARACTER SET utf8mb4
    DEFAULT COLLATE       utf8mb4_unicode_ci;

USE `linkin_ai_erp`;

SET NAMES utf8mb4;
SET SESSION sql_mode = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION,ERROR_FOR_DIVISION_BY_ZERO';


-- -----------------------------------------------------------------------------
--  roles
--  The six fixed system roles. Stored as rows (not an ENUM) so that role
--  metadata can be edited and new roles added without a schema migration.
-- -----------------------------------------------------------------------------
CREATE TABLE roles (
    role_id           TINYINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    role_code         VARCHAR(40)       NOT NULL                      COMMENT 'Stable machine key, e.g. merchandising_user',
    role_name         VARCHAR(80)       NOT NULL                      COMMENT 'Label shown in the UI',
    description       VARCHAR(255)          NULL,
    is_system_role    BOOLEAN           NOT NULL DEFAULT 1            COMMENT '1 = shipped with the product and must not be deleted',
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (role_id),
    UNIQUE KEY uq_roles_code (role_code)
) ENGINE = InnoDB
  COMMENT = 'System roles that govern module access.';


-- -----------------------------------------------------------------------------
--  modules
--  The department workspaces of the application. module_key matches the
--  AppModuleKey union used by the frontend navigation.
-- -----------------------------------------------------------------------------
CREATE TABLE modules (
    module_id         TINYINT UNSIGNED  NOT NULL AUTO_INCREMENT,
    module_key        VARCHAR(40)       NOT NULL                      COMMENT 'dashboard | merchandise | design | yarn | store | reports',
    module_name       VARCHAR(80)       NOT NULL,
    base_route        VARCHAR(120)          NULL                      COMMENT 'Default landing route for the module',
    sort_order        SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    is_active         BOOLEAN           NOT NULL DEFAULT 1,

    PRIMARY KEY (module_id),
    UNIQUE KEY uq_modules_key (module_key)
) ENGINE = InnoDB
  COMMENT = 'Department modules available in the application shell.';


-- -----------------------------------------------------------------------------
--  role_modules
--  Default module access per role (many-to-many).
-- -----------------------------------------------------------------------------
CREATE TABLE role_modules (
    role_id           TINYINT UNSIGNED  NOT NULL,
    module_id         TINYINT UNSIGNED  NOT NULL,
    can_read          BOOLEAN           NOT NULL DEFAULT 1,
    can_write         BOOLEAN           NOT NULL DEFAULT 1            COMMENT '0 for read-only roles such as Management',

    PRIMARY KEY (role_id, module_id),
    KEY idx_role_modules_module (module_id),

    CONSTRAINT fk_role_modules_role
        FOREIGN KEY (role_id)   REFERENCES roles (role_id)     ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_role_modules_module
        FOREIGN KEY (module_id) REFERENCES modules (module_id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Which modules each role may open, and at what access level.';


-- -----------------------------------------------------------------------------
--  users
--  Every person who can sign in. Soft-deleted (deleted_at) so that historical
--  records created_by a departed user remain attributable.
-- -----------------------------------------------------------------------------
CREATE TABLE users (
    user_id           BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    employee_code     VARCHAR(30)           NULL                      COMMENT 'Optional HR reference',
    full_name         VARCHAR(120)      NOT NULL,
    email             VARCHAR(160)      NOT NULL                      COMMENT 'Login identifier',
    password_hash     VARCHAR(255)      NOT NULL                      COMMENT 'bcrypt / Argon2id digest — never a plaintext password',
    role_id           TINYINT UNSIGNED  NOT NULL,
    department        VARCHAR(80)           NULL,
    designation       VARCHAR(80)           NULL,
    phone             VARCHAR(30)           NULL,
    avatar_url        VARCHAR(255)          NULL,
    status            ENUM('active','inactive','locked')
                                        NOT NULL DEFAULT 'active',
    failed_login_count SMALLINT UNSIGNED NOT NULL DEFAULT 0           COMMENT 'Reset to 0 on a successful sign-in',
    last_login_at     DATETIME              NULL,
    password_changed_at DATETIME            NULL,
    created_by        BIGINT UNSIGNED       NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    deleted_at        DATETIME              NULL                      COMMENT 'Soft delete; NULL while the account exists',

    PRIMARY KEY (user_id),
    UNIQUE KEY uq_users_email (email),
    UNIQUE KEY uq_users_employee_code (employee_code),
    KEY idx_users_role (role_id),
    KEY idx_users_status (status),
    KEY idx_users_deleted (deleted_at),

    CONSTRAINT fk_users_role
        FOREIGN KEY (role_id)    REFERENCES roles (role_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_users_created_by
        FOREIGN KEY (created_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'User accounts across all departments.';


-- -----------------------------------------------------------------------------
--  user_module_overrides
--  Per-user exceptions layered on top of the role default. Used sparingly,
--  e.g. to give one merchandiser read access to the Management reports.
-- -----------------------------------------------------------------------------
CREATE TABLE user_module_overrides (
    user_id           BIGINT UNSIGNED   NOT NULL,
    module_id         TINYINT UNSIGNED  NOT NULL,
    is_granted        BOOLEAN           NOT NULL DEFAULT 1            COMMENT '1 = grant in addition to role, 0 = revoke despite role',
    granted_by        BIGINT UNSIGNED       NULL,
    granted_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (user_id, module_id),
    KEY idx_umo_module (module_id),

    CONSTRAINT fk_umo_user
        FOREIGN KEY (user_id)    REFERENCES users (user_id)     ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_umo_module
        FOREIGN KEY (module_id)  REFERENCES modules (module_id) ON DELETE CASCADE  ON UPDATE CASCADE,
    CONSTRAINT fk_umo_granted_by
        FOREIGN KEY (granted_by) REFERENCES users (user_id)     ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Per-user grants/revocations that override the role default.';


-- -----------------------------------------------------------------------------
--  user_sessions
--  One row per issued token pair. Only hashes are stored, so a database leak
--  does not yield usable session tokens.
-- -----------------------------------------------------------------------------
CREATE TABLE user_sessions (
    session_id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id             BIGINT UNSIGNED NOT NULL,
    access_token_hash   CHAR(64)        NOT NULL                      COMMENT 'SHA-256 of the issued access token',
    refresh_token_hash  CHAR(64)        NOT NULL                      COMMENT 'SHA-256 of the issued refresh token',
    issued_at           DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at          DATETIME        NOT NULL,
    last_seen_at        DATETIME            NULL,
    revoked_at          DATETIME            NULL                      COMMENT 'Set on explicit sign-out or forced revocation',
    ip_address          VARCHAR(45)         NULL                      COMMENT 'IPv4 or IPv6',
    user_agent          VARCHAR(255)        NULL,

    PRIMARY KEY (session_id),
    UNIQUE KEY uq_sessions_access_token  (access_token_hash),
    UNIQUE KEY uq_sessions_refresh_token (refresh_token_hash),
    KEY idx_sessions_user    (user_id, revoked_at),
    KEY idx_sessions_expires (expires_at),

    CONSTRAINT fk_sessions_user
        FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT chk_sessions_expiry CHECK (expires_at > issued_at)
) ENGINE = InnoDB
  COMMENT = 'Active and historical sign-in sessions.';


-- -----------------------------------------------------------------------------
--  password_reset_tokens
--  Single-use, time-limited password recovery links.
-- -----------------------------------------------------------------------------
CREATE TABLE password_reset_tokens (
    token_id          BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
    user_id           BIGINT UNSIGNED   NOT NULL,
    token_hash        CHAR(64)          NOT NULL                      COMMENT 'SHA-256 of the emailed token',
    expires_at        DATETIME          NOT NULL,
    used_at           DATETIME              NULL                      COMMENT 'Set the moment the token is redeemed',
    requested_ip      VARCHAR(45)           NULL,
    created_at        TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (token_id),
    UNIQUE KEY uq_prt_token (token_hash),
    KEY idx_prt_user (user_id, used_at),

    CONSTRAINT fk_prt_user
        FOREIGN KEY (user_id) REFERENCES users (user_id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Single-use password reset tokens.';
