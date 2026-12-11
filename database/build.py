#!/usr/bin/env python3
"""Concatenate the numbered migrations into single-file installers.

The migrations under database/migrations/ are the source of truth. This script
builds importable bundles for tools that cannot run SOURCE (phpMyAdmin,
HeidiSQL, Adminer):

    dist/linkin_ai_erp_full.sql        schema + reference data + demo data
    dist/linkin_ai_erp_production.sql  schema + reference data only
    dist/linkin_ai_erp_test.sql        the full bundle, pointed at the test database
    dist/linkin_ai_erp_upgrade.sql     only what a database already at the baseline is missing

Usage:  python database/build.py
"""

from __future__ import annotations

import hashlib
import re
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MIGRATIONS = ROOT / "migrations"
DIST = ROOT / "dist"

#: The database the migrations themselves name.
DATABASE = "linkin_ai_erp"

#: The last migration in the schema that is already installed on the live server.
#: Everything after it goes into the upgrade bundle — a live database cannot take
#: the full installer, which would try to create tables it already has.
#:
#: Move this forward every time the live server is upgraded, in the same commit.
#: Left behind, the bundle repeats migrations the server already has and the
#: import stops on the first CREATE TABLE — which is what it did.
UPGRADE_BASELINE = "094_consumption_by_style.sql"

DEMO_MIGRATIONS = {
    "015_seed_demo_data.sql",
    "032_seed_demo_v2.sql",
    "035_seed_demo_sample_board.sql",
    "038_seed_demo_sample_cycle.sql",
    "041_seed_demo_status_history.sql",
}

HEADER = """-- =============================================================================
--  Linkin AI ERP  ·  {title}
-- -----------------------------------------------------------------------------
--  GENERATED FILE — do not edit.
--  Built from database/migrations/ by database/build.py on {built}.
--  Edit the migrations and re-run the build instead.
--
--  Target : MySQL 8.0.16 or newer (InnoDB, utf8mb4)
--  Bundle : {bundle}
--
--  Import with either:
--      mysql -u root -p < {filename}
--  or by opening this file in phpMyAdmin / HeidiSQL and running it whole.
--
--  Included migrations:
{manifest}
-- =============================================================================

"""


def migration_files() -> list[Path]:
    files = sorted(MIGRATIONS.glob("*.sql"))
    if not files:
        sys.exit(f"No migrations found in {MIGRATIONS}")
    bad = [f.name for f in files if not re.match(r"^\d{3}_", f.name)]
    if bad:
        sys.exit(f"Migrations must start with a 3-digit prefix: {', '.join(bad)}")
    return files


def build(
    files: list[Path],
    out_path: Path,
    title: str,
    bundle: str,
    database: str = DATABASE,
) -> None:
    manifest = "\n".join(
        f"--    {f.name:<34} sha256:{hashlib.sha256(f.read_bytes()).hexdigest()[:16]}"
        for f in files
    )

    parts = [
        HEADER.format(
            title=title,
            built=date.today().isoformat(),
            bundle=bundle,
            filename=out_path.name,
            manifest=manifest,
        )
    ]

    for f in files:
        parts.append(
            f"\n\n-- ###########################################################################\n"
            f"-- #  BEGIN {f.name}\n"
            f"-- ###########################################################################\n\n"
        )
        parts.append(f.read_text(encoding="utf-8").rstrip())
        parts.append(f"\n\n-- #  END {f.name}\n")

    # Record what was applied, so an upgrade can tell what is already in place.
    parts.append("\n\n-- Record this build in the migration ledger.\n")
    parts.append("INSERT IGNORE INTO schema_migrations (filename, checksum) VALUES\n")
    rows = ",\n".join(
        f"    ('{f.name}', '{hashlib.sha256(f.read_bytes()).hexdigest()}')" for f in files
    )
    parts.append(rows + ";\n")

    sql = "".join(parts)

    # The migrations name the database they install into. A bundle meant for
    # another one — the test database the suite rebuilds before every run —
    # only differs by that name, so it is retargeted here rather than kept as a
    # hand-edited copy that quietly falls a migration behind.
    if database != DATABASE:
        sql = sql.replace(f"`{DATABASE}`", f"`{database}`")

    DIST.mkdir(exist_ok=True)
    out_path.write_text(sql, encoding="utf-8")
    kb = out_path.stat().st_size / 1024
    print(f"  {out_path.relative_to(ROOT.parent)}  ({len(files)} migrations, {kb:.0f} KB)")


def main() -> None:
    files = migration_files()
    with_demo = files
    without_demo = [f for f in files if f.name not in DEMO_MIGRATIONS]

    print("Building installers:")
    build(
        with_demo,
        DIST / "linkin_ai_erp_full.sql",
        "Complete Installer (with demo data)",
        "schema + reference data + demo data",
    )
    build(
        without_demo,
        DIST / "linkin_ai_erp_production.sql",
        "Production Installer (no demo data)",
        "schema + reference data only",
    )
    # What php artisan erp:reset-test-database installs. Same contents as the
    # full bundle, pointed at the test database.
    build(
        with_demo,
        DIST / f"{DATABASE}_test.sql",
        "Test Installer (with demo data)",
        f"schema + reference data + demo data, installed into {DATABASE}_test",
        database=f"{DATABASE}_test",
    )

    # For the server that is already running. A live database has data in it and
    # cannot take the full installer; it needs only what it is missing, and it
    # must not be given demonstration styles.
    baseline = [f.name for f in files].index(UPGRADE_BASELINE)
    pending = [f for f in files[baseline + 1:] if f.name not in DEMO_MIGRATIONS]

    if pending:
        build(
            pending,
            DIST / f"{DATABASE}_upgrade.sql",
            "Upgrade (for a database already installed)",
            f"only the migrations after {UPGRADE_BASELINE}; no demonstration data",
        )
    print("Done.")


if __name__ == "__main__":
    main()
