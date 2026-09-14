<?php

namespace Tests\Feature;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use ReflectionClass;
use SplFileInfo;
use Symfony\Component\Finder\Finder;
use Tests\TestCase;

/**
 * Every model must describe a table that exists, with columns that exist.
 *
 * This schema was written before the application and has 115 tables; a model
 * that assumes an `is_active` column a table does not have will pass code
 * review, pass a type check, and then fail in front of a user. That happened
 * once while this application was being built, which is why this test exists.
 *
 * It walks every model in app/Models and checks its table, primary key,
 * fillable list, casts and timestamp expectations against information_schema.
 */
class ModelsMatchSchemaTest extends TestCase
{
    public function test_every_model_matches_the_schema(): void
    {
        $models = $this->allModels();

        $this->assertNotEmpty($models, 'No models were found to check.');

        $problems = [];

        foreach ($models as $class) {
            /** @var Model $model */
            $model = new $class;
            $table = $model->getTable();
            $columns = $this->columnsOf($table);

            if ($columns === []) {
                $problems[] = "{$class}: table '{$table}' does not exist.";

                continue;
            }

            $key = $model->getKeyName();

            if (! in_array($key, $columns, true)) {
                $problems[] = "{$class}: primary key '{$key}' is not a column of '{$table}'.";
            }

            foreach ($model->getFillable() as $column) {
                if (! in_array($column, $columns, true)) {
                    $problems[] = "{$class}: fillable '{$column}' is not a column of '{$table}'.";
                }
            }

            foreach (array_keys($model->getCasts()) as $column) {
                if ($column === $key) {
                    continue;
                }

                if (! in_array($column, $columns, true)) {
                    $problems[] = "{$class}: cast '{$column}' is not a column of '{$table}'.";
                }
            }

            $hasCreated = in_array('created_at', $columns, true);
            $hasUpdated = in_array('updated_at', $columns, true);

            // A model may keep one of the two: several tables here record when
            // a row was written and have nothing to update afterwards, and
            // those models set UPDATED_AT to null. Asking only for the columns
            // a model actually maintains keeps the check exact — it still
            // catches a model expecting a column the table does not have.
            $wantsCreated = $model->usesTimestamps() && $model->getCreatedAtColumn() !== null;
            $wantsUpdated = $model->usesTimestamps() && $model->getUpdatedAtColumn() !== null;

            $missing = array_filter([
                $wantsCreated && ! $hasCreated ? 'created_at' : null,
                $wantsUpdated && ! $hasUpdated ? 'updated_at' : null,
            ]);

            if ($missing !== []) {
                $problems[] = "{$class}: expects timestamps but '{$table}' has no "
                    .implode(' and ', $missing).'.';
            }

            // The other way round: a column the table has and the model has
            // switched off is a column that will sit at its default for ever.
            if ($model->usesTimestamps() && ! $wantsUpdated && $hasUpdated) {
                $problems[] = "{$class}: keeps no updated_at but '{$table}' has the column, "
                    .'so it will never be maintained.';
            }

            if (! $model->usesTimestamps() && $hasCreated && $hasUpdated) {
                $problems[] = "{$class}: timestamps are switched off but '{$table}' has both "
                    .'columns, so they will never be maintained.';
            }
        }

        $this->assertSame(
            [],
            $problems,
            "Models disagree with the database:\n  - ".implode("\n  - ", $problems)
        );
    }

    /**
     * Generated columns cannot be written. A model that lists one as fillable
     * is offering the caller something the database will refuse.
     */
    public function test_no_model_offers_a_generated_column_for_writing(): void
    {
        // Only columns the database computes. MySQL also writes
        // "DEFAULT_GENERATED" into `extra` for a column with a default
        // expression — those are ordinary columns that may be written, so
        // matching on GENERATED alone would flag them wrongly.
        //
        // Aliased explicitly: MySQL 8 returns information_schema column names
        // in upper case, which does not survive ->pluck('column_name').
        $generated = collect(DB::select(
            "SELECT table_name AS t, column_name AS c
               FROM information_schema.columns
              WHERE table_schema = ?
                AND extra REGEXP '(VIRTUAL|STORED) GENERATED'",
            [DB::connection()->getDatabaseName()]
        ))
            ->groupBy('t')
            ->map(fn ($rows) => $rows->pluck('c')->all())
            ->all();

        $problems = [];

        foreach ($this->allModels() as $class) {
            /** @var Model $model */
            $model = new $class;
            $forTable = $generated[$model->getTable()] ?? [];

            foreach ($model->getFillable() as $column) {
                if (in_array($column, $forTable, true)) {
                    $problems[] = "{$class}: '{$column}' is computed by the database and cannot be written.";
                }
            }
        }

        $this->assertSame(
            [],
            $problems,
            "Models offer generated columns for writing:\n  - ".implode("\n  - ", $problems)
        );
    }

    /**
     * @return array<class-string<Model>>
     */
    private function allModels(): array
    {
        $classes = [];
        $root = app_path('Models');

        foreach (Finder::create()->files()->in($root)->name('*.php') as $file) {
            /** @var SplFileInfo $file */
            $relative = Str::after($file->getRealPath(), $root.DIRECTORY_SEPARATOR);
            $class = 'App\\Models\\'.str_replace([DIRECTORY_SEPARATOR, '/', '.php'], ['\\', '\\', ''], $relative);

            if (! class_exists($class)) {
                continue;
            }

            $reflection = new ReflectionClass($class);

            if ($reflection->isAbstract() || ! $reflection->isSubclassOf(Model::class)) {
                continue;
            }

            $classes[] = $class;
        }

        sort($classes);

        return $classes;
    }

    /**
     * @return array<string>
     */
    private function columnsOf(string $table): array
    {
        return Schema::getColumnListing($table);
    }
}
