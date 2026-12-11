<?php

namespace App\Services\MasterSchedule;

use Illuminate\Support\Facades\DB;

/**
 * Where the master schedule is kept as a spreadsheet.
 *
 * One document: the workbook exactly as the spreadsheet on the screen saves it,
 * and beside it what each tied row and its order last agreed on. It is handed
 * back byte for byte. Nothing here takes the workbook apart, because a
 * spreadsheet is whatever its author made of it and the only reader that
 * understands all of it is the one that wrote it.
 *
 * It is also never decoded on the way through. A year of sheets is several
 * megabytes of JSON, and PHP cannot tell an empty list from an empty object
 * once it has read them — re-encoding would quietly change the document.
 */
final class ScheduleWorkbookStore
{
    private const KEY = 'master';

    /** The most a workbook may unpack to. A full year is about four megabytes. */
    private const LARGEST = 80 * 1024 * 1024;

    /** @return array{version: int, document: ?string} the document as raw JSON */
    public function read(): array
    {
        $kept = DB::table('schedule_workbooks')->where('workbook_key', self::KEY)->first();

        if ($kept === null || $kept->document === null) {
            return ['version' => (int) ($kept->version ?? 0), 'document' => null];
        }

        return ['version' => (int) $kept->version, 'document' => gzdecode($kept->document) ?: null];
    }

    public function version(): int
    {
        return (int) DB::table('schedule_workbooks')->where('workbook_key', self::KEY)->value('version');
    }

    /**
     * Unpack what the screen sent, or say why it cannot be kept.
     *
     * @return array{0: ?string, 1: ?string} the JSON, or null and the reason
     */
    public function unpack(string $gzipped): array
    {
        $json = @gzdecode($gzipped, self::LARGEST);

        if ($json === false || $json === '') {
            return [null, 'The workbook did not arrive whole. Nothing was saved; try again.'];
        }

        if (! json_validate($json)) {
            return [null, 'The workbook that arrived could not be read. Nothing was saved.'];
        }

        // The two things every document has, checked without unpacking it.
        if (! str_starts_with(ltrim($json), '{') || ! str_contains($json, '"snapshot"') || ! str_contains($json, '"sheetOrder"')) {
            return [null, 'What arrived is not a workbook. Nothing was saved.'];
        }

        return [$json, null];
    }

    /**
     * Keep a save made from the screen.
     *
     * Returns the new version, or null when somebody else saved first — in
     * which case nothing is written, because the copy being saved does not
     * contain their work.
     */
    public function save(string $gzipped, int $startedFrom, ?int $userId): ?int
    {
        return DB::transaction(function () use ($gzipped, $startedFrom, $userId) {
            $kept = DB::table('schedule_workbooks')->where('workbook_key', self::KEY)->lockForUpdate()->first();

            if ($kept !== null && (int) $kept->version !== $startedFrom) {
                return null;
            }

            if ($kept === null && $startedFrom !== 0) {
                return null;
            }

            return $this->put($gzipped, $kept, $userId);
        });
    }

    /**
     * Put a workbook in place whatever is there, as loading one from a file does.
     */
    public function replace(string $json, ?int $userId): int
    {
        return DB::transaction(function () use ($json, $userId) {
            $kept = DB::table('schedule_workbooks')->where('workbook_key', self::KEY)->lockForUpdate()->first();

            return $this->put(gzencode($json, 6), $kept, $userId);
        });
    }

    /** The largest picture kept. A phone photograph is four or five megabytes. */
    public const LARGEST_PICTURE = 20 * 1024 * 1024;

    /**
     * Keep a picture under the fingerprint of its contents.
     *
     * Returns the fingerprint. Keeping the same picture twice keeps it once.
     */
    public function keepPicture(string $bytes, string $mime, ?int $userId): string
    {
        $hash = hash('sha256', $bytes);

        DB::table('schedule_workbook_assets')->insertOrIgnore([
            'asset_hash' => $hash,
            'mime_type' => $mime,
            'content' => $bytes,
            'created_by' => $userId,
            'created_at' => now(),
        ]);

        return $hash;
    }

    /** @return ?array{mime: string, bytes: string} */
    public function picture(string $hash): ?array
    {
        $kept = DB::table('schedule_workbook_assets')->where('asset_hash', $hash)->first();

        return $kept === null ? null : ['mime' => $kept->mime_type, 'bytes' => $kept->content];
    }

    private function put(string $gzipped, ?object $kept, ?int $userId): int
    {
        $version = (int) ($kept->version ?? 0) + 1;

        DB::table('schedule_workbooks')->updateOrInsert(
            ['workbook_key' => self::KEY],
            ['document' => $gzipped, 'version' => $version, 'updated_by' => $userId, 'updated_at' => now()]
        );

        return $version;
    }
}
