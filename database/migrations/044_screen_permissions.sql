-- =============================================================================
--  Linkin AI ERP  ·  Migration 044  ·  Permission Down To The Menu Item
-- -----------------------------------------------------------------------------
--  WHAT WAS ALREADY HERE
--
--  Migration 001 gave a role its modules, and 043 gave the client a screen to
--  set them. That is as fine as the grain went: a role either opened the whole
--  Merchandise module or none of it. Merchandise has thirteen menu items, and
--  the client's question was never "who gets merchandising?" — it was "who gets
--  the PO list but not Settings?".
--
--  So the menu itself becomes data, and a role's permission can be set on it.
--
--  1. THE MENU IS A TABLE
--     Every menu item the interface offers, keyed by its route, hanging off the
--     module it belongs to. The interface still draws the menu; this table is
--     what a permission can point at. Route is the key because a route is the
--     one name the browser, the router and the person all already agree on.
--
--  2. A ROLE CAN BE KEPT OFF ONE SCREEN
--     role_screens holds exceptions, not grants. No row means the role sees the
--     screen if it holds the module — which is exactly how the system behaved
--     before this migration, so nothing changes until somebody sets something.
--
--     Written this way round for two reasons. Nobody has to configure forty-five
--     screens for ten roles before the system works as it did yesterday. And a
--     screen added by a later migration is visible to whoever holds its module,
--     rather than invisible to everybody until somebody remembers to grant it.
--
--  3. THE ADMINISTRATOR KEEPS ADMINISTRATION
--     The same rule 043 put on modules, one level down: whatever else is set,
--     the administrator role cannot be shut out of the screens that set it.
--
--  Depends  : 001, 043
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  1. The menu, as data
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS screens (
    screen_id     SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
    module_id     TINYINT UNSIGNED  NOT NULL,
    route         VARCHAR(120)      NOT NULL                COMMENT 'What the browser goes to — the key a permission points at',
    screen_name   VARCHAR(100)      NOT NULL                COMMENT 'As the menu writes it',
    parent_route  VARCHAR(120)          NULL                COMMENT 'Set on the few items that sit under another',
    sort_order    SMALLINT UNSIGNED NOT NULL DEFAULT 100,
    is_active     BOOLEAN           NOT NULL DEFAULT 1,
    created_at    TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at    TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (screen_id),
    UNIQUE KEY uq_screens_route (route),
    KEY ix_screens_module (module_id, sort_order),

    CONSTRAINT fk_screens_module
        FOREIGN KEY (module_id) REFERENCES modules (module_id) ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Every menu item the interface offers, so a permission can name one.';


-- -----------------------------------------------------------------------------
--  2. A role kept off one screen
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS role_screens (
    role_id     TINYINT UNSIGNED  NOT NULL,
    screen_id   SMALLINT UNSIGNED NOT NULL,
    is_allowed  BOOLEAN           NOT NULL DEFAULT 0
        COMMENT 'Rows are exceptions. 0 keeps the role off a screen its module would otherwise open',
    set_by      BIGINT UNSIGNED       NULL,
    created_at  TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at  TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

    PRIMARY KEY (role_id, screen_id),

    CONSTRAINT fk_role_screens_role
        FOREIGN KEY (role_id) REFERENCES roles (role_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_role_screens_screen
        FOREIGN KEY (screen_id) REFERENCES screens (screen_id) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_role_screens_set_by
        FOREIGN KEY (set_by) REFERENCES users (user_id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE = InnoDB
  COMMENT = 'Exceptions to what a module opens. No row means the module decides.';


-- -----------------------------------------------------------------------------
--  3. The menu as it stands
--
--  Kept in step with the interface's own navigation. A route here that the
--  interface does not offer is harmless — it simply never appears; a route the
--  interface offers and this table lacks cannot be permissioned, which is the
--  failure worth avoiding.
-- -----------------------------------------------------------------------------
INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, s.route, s.screen_name, s.parent_route, s.sort_order
FROM (
    SELECT 'dashboard'   AS module_key, '/dashboard'                          AS route, 'Overview'                  AS screen_name, NULL AS parent_route,  10 AS sort_order
    UNION ALL SELECT 'sample',      '/sample/dashboard',                    'Dashboard',                 NULL,  10
    UNION ALL SELECT 'sample',      '/sample/rounds',                       'Sample Rounds',             NULL,  20
    UNION ALL SELECT 'sample',      '/sample/cycle',                        'Sample Cycle',              NULL,  30
    UNION ALL SELECT 'sample',      '/sample/status-board',                 'Status Board',              NULL,  40
    UNION ALL SELECT 'merchandise', '/merchandise/dashboard',               'Dashboard',                 NULL,  10
    UNION ALL SELECT 'merchandise', '/merchandise',                         'PO List',                   NULL,  20
    UNION ALL SELECT 'merchandise', '/merchandise/po-documents',            'Read a Buyer PO',           NULL,  30
    UNION ALL SELECT 'merchandise', '/merchandise/pre-booking',             'Pre-booking',               NULL,  40
    UNION ALL SELECT 'merchandise', '/merchandise/sourcing',                'Sourcing',                  NULL,  50
    UNION ALL SELECT 'merchandise', '/merchandise/supplier',                'Supplier',                  NULL,  60
    UNION ALL SELECT 'merchandise', '/merchandise/production',              'Production',                NULL,  70
    UNION ALL SELECT 'merchandise', '/merchandise/inventory',               'Inventory',                 NULL,  80
    UNION ALL SELECT 'merchandise', '/merchandise/inventory/yarn',          'Inventory · Yarn',          '/merchandise/inventory',  81
    UNION ALL SELECT 'merchandise', '/merchandise/inventory/store',         'Inventory · Store',         '/merchandise/inventory',  82
    UNION ALL SELECT 'merchandise', '/merchandise/shipment',                'Shipment',                  NULL,  90
    UNION ALL SELECT 'merchandise', '/merchandise/report',                  'Report',                    NULL, 100
    UNION ALL SELECT 'merchandise', '/merchandise/settings',                'Settings',                  NULL, 110
    UNION ALL SELECT 'design',      '/design/dashboard',                    'Dashboard',                 NULL,  10
    UNION ALL SELECT 'design',      '/design/request-consumption',          'Consumption Required',      NULL,  20
    UNION ALL SELECT 'design',      '/design/submitted-po-list',            'Submitted PO List',         NULL,  30
    UNION ALL SELECT 'design',      '/design/reports',                      'Reports',                   NULL,  40
    UNION ALL SELECT 'design',      '/design/settings',                     'Settings',                  NULL,  50
    UNION ALL SELECT 'yarn',        '/yarn/dashboard',                      'Dashboard',                 NULL,  10
    UNION ALL SELECT 'yarn',        '/yarn/po-list',                        'PO List',                   NULL,  20
    UNION ALL SELECT 'yarn',        '/yarn/inspection',                     'Inspection',                NULL,  30
    UNION ALL SELECT 'yarn',        '/yarn/swatch-card',                    'Swatch Card',               NULL,  40
    UNION ALL SELECT 'yarn',        '/yarn/report',                         'Report',                    NULL,  50
    UNION ALL SELECT 'yarn',        '/yarn/inventory',                      'Inventory',                 NULL,  60
    UNION ALL SELECT 'yarn',        '/yarn/requisition',                    'Requisition',               NULL,  70
    UNION ALL SELECT 'yarn',        '/yarn/receipt',                        'Receive Yarn',              NULL,  80
    UNION ALL SELECT 'store',       '/store',                               'Dashboard',                 NULL,  10
    UNION ALL SELECT 'store',       '/store/po-list',                       'PO List',                   NULL,  20
    UNION ALL SELECT 'store',       '/store/receive-accessories',           'Receive Accessories',       NULL,  30
    UNION ALL SELECT 'store',       '/store/inspection',                    'Inspection',                NULL,  40
    UNION ALL SELECT 'store',       '/store/inventory',                     'Inventory',                 NULL,  50
    UNION ALL SELECT 'store',       '/store/reports',                       'Reports',                   NULL,  60
    UNION ALL SELECT 'reports',     '/management',                          'Dashboard',                 NULL,  10
    UNION ALL SELECT 'reports',     '/management/po-tracker',               'PO Tracker',                NULL,  20
    UNION ALL SELECT 'reports',     '/management/booking-cfmd-balance',     'Booking + CFMD + Balance',  NULL,  30
    UNION ALL SELECT 'reports',     '/management/order-booking-summary',    'Order Summary',             NULL,  40
    UNION ALL SELECT 'reports',     '/management/bwsl-disl-prod-summery',   'BWSL & DISL Prod Summery',  NULL,  50
    UNION ALL SELECT 'reports',     '/management/month-wise-confirmed-qty', 'Month Wise Confirmed Qty',  NULL,  60
    UNION ALL SELECT 'admin',       '/admin/users',                         'People',                    NULL,  10
    UNION ALL SELECT 'admin',       '/admin/roles',                         'Roles & Permissions',       NULL,  20
) AS s
JOIN modules m ON m.module_key = s.module_key
ON DUPLICATE KEY UPDATE
    screen_name  = VALUES(screen_name),
    module_id    = VALUES(module_id),
    parent_route = VALUES(parent_route),
    sort_order   = VALUES(sort_order);


-- -----------------------------------------------------------------------------
--  4. The administrator keeps administration
--
--  043 stops the administrator role giving up the admin module. Without the
--  same rule here, the same lockout is one tick away: keep the module, lose
--  both of its screens, and there is no way back to the screen that would undo
--  it.
-- -----------------------------------------------------------------------------
DELIMITER $$

DROP TRIGGER IF EXISTS trg_role_screens_keep_admin$$
CREATE TRIGGER trg_role_screens_keep_admin
BEFORE INSERT ON role_screens
FOR EACH ROW
BEGIN
    DECLARE v_is_admin_screen TINYINT DEFAULT 0;
    DECLARE v_is_admin_role   TINYINT DEFAULT 0;

    IF NEW.is_allowed = 0 THEN
        SELECT COUNT(*) INTO v_is_admin_screen
        FROM screens s
        JOIN modules m ON m.module_id = s.module_id
        WHERE s.screen_id = NEW.screen_id AND m.module_key = 'admin';

        SELECT COUNT(*) INTO v_is_admin_role
        FROM roles WHERE role_id = NEW.role_id AND role_code = 'super_admin';

        IF v_is_admin_screen > 0 AND v_is_admin_role > 0 THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'The administrator role cannot be kept off the administration screens.';
        END IF;
    END IF;
END$$

DROP TRIGGER IF EXISTS trg_role_screens_keep_admin_update$$
CREATE TRIGGER trg_role_screens_keep_admin_update
BEFORE UPDATE ON role_screens
FOR EACH ROW
BEGIN
    DECLARE v_is_admin_screen TINYINT DEFAULT 0;
    DECLARE v_is_admin_role   TINYINT DEFAULT 0;

    IF NEW.is_allowed = 0 THEN
        SELECT COUNT(*) INTO v_is_admin_screen
        FROM screens s
        JOIN modules m ON m.module_id = s.module_id
        WHERE s.screen_id = NEW.screen_id AND m.module_key = 'admin';

        SELECT COUNT(*) INTO v_is_admin_role
        FROM roles WHERE role_id = NEW.role_id AND role_code = 'super_admin';

        IF v_is_admin_screen > 0 AND v_is_admin_role > 0 THEN
            SIGNAL SQLSTATE '45000'
                SET MESSAGE_TEXT = 'The administrator role cannot be kept off the administration screens.';
        END IF;
    END IF;
END$$

DELIMITER ;


-- -----------------------------------------------------------------------------
--  5. What each role actually opens, screen by screen
--
--  The join a person can be shown when they ask why somebody cannot see a menu
--  item: the module grants it, and role_screens either says nothing or says no.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_role_screen_access AS
SELECT
    r.role_id,
    r.role_code,
    r.role_name,
    m.module_key,
    s.screen_id,
    s.route,
    s.screen_name,
    CASE
        WHEN rm.module_id IS NULL         THEN 'module not held'
        WHEN rs.is_allowed = 0            THEN 'kept off this screen'
        ELSE 'open'
    END AS access,
    (rm.module_id IS NOT NULL AND COALESCE(rs.is_allowed, 1) = 1) AS can_open
FROM roles r
CROSS JOIN screens s
JOIN modules m       ON m.module_id = s.module_id
LEFT JOIN role_modules rm ON rm.role_id = r.role_id AND rm.module_id = s.module_id
LEFT JOIN role_screens rs ON rs.role_id = r.role_id AND rs.screen_id = s.screen_id
WHERE s.is_active = 1;
