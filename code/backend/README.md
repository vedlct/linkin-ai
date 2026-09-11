# Linkin AI ERP — Backend

Laravel 13 API for the knit garment manufacturing platform. PHP 8.3, MySQL 8.

## The one thing to understand first

**This application does not own the database schema.**

The 124 tables live in `../../database/migrations/*.sql` and are installed from
there. Laravel's own migration directory is deliberately empty, and the default
`users`, `cache` and `jobs` migrations were removed — the first would have
collided with the real `users` table, and the other two are not used because
cache and queue run on Redis in production.

The consequence is that models follow the schema rather than Laravel's naming
conventions: primary keys are `user_id`, `po_id`, `budget_id`, not `id`. Each
model states its own. `BaseModel` turns off the framework's guessing.

The second consequence matters more: **the consequential rules are enforced in
the database, not here.** The budget ceiling, the sample gate, workflow
legality, stock balances and immutability are all enforced by triggers and
stored procedures. This layer calls them and passes their refusals back. Do not
reimplement those checks in PHP — two implementations of one rule drift, and the
database is the one that every other route into the system also meets.

## Running it

```bash
composer install
cp .env.example .env && php artisan key:generate

# point .env at the database, then:
php artisan erp:set-password admin@linkin.ai --all-demo     # dev only
php artisan serve
```

The demonstration data ships a deliberately unusable password hash rather than a
working credential, so a fresh install has no way in until someone chooses one.
`erp:set-password` is that step — and the first item on the go-live checklist.

## How a request works

```
  request
    -> AuthenticateToken      resolves the caller from their bearer token
                              establishes the acting user + company
                              binds both to the MySQL session
    -> RequireModule          checks the role opens this module, read or write
    -> controller             no query mentions the company
    -> BelongsToCompany       the global scope applies it
    -> database               enforces the rules that must not be bypassed
    <- DomainRuleException    a refusal, carrying the reason the trigger wrote
```

### Attribution

The database cannot see who is signed in, but its audit triggers record the
acting user, the request identifier and the origin address. They read them from
MySQL session variables, which `AuthenticateToken` sets at the start of each
request and clears at the end — a pooled connection must not carry one request's
user into the next.

This is what lets a figure be traced not merely to a person but to the single
request that produced it.

### Company scoping

`BelongsToCompany` filters every query to the acting company and stamps
`company_id` on create. With no acting company it returns nothing rather than
everything, because returning everything is the exact failure the scope exists
to prevent.

To cross the boundary deliberately — management reporting that spans both
companies — call `withoutCompanyScope()`. It is a named method a reviewer can
grep for, rather than something that happens by omission.

## Layout

```
app/
  Console/Commands/     erp:set-password
  Exceptions/           DomainRuleException — database refusals as API errors
  Http/
    Controllers/        AuthController, PurchaseOrderController
    Middleware/         AuthenticateToken, RequireModule
  Models/
    BaseModel.php       no framework guessing
    Concerns/           BelongsToCompany
  Services/             AuthService, WorkflowService
  Support/              ActingContext, ApiResponse
routes/api.php          versioned under /api/v1
```

## Endpoints so far

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/v1/auth/login` | Returns access and refresh tokens |
| POST | `/api/v1/auth/refresh` | New access token from a refresh token |
| POST | `/api/v1/auth/logout` | Revokes this session only |
| GET | `/api/v1/auth/me` | User, companies and module permissions |
| POST | `/api/v1/auth/switch-company` | Moves the session, keeps the token |
| GET | `/api/v1/reference` | Dropdown data, several sets per request |
| GET | `/api/v1/orders` | Filter, search, paginate |
| GET | `/api/v1/orders/{id}` | With the moves it may legally make next |
| POST | `/api/v1/orders/{id}/advance` | Refused by the database if illegal |
| POST | `/api/v1/orders/{id}/confirm` | Refused without an approved sample round |
| GET | `/api/v1/consumptions` | Versioned style consumption |
| POST | `/api/v1/consumptions` | Supersedes the version in force |
| GET | `/api/v1/samples` | Sample rounds, newest first |
| GET | `/api/v1/samples/status-report` | The status board, one sheet per buyer/brand |
| POST | `/api/v1/samples` | Opens a round; warns past the usual range |
| PATCH | `/api/v1/samples/{id}` | Revises the status board, not the verdict |
| POST | `/api/v1/samples/{id}/submit` | Sends the sample to the buyer |
| POST | `/api/v1/samples/{id}/hand-over` | Merchandiser → designer → merchandiser → buyer |
| POST | `/api/v1/samples/{id}/feedback` | The buyer on style, size and colour |
| GET | `/api/v1/samples/cycle` | A style's whole history, phase by phase |
| POST | `/api/v1/samples/{id}/decide` | A rejection opens the next round |
| POST | `/api/v1/samples/{id}/advance-phase` | A settled category opens the next one, at round 1 |
| POST | `/api/v1/samples/{id}/attachments` | Photograph or document, up to 15 MB |
| GET | `/api/v1/samples/{id}/attachments/{attachmentId}` | Streamed, never a public URL |
| DELETE | `/api/v1/samples/{id}/attachments/{attachmentId}` | Removes the row and the file |
| GET | `/api/v1/po-documents/form` | The purchase order form, which is data not code |
| POST | `/api/v1/po-fields` | Add a field a buyer started sending |
| DELETE | `/api/v1/po-fields/{fieldId}` | Retire one; the fields that came with the system stay |
| POST | `/api/v1/po-documents` | Upload a buyer PO — read by OCR, or opened if a spreadsheet |
| GET | `/api/v1/po-documents` | The review queue, least certain first |
| GET | `/api/v1/po-documents/{id}` | Every field with its confidence and what it was read from |
| GET | `/api/v1/po-documents/{id}/text` | What the reading service saw |
| PATCH | `/api/v1/po-documents/{id}` | A merchandiser's corrections; the machine's reading is kept |
| POST | `/api/v1/po-documents/{id}/lines` | Add a colour and size line by hand |
| POST | `/api/v1/po-documents/{id}/confirm` | Becomes a real order — refused if anything is missing |
| POST | `/api/v1/po-documents/{id}/reject` | With a reason, kept on the record |

## Response shape

```jsonc
{ "data": … , "meta": { … } }                       // success
{ "error": { "code": "…", "message": "…",           // failure
             "request_id": "…" } }
```

`code` is what a client branches on; `message` is what a person reads. A refused
budget approval says how much it was over by, because the database said so and
nothing here rewrote it.

## Tokens

Only a SHA-256 of each token is stored, in `user_sessions` — the same reasoning
that puts passwords through a one-way hash. The plain token exists in the
response that issues it and nowhere else. Sessions are individually revocable,
so signing out on a phone leaves a laptop signed in.

## Reading buyer documents

A buyer's purchase order arrives as a PDF, a scan or a spreadsheet. It goes to
the client's OCR service, which returns each page's text and the tables it
recognised; `PoExtractor` reads our form out of that, guided by the synonyms held
on each field in `po_field_definitions`. Spreadsheets skip the service and are
opened directly by `SpreadsheetReader` — there is nothing to read optically.

The form is data, not code, which is what lets the client add a field when a
buyer starts sending one. The same rows are what the extractor searches by, so
teaching it that CELIO writes "Purchase Order Nr" is adding a word to a row.

Nothing becomes a purchase order without a person. `sp_confirm_staged_po` is the
only path in and refuses a confirmation with no buyer, no usable lines, or a
required field empty. `tests/Fixtures/po/` holds what the reading service
returned for ten real orders from seven buyers; `PoExtractionTest` reads them.

## Not built yet

Sourcing, budget approval, commercial, yarn, store, production, quality and
capacity. The identity, company-scoping, attribution and error foundations they
all sit on are in place and verified.
