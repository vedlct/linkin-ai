# Linkin AI ERP — Feature List

Role-based ERP frontend for knit garment operations, covering the full PO lifecycle across Merchandising, Design, Yarn, Store, and Management.

---

## 1. Authentication & Access Control

- Login, Forgot Password, and Reset Password pages
- Real authentication against the API; the session is refreshed on every load, so a permission change reaches somebody without them signing out
- Role-based access control, with the roles held in the database rather than in code — ten ship with the system and the client adds their own
- Module and menu-item permissions set on a screen, not by a developer
- Protected routing — each module locked to its department role
- Unauthorized (403) and Not Found (404) pages
- Role-based default redirect after login
- User profile page and user menu

## 2. Dashboard

- Executive Dashboard (all roles)
- Department-specific dashboards (Merchandise, Design, Yarn, Store)
- Metric cards with live workflow-driven KPIs
- Notification dropdown with persistent notifications

## 2b. Finding Things

Every list in the system is the same table, so every list filters the same way:

- A search box over every list past five rows, matching what the cells actually show — a cell reading "VMTAMMY-LS · round 1 of 2" is found by typing either half
- Dropdowns that appear by themselves on the columns worth one — buyer, status, priority, category — and stay away from columns where every value is its own
- Click any column heading to sort; click again to reverse; a third time puts the page's own order back
- "12 of 340" while a filter is on, and one click to clear
- Numbers sort as numbers and dates as dates, so 9 comes before 100 and January before July
- Pages that ask the server for their own filters keep them; the shared toolbar does not duplicate their search box

## 2c. Reading a Buyer's Purchase Order

Ten real orders from seven buyers — BESTSELLER (JACK & JONES, JJXX), CELIO, MGF
(Victoria's Secret, Lane Bryant), Global Management Services, Strauss,
Beaumanoir (BONOBO) and Kariban — were read side by side to build this.

- Drop in the file the buyer sent: a PDF, a scan, a photograph of a printed sheet, or a spreadsheet
- PDFs and images go to the OCR service; spreadsheets are opened directly, since there is nothing to read optically
- **One common form for every buyer** — the twenty-odd things they all say, under seven different layouts and three languages
- Held as data, not built into a screen: the client adds a field themselves when a buyer starts sending a floorset date or an RFID supplier, and the reader looks for it on the next document by itself
- A buyer's own field appears on that buyer's form only, so nobody sees thirty boxes they never fill in
- The colour, size and quantity lines read out of the table, whichever way the buyer writes them — one row per size, one row per colour with the sizes across the columns, or a store-by-store matrix
- Every value carries how sure the reading was and the words it was read from, so a doubtful figure can be checked against the document without leaving the screen
- The document's own text on the same screen, for exactly that
- Reconciliation: the stated total against the sum of the lines, and it says so when they disagree
- Duplicate uploads are recognised by checksum — a buyer resending a mail does not become a second order
- **Nothing becomes a purchase order without a person confirming it.** The database refuses a confirmation with no buyer, no usable lines, or a required field empty
- The buyer's own fields are carried onto the live order rather than dropped
- What the machine read and what the person corrected are both kept, which is what says which field the reader keeps getting wrong

## 3. Sample Module

- Its own module at `/sample`, with a dashboard, open to merchandising and design as the database grants it
- Sample Dashboard — what the buyer is sitting on, what is overdue or urgent, and a sheet-by-sheet summary
- The real cycle: buyer's idea → merchandiser → designer team → merchandiser → buyer → feedback → next round, each pass recorded
- Categories — Design, Development, SMS, Pre-Production, Production and Shipment, each counting its own rounds
- Design comes first and is its own category: the sketch, artwork and knit-down settle before a garment is knitted, so "round 4" no longer hides whether four garments were made or one garment after three drawings
- The designer team works in Design and Development; every category after them is the sample section's
- Sampling runs to the shipment: approving a sample settles its category and offers the next one, opened in one click at round 1, carrying the buyer, brand and merchandiser across
- A category may be skipped where a buyer does not run it, but sampling only ever runs forwards
- Category breakdown on the dashboard — every category with what is owed, what is with the buyer and what is late, empty ones included, because an empty Pre-Production says how far the work has reached
- Each buyer's sheet cut by category too, and one click filters the whole board to it
- An SMS sample records the approved development design it was made from
- Buyer feedback on the three things buyers judge — style, size and colour — each with its own verdict and words, kept until shipment
- Sample Cycle screen — one style's whole history as a timeline: every round, whose hands it passed through, what the buyer said
- "Now with" on every row, with the days it has sat there
- Sample Rounds — open a round per style, unlimited rounds with a warning past the usual range
- Send to buyer, record the buyer's approval or rejection (a rejection opens the next round)
- Status board fields on every round: brand, merchandiser, designer, sample type, yarn and trims position, ex-factory date, receiving date, priority, quality comment
- People are chosen from a list, not typed — merchandiser (a pair, where two share the sheet) and designer; the sample is yours by default when you raise it
- Photographs and documents attached to a round (buyer comment, sample photo, tech pack), opened or removed from the same screen
- Round counter throughout — "round 2 of 4", flagged once a style keeps coming back
- Brand chosen from the buyer's own list, so one brand cannot become five sheets through five spellings
- Entry form grouped into named sections: what is being made, who is chasing it, when it is needed, materials
- Sample Status Board — the client's "Sample Status of All Buyer.Brand" workbook off live data
  - One sheet per buyer/brand, in the workbook's own thirteen columns
  - Overdue and delayed submissions worked out from the dates rather than typed
  - Filter by buyer, brand, category, merchandiser, sample type, status, priority and ex-factory date range
  - Excel and PDF export, one worksheet per sheet

## 4. Merchandise Module

- Merchandise Dashboard
- PO List — create, edit, delete purchase orders
- Create PO from existing style
- Pre-Booking management
- Sourcing page
- Supplier management (persistent supplier records)
- Production updates page
- Inventory views — Yarn inventory & Store inventory
- Shipment page
- Merchandise management report
- Master Excel page (spreadsheet-style master data view)
- Module settings

## 5. Design Module

- Design Dashboard
- Request Consumption (style/PO consumption entry)
- Submitted PO List
- Design reports
- Design settings

## 6. Yarn Module

- Yarn Dashboard (Yarn Control)
- Yarn PO List
- Requisition / Check Requests
- Supplier Orders
- Yarn Receipt (Delivery Log)
- Batch Inspection
- Swatch Card
- Yarn Test Report
- Swatch Physical Test Report
- Yarn Inventory
- Issue to Knitting

## 7. Store Module

- Store Dashboard (Store Control)
- Store PO List
- Receive Accessories
- Accessories Inspection
- Store Inventory
- Store Reports:
  - Accessories Inspection Report
  - Accessories Receiving Report

## 8. Management Module

- Management Reports hub
- PO Detail Tracker (cross-department workflow visibility)
- Order Booking Summary (buyer-wise, monthly status, month-gauge tables)
- BWSL / DISL Production Summary
- Month-wise Confirmed Quantity report
- Initial Booking vs Confirmed Balance report

## 8b. Production — The Factory Floor

Yarn goes up to knitting, comes down to linking, and leaves through finishing.
One module rather than three: the floors share a store and a set of
requisitions.

- Knitting — floor dashboard, production planning board, store requisition, issuance log, daily progress
- Linking — floor dashboard, store requisition, store issue log
- Finishing — floor dashboard, store issue log
- Each floor's sheets fold under it in the menu rather than listing ten items in a row
- Opened to the people who watch the floor. Nobody works it yet — the client has no floor roles — and they can add a "Knitting Incharge" on the Roles screen and hand it the Knitting screens alone, without a developer

## 9. Administration

- People — add somebody, edit them, unlock an account that locked itself out at five wrong passwords, set a temporary password, sign somebody out everywhere, take a leaver off
- A password an administrator sets is temporary: the person is held on the change-password screen until they choose their own, and choosing one signs out every other session
- Roles — one grid, roles down and modules across, so "what does a merchandiser see that a designer does not?" is answered by reading a row
- Three states per cell, not two checkboxes: cannot open, see only, see and change. Read-without-write is a real answer and write-without-read is not a state a screen can be in
- Permission down to the menu item — the client's question was never "who gets merchandising?" but "who gets the PO list and not Settings?"
- Exceptions on the person: this one merchandiser also sees quality, read-only, with the reason recorded
- The last administrator cannot be removed, demoted or deactivated, and the administrator role cannot give up Administration or its screens — enforced by the database, because there are three ways to do it and a screen only guards the one in front of it
- Permission changes reach a signed-in person on their next page load rather than at their next sign-in

## 10. Shared PO Workflow Engine

- End-to-end PO status flow:
  `Created → Sent to Design → Design Completed → Sent to Yarn → Yarn Processing → Yarn Ready → Sent to Store → Store Processing → Store Ready → downstream production`
- Cross-department workflow synchronization (Merchandise ↔ Design ↔ Yarn ↔ Store ↔ Management)
- Stage tracker and workflow tracker cards
- Status badges throughout the app
- Workflow helpers for knitting, linking, finishing, and store stages (`src/lib/`)

## 11. Tables, Search & Reporting UX

- Reusable DataTable with sort, pagination, and responsive layout
- Two-level grouped table headers for complex PO tables
- Sticky action columns on wide workflow tables
- Search & filter bar on list pages
- Report export buttons (export-ready reports)
- Empty state and loading state components

## 12. Forms & Data Entry

- React Hook Form based record form modals
- Daily production entry modal
- File upload field
- Form registry & form submissions store (persistent)
- Confirmation dialogs for destructive actions
- Toast notifications (Sonner)

## 13. UI / UX Platform

- Light/Dark theme support (light default)
- Responsive, mobile-friendly sidebar and dashboard shell
- Module-aware sidebar navigation (menu adapts to role)
- Tailwind CSS v4 + Radix/shadcn UI primitives
- Geist font, Lucide icons

## 14. State & Persistence

- Redux Toolkit store with slices: auth, merchandise, yarnCheck, storeService, knitting, formSubmissions, notifications, monthlyConfirmed, ui
- RTK Query base API (backend-ready)
- localStorage persistence: session, POs, yarn/store inventory & receiving records, suppliers, notifications, form submissions
- Works fully offline as a frontend prototype — no backend required

---

## In Progress / Upcoming

- Backend API integration for the production floors (their pages still keep their sheets in browser storage)
- Audit trail hardening and deeper stage-level validation
- Reading the last of the buyer orders: Strauss loses the row glued into a page heading, BESTSELLER's sample order finds two of its five deliveries, and Beaumanoir prints five sizes into one cell — each says so on the review screen rather than guessing
