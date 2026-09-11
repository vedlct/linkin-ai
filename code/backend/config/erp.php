<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Where to find the mysql client
    |--------------------------------------------------------------------------
    |
    | Used by erp:reset-test-database, which runs the schema installer. The
    | first path that exists wins; if none do, "mysql" is taken from PATH.
    |
    */

    'mysql_paths' => array_filter([
        env('MYSQL_BINARY'),
        'G:\laragon\bin\mysql\mysql-8.4.3-winx64\bin\mysql.exe',
        '/usr/bin/mysql',
        '/usr/local/bin/mysql',
    ]),

    /*
    |--------------------------------------------------------------------------
    | Where attachments are kept
    |--------------------------------------------------------------------------
    |
    | The architecture puts buyer files and attachments in object storage with a
    | checksum, and only their metadata in the database. That is a deployment
    | decision, so it is a setting: development writes to the private local
    | disk, production points this at the S3-compatible bucket. Never the
    | "public" disk — an unreleased garment's photograph must not sit on a
    | guessable URL.
    |
    */

    'attachment_disk' => env('ATTACHMENT_DISK', 'local'),

    /*
    |--------------------------------------------------------------------------
    | Reading buyer documents
    |--------------------------------------------------------------------------
    |
    | Buyer purchase orders arrive as PDFs and, increasingly, as scans and
    | photographs. They go to the client's own reading service, which returns
    | each page's text and the tables it recognised; our extractor reads the
    | fields out of that. Nothing is ever confirmed without a person.
    |
    | These are the fallbacks. The live values are in app_settings, so the
    | endpoint can be moved without a release — it has moved once already.
    |
    */

    'ocr' => [
        'enabled' => env('OCR_ENABLED', true),
        'endpoint' => env('OCR_ENDPOINT', 'https://blens.ai:9760'),
        'timeout_seconds' => env('OCR_TIMEOUT', 300),
        'max_file_mb' => env('OCR_MAX_FILE_MB', 25),
    ],

];
