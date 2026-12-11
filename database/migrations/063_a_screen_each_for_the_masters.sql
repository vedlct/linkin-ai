-- =============================================================================
--  Linkin AI ERP  ·  Migration 063  ·  A Screen Each For The Masters
-- -----------------------------------------------------------------------------
--  Buyers, suppliers, styles and materials have been one tabbed page since they
--  were built. That page is useful when somebody wants all four in front of
--  them, and wrong for the far more common job: being told to add a buyer. To
--  do that you had to know that buyers live on a page called master data, and
--  which of its four tabs they are behind — two things to learn before the
--  first useful click.
--
--  So each list now also has a place of its own in the menu, under Settings,
--  with its own heading and its own Add button. Buyers and styles under
--  merchandising's Settings, suppliers and materials under sourcing's, because
--  that is already which module the server checks before it will add one.
--
--  While doing it, a screen that was simply missing: /merchandise/masters has
--  been in the menu since it was written and never in this table, so every
--  session that carries a screen list has been quietly pruning it out of the
--  menu. The one route nobody could reach was the route to the four things
--  everything else points at.
--
--  The second half of this file is the rule 062 set: a screen a role is given
--  must be a screen that opens. New rows in `screens` are new offers, and a
--  role that was kept off every other screen of a module has to be kept off
--  these too — otherwise the session hands it an address its own menu refuses.
--  Rather than list those roles again and get it wrong the next time, it is
--  read back from what is already recorded.
--
--  Depends  : 062
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

-- -----------------------------------------------------------------------------
--  1. The screens
--
--  `/settings` and `/sourcing/settings` are the sections themselves. The menu
--  only expands them, but they are real addresses that open the first screen
--  inside, so a person sent to their section lands somewhere rather than
--  nowhere.
-- -----------------------------------------------------------------------------
INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, s.route, s.screen_name, s.parent_route, s.sort_order
FROM (
    SELECT 'merchandise' AS module_key, '/merchandise/masters' AS route, 'All Master Data' AS screen_name, '/settings' AS parent_route, 113 AS sort_order
    UNION ALL SELECT 'merchandise', '/settings',            'Settings',            NULL,        110
    UNION ALL SELECT 'merchandise', '/settings/buyers',     'Settings · Buyers',   '/settings', 111
    UNION ALL SELECT 'merchandise', '/settings/styles',     'Settings · Styles',   '/settings', 112
    UNION ALL SELECT 'sourcing',    '/sourcing/settings',   'Settings',            NULL,         40
    UNION ALL SELECT 'sourcing',    '/settings/suppliers',  'Settings · Suppliers', '/sourcing/settings', 41
    UNION ALL SELECT 'sourcing',    '/settings/materials',  'Settings · Materials', '/sourcing/settings', 42
) AS s
JOIN modules m ON m.module_key = s.module_key
ON DUPLICATE KEY UPDATE
    screen_name  = VALUES(screen_name),
    parent_route = VALUES(parent_route),
    sort_order   = VALUES(sort_order);


-- -----------------------------------------------------------------------------
--  2. Kept off the new ones by the same rule as the old ones
--
--  A role that holds an exception against every screen a module had before this
--  migration was meant to be off that module's screens altogether, not off the
--  seven that happened to exist the day somebody wrote it down. The new rows
--  inherit that.
-- -----------------------------------------------------------------------------
--  Worked out in one place and written down, rather than in a single statement:
--  MySQL will not read a temporary table twice in the same query, and an insert
--  that selects from the table it is inserting into is a trap worth stepping
--  around rather than over.
CREATE TEMPORARY TABLE to_keep_off (
    role_id   TINYINT UNSIGNED  NOT NULL,
    screen_id SMALLINT UNSIGNED NOT NULL,
    PRIMARY KEY (role_id, screen_id)
);

INSERT INTO to_keep_off (role_id, screen_id)
SELECT denied.role_id, fresh.screen_id
FROM (
    -- A role holding a denial against every screen its module had before today.
    SELECT rs.role_id, s.module_id
    FROM role_screens rs
    JOIN screens s ON s.screen_id = rs.screen_id
    WHERE s.route NOT IN (
        '/merchandise/masters', '/settings', '/settings/buyers', '/settings/styles',
        '/sourcing/settings', '/settings/suppliers', '/settings/materials'
    )
    GROUP BY rs.role_id, s.module_id
    HAVING SUM(rs.is_allowed = 0) = COUNT(*)
       AND COUNT(*) = (
            SELECT COUNT(*)
            FROM screens older
            WHERE older.module_id = s.module_id
              AND older.route NOT IN (
                  '/merchandise/masters', '/settings', '/settings/buyers', '/settings/styles',
                  '/sourcing/settings', '/settings/suppliers', '/settings/materials'
              )
       )
) AS denied
JOIN screens fresh
  ON fresh.module_id = denied.module_id
 AND fresh.route IN (
     '/merchandise/masters', '/settings', '/settings/buyers', '/settings/styles',
     '/sourcing/settings', '/settings/suppliers', '/settings/materials'
 );

INSERT INTO role_screens (role_id, screen_id, is_allowed)
SELECT role_id, screen_id, 0 FROM to_keep_off
ON DUPLICATE KEY UPDATE is_allowed = VALUES(is_allowed);

DROP TEMPORARY TABLE to_keep_off;


-- -----------------------------------------------------------------------------
--  3. What it comes to
--
--  Every row is a role holding a screen the menu will open for it. Anything
--  else would be the fault 062 was written to remove.
-- -----------------------------------------------------------------------------
SELECT
    (SELECT COUNT(*) FROM screens WHERE route LIKE '/settings%' OR route = '/sourcing/settings' OR route = '/merchandise/masters') AS screens_added,
    (SELECT COUNT(*) FROM role_screens rs
       JOIN screens s ON s.screen_id = rs.screen_id
      WHERE rs.is_allowed = 0
        AND (s.route LIKE '/settings%' OR s.route = '/sourcing/settings' OR s.route = '/merchandise/masters')) AS roles_kept_off;
