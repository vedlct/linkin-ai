<?php

namespace App\Console\Commands;

use App\Models\User;
use App\Services\MasterSchedule\ScheduleWorkbookStore;
use Illuminate\Console\Command;

/**
 * Bring the schedule's settings up to date from a newer conversion of the workbook.
 *
 * erp:load-schedule-workbook replaces the schedule, which is right the first
 * time and wrong ever after: by then people have worked in it. This is for the
 * case where the conversion has learned to carry something more — how each
 * sheet is set to print, say — and the schedule already in use should have it
 * too. It copies those settings on, sheet by sheet, matched by name, and leaves
 * every cell, every format and every tie to an order exactly as it finds them.
 *
 * What it brings across:
 *   - how each sheet prints (orientation, fit to page, print area, margins)
 *   - which rows and columns are frozen
 *   - notes that still carry the notice current Excel wraps round its own
 *     comments ("[Threaded comment] Your version of Excel allows you to...")
 *     are cut back to what the note says
 */
class RefreshScheduleWorkbookSettings extends Command
{
    protected $signature = 'erp:refresh-schedule-workbook-settings
                            {path : The workbook written by xlsx_to_workbook.py}
                            {--as= : Email of the person the change is recorded against}';

    protected $description = 'Copy print settings from a converted workbook onto the schedule in use, without touching its cells';

    public function handle(ScheduleWorkbookStore $store): int
    {
        $path = (string) $this->argument('path');
        $converted = is_file($path) ? json_decode((string) file_get_contents($path), false) : null;

        if (! is_object($converted) || ! isset($converted->sheets)) {
            $this->error('That file is not a workbook written by xlsx_to_workbook.py.');

            return self::FAILURE;
        }

        $kept = $store->read();
        // As objects, never arrays — see LoadScheduleWorkbook for why.
        $document = $kept['document'] === null ? null : json_decode($kept['document'], false);

        if (! is_object($document) || ! isset($document->snapshot->sheets)) {
            $this->error('There is no schedule to bring up to date. Load one first with erp:load-schedule-workbook.');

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

        $print = [];
        $freeze = [];

        foreach ($converted->sheets as $sheet) {
            if (isset($sheet->name, $sheet->custom->print)) {
                $print[(string) $sheet->name] = $sheet->custom->print;
            }

            if (isset($sheet->name, $sheet->freeze)) {
                $freeze[(string) $sheet->name] = $sheet->freeze;
            }
        }

        $printed = 0;
        $frozen = 0;

        foreach ($document->snapshot->sheets as $sheet) {
            $name = (string) ($sheet->name ?? '');

            if (isset($print[$name])) {
                $sheet->custom ??= new \stdClass;
                $sheet->custom->print = $print[$name];
                $printed++;
            }

            if (isset($freeze[$name]) && json_encode($sheet->freeze ?? null) !== json_encode($freeze[$name])) {
                $sheet->freeze = $freeze[$name];
                $frozen++;
            }
        }

        $notes = 0;

        foreach ($document->snapshot->resources ?? [] as $resource) {
            if (($resource->name ?? null) !== 'SHEET_NOTE_PLUGIN') {
                continue;
            }

            $bySheet = json_decode((string) $resource->data, false);

            foreach ($bySheet ?? [] as $rows) {
                foreach ($rows as $cells) {
                    foreach ($cells as $note) {
                        $text = trim((string) ($note->note ?? ''));

                        if (str_starts_with($text, '[Threaded comment]') && str_contains($text, 'Comment:')) {
                            $note->note = trim(explode('Comment:', $text, 2)[1]);
                            $notes++;
                        }
                    }
                }
            }

            $resource->data = json_encode($bySheet, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        }

        $version = $store->replace(json_encode($document, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $userId);

        $this->info("{$printed} sheets now carry how they print; {$frozen} sheets had their frozen rows and columns put right; "
            ."{$notes} notes cut back to what they say. The schedule is at version {$version}.");

        return self::SUCCESS;
    }
}
