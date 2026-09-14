-- =============================================================================
--  Linkin AI ERP  ·  Migration 050  ·  The Inspection Register, On The Menu
-- -----------------------------------------------------------------------------
--  WHAT WAS ALREADY HERE
--
--  Migration 017 created the quality module and the qc_user role — the client's
--  answer to Q32, that Quality should hold a login of its own rather than sit
--  inside Yarn and Store. Migration 028 built what it holds: defect types,
--  checkpoints with their acceptable quality limits, one inspection register
--  across every subject, and the defect lines behind each inspection. Migration
--  030 added sp_record_qc_inspection, which derives the verdict, and
--  sp_release_shipment, which refuses to release goods sitting behind a failure.
--
--  None of it was reachable. No screen pointed at the module, so no inspection
--  could be recorded — and a shipment gate that reads verdicts nobody can write
--  never fires. The control existed and could not be exercised.
--
--  1. THE SCREENS
--     Two: the register itself, and the analysis that reads across it. Keyed by
--     route the way 044 does it, so a permission can name either.
--
--  2. WHY THE ANALYSIS IS ITS OWN SCREEN
--     The register answers "what happened to this lot"; the analysis answers
--     "what keeps happening, and whose it is". The second groups by the floor a
--     fault is attributed to rather than the floor that found it — a dropped
--     stitch found at finishing was caused at knitting — and a factory that
--     cannot separate those two sends the wrong floor away to improve.
--
--  3. NOTHING IS GRANTED HERE
--     role_screens holds exceptions, not grants, and 017 already gave qc_user
--     the module. Adding rows would change who sees what without anybody asking.
--
--  Depends  : 017, 028, 030, 044
-- =============================================================================

USE `linkin_ai_erp`;

SET NAMES utf8mb4;

INSERT INTO screens (module_id, route, screen_name, parent_route, sort_order)
SELECT m.module_id, s.route, s.screen_name, s.parent_route, s.sort_order
FROM (
    SELECT '/quality/dashboard' AS route, 'Inspections' AS screen_name, NULL AS parent_route, 10 AS sort_order
    UNION ALL SELECT '/quality/defects', 'Defect Analysis', NULL, 20
) AS s
JOIN modules m ON m.module_key = 'quality'
ON DUPLICATE KEY UPDATE
    screen_name  = VALUES(screen_name),
    module_id    = VALUES(module_id),
    parent_route = VALUES(parent_route),
    sort_order   = VALUES(sort_order);
