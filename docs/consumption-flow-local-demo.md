# Consumption flow: local test guide

Use http://localhost:5173 and company **BWSL**. MySQL and the Laravel API on port
8000 must be running. Sign out and sign in again to refresh the new menu entries.
Separate browser profiles/incognito windows make comparing departments easier.

## Accounts

The local demo command set these four accounts to password `12345678`:

| Department | Email | Page |
|---|---|---|
| Merchandising | merchandising@gmail.com | `/merchandise/consumption` |
| Design | design@gmail.com | `/design/request-consumption` |
| Yarn controller | yarn@gmail.com | `/yarn/consumption` |
| QC | quality@gmail.com | `/quality/consumption` |

## Ready examples

Search **test** in Consumption sheets. The handovers section has its own search.

| Style | Starting point |
|---|---|
| `test` | Completed: yarn and accessories received, QC tested, final result shared |
| `test-replay` | Designer draft with the photograph's five combos, ready to hand over |
| `test-quantity` | Design submitted; merchandising can enter final quantities |
| `test-yarn` | Approved breakdown already sent; Yarn can receive it |
| `test-qc` | Received yarn and accessories; QC can test them |
| `test-share` | QC done; Yarn can confirm and share with merchandising |

`TEST-BROWSER-FLOW` is an additional completed example created by the browser
end-to-end check using the four Gmail accounts.

The samples use the reference photos' per-dozen weights, five colour combos,
ELINE TEX/HARNEST supplier labels, 10%/20% wastage, and 7GG / XS–XXL metadata.
They are marked local demonstrations and do not change existing orders.

## Replay from the beginning

1. Merchandising: **Ask for a sheet**. Select an existing style or type a new
   style number, choose its buyer and submit. Design receives a notification.
   To use a prepared example instead, start with `test-replay` at step 2.
2. Design: find the style in **Request Consumption**, choose **Fill in**.
   Choose a material/unit, colour, composition and count for each yarn row.
   The weight selector defaults to **Per dozen (12 garments)**, matching the
   photos; choose LBS for the photographed values. Order quantity cells stay
   blank. **Save and hand over** returns it to merchandising.
3. Merchandising: **Yarn breakdown**. Enter a PO reference and each combo's
   final piece quantity. Use zero for an unused combo. The photo examples are
   Black Coffee Argyle 1071, Pageant Blue Argyle 302, Pesto Argyle 994,
   Silver Mink Argyle 5538, Black Coffee Checks 0. Total: 7905 pieces.
4. Check a row with 2.48 lbs/dozen and 1071 pieces: net = **221.34 lbs**;
   with 10% wastage gross = **243.47 lbs**. Save the breakdown, **Approve** the
   sheet, then **Send to Yarn**. A named PO breakdown is required. Sending keeps
   an immutable snapshot and locks that PO breakdown; use **Revise** for corrections.
5. Select one or more sheet checkboxes and choose **Export PDF** or
   **Export ZIP (PDF + Excel)**. Export uses saved quantities, not unsaved edits.
   All saved PO breakdowns belonging to each selected sheet are included.
   A sheet without a saved breakdown exports its designer recipe with blank quantities.
6. Yarn: **Consumption Handovers**, open the PO. Verify actual received yarn
   quantities and lot numbers. Use **Add accessory** for buttons, labels, etc.,
   choosing their own units, e.g. PCS. **Receive & send to QC**.
7. QC: **Consumption QC**, open the PO, enter accepted/rejected quantities for
   every row. Accepted + rejected must equal received. Record the test findings,
   choose Pass / Conditional / Fail, then **Send QC result to Yarn**.
8. Yarn: review the returned result and choose **Confirm & share final result
   with merchandiser**. Merchandising sees the final quantities, QC verdict,
   findings and timestamps in the handovers section and receives a notification.

## Implementation and verification

This is the direct consumption-sheet handover requested here. Existing PI
procurement, store receipts and stock-ledger screens keep their existing behavior.
The new direct receipts are tracked against the sheet and are not duplicate PI
stock postings. Yarn and accessory quantities retain their own units.

Migration `database/migrations/100_consumption_handovers.sql` adds the handover
table/menu entries and increases per-piece precision to eight decimal places so
converting the photo's per-dozen recipe does not introduce visible rounding errors.
It has been applied to the local database and the separate test database.

Backend tests cover department authorization, company isolation, immutable sent
breakdowns, forged receipt rows, unit mismatches, duplicate sends, stage ordering,
QC totals and the final return to merchandising. Frontend tests cover photographed
calculations, blank designer quantities, actual multi-page PDF bytes and ZIP/Excel contents.

```powershell
cd C:\laragon\www\linkin-ai\code\backend
php artisan test --filter="Consumption|YarnFlow"

cd ..\frontend
node --experimental-strip-types --test tests\yarn-sheet.test.mjs tests\consumption-export.test.mjs
npm run build
```

The seed command is local-only and preserves examples already created:

```powershell
php artisan erp:demo-consumption-flow
```

Only add `--password=12345678` when intentionally resetting the four local demo
accounts. No seed or password-reset endpoint is exposed over HTTP.
