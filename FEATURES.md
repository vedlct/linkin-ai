# Linkin AI ERP — Feature List

Role-based ERP frontend for knit garment operations, covering the full PO lifecycle across Merchandising, Design, Yarn, Store, and Management.

---

## 1. Authentication & Access Control

- Login, Forgot Password, and Reset Password pages
- Real authentication against the API; the session is refreshed on every load, so a permission change reaches somebody without them signing out
- Role-based access control, with the roles held in the database rather than in code — sixteen ship with the system and the client adds their own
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

## 2d. The Front Page

The screen everybody lands on, whatever module they hold.

- **Every figure is the database's.** They come from one view — the same one
  management's own reports read — so the number on the front page and the number
  in the report are one number, and there is nothing to reconcile
- **No module is required to open it.** A dashboard everybody has is the point
  of having one, and each figure is a count rather than a record: safe to show
  somebody who may not open the screen it came from
- **Which figures a role sees is a question about the screen**, so the whole set
  is served and the page decides. A yarn officer does not need the letters of
  credit expiring this week; a commercial officer does not need the months of
  knitting capacity that have been overbooked. Showing everybody everything is
  the same as showing nobody anything
- **The activity stream is what actually happened** — the workflow history,
  which is append-only. Each line is one move an order made and the person who
  made it, so it is a record of events rather than a summary somebody could have
  tidied. An order's first move has nothing before it, and is written that way
  instead of being given an invented previous status
- **The company boundary comes from the orders.** The history table has no
  company of its own, so it is joined through them — a BWSL dashboard does not
  narrate DISL's day
- Each department's front page offers three places to start, and **every one of
  them goes somewhere**. They used to be three labelled cards with a decorative
  arrow, which is a worse promise than no promise

What this replaced is worth recording. The figures came from a fixed list in the
browser bundle; the activity stream was five invented sentences; the order table
was a mock module; and on top of all that sat a count of the forms the viewer
had typed into their own browser storage — for forms no route reached, so the
number never changed. A front door that reports on nothing is worse than no
front door, because people believe it.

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

- Merchandise Dashboard — where every open order is standing, and who has to move next
- PO List — create, edit, delete purchase orders
- Create PO from existing style
- Master Data — buyers, suppliers, styles and materials (§4a)
- Reading a buyer's purchase order, and the shape it arrives in (§2c, §4b)
- Pre-booking — capacity promised before firm orders exist (§8)
- Shipments — the container, and what goes in it (§8e)
- Merchandise management report
- Module settings

### The dashboard

- **Every figure is the database's count, not the browser's.** The order list is
  paged; a screen that counts the page it was handed reports on fifty orders
  while calling the number a total, and nobody reading it could tell
- **Grouped by who has to move next, not by status code.** A merchandiser's day
  is chasing orders sitting with somebody else, so the pipeline reads "Design
  has four of mine" rather than "four are SENT_TO_DESIGN". Stages owned by
  another department are marked as such, and counted together as one figure
- **Late is judged by the order's own date** — the CCD, falling back to the
  delivery date where there is no CCD, so an order does not escape the count for
  want of one of the two
- **Nothing is padded.** The list of orders due this month contains orders due
  this month, and is shown empty when there are none. The screen this replaced
  topped a short list up to three rows with unrelated orders, so a heading
  reading "PO Current Month" could sit over an order due the following March

### The PO workflow list, and its material columns

- Beside every order are two blocks of columns — **the yarn for it and the
  accessories for it**: who is supplying, when it is expected, whether it passed
  inspection, how much arrived, how much went to the floor, what is left
- **Those figures are the owning department's, not a second opinion.** The
  quantities come from the stock rows themselves, whose received, issued and
  on-hand columns the ledger keeps — so a merchandiser and a store keeper
  reading the same order see the same number, which was not true before: two of
  the inputs used to be read out of the viewer's own browser storage, which made
  the figures one person's
- **Counted only when asked for.** The columns cost the server five extra
  queries, so an order fetched without them simply has no block and the cells
  are drawn empty — which is the honest answer to "we did not ask", and a
  different answer from zero
- The one word in the status column is read in the order somebody would ask it:
  **a rejected lot is rejected however much of it there is**, bought-and-on-its-way
  is not the same as nobody having bought it, and stock that has not cleared
  inspection is not stock anybody may knit with

### The management report

- **One row per order.** The report used to repeat each order under five
  hard-coded names taken from a list of demo users, so a management report
  carried more rows than the company had orders, under names nobody employed
- The Merchandise column is **the person who raised the order**, read from the
  order itself
- Which material an order is waiting on **follows where the order is**: an order
  in a store stage is judged by its accessories, everything else by its yarn —
  the same way the ETA and inspection columns beside it already were

### What merchandising reads rather than owns

Four of these screens used to keep their own copy of somebody else's records.
They are now reads of the same rows the owning department works on, which is the
difference between two answers and one:

- **What has been bought** — yarn and the store place and chase these orders;
  merchandising is asking something else, which is whether their order's
  materials will be here in time to make the garments. The expected arrival is
  read **against the order's own ship date** rather than against today: a yarn
  order landing three weeks late matters enormously if the garments ship next
  month and not at all if they ship in June. Under a month of slack between
  arrival and shipping is flagged, because knitting, linking, finishing and
  packing all have to happen in it
- **Yarn and store inventory** — the same lots those departments see, without
  the actions that belong to them. A merchandiser cannot inspect, issue or
  adjust from here, and there is no button that pretends otherwise. Each lot
  links through to the ledger entry that explains its figures
- **Production** — the floors' own screens are the real ones, so this goes to
  them rather than keeping a second copy
- **Master Excel** — the masters have a screen of their own now

## 4a. Master Data — The Four Things Everything Points At

An order needs a buyer and a style. A supplier invoice, a letter of credit and
every yarn order need a supplier. A consumption sheet, a requirement and every
stock lot need a material. Until these screens existed none of the four could be
created except by writing SQL, which meant the system could run its demo data
and nothing else.

- **A code is unique within a company and cannot be renamed.** It is what people
  write on paper and search by, and what half the other tables were matched on
  when they were imported — renaming one silently orphans whatever was filed
  under the old spelling. Sending the code back unchanged is not an error; a
  client echoing the record back should not be refused
- Codes are stored one way — trimmed and upper-cased — so a search finds one
  however it was typed
- **Nothing is deleted.** A buyer with orders, a supplier with invoices, a
  material with stock: each is history somebody may need to read. They are
  deactivated instead, which takes them out of every picker and leaves the
  record intact. Each list shows what would have been orphaned
- **A style belongs to the buyer it was designed for** and does not move. The
  budget gate, the sample rounds and the consumption sheet are all read per
  buyer and style; moving a style would take its orders, samples and budgets
  with it
- **A material's unit is fixed once anything has been counted in it.** Changing
  it afterwards would turn 500 kilos into 500 pieces without touching a single
  figure, so it is refused once a stock lot or a consumption line exists — and
  allowed freely before that, when a typo is just a typo
- A supplier's country decides whether the money leaves Bangladesh, which is
  what decides between a letter of credit and a local transfer. The list says so
- **A buyer orders under brands**: Bestseller is one buyer and JACK & JONES,
  ONLY and VERO MODA are three brands of theirs. The status board is cut along
  them, so they are chosen from a list rather than typed — the source workbook
  spells one brand five ways. A brand with no code given gets one made from its
  name
- **Who maintains what follows who knows the answer.** Buyers and styles belong
  to merchandising, who take the order; suppliers and materials to sourcing, who
  negotiated the lead time. Reading is open to both, because a yarn controller
  choosing a supplier needs the list as much as the person who added it

## 4b. The Shape Of A Buyer's Order

Q27 settled seven formats as the launch set, and each needs something a colour ×
size grid has no room for. None of this replaces the order: the grid still holds
the breakdown, the header still holds the total, and all of it hangs off one or
the other.

- **Several numbers for one order.** Victoria's Secret sends three — a CPO, a
  VPO and a customer order number — and quotes a different one depending on who
  is writing. Rows rather than columns, so a fourth costs nothing and so
  "they emailed about 4471203, which order is that?" searches all of them
- **At most one is the one that gets printed**, and the refusal says so: two
  primaries means the wrong one eventually is
- **Five organisations on one order.** MGF Sourcing's order for Lane Bryant
  names a customer, a ship-to, a vendor, a factory and a bill-to, at five
  addresses. Folding them into the buyer would lose four and the goods go to the
  wrong door
- A role can be set **on one line** rather than the whole order — Victoria's
  Secret ships per line, and the line beats the header
- A warehouse named once is **found again on that buyer's next order** rather
  than retyped, which is how one address comes to exist under four spellings.
  The same name under a different buyer is a different warehouse and is
  deliberately not borrowed
- **A dozen countries, each with its own terms.** Bestseller splits a JACK &
  JONES order across countries, and each carries its own transport mode, cargo
  closing date and cancel date — Germany by sea closing in March, Norway by air
  closing in April. One date on the header would be wrong for eleven of them
- **Box-level packing**, against which shipment verification is done: a
  container that should hold 214 cartons and holds 213 is caught here rather
  than at the port. A box's total is generated from its pieces-per-box and its
  box count — a packing list whose total does not follow from its own two
  figures is why a container comes up short
- A prepack is a box holding several sizes to a fixed ratio, and is counted
  differently by everyone downstream. A prepack counted as solid is a short
  shipment, so the pack type is recorded
- **Three price components on a line**, which add up to the line price. A single
  price column keeps whichever somebody chose and silently loses the rest, which
  is how an invoice comes to disagree with the order it was raised from. Where
  the buyer also states a total it is kept beside the components rather than
  checked against them — when the two disagree that is the buyer's arithmetic to
  explain, and overwriting either would hide the question
- **The buyer's own codes** — EAN, SKU, prepack number — printed on the carton
  and scanned at their warehouse. The only thing that matters is that the code
  on the box is the code they sent
- **Each part is replaced whole.** These come off a document as a set, so a
  re-read is a new set rather than an edit of the old one — merging two sets of
  countries by hand is how a country stays behind after the buyer drops it and
  the goods are made for nobody. Dropping a country takes its boxes with it
- **Where the document disagrees with itself, the screen says so.** The order's
  quantity, what the countries add up to, and what the boxes hold are three
  figures that should agree; when they do not, a merchandiser is told rather
  than one of the three quietly chosen. A buyer who does not split by country
  has no gap reported at all — crying wolf on every order teaches everybody to
  ignore it

## 4c. Budget — The Approval Gate

The client's words, not ours: "this is not a procedural signature, it is the
real control." No money reaches a supplier without GM Boss having approved the
price against a ceiling.

- **A ceiling per buyer, style and stage** — sample money and bulk money tracked
  apart, so "how much is left on ST-4410?" has one answer for each
- Every budget in USD, whatever the supplier invoices in
- Three of the four figures are never typed by anybody: committed follows from
  approvals, spent from payments, remaining is worked out from both. A balance
  cannot be edited into agreement with a decision somebody wants to make
- **A ceiling never moves without a reason.** GM Boss may raise or lower it
  whenever they like, and every move is kept with the figure before, the figure
  after and why — the database refuses the change if the reason is missing, by
  three separate routes
- A ceiling cannot be cut below what is already committed and spent, which would
  invalidate approvals that were correct when they were made
- Budget health at a glance — healthy, warning, critical, exhausted — with one
  click from a band to the ceilings in it
- **The approval queue**: every invoice waiting, oldest first, each row already
  carrying what the decision turns on — what it comes to in USD at today's rate,
  what the ceiling has left, and whether the one fits inside the other
- Approving is one click; refusing asks for a reason first, because a price
  refused without one leaves the merchandiser nothing to negotiate on
- The decision record: every approval and refusal, with the rate applied and the
  ceiling's balance before and after — so a decision taken last season can be
  re-read without depending on today's rate or today's budget. A decision cannot
  be altered or deleted; the database refuses both
- Exchange rates on the budget module rather than in settings, because the rate
  is part of the decision. A rate is never edited — a new one closes the old one
  and leaves it on the record
- An invoice in a currency with no rate on file is refused rather than guessed at
- Opening the module is not authority to approve. Who may decide, and up to what
  value, is held per approver in the database and checked at the moment of the
  decision

## 4d. Sourcing — What Is Needed, What Is In The Store, What Has To Be Bought

The client's Q17: stock is looked at before anything is purchased, and only the
shortfall goes to a supplier. So a requirement is never one number — it is four,
in the order they are settled.

- **Worked out, not typed** — the order's confirmed quantity multiplied by the
  style's current consumption sheet, one line per material. The wastage
  allowance is already in the figure and stays visible beside it
- The calculation is kept in pieces and read back on the screen: 9,500 garments
  × 0.55 per garment = 5,225 kg, from consumption version 3. A figure nobody can
  take apart is a figure nobody can argue with
- **Once per order, and once per stage.** A style is sourced twice — once for
  the sample and once for the bulk — and a second run against the same one is
  refused rather than merged, because it would double every figure behind it
- Calculating before the quantity is confirmed is refused with the reason, not
  with a constraint error: material bought against an unconfirmed order is
  material bought twice when the buyer settles on a different figure
- **The store first.** Every lot of that material with anything left, oldest
  first, with what is on hand and what is actually available — the difference
  being what other orders have already claimed
- Holding a lot claims it in the stock ledger, so the same kilo cannot be
  promised to two orders. The claim is refused by the stock itself, not by a
  check that could be stale by the time it is acted on
- Holding more than the requirement needs is refused too — stock held for
  nothing starves the order that needed it
- "Covered from stock: 1,500 kg" can be taken apart into the lots it came from,
  with who held them and when
- A store that was checked and had nothing is recorded as such, because a
  requirement nobody has looked at and one with nothing available look identical
  otherwise, and the difference decides whether anybody should be buying yet
- Overdue, due soon, on track — worked out from the date the material is needed,
  and one click from a band to the lines in it
- Quantities are never totalled across materials: kilos of yarn and pieces of
  button added together is a number nobody can use, so the dashboard counts
  lines
- **Q16 — one requirement, several suppliers.** A shortfall split across three
  Performa Invoices still adds up against one figure, and each invoice line
  names the requirement it covers

### Performa Invoices

The document half of the gate, and deliberately a different module from the
decision: the person who negotiates a price is not the person who approves it.

- Raise an invoice against a supplier, buyer, style and stage; the ceiling it
  meets is worked out from those rather than chosen
- Price its lines, from the materials the style consumes
- **Sending it for a decision is the point of no return** — from then the
  document is read-only, because GM Boss must decide on what was sent and not on
  what it became afterwards
- **A refused invoice is never edited.** The replacement is a new document
  carrying the old one's scope and lines, pointing back at it, so the
  negotiation reads as one thread rather than as a price that quietly changed
- Foreign suppliers and local ones are marked apart on every list — one is paid
  by letter of credit, the other by transfer

## 4e. Commercial — Money Out, Goods In

What happens after GM Boss approves a price. A foreign supplier is paid under a
letter of credit, a local one by transfer — the client's Q23 — and nothing here
can happen against an invoice nobody approved.

### Payments

- **Instalments, not one payment** (Q21) — an advance and a balance are two
  records against the same invoice, each with its own date, amount and bank
  reference, numbered so the same one cannot be paid twice
- The instalments against one invoice cannot add up to more than the invoice
- Planning and releasing are separate. A planned instalment is what a treasury
  needs a week before the money moves; **releasing is the moment the budget is
  spent** — committed money becomes spent money in the database, so the
  remaining balance GM Boss approves against is always the truth
- A released payment needs its bank reference before it will go: afterwards it
  is the only thing the transfer can be traced by
- A payment that has been made cannot be cancelled or edited. A payment made in
  error is corrected by a new record — the same rule as the stock ledger, for the
  same reason
- An RTGS transfer needs no second signature; the approval of the price was the
  authority
- What the budget is charged is the converted figure at the rate on the day, and
  it is held on the payment rather than recalculated — so the figure that moved
  the budget is the figure on the record. A currency with no rate on file says so
  rather than charging nothing

### Letters of credit

- **One credit may cover several invoices** (Q20), and what it covers of each is
  recorded separately, so nothing can be covered twice
- What is left on a credit follows the payments drawn under it and cannot be
  typed. A payment beyond it is refused here, as the bank would refuse it
- **Amended, never replaced** (Q24). Every amendment is numbered as the bank
  numbers them, carries the value before and after, and cannot be deleted — the
  database refuses. The face value is always shown against what was originally
  issued
- Only an amendment the bank accepted moves the credit
- A credit cannot be amended below what has already been drawn under it
- Expiring, expired, open — worked out from the dates, because a shipment after
  the latest shipment date is a discrepancy the bank can refuse to pay on, and
  nobody notices a date passing

### Goods receipts

- **Several deliveries against one invoice is normal** (Q22), each its own
  document with its own challan, date and store
- The form opens from an invoice and shows what is still pending on each line,
  so the figure being typed can be read against the figure being fulfilled
- **Only the accepted quantity becomes stock.** Rejected material is recorded
  and goes nowhere: it is in the building, but counting it as stock is how a
  store is short at the moment it matters
- What is accepted goes through the stock ledger, advances the invoice line, and
  through it the requirement the material was bought for — so "still to buy"
  answers itself
- Each line says which lot it became, so a bag on the floor traces back to the
  delivery it arrived on and the invoice that bought it

### Exports — documents out, proceeds back

The selling half. Between the goods leaving and the money landing sits a set of
documents, and every day they are not with the bank is a day the company has
shipped and not been paid.

- **Shipments with no file open are listed first**, with how long ago they went
  — an export nobody opened a file for is the one that goes unnoticed longest
- The invoice and bill of lading are carried from the shipment rather than typed
  again, because typed twice they come to disagree
- The set: export invoice, packing list, bill of lading, certificate of origin,
  GSP, the buyer's own credit where the sale is on credit terms, the customs
  reference, and the Bangladesh Bank EXP form the proceeds are reported against
- **A set is not called prepared without an invoice and a packing list.** A bank
  that receives an incomplete set raises a discrepancy, and a discrepancy is the
  buyer's opening to renegotiate a price on goods that have already gone
- Documents do not go to the bank without naming it — it is who the proceeds
  will be chased from
- **One file per shipment**, because a shipment negotiated twice is a shipment
  paid for twice
- Proceeds are not recorded without the figure and the date: the credited amount
  is rarely the invoice to the cent, and the difference is what a reconciliation
  is made of. The shortfall against the invoice is shown beside it
- **The file moves forwards.** Where the bank sends a set back it is recorded as
  a discrepancy with what the bank found — the correction has to answer it —
  and the corrected set re-enters wherever it belongs
- A realised file stops accepting changes: it is the record of what was
  presented to the bank
- The clock: days since the documents reached the bank, on every row, stopping
  the day the money lands

## 4f. Quality Control

The client's Q32: Quality holds a login of its own, apart from the Yarn and
Store departments that used to contain inspection. One register across the whole
factory — incoming material, the floors and pre-shipment — which is the only way
a defect trend can be read across departments rather than inside one.

- **An inspector records findings, not conclusions.** There is no verdict field
  anywhere on the screen or in the API. The inspector enters what was presented,
  what was looked at and what was found; the database works out Passed, Passed
  With Rework or Failed from those against the checkpoint's limits
- **One critical defect fails the lot**, whatever the limits say
- The limits live on the checkpoint, so a buyer tightening its standard is a
  configuration edit rather than a release. A checkpoint with none falls back to
  the system defaults, and the screen says which applied
- A refusal states its own arithmetic — "critical 2, major 6%, minor 0.4%
  against AQL 2.5/4%" — rather than simply saying no
- The three severity counts follow the findings through a trigger; the defect
  rate is generated from rejected against inspected. None of the four can be
  typed
- Severity is copied onto each finding from the defect type, so reclassifying a
  fault next season does not rewrite verdicts already reached
- **A fault is attributed to the floor that caused it, not the one that found
  it.** A dropped stitch found at finishing belongs to knitting, and the defect
  analysis groups by that — a report that cannot separate the two sends the
  wrong floor away to improve
- A failure can be inspected again: the new inspection supersedes the old, and
  passing clears it
- **Or the goods can ship anyway** — recorded as a concession with a reason and
  the name of whoever decided, which is the difference between a documented
  business decision and a quality system that can be talked out of its answer
- The register counts failures that still stand — no re-inspection, no
  concession — because each one is a shipment `sp_release_shipment` will refuse
  to release

## 4g. Capacity Planning

The client's Q26. Gauge-wise machine minutes, month by month — the answer to
"can we take this order in March?"

- **Planned per gauge**, because a machine serves one gauge and cannot be
  re-pointed: twenty free machines at 12 gauge are no help to an order that
  needs 7
- A month's minutes are built from the machines that are actually running at
  that unit, the working days, the shifts and the minutes each — not from a
  figure somebody types. A machine in maintenance is not capacity
- Efficiency is applied on top: the gap between what the machines could do and
  what can honestly be promised
- **A booking the month cannot take is refused**, and the refusal comes from the
  database with the pool locked, so two planners cannot both be told yes
- Minutes come from the style's standard allowed minutes. A style nobody has
  measured is refused rather than guessed at — the client's own risk register
  notes that not every style has one yet, and a plan built on a guessed figure
  is a plan built on nothing
- The figure used is kept on the booking, so re-measuring a style next season
  does not rewrite what last season's booking was based on
- A pre-booking can hold minutes too (Q4): capacity is promised to a buyer
  before any firm order exists, and a planner who cannot see that promise will
  sell the same month twice
- **Free minutes may be negative**, and the board says so. The ordinary way a
  month becomes overbooked is not a greedy booking — it is booked comfortably,
  two machines go to maintenance, the pool halves, and the bookings stay
- Releasing minutes is a status change, never a deletion: the month remembers it
  was promised and to whom

## 5. Design — What One Garment Takes

Merchandising asks, Design answers, merchandising decides. Everything sourcing
later buys is worked out from the figures on this sheet, which is why so little
of it can be changed quietly.

- **Merchandising asks for the sheet**, because it is their order and they
  answer for the figures. Design cannot raise its own request, and cannot
  approve its own sheet
- **One outstanding request per order.** Asking twice does not get an answer
  twice; it gets two queues with the same job in both
- Design fills in what one garment takes of each material. The net figure and
  the **wastage allowance are kept apart**, so a planner can see the allowance
  they are carrying, and the **gross is generated from the two** — a sheet
  cannot state a figure its own numbers do not support
- Colour and size are set only where consumption actually differs by them: a
  sweater's yarn varies by size and its main label does not
- The same material cannot appear twice for one colour and size — two lines
  would be added together by everything downstream
- **The lines are replaced whole.** A sheet is prepared and reviewed as a
  document, and patching one line of a submitted sheet leaves nobody sure what
  was approved
- **A sheet sent back is not finished work.** It returns to Design's queue
  exactly as a fresh request does, and a rejection carries its reason — "rejected"
  on its own tells Design to guess, and the next version comes back wrong in a
  different way
- **An approved sheet is not edited.** Material may already have been bought
  against it. Correcting one means a revision
- **Revisions are kept, not overwritten.** The approved revision stops being
  current and stays exactly as it was: "we ordered 4,200 kilos because the sheet
  said 1.4" is an answer only while the sheet that said 1.4 still exists. Only
  one revision is ever current, and the earlier ones are shown beside it
- A new revision **starts from the approved one's lines**, because a correction
  is usually one figure in twelve and retyping the other eleven is how the other
  eleven change too
- The sheet shows what the whole order comes to at each figure, which is the
  number sourcing actually buys against — the order quantity times the gross,
  computed by the server so the screen and the requirement cannot differ
- One screen serves both sides. The filter says whose turn it is rather than
  hiding the other half, because the two are looking at the same document from
  opposite ends

## 6. Yarn — From "Can We Cover This?" To "It Is On The Machine"

One chain, read from either end. Merchandising asks whether an order's yarn can
be covered; the floor eventually receives it; and everything in between exists
so the two ends can be connected when somebody asks why.

### Asking, and buying

- **A requisition keeps three quantities apart**: what the order needs, what the
  store found when it looked, and — generated by the database, so nobody can
  type it — what that leaves to buy. Folding them into one "to order" figure
  would lose the fact that somebody actually checked, and when
- A request can be raised before the exact yarn is settled: it names a
  composition and a colour, and the material code follows. Refusing to record
  the question until the answer exists is how requests end up on paper instead
- **Offers are compared and one is chosen**, and the ones that lost stay on the
  record — without them there is nothing to show why the chosen price was the
  chosen price. Exactly one offer per request can be selected, and re-deciding
  moves the selection rather than creating a second
- An order cannot be placed against an offer nobody chose, so the record shows
  the decision was made before the money was committed
- Where an order comes from an offer, the supplier, price and currency are
  **copied from it** rather than retyped. The order value is generated from
  quantity and price, so an order cannot state a total its own arithmetic does
  not support
- A request that has been ordered against is **not reopened by a later stock
  count**: the order is placed and the money committed

### Arriving, and being accepted

- **Arriving is not receiving.** A lot at the gate is recorded against its
  challan and is not stock. Nothing reaches the ledger until the lot has been
  inspected — unaccepted yarn on the shelf is yarn the floor eventually knits
  with
- Inspecting a lot **is** what puts it in stock: the verdict, the ledger posting
  and the link back to the resulting stock lot happen in one database
  transaction, so there is no moment where yarn is accepted and not on the shelf
- Accepted yarn must be taken into a named store. Stock that is nowhere is stock
  nobody can find
- **A lot can be inspected twice.** The supplier replaces what was rejected and
  it is looked at again; the second verdict does not erase the first. Both are
  kept and numbered, because the supplier performance figures are counted from
  them
- Accepting and rejecting more than actually arrived is refused by the database,
  so the rule holds for every route into the data
- What an order has received is a **running total the lot trigger keeps**, and
  what is still outstanding is generated from it. There is no way to mark an
  order received without a lot having arrived

### Shade, and the laboratory

- **The swatch card gates the knitting floor.** A swatch is knitted from the
  delivered lot and sent to the buyer; until the card comes back approved, the
  yarn is in the store and does not go up
- A rejection carries its reason — the table itself refuses one without. Without
  a reason the supplier has nothing to correct and the next lot arrives the same
- "Resubmit" is a status of its own: it says the buyer asked again, which is not
  the same as nobody having looked yet
- Laboratory readings are **strings, not numbers**: the lab reports "2/28" as
  readily as "18.4" and "within shade band". The overall verdict is the lab's
  judgement and is recorded rather than derived — every reading can be inside
  tolerance and the lot still be held
- The readings go in with the report, in one transaction. A verdict with nothing
  behind it is an opinion

### The store, and the floor

- Inventory is read lot by lot from the stock ledger. There is no editable
  balance and there should not be one: a figure somebody can type is a figure
  that stops agreeing with the movements behind it
- **Available, not on hand**, is the figure that matters — what other orders
  have already claimed is held back, and a floor sent to collect reserved yarn
  comes back empty-handed
- Issuing posts each lot to the ledger as the note is saved, so the balance
  follows the movements rather than the paper
- **A lot whose shade was rejected cannot be issued**, and the refusal is the
  server's rather than the form's. A lot with no card at all is a different
  answer from a card that says no, and the screen says which it is: trial
  quantities are issued before any swatch exists, and refusing those would stop
  the work the card is meant to protect
- The whole note is checked before any of it moves — over-issuing one lot does
  not leave three others already gone
- **Supplier performance** is measured rather than asserted: lead times against
  what was agreed, and lots rejected as a share of lots delivered

## 7. Store — Accessories And Trims

Buttons, labels, zips, polybags. The same four steps as yarn, with two
differences that shape the whole module.

### A delivery is a header with lines

- One challan carries seven small items, often for several orders' worth of
  trims. Recording each as its own delivery would mean typing the challan seven
  times, which is how challans stop being typed at all
- **Each item appears once**, with its total quantity. Two lines for one button
  would double what the store thinks arrived, and the refusal says so
- Entering a delivery and checking it are one screen, because they are one
  conversation: the challan is entered in the morning and walked round the shelf
  in the afternoon, by the same person
- **Nothing on a delivery is stock.** Accessories are the easiest thing in the
  building to put on a shelf and forget to check, so a line reaches the ledger
  only when it has been accepted
- Accepting a line is one database call that records the verdict, posts the
  movement and writes the resulting lot back onto the line — there is no route
  in that accepts goods without moving them
- **Re-inspecting moves the difference, not the total.** A line that took 300 in
  and now accepts 500 puts 200 more on the shelf; accepting less takes the
  difference back out as an adjustment rather than pretending the first receipt
  never happened
- Each look is kept as its own numbered attempt. The first verdict is what the
  supplier was told, and a supplier's record is the history of those
- A rejection carries its reason — without one the supplier has nothing to
  correct and the next delivery arrives the same
- A delivery's standing is **derived from its lines**: Accepted only when every
  line is settled and none was rejected, Under Inspection while one is still
  unchecked. Leaving it to a person means a delivery marked Accepted with three
  lines nobody has looked at

### The floor asks; the store serves

- A requisition names what a floor needs against an order, and the store issues
  against it. Agreeing and issuing are separate steps because they are separate
  decisions, made by different people on different days
- **Issuing fills the requisition up.** Each line names the requisition line it
  answers, so what is still owed falls as the goods leave. Before this was
  fixed, the store handed over every button a floor asked for, the requisition
  still read as fully pending, and the store sent them again
- The whole note is checked before any of it moves — over-issuing one lot does
  not leave three others already gone
- A movement needs a destination and an order: goods issued to nothing are goods
  nobody can cost, and stock with nowhere to go has simply vanished

### What is on the shelf, and what it cost

- Inventory is read lot by lot from the ledger, with no editable balance — a
  figure somebody can type stops agreeing with the movements behind it
- **Free, not on hand**, is the figure to read: a floor sent to collect reserved
  buttons comes back empty-handed
- The per-order view is a denormalised snapshot kept by trigger — received,
  issued, and the balance generated between them — so opening it does not
  aggregate the whole receipt and issue history
- Two reports, which the client names separately: the deliveries that came in,
  and the verdicts passed on them. They are not the same list — a line looked at
  twice appears twice in the second

## 8. Management — Pre-booking And The Reports

### Pre-booking

Capacity promised to a buyer before any firm order exists — "roughly twelve
thousand pieces of 12 gauge in March". It is not a sample round and does not
replace one: a sample asks whether the garment is acceptable and says nothing
about how much will be ordered.

- **Two quantities, kept apart on purpose.** What somebody declared the buyer
  would confirm, and what the orders actually raised against the booking come
  to. They are allowed to disagree
- Orders are **linked** to a booking as they are raised, with the quantity that
  goes against it — usually the whole order, but an order can be split across
  two months' bookings
- The booking's status follows the linked orders, never the declared figure.
  Nothing overwrites one with the other, because a booking whose two figures
  disagree is exactly the row the variance report exists to surface
- A booking with orders against it cannot simply be cancelled — the orders are
  unlinked first, deliberately, so the cancellation does not quietly orphan them
- The gauge is on the booking (the "GG" column on the client's own pre-booking
  sheet), so the capacity board and the booking sheet speak about the same thing

### The reports

Every report reads a database view straight through. The figure on the screen,
the figure in the Excel export and the figure quoted in the meeting are one
figure, because there is one place it is computed.

- **Management dashboard** — live orders, orders past their delivery date,
  invoices waiting on approval, budget left, LCs about to expire, requirements
  nothing covers, months that are overbooked. A count that should be zero is
  coloured when it is not, and each tile opens the screen it came from
- **PO Detail Tracker** — where every order has reached, across every
  department, in one row. The client's complaint was that answering "where is
  this order?" meant asking four departments. Whether an order is late is
  decided in the database, so the export and the screen cannot disagree
- **Order Booking Summary** — the order book by buyer, and by the month it was
  taken on. Both halves arrive in one response, so the page cannot end up
  quoting two different weeks at once
- **Month-wise Confirmed Quantity** — what each buyer confirmed in each month
  and how much of it has shipped
- **Initial Booking vs Confirmed Balance** — the variance the pre-booking module
  exists to produce: promised, declared and ordered side by side, with the gap
  between the last two. "Only the rows that disagree" is filtered by the server,
  so the count on the card and the rows in the table are the same answer
- **BWSL / DISL Production Summary** — output by unit, stage and month. Scoped
  to the company you are acting as, and widened to both **only when asked**:
  reading across the two companies is a decision somebody makes, not a boundary
  that quietly is not there
- Every one of these is **filtered to the acting company**. A view cannot see
  who is asking, so the boundary is applied above it — and with no acting
  company a report returns nothing rather than everything
- **Production Dashboard** — the GM's month at a glance, worked out the way the
  client's master schedule works it out: booked minutes (quantity × costing
  minutes, orders and pre-bookings) against machine minutes for each gauge group
  (3/3.5, Multi 5+7, 9, 12/14), with the part past capacity marked; the month's
  order pipeline (not started, in production, closed, cancelled); orders whose
  proposed inspection is past or within 14 days with yarn not in-house; shipped
  value by month; the largest buyers this year; production and sample machines
  per factory (Best Wool, Surabari, Dynamic); costing minutes; and minutes and
  average minutes per piece by month and gauge group; pieces shipped by each
  floor (Best Wool 1 and 2, Dynamic); and what each buyer held machine time for
  in January against what they have confirmed since — counted under every brand
  that pre-booking covers, with the buyers who ordered without holding time on a
  line of their own. Both companies together, or the acting company only. Open
  to Admin, Management and the GM. Every chart has a table view

### The master schedule, imported

The planners run both factories from one workbook — *MASTER SCHEDULE OF 2026*.
`php artisan erp:import-master-schedule <file.xlsx> [--dry-run] [--as=email]`
brings it in:

- **Each month sheet row** becomes an order, or a pre-booking where the row is
  grey or says PRE-BOOKING. A **red row is a cancelled order** — kept, counted,
  and blocked by the database from moving through the workflow until restored
- The **BYR NAME cell** is read as buyer, brand and merchandiser —
  "J&J(PREMIUM)- SHAZAL" is Bestseller, Jack & Jones Premium, Shazal — so the
  ninety-odd spellings in a year's workbook land on 26 buyers
- **PROD STATUS** sets the stage (CLOSE → completed, RUNNING BW/DS → knitting);
  the DSIL column or RUNNING DS puts an order under Dynamic. The schedule only
  ever moves an order forward, never back past where the workflow has taken it
- The yarn columns set **in-house** and the **yarn ETA** ("ORDERED ETA 15TH SEP")
- The **CAPACITY sheet** becomes 2,081 machines marked Production or Sample, and
  monthly machine minutes per factory and gauge group
- The **export summary** becomes shipped quantity and value per month, for both
  companies and for each
- The **four yarn sheets** — the two date windows and each factory's April
  deliveries — become the yarn plan: 1,416 rows, each tied to the order it is
  about where one matches, with the local and imported ETA kept as a date where
  the planner knows one and as their own words where they do not ("ORDERED ETA
  25TH APR", "IN-HOUSE; BALANCE YARN 758 KG")
- The **COMPARISON sheet** becomes confirmed against initially pre-booked
  quantity, buyer by buyer, gauge band by gauge band, month by month. The rows
  that add several buyers up — "MGF ALL BRAND", "BONOBO/CELIO/GMS" — are marked
  as such, so the buyers total to the sheet's own grand total to the piece
- The **EXCESS QTY BASED CAPACITY sheet**, the **advance-quantity grids** under
  the yarn sheets, **last year's closing output**, and the **shipment tables by
  factory and by buyer** are all kept as the planners state them, with the
  sentences the planning sheets carry under their figures
- The **tables each month sheet closes with** — three delivery slots with the
  minutes each holds, the minutes booked into them and the pieces behind them,
  and the month's capacity and booking by gauge — come in with the orders above
  them
- On the order itself: **trims and attachments**, nylon-spandex and lurex, the
  **projected local and imported yarn production start**, the **lead times**, the
  **certificate** the buyer requires (GRS, RWS, OCS), which month the local and
  imported yarn count in, and January 2027's linking yarn status
- These tables are **written whole by each import**: a row that leaves the
  workbook leaves the system with it, so nothing survives from a revision the
  planners have moved on from
- **Run it again with each new workbook**: rows are recognised and updated, not
  added twice; an order that has left the schedule is set aside, not destroyed
- Every import is **checked against the workbook's own ORDER BOOKING SUMMARY**
  and recorded. Where a TTL MIN cell disagrees with quantity × costing minutes
  the import books the product and lists the row, so a gap between the system
  and the summary sheet is explained row by row
- `php artisan erp:remove-demo-data` takes the demonstration buyers, orders,
  pre-bookings, styles, sample rounds, machines and capacity out; accounts,
  roles and permissions are left alone
- The workbook records the order and says nothing about the sampling, so the
  sample screens open empty on a system with a year of business in it.
  `php artisan erp:open-sample-rounds` raises a round against orders that have
  none — the buyer, the style, the merchandiser, the date the sample is wanted
  by and where the yarn and trims stand all read off the order, and each round
  is carried to a different point in the cycle so the board shows the work as it
  actually moves. `--remove` takes back exactly those and leaves anything the
  sample room has raised since

### The master schedule, as a spreadsheet

**Master Schedule** is a module of its own, open to every role. The GM and the
administrator keep the workbook; everyone else reads it. Who reads and who
writes is set on Roles & Permissions like any other module.

- **Master Schedule (Excel)** opens the workbook as a real spreadsheet (Univer,
  open source), not a screen drawn to look like one. For a reader it is the
  same sheet, read-only, and it says so when the GM has saved a newer version
- **Master Schedule (Tables)** lays out every sheet — the months, the summary,
  the comparison, capacity, the yarn sheets — as plain tables with the sheet's
  own colours and figures. Month sheets can be searched and filtered by colour,
  and a row that is an order opens as a form with every field of the order

What the spreadsheet does:

- **Whatever Excel does to a sheet, this does**: formulas, number and date
  formats, fonts, fills, borders, merged cells, frozen panes, filters, sorting,
  find and replace, conditional formatting, data validation, notes, links,
  images, inserting and deleting rows and columns, new sheets, undo and redo,
  copy and paste to and from Excel
- **A row of a month sheet is its order.** Typing into it writes to the order;
  a change made to the order on any other screen is written into the row the
  next time the sheet is opened or looked at. A formula counts — `=14490-3900`
  in ORDER QTY sets the quantity to 10,590, and the lead-time columns follow
  their own `=F−N`
- **A row with a buyer typed on it is a new order**; a row deleted is an order
  withdrawn, and that one thing is asked about first. A row cut to another
  month's sheet moves month. Rows keep the order they stand in, so sorting or
  dragging is all it takes to reorder them
- **Colour means what the sheet's own key says it means.** A red buyer or style
  cell is a cancelled order — painting it cancels the order, taking the red off
  brings it back — and green, grey, yellow and blue cells and red lettering are
  read the way the import read them (checked against all 2,466 rows)
- Rows that were on the client's sheet and are not orders — pre-bookings, lines
  carried for reference — stay ordinary cells
- **Nobody presses save.** A pause in typing saves the workbook and writes what
  changed to the orders. Two people saving over each other is refused rather
  than allowed, and whatever an order could not take is listed with the reason
- **Download as Excel** hands the whole workbook back as a .xlsx

`private/master-schedule-workbook/xlsx_to_workbook.py` writes the client's
.xlsx out as the workbook the screen opens, and
`php artisan erp:load-schedule-workbook <file.json>` puts it in place and ties
each row to the order the import made from it. Not in the open-source
spreadsheet: charts, pivot tables, printing and macros.

## 8b. Production — The Factory Floor

Yarn goes up to knitting, comes down to linking, and leaves through finishing.
One module rather than three: the floors share a store and a set of
requisitions.

- Knitting — floor dashboard, production planning board, store requisition, issuance log, daily progress
- Linking — floor dashboard, store requisition, store issue log
- Finishing — floor dashboard, store issue log
- **One set of screens, not three.** The floors keep the same four records — the
  plan, the day's work, what was asked of the store and what the store gave —
  and differ only by the stage they are filtered on, which is how the API serves
  them and so how the screens are built
- **One plan per order per floor**, and how much has been made against it is
  never typed: the database keeps it from the shifts recorded, so a board
  claiming ninety per cent while the daily sheets say half is not a state the
  system can reach
- **One shift is reported once.** A second sheet for the same order, day and
  shift is two answers to what the floor made; a correction edits the sheet that
  exists
- Good pieces are produced less rejected, worked out by the database. Rework is
  not deducted — it is output that passed this floor and goes back for a fix,
  and taking it off would count it twice
- Open requisitions sit on the floor dashboard beside the plan, because a line
  short of thread stops whether or not the board looks healthy
- The issuance log is read-only on the floor: the store issues, the floor
  receives. Two counts of one trolley is the failure that avoids
- Each floor's sheets fold under it in the menu rather than listing ten items in a row
- Each floor has a person, not a shared password. **Knitting In-charge,
  Linking In-charge and Finishing In-charge** are the same grant with different
  screens: the knitting in-charge signs in to knitting and the linking pages are
  not there — not greyed, not refused on click, not in the menu — and above them
  a **Production Manager** who holds all three. They move an order through the
  nine production steps of the workflow, which until then nobody but the
  administrator could do

## 8c. Notifications

Twelve events, and an inbox per person.

- Ten of the twelve are written the moment the thing happened; the two that are
  about time passing — a credit expiring, material sitting unsourced — are swept
  nightly at one in the morning, and the database is backed up half an hour
  later, kept for a fortnight
- **Every alert is written by a database trigger** at the moment the thing it
  reports actually happened — an invoice submitted, a budget passing its
  ceiling, a lot failing inspection, a month going overbooked. An alert and the
  fact behind it therefore cannot disagree, and an import or a second client
  raises the same alerts this application does
- **Addressed to a person or to a role, never both**, and the table enforces it.
  An approval request goes to the role holding the authority so it survives a
  change of staff; the outcome goes back to whoever raised the document. An
  alert addressed to both would be answered twice or by nobody
- The screen says when something is addressed to your role rather than to you,
  because somebody else may answer it first
- **The thresholds are rows, not code.** "Warn at 75 per cent of budget" and
  "warn fifteen days before a letter of credit expires" are judgements that get
  tuned in use; held as rules they are edited on a screen, written into triggers
  they would need a release every time somebody wanted a quieter inbox
- The event key is **not** editable — it is the trigger's handle on the rule,
  and renaming it would silently stop the alert it belongs to
- Reading the rules needs nothing; changing them needs the admin module. Knowing
  why your inbox looks the way it does is not a privilege
- **Two of the twelve are about time passing** rather than an event — a credit
  coming up to expiry, material still unsourced as its date approaches. Nothing
  changes in the database on the day a credit comes within fifteen days of
  expiry, so a daily sweep asks the question instead
- The sweep **says each thing once**. A credit that is still expiring tomorrow
  does not produce a second alert, because an inbox that repeats itself every
  morning is an inbox people stop reading — which is the failure the whole
  mechanism exists to prevent
- An alert that has been read and is still true gets said again on the next
  sweep, which is a reminder rather than a repetition
- **An alert expires without being deleted.** "Expires in fifteen days" is worth
  nothing on the sixteenth day and worth having in the record
- An alert addressed to somebody else cannot be read or dismissed by guessing
  its number, and clearing the inbox clears only your own
- The badge is red only for what is actually wrong, as opposed to what merely
  happened. A badge that is always red is a badge nobody reads twice
- The count is fetched separately from the list and polled once a minute; the
  list is fetched only when the bell is opened

## 8d. The Stock Ledger, And The Floor Hand-overs

Two screens that cut across the floors rather than belonging to one, and answer
the same question about different things: where did this quantity come from, and
where did it go.

### The ledger

- **Every balance in the system is the sum of these entries.** A lot's
  quantities are running totals a trigger keeps from the ledger, and what is on
  hand is generated from those — so the ledger is not a report of the stock, it
  is the stock
- **There is no write path, and that is the feature.** Entries arrive through
  the procedures that receive and issue; a ledger an application can edit is not
  a ledger. A mistake is undone by a reversing entry, never by changing the
  original, and a reversal is marked as one
- Every entry records **the document that caused it** — the lot inspection, the
  issue note — so a figure can always be traced back to the thing that moved it
- Opening a lot shows its whole story oldest-first with the **balance after each
  entry**, which is the one context where that phrase means anything. The
  balance after the last entry is what the shelf holds; if the two ever disagree,
  it is not the ledger that is wrong
- Which way an entry moved the balance is read rather than assumed: an
  adjustment carries its sign in the quantity, and a reservation moves no stock
  at all — it changes what is available to somebody else

### The hand-overs

- **Both sides are recorded.** Knitting says it sent 4,000 and linking says it
  received 3,940, and the sixty pieces become a question somebody has to answer
  rather than a number that quietly went missing between two floors. Work in
  progress can be located instead of inferred
- A hand-over sits **awaiting a count** until the receiving floor counts it in.
  Nothing is wrong at that point, because nobody has looked yet
- **The receiving floor's count is what gets written**, whatever the sending
  floor said, and the gap between the two is generated by the database — no
  floor can declare that nothing is missing
- Counts that disagree make a **dispute**, not a rounding. A short count has to
  say what happened: "sixty missing" with nothing beside it tells the next shift
  nothing
- **Closing a dispute means explaining it, never correcting a count.** Both
  numbers stay exactly as they were taken — rewriting one to make them agree is
  how a floor's losses stop being visible
- A hand-over is counted in once. A floor does not hand over to itself, and
  goods entering the first floor have no floor upstream of them

## 8e. Shipments — The Container, And What Goes In It

A shipment is booked against a buyer weeks before anybody knows which cartons
will make the sailing, and then filled. What it carries is the sum of its
loading list.

- **Booked empty, and filled separately**, because that is the order the two
  decisions are taken in. A container is reserved against a sailing long before
  the last carton is packed
- **The loading list is not paperwork.** Releasing a shipment is refused while an
  order on it has an outstanding failed inspection, and the check finds those
  orders by joining through the items — so a container with none is one that
  check cannot see into. The refusal is the database's, so it holds for an
  import and a second client as much as for this screen
- **One container, one consignee.** An order belonging to another buyer is
  somebody's goods going to the wrong company, and it is refused by name: "Order
  PO-2026-00002 belongs to a different buyer"
- The loading list is **replaced whole**, because it is decided as a list —
  three orders going out together, and dropping one changes what the other two
  are shipped alongside
- **The quantity on the shipment is a trigger's roll-up of its contents**, so it
  cannot claim to carry more than it has been given. Nobody types it
- A container **declared ready and empty** is refused for the same reason: there
  would be nothing for quality to look at
- **Once it has gone, what it carried is what was declared** to customs and to
  the bank. Only the documents that follow it — the bill of lading, the
  container number, the invoice, the arrival date — can still be filled in
- The delay against the planned sailing is **kept by the database from the two
  dates**; nobody types over a delay. A sailing that has come and gone with the
  container still here is counted on the screen's own figures

## 9. Administration

- Sixteen roles, one per department that acts: merchandising, design, yarn,
  store, sourcing, commercial, quality, the **sample room**, the **planners**
  who own the master schedule and the capacity board, the **three floors** and
  the **production manager** over them, plus management, the GM and the
  administrator
- `php artisan erp:create-team-accounts` opens an account for each of those
  departments and for **every merchandiser the master schedule names** — the
  workbook says who handles each order, so the account and the order find each
  other from the first sign-in. Run it again after a new workbook and it adds
  whoever is new and leaves everyone else, and their passwords, alone
- People — add somebody, edit them, unlock an account that locked itself out at five wrong passwords, set a temporary password, sign somebody out everywhere, take a leaver off
- A password an administrator sets is temporary: the person is held on the change-password screen until they choose their own, and choosing one signs out every other session
- Roles — one grid, roles down and modules across, so "what does a merchandiser see that a designer does not?" is answered by reading a row
- Three states per cell, not two checkboxes: cannot open, see only, see and change. Read-without-write is a real answer and write-without-read is not a state a screen can be in
- **An order is read by every department that works on it.** Design writes
  consumption against it, Yarn buys for it, the store receives its trims, the
  floors knit it — each of them reads the order behind their own screen and none
  of them can change it. The screens they are not meant to open are kept off
  their menu rather than left to be refused on arrival
- **Read-without-write reaches the screen, not just the server.** Three roles
  hold production read-only and management holds budget and capacity the same
  way, so those screens draw no "hand work over", no "allocate a ceiling", no
  "open a month". Showing a button the server will refuse teaches somebody the
  rule through an error message instead of through the screen
- **Hiding the button is a courtesy; the refusal is the control.** The server
  checks the same grant on every request and answers `read_only` by name — a
  second client, an import, or somebody with the URL gets the same answer as
  the person who could not see the button
- The sign-in screen lists the demonstration accounts and nothing else. It used
  to carry a hand-written copy of which modules each role opens, and that copy
  had drifted out of step with the database — a second copy of a permission
  table is a copy that will be wrong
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
- **A form that will not save says why, in the form.** Every box carries its own
  rule, and a refused save names the boxes at the top, outlines them, and writes
  the reason under each — "Choose one", "Fill this in", "1 or more" — then puts
  the cursor in the first. Required boxes are marked before anybody clicks.
  Nothing is demanded of a box that cannot be typed into, and the reason a box
  is demanded is the same one the server would give
- **The server's refusal reaches the person too**: a 422 arrives as the reasons
  it carries per field, not as "Request failed with status code 422", and the
  form stays open on what was typed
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

- **The browser keeps only what is its own**: who is signed in, how the
  interface is arranged, and a handful of part-written sheets where losing one
  on a refresh is the only harm. Everything else is read from the server on
  demand and cached by tag, so a change one department makes shows up in
  another's screen rather than in nobody's
- **There is no second copy of the order book.** Three Redux slices used to hold
  one — a copy of the orders, a copy of the yarn module's records, a copy of the
  store's — and screens read from those rather than from the database. Two
  people looking at the same order could see different figures, and neither
  matched what the owning department saw. All three are gone, along with a
  browser-storage order book that had its own create and save, and a store
  module whose receipts and inspections went into the typist's own browser
- **Browser storage is for drafts, never for records.** The test is whether
  anybody else ever has to see it: a half-typed sheet, no; a stock receipt, a
  requisition, an inspection result, yes — and those go to the server, where
  they become somebody's to answer for
- The description this section used to carry — "works fully offline as a
  frontend prototype, no backend required" — was true of the prototype and is
  the thing that had to stop being true

---

## In Progress / Upcoming

- Audit trail hardening and deeper stage-level validation
- Importing the master schedule from the screen, not only from the command line
- Capacity by month as the factory's machine count changes — the import applies the CAPACITY sheet's current count to every month
- Reading the last of the buyer orders: Strauss loses the row glued into a page heading, BESTSELLER's sample order finds two of its five deliveries, and Beaumanoir prints five sizes into one cell — each says so on the review screen rather than guessing
