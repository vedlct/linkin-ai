import { createApi, fakeBaseQuery } from "@reduxjs/toolkit/query/react"

export const baseApi = createApi({
  reducerPath: "baseApi",
  baseQuery: fakeBaseQuery(),
  tagTypes: [
    "Auth",
    // People, roles and what each one opens.
    "Admin",
    "Dashboard",
    "Merchandise",
    // Buyer documents read by OCR, and the form they are reviewed on. Separate
    // from Merchandise so confirming one order does not refetch every list.
    "PoDocument",
    "Sample",
    // The ceiling and the decisions against it. Separate from SupplierPi
    // because approving one invoice moves every budget figure on the screen,
    // while editing a draft moves none of them.
    "Budget",
    // Performa Invoices as documents — raised, priced and sent under sourcing.
    "SupplierPi",
    // What an order needs and what stock covers. Its own tag because claiming
    // a lot changes what every other requirement can be covered from.
    "Requirement",
    // Credits, payments and goods receipts. Releasing a payment also moves the
    // budget, so that mutation invalidates both.
    "Commercial",
    "Yarn",
    "Store",
    // The three floors share one set of records and differ only by the stage
    // they are filtered on, so they share a tag: a sheet booked on knitting
    // changes what linking is waiting for.
    "Production",
    // The inspection register, read across every department rather than per one.
    "Quality",
    // Machine minutes by gauge and month.
    "Capacity",
    // Capacity promised before firm orders exist, and the four reports that
    // measure against it.
    "PreBooking",
    "Reports",
    // Written by database triggers at the moment the thing they report
    // happened. Nothing on the client raises one.
    // The ledger every balance is the sum of. Read-only, and invalidated by
    // whatever moved stock rather than by anything that writes to it.
    // What one garment takes. Approving a sheet is what sourcing then
    // calculates its requirements from.
    // The four things everything else points at: buyers, suppliers, styles
    // and materials. Adding one changes every picker in the application.
    // The container and its loading list. Releasing one is what the export
    // paperwork then hangs off.
    "Shipment",
    "Masters",
    // The client's planning workbook, served as the workbook. Its own tag
    // because a cell changed on one month sheet leaves the other twelve alone.
    "MasterSchedule",
    "Design",
    "Stock",
    "Notifications",
  ],
  endpoints: () => ({}),
})
