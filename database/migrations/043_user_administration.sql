-- =============================================================================
--  Linkin AI ERP  ·  Migration 043  ·  Administering People
-- -----------------------------------------------------------------------------
--  WHAT WAS ALREADY HERE
--
--  Almost all of it. Migration 001 built roles, modules, role_modules and
--  user_module_overrides; 016 added user_companies. Permissions have been
--  resolved and enforced on every request since. What was missing was a way for
--  the client to work any of it without a developer and a MySQL prompt: no
--  screen to add a starter, no way to change what a role opens, no way to unlock
--  the account that locked itself out at five wrong passwords — which happened,
--  and left the client unable to sign in at all.
--
--  So this adds what administering people needs, and no more.
--
--  1. AN OVERRIDE CAN BE READ-ONLY
--     An override could grant or revoke, and a grant meant read and write. The
--     real request is narrower: let the QC manager see the merchandise module
--     without letting him change an order. can_write says which.
--
--  2. A PASSWORD SET BY SOMEBODY ELSE IS TEMPORARY
--     An administrator setting a password knows it, so it is not yet a secret
--     between the system and the person. must_change_password says so, and the
--     screen asks for a new one at the next sign-in.
--
--  3. THE LAST ADMINISTRATOR CANNOT BE REMOVED
--     Deactivating, deleting or demoting the only remaining administrator locks
--     everybody out of the thing that could put it right. Enforced here rather
--     than in a screen, because there are three ways to do it and a screen only
--     guards the one in front of it.
--
--  4. A MODULE FOR ADMINISTRATION ITSELF
--     Every other screen is gated on a module. This one was not, because it did
--     not exist.
--
--  Depends  : 001, 016, 017
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  1. An override can be read-only
-- -----------------------------------------------------------------------------
ALTER TABLE user_module_overrides
    ADD COLUMN can_write BOOLEAN NOT NULL DEFAULT 1
        COMMENT 'Only read where this is 0. Ignored when is_granted is 0 — that is a revocation'
        AFTER is_granted,
    ADD COLUMN reason VARCHAR(255) NULL
        COMMENT 'Why this person differs from their role. Asked for, because an unexplained exception outlives whoever knew about it'
        AFTER can_write;


-- -----------------------------------------------------------------------------
--  2. A password somebody else chose is temporary
-- -----------------------------------------------------------------------------
ALTER TABLE users
    ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT 0
        COMMENT 'Set when an administrator sets the password. Cleared when the person chooses their own'
        AFTER password_changed_at;


-- -----------------------------------------------------------------------------
--  4. The module that gates administration
--
--  Granted to the administrator role and to nobody else. Every other screen in
--  the system is gated on a module and this one should be no different — the
--  alternative is a route that checks a role code by name, which is the thing
--  roles exist to stop.
-- -----------------------------------------------------------------------------
INSERT INTO modules (module_key, module_name, base_route, sort_order, is_active)
VALUES ('admin', 'Administration', '/admin/users', 90, 1)
ON DUPLICATE KEY UPDATE module_name = VALUES(module_name), base_route = VALUES(base_route);

INSERT INTO role_modules (role_id, module_id, can_read, can_write)
SELECT r.role_id, m.module_id, 1, 1
  FROM roles r
  JOIN modules m ON m.module_key = 'admin'
 WHERE r.role_code = 'super_admin'
ON DUPLICATE KEY UPDATE can_read = 1, can_write = 1;


-- -----------------------------------------------------------------------------
--  3. The last administrator cannot be removed
--
--  Three ways to do it — deactivate, soft-delete, or move to another role — and
--  one trigger covering all three, because they are all the same UPDATE.
-- -----------------------------------------------------------------------------
DELIMITER $$

DROP TRIGGER IF EXISTS trg_users_keep_an_admin$$
CREATE TRIGGER trg_users_keep_an_admin
BEFORE UPDATE ON users
FOR EACH ROW
BEGIN
    DECLARE v_admin_role TINYINT UNSIGNED;
    DECLARE v_remaining  INT;

    SELECT role_id INTO v_admin_role FROM roles WHERE role_code = 'super_admin';

    -- Was this row an administrator who could sign in, and is it about to stop
    -- being one?
    IF OLD.role_id = v_admin_role
       AND OLD.status = 'active'
       AND OLD.deleted_at IS NULL
       AND (NEW.role_id <> v_admin_role
            OR NEW.status <> 'active'
            OR NEW.deleted_at IS NOT NULL)
    THEN
        SELECT COUNT(*) INTO v_remaining
          FROM users
         WHERE role_id = v_admin_role
           AND status = 'active'
           AND deleted_at IS NULL
           AND user_id <> OLD.user_id;

        IF v_remaining = 0 THEN
            SIGNAL SQLSTATE '45000'
                -- 128 characters is all MySQL allows here.
                SET MESSAGE_TEXT = 'This is the last administrator who can sign in. Make somebody else an administrator first.';
        END IF;
    END IF;
END$$

DROP TRIGGER IF EXISTS trg_users_keep_an_admin_delete$$
CREATE TRIGGER trg_users_keep_an_admin_delete
BEFORE DELETE ON users
FOR EACH ROW
BEGIN
    DECLARE v_admin_role TINYINT UNSIGNED;
    DECLARE v_remaining  INT;

    SELECT role_id INTO v_admin_role FROM roles WHERE role_code = 'super_admin';

    IF OLD.role_id = v_admin_role AND OLD.status = 'active' AND OLD.deleted_at IS NULL THEN
        SELECT COUNT(*) INTO v_remaining
          FROM users
         WHERE role_id = v_admin_role
           AND status = 'active'
           AND deleted_at IS NULL
           AND user_id <> OLD.user_id;

        IF v_remaining = 0 THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'This is the last administrator who can sign in and cannot be removed.';
        END IF;
    END IF;
END$$

-- A role that ships with the product is what every permission check is written
-- against. Deleting one takes its users' access with it.
DROP TRIGGER IF EXISTS trg_roles_keep_system_roles$$
CREATE TRIGGER trg_roles_keep_system_roles
BEFORE DELETE ON roles
FOR EACH ROW
BEGIN
    DECLARE v_users INT;

    IF OLD.is_system_role = 1 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'This role came with the system and cannot be deleted.';
    END IF;

    SELECT COUNT(*) INTO v_users FROM users WHERE role_id = OLD.role_id AND deleted_at IS NULL;

    IF v_users > 0 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'People are still on this role. Move them to another one first.';
    END IF;
END$$

DELIMITER ;


-- -----------------------------------------------------------------------------
--  vw_user_access — who can open what, worked out once
--
--  The role's grant, with the person's own override laid over it. The
--  application resolves the same thing in PHP for the request it is serving;
--  this is for everything else — a report, an audit, an administrator asking
--  "who can approve a budget?" without reading code to find out.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_user_access AS
SELECT
    u.user_id,
    u.full_name,
    u.email,
    u.status,
    r.role_code,
    r.role_name,
    m.module_key,
    m.module_name,
    -- The override wins where there is one, and a revocation wins outright.
    CASE
        WHEN o.user_id IS NULL       THEN rm.can_read
        WHEN o.is_granted = 0        THEN 0
        ELSE 1
    END AS can_read,
    CASE
        WHEN o.user_id IS NULL       THEN rm.can_write
        WHEN o.is_granted = 0        THEN 0
        ELSE o.can_write
    END AS can_write,
    o.user_id IS NOT NULL AS is_overridden,
    o.reason AS override_reason
  FROM users u
  JOIN roles r          ON r.role_id = u.role_id
  CROSS JOIN modules m
  LEFT JOIN role_modules rm ON rm.role_id = u.role_id AND rm.module_id = m.module_id
  LEFT JOIN user_module_overrides o ON o.user_id = u.user_id AND o.module_id = m.module_id
 WHERE u.deleted_at IS NULL
   AND m.is_active = 1
   AND (rm.role_id IS NOT NULL OR o.user_id IS NOT NULL);
