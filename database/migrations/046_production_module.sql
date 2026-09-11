-- =============================================================================
--  Linkin AI ERP  ·  Migration 046  ·  The Production Floors
-- -----------------------------------------------------------------------------
--  WHAT WAS ALREADY HERE
--
--  Ten screens, written and never reachable. The feature list has said so for
--  a while — "Knitting module pages: built, not yet routed", and the same for
--  Linking and Finishing — and they are complete pages, not sketches: three
--  floor dashboards reading live workflow state, a planning board, two store
--  requisitions, three issuance logs and a daily progress sheet.
--
--  What they lacked was a module. Every screen in this system is reached
--  through one, and there was none for the factory floor: an order goes Yarn →
--  Knitting → Linking → Finishing → Store, and the middle three had nowhere to
--  live.
--
--  1. A MODULE FOR THE FLOOR
--     One module, not three. The three floors are stages of one journey, they
--     share a store and a set of requisitions, and a factory that wants to give
--     the knitting incharge his own login can now make that role on the Roles
--     screen and hand him the Knitting screens alone — which is what 043 and
--     044 were for.
--
--  2. IN THE ORDER THE WORK HAPPENS
--     Slotted after Store rather than appended, so the menu reads in the order
--     the floor works. The modules after it move down one; nothing else changes.
--
--  3. WHO SEES IT
--     Management and merchandising watch the floor; the administrator holds
--     everything. Nobody yet works on it, because the client has no floor roles
--     — they can add them now without a developer.
--
--  Depends  : 001, 044
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;


-- -----------------------------------------------------------------------------
--  1. Room for it, in the order the work happens
--
--  Counted down from the end so no two rows collide on the way past.
-- -----------------------------------------------------------------------------
UPDATE modules
SET sort_order = sort_order + 1
WHERE sort_order BETWEEN 6 AND 80
ORDER BY sort_order DESC;


-- -----------------------------------------------------------------------------
--  2. The module
-- -----------------------------------------------------------------------------
INSERT INTO modules (module_key, module_name, base_route, sort_order, is_active)
VALUES ('production', 'Production', '/production/knitting', 6, 1)
ON DUPLICATE KEY UPDATE
    module_name = VALUES(module_name),
    base_route  = VALUES(base_route),
    sort_order  = VALUES(sort_order),
    is_active   = 1;


-- -----------------------------------------------------------------------------
--  3. Its screens
--
--  Three floors, each with its own dashboard and the sheets kept on it. The
--  parent_route is what tells the menu to fold them under the floor they
--  belong to rather than listing ten items in a row.
-- -----------------------------------------------------------------------------
INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, s.route, s.screen_name, s.parent_route, s.sort_order
FROM (
    SELECT '/production/knitting'              AS route, 'Knitting'                  AS screen_name, NULL                     AS parent_route, 10 AS sort_order
    UNION ALL SELECT '/production/knitting/planning',    'Knitting Planning',        '/production/knitting',  11
    UNION ALL SELECT '/production/knitting/requisition', 'Knitting Requisition',     '/production/knitting',  12
    UNION ALL SELECT '/production/knitting/issuance',    'Knitting Issuance Log',    '/production/knitting',  13
    UNION ALL SELECT '/production/knitting/daily',       'Knitting Daily Progress',  '/production/knitting',  14
    UNION ALL SELECT '/production/linking',              'Linking',                  NULL,                    20
    UNION ALL SELECT '/production/linking/requisition',  'Linking Requisition',      '/production/linking',   21
    UNION ALL SELECT '/production/linking/issuance',     'Linking Store Issue Log',  '/production/linking',   22
    UNION ALL SELECT '/production/finishing',            'Finishing',                NULL,                    30
    UNION ALL SELECT '/production/finishing/issuance',   'Finishing Store Issue Log', '/production/finishing', 31
) AS s
JOIN modules m ON m.module_key = 'production'
ON DUPLICATE KEY UPDATE
    screen_name  = VALUES(screen_name),
    module_id    = VALUES(module_id),
    parent_route = VALUES(parent_route),
    sort_order   = VALUES(sort_order);


-- -----------------------------------------------------------------------------
--  4. Who it opens for
--
--  The administrator can change every one of these on the Roles screen, and a
--  floor role the client adds themselves starts with nothing until they say so.
-- -----------------------------------------------------------------------------
INSERT INTO role_modules (role_id, module_id, can_read, can_write)
SELECT r.role_id, m.module_id, 1, g.can_write
FROM (
    SELECT 'super_admin'       AS role_code, 1 AS can_write
    UNION ALL SELECT 'management_user',      0
    UNION ALL SELECT 'merchandising_user',   0
    UNION ALL SELECT 'gm_boss',              0
) AS g
JOIN roles r   ON r.role_code = g.role_code
JOIN modules m ON m.module_key = 'production'
ON DUPLICATE KEY UPDATE
    can_read  = 1,
    can_write = VALUES(can_write);
