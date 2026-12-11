<?php

namespace App\Console\Commands;

use App\Models\User;
use App\Services\MasterSchedule\ScheduleWorkbookStore;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;

/**
 * Put a workbook in place as the master schedule, and tie its rows to the orders.
 *
 * The workbook comes from private/master-schedule-workbook/xlsx_to_workbook.py,
 * which writes the client's .xlsx out as the spreadsheet the screen opens. What
 * that cannot know is which order each row is — the ids belong to this
 * installation. The import that created the orders wrote down the sheet and row
 * each one came from, so this reads that back and marks the row.
 *
 * Run it after erp:import-master-schedule, for the same workbook file.
 */
class LoadScheduleWorkbook extends Command
{
    protected $signature = 'erp:load-schedule-workbook
                            {path : The workbook written by xlsx_to_workbook.py}
                            {--as= : Email of the person the load is recorded against}';

    protected $description = 'Load a converted MASTER SCHEDULE workbook as the spreadsheet, tying its rows to the orders';

    /** The first three cells of a row carry the mark, so it survives one of them being cleared. */
    private const MARKED = ['0', '1', '2'];

    public function handle(ScheduleWorkbookStore $store): int
    {
        $path = (string) $this->argument('path');

        if (! is_file($path)) {
            $this->error("There is no file at {$path}.");

            return self::FAILURE;
        }

        // Read as objects, never arrays: an empty object and an empty list are
        // different things to the spreadsheet and PHP arrays cannot tell them apart.
        $snapshot = json_decode((string) file_get_contents($path), false);

        if (! is_object($snapshot) || ! isset($snapshot->sheets, $snapshot->sheetOrder)) {
            $this->error('That file is not a workbook written by xlsx_to_workbook.py.');

            return self::FAILURE;
        }

        $userId = null;

        if ($email = $this->option('as')) {
            $userId = User::query()->where('email', $email)->value('user_id');

            if ($userId === null) {
                $this->error("No user has the email {$email}.");

                return self::FAILURE;
            }
        }

        $report = [];
        $withdrawn = new \stdClass;

        foreach ($snapshot->sheets as $sheet) {
            $name = (string) ($sheet->name ?? '');

            // Withdrawn orders are tied too. The workbook still has their rows,
            // and a row nobody claims would sit on the sheet as if it were a
            // live line. Tied and noted as known, the screen takes the row off
            // the first time it opens — the way it does for any order
            // withdrawn while the sheet was closed.
            $orders = DB::table('purchase_orders')
                ->where('source_ref', 'like', str_replace(['%', '_'], ['\%', '\_'], $name).' row %')
                ->orderByRaw('deleted_at IS NOT NULL')
                ->get(['po_id', 'source_ref', 'deleted_at'])
                ->unique('source_ref');

            $tied = 0;
            $gone = 0;

            foreach ($orders as $order) {
                $poId = $order->po_id;
                $ref = $order->source_ref;

                if ($order->deleted_at !== null) {
                    $month = date_create('1 '.$name);

                    if ($month === false) {
                        continue;
                    }

                    $withdrawn->{$poId} = (object) ['m' => $month->format('Y-m'), 'db' => new \stdClass, 'sh' => new \stdClass];
                    $gone++;
                }

                // "JANUARY 2026 row 158" is the sheet's own numbering, from one.
                $row = (string) (((int) substr($ref, strrpos($ref, ' row ') + 5)) - 1);

                if ((int) $row < 0) {
                    continue;
                }

                $sheet->cellData ??= new \stdClass;
                $sheet->cellData->{$row} ??= new \stdClass;

                foreach (self::MARKED as $column) {
                    $sheet->cellData->{$row}->{$column} ??= new \stdClass;
                    $sheet->cellData->{$row}->{$column}->custom = (object) ['po' => (int) $poId];
                }

                $tied++;
            }

            $report[] = [$name, number_format(count((array) ($sheet->cellData ?? []))), number_format($tied - $gone), number_format($gone)];
        }

        $pictures = $this->setPicturesAside($snapshot, $store, $userId);

        $sync = (object) ['rows' => $withdrawn, 'order' => new \stdClass, 'seen' => new \stdClass];

        $version = $store->replace(
            json_encode(['snapshot' => $snapshot, 'sync' => $sync], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            $userId
        );

        $this->table(['Sheet', 'Rows with something on them', 'Rows tied to an order', 'Rows whose order was withdrawn'], $report);
        $this->info("Loaded, with {$pictures} pictures kept beside it. The schedule is now at version {$version}.");

        return self::SUCCESS;
    }

    /**
     * Take the pictures out of the workbook and keep each one once.
     *
     * The converter writes a picture into the workbook whole. Left there it
     * would be saved again with every change anybody makes, so it is kept in
     * its own place and the workbook is left holding its fingerprint.
     */
    private function setPicturesAside(object $snapshot, ScheduleWorkbookStore $store, ?int $userId): int
    {
        $kept = 0;

        foreach ($snapshot->resources ?? [] as $resource) {
            if (($resource->name ?? null) !== 'SHEET_DRAWING_PLUGIN') {
                continue;
            }

            $drawings = json_decode((string) $resource->data, false);

            foreach ($drawings ?? [] as $sheet) {
                foreach ($sheet->data ?? [] as $drawing) {
                    if (! preg_match('#^data:(image/[a-z0-9.+-]+);base64,(.+)$#s', (string) ($drawing->source ?? ''), $found)) {
                        continue;
                    }

                    $bytes = base64_decode($found[2], true);

                    if ($bytes === false) {
                        continue;
                    }

                    $drawing->source = 'asset:'.$store->keepPicture($bytes, $found[1], $userId);
                    $kept++;
                }
            }

            $resource->data = json_encode($drawings, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        }

        return $kept;
    }
}
