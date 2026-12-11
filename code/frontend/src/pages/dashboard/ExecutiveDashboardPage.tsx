import { ArrowRight, ClipboardList, Layers3, PackageSearch } from "lucide-react"
import { Link } from "react-router"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import { StatusBadge } from "@/components/shared/status-badge"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/use-auth"
import {
  useGetExecutiveDashboardQuery,
  type DashboardActivity,
  type DashboardOrderRow,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"
import type { UserRole } from "@/types/auth"

import { cardsForRole, formatFigure, toneFor } from "./dashboard-cards"
import { dash, messageOf, shortDate } from "../budget/budget-format"
import { qty } from "../sourcing/sourcing-format"

/**
 * The screen everybody lands on.
 *
 * It used to be made up. The figures came from a fixed list in the browser
 * bundle, the activity stream was five invented sentences, the order table was
 * a mock module, and on top of all that sat a count of the forms the viewer had
 * typed into their own localStorage — for forms no route reached. A front door
 * that reports on nothing is worse than no front door, because people believe
 * it.
 *
 * Every figure now comes from one view in the database, the same one
 * management's reports read, so the number here and the number in the report
 * are one number. The activity stream is the workflow history — an append-only
 * record of who moved which order and when, which makes it a report of events
 * rather than a summary somebody could have tidied.
 *
 * Which figures a role sees is decided in dashboard-cards.ts. That is a
 * question about the screen, not about the data.
 */

type DepartmentDashboardRole = Exclude<UserRole, "super_admin" | "management_user">

type DepartmentDashboardContent = {
  title: string
  description: string
  quickActions: Array<{
    label: string
    note: string
    to: string
  }>
}

/**
 * What each department's front page says it is for.
 *
 * Each action goes somewhere. They used to be three labelled cards with an
 * arrow that did nothing, which is a worse promise than no promise.
 */
const roleDashboardContent = {
  merchandising_user: {
    title: "Merchandising operations dashboard",
    description:
      "The order book: what is open, what is late, and what is still waiting to be read in.",
    quickActions: [
      { label: "The order book", note: "Every order, and what its yarn and trims are doing.", to: "/merchandise/master-excel" },
      { label: "Read a buyer PO", note: "Turn a buyer's sheet into an order without retyping it.", to: "/merchandise/my-po?upload=1" },
      { label: "Where orders are standing", note: "Which department has to move next on each one.", to: "/merchandise/dashboard" },
    ],
  },
  design_user: {
    title: "Design workspace dashboard",
    description:
      "The consumption sheets merchandising has asked for, and the ones already answered.",
    quickActions: [
      { label: "Consumption requests", note: "What has been asked for, and what is still open.", to: "/design/request" },
      { label: "Style consumption", note: "What one garment takes, kept per style.", to: "/design/consumption" },
      { label: "Samples", note: "The rounds a style has been through with the buyer.", to: "/sample/dashboard" },
    ],
  },
  yarn_user: {
    title: "Yarn operations dashboard",
    description:
      "From “can we cover this?” to the cone on the machine.",
    quickActions: [
      { label: "Check requests", note: "Decide whether the yarn is here or has to be bought.", to: "/yarn/check-requests" },
      { label: "Supplier orders", note: "What has been ordered, and when it is expected.", to: "/yarn/supplier-orders" },
      { label: "Inspection", note: "Accept or reject what arrived, batch by batch.", to: "/yarn/inspection" },
    ],
  },
  store_user: {
    title: "Store service dashboard",
    description: "Accessories and trims: what arrived, what passed, what went to the floor.",
    quickActions: [
      { label: "Deliveries", note: "Book in what the supplier sent, line by line.", to: "/store/receive-accessories" },
      { label: "The floor's requests", note: "Serve the requisitions waiting on the store.", to: "/store/requisitions" },
      { label: "What is on the shelf", note: "Every lot, with what it cost and what is left.", to: "/store/inventory" },
    ],
  },
  gm_boss: {
    title: "Approvals dashboard",
    description:
      "Hold the budget for each buyer and style, and decide on the invoices raised against it.",
    quickActions: [
      { label: "Invoices to decide", note: "Approve or refuse what is waiting against a budget.", to: "/budget/approvals" },
      { label: "Budgets", note: "Set a ceiling per buyer, style and stage.", to: "/budget/dashboard" },
      { label: "Utilisation", note: "Which budgets are nearing their ceiling.", to: "/budget/ceilings" },
    ],
  },
  commercial_user: {
    title: "Commercial dashboard",
    description:
      "Open credits, settle suppliers, record what arrives, and follow the export through.",
    quickActions: [
      { label: "Letters of credit", note: "Raise and track a credit for a foreign supplier.", to: "/commercial/letters-of-credit" },
      { label: "Payments", note: "Log an advance or a balance settlement.", to: "/commercial/payments" },
      { label: "Exports", note: "The documents out, and the proceeds back.", to: "/commercial/exports" },
    ],
  },
  qc_user: {
    title: "Quality dashboard",
    description:
      "Incoming material, the floors and pre-shipment — recording what was found, not the conclusion.",
    quickActions: [
      { label: "Inspections", note: "Enter quantities and defects; the verdict follows the limit.", to: "/quality/dashboard" },
      { label: "Defect analysis", note: "By type and stage, across orders — including what failed.", to: "/quality/defects" },
    ],
  },
  sourcing_user: {
    title: "Sourcing dashboard",
    description:
      "Turn requirements into purchases, covering from stock before anything is bought.",
    quickActions: [
      { label: "Requirements", note: "What an order needs, and what stock already covers.", to: "/sourcing/requirements" },
      { label: "Performa invoices", note: "The supplier's committed price, raised and tracked.", to: "/sourcing/invoices" },
      { label: "Supplier orders", note: "What has actually been bought against the requirements.", to: "/sourcing/dashboard" },
    ],
  },
  production_user: {
    title: "Production dashboard",
    description:
      "All three floors: what is knitting, what is linking, what is being packed, and what each floor has handed on.",
    quickActions: [
      { label: "Knitting", note: "Daily progress against the plan, machine by machine.", to: "/production/knitting" },
      { label: "Linking", note: "What came down from knitting, and what has gone on.", to: "/production/linking" },
      { label: "Finishing", note: "Packing, and the orders ready to leave.", to: "/production/finishing" },
      { label: "Floor hand-overs", note: "What one floor passed to the next, and what is still on it.", to: "/production/transfers" },
    ],
  },
  knitting_user: {
    title: "Knitting dashboard",
    description:
      "The knitting floor: the plan, what the store has issued, and the pieces off the machines today.",
    quickActions: [
      { label: "Daily progress", note: "Today's production, entered against the order.", to: "/production/knitting/daily" },
      { label: "Planning", note: "Which machines are on which order this week.", to: "/production/knitting/planning" },
      { label: "Store requisition", note: "Ask the store for the yarn the plan needs.", to: "/production/knitting/requisition" },
      { label: "Hand over to linking", note: "Pass finished panels down, counted.", to: "/production/transfers" },
    ],
  },
  linking_user: {
    title: "Linking dashboard",
    description:
      "What knitting has sent down, what has been linked, and what goes on to finishing.",
    quickActions: [
      { label: "Linking floor", note: "The orders on the floor and where each stands.", to: "/production/linking" },
      { label: "Store requisition", note: "Trims and thread against the running orders.", to: "/production/linking/requisition" },
      { label: "Hand over to finishing", note: "Pass linked garments on, counted.", to: "/production/transfers" },
    ],
  },
  finishing_user: {
    title: "Finishing dashboard",
    description:
      "Finishing and packing, and the orders that leave from here.",
    quickActions: [
      { label: "Finishing floor", note: "What is being finished and packed now.", to: "/production/finishing" },
      { label: "Store issue log", note: "Cartons, polybags and labels taken from the store.", to: "/production/finishing/issuance" },
      { label: "Stock ledger", note: "Every movement on and off the floors.", to: "/production/ledger" },
    ],
  },
  sample_user: {
    title: "Sample dashboard",
    description:
      "The sample room: rounds opened for the buyer, what has gone out and what has come back approved.",
    quickActions: [
      { label: "Sample rounds", note: "Open a round, record what was sent and what the buyer said.", to: "/sample/rounds" },
      { label: "Sample cycle", note: "Development to fit to PP, one style at a time.", to: "/sample/cycle" },
      { label: "Status board", note: "Every style waiting on the buyer, in one list.", to: "/sample/status-board" },
    ],
  },
  planning_user: {
    title: "Planning dashboard",
    description:
      "Machine minutes against what has been booked, and the master schedule the factory runs on.",
    quickActions: [
      { label: "Planning board", note: "Booked minutes against capacity, by gauge and month.", to: "/capacity/planning" },
      { label: "Production dashboard", note: "The GM's month: capacity, pipeline, yarn risk, shipment.", to: "/management/production-dashboard" },
      { label: "Pre-booking", note: "Machine time held for orders not yet received.", to: "/merchandise/pre-booking" },
    ],
  },
} satisfies Record<DepartmentDashboardRole, DepartmentDashboardContent>

const orderColumns: DataTableColumn<DashboardOrderRow>[] = [
  { key: "po_number", header: "Order" },
  { key: "buyer", header: "Buyer", render: (row) => row.buyer ?? dash },
  { key: "style", header: "Style", render: (row) => row.style ?? dash },
  {
    key: "quantity",
    header: "Qty",
    className: "text-right",
    value: (row) => row.quantity,
    render: (row) => <span className="tabular-nums">{qty(row.quantity)}</span>,
  },
  {
    key: "delivery_date",
    header: "Due",
    value: (row) => row.delivery_date ?? "",
    render: (row) => shortDate(row.delivery_date),
  },
  {
    key: "status",
    header: "Standing",
    render: (row) => <StatusBadge value={String(row.status ?? "Draft")} />,
  },
]

export function ExecutiveDashboardPage() {
  const dashboard = useGetExecutiveDashboardQuery(undefined)
  const { user } = useAuth()

  if (dashboard.isLoading || !user) {
    return <LoadingState />
  }

  if (dashboard.error || !dashboard.data) {
    return (
      <div className="space-y-6">
        <PageHeader title="Dashboard" />
        <EmptyState
          title="The figures could not be read"
          description={messageOf(dashboard.error, "The server did not answer.")}
        />
      </div>
    )
  }

  const { metrics, activity, orders } = dashboard.data
  const cards = cardsForRole(user.role)

  const figures = (
    <section className="grid grid-cols-2 gap-4 md:grid-cols-4 2xl:grid-cols-6">
      {cards.map((card) => {
        const value = metrics[card.key]

        return (
          <MetricCard
            key={card.key}
            label={card.label}
            value={formatFigure(card, value)}
            tone={toneFor(card, value)}
          />
        )
      })}
    </section>
  )

  const isExecutiveView =
    user.role === "super_admin" || user.role === "management_user"

  if (!isExecutiveView) {
    const content = roleDashboardContent[user.role as DepartmentDashboardRole]

    return (
      <div className="space-y-6">
        <PageHeader title={content.title} description={content.description} />
        {figures}

        <section className="grid gap-4 xl:grid-cols-[0.95fr_1.05fr]">
          <div className="rounded-[2rem] border border-border/70 bg-card p-6 shadow-sm">
            <h2 className="text-lg font-semibold">Where to start</h2>
            <div className="mt-5 grid gap-3">
              {content.quickActions.map((action) => (
                <Link
                  key={action.label}
                  to={action.to}
                  className="group rounded-[1.5rem] border border-border/70 bg-background/80 p-4 transition hover:border-ring"
                >
                  <div className="flex items-center justify-between gap-3">
                    <p className="font-medium">{action.label}</p>
                    <ArrowRight className="size-4 text-muted-foreground transition group-hover:translate-x-0.5" />
                  </div>
                  <p className="mt-2 text-sm leading-6 text-muted-foreground">
                    {action.note}
                  </p>
                </Link>
              ))}
            </div>
          </div>

          <ActivityPanel activity={activity} />
        </section>

        <section className="space-y-3">
          <div className="flex items-center gap-3">
            <div className="rounded-2xl bg-primary/10 p-3 text-primary">
              <Layers3 className="size-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold">The newest orders</h2>
              <p className="text-sm text-muted-foreground">
                Every department works from the same order book.
              </p>
            </div>
          </div>
          <OrderTable orders={orders} />
        </section>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Executive operations dashboard"
        description="Everything the company has open, counted by the database rather than by this page."
      />
      {figures}

      <section className="grid gap-4 xl:grid-cols-[1.15fr_0.85fr]">
        <ActivityPanel activity={activity} />

        <div className="rounded-[2rem] border border-border/70 bg-card p-6 shadow-sm">
          <h2 className="text-lg font-semibold">Where the money stands</h2>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            Three figures that decide whether work can carry on.
          </p>
          <div className="mt-6 space-y-4">
            <Standing
              label="Budget left"
              value={new Intl.NumberFormat("en-US", {
                style: "currency",
                currency: "USD",
                maximumFractionDigits: 0,
              }).format(metrics.budget_remaining_usd)}
              tone={metrics.budget_remaining_usd > 0 ? "good" : "bad"}
            />
            <Standing
              label="Invoices waiting on a decision"
              value={String(metrics.pis_awaiting_approval)}
              tone={metrics.pis_awaiting_approval > 0 ? "warn" : "good"}
            />
            <Standing
              label="Requirements nothing covers"
              value={String(metrics.requirements_uncovered)}
              tone={metrics.requirements_uncovered > 0 ? "bad" : "good"}
            />
          </div>
        </div>
      </section>

      <section className="rounded-[2rem] border border-border/70 bg-card p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="rounded-2xl bg-primary/10 p-3 text-primary">
              <PackageSearch className="size-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold">The order book</h2>
              <p className="text-sm text-muted-foreground">
                One order stream for merchandising, design, yarn, the store and management.
              </p>
            </div>
          </div>
          <Button asChild type="button" variant="outline" className="rounded-2xl">
            <Link to="/merchandise/report">Open the PO tracker</Link>
          </Button>
        </div>
      </section>

      <OrderTable orders={orders} />
    </div>
  )
}

function OrderTable({ orders }: { orders: DashboardOrderRow[] }) {
  if (orders.length === 0) {
    return (
      <EmptyState
        title="There are no orders yet"
        description="The first buyer order will appear here as soon as one is raised."
      />
    )
  }

  return <DataTable columns={orderColumns} data={orders} searchable={false} compact />
}

/**
 * What actually happened, newest first.
 *
 * Each line is one move an order made, with the person who made it. An order's
 * first move has nothing before it, and is written that way rather than given
 * an invented previous status.
 */
function ActivityPanel({ activity }: { activity: DashboardActivity[] }) {
  return (
    <div className="rounded-[2rem] border border-border/70 bg-card p-6 shadow-sm">
      <div className="flex items-center gap-3">
        <div className="rounded-2xl bg-primary/10 p-3 text-primary">
          <ClipboardList className="size-5" />
        </div>
        <div>
          <h2 className="text-lg font-semibold">What has happened</h2>
          <p className="text-sm text-muted-foreground">
            Every move on every order, as it was recorded.
          </p>
        </div>
      </div>

      {activity.length === 0 ? (
        <div className="mt-5">
          <EmptyState
            title="Nothing has moved yet"
            description="Moves appear here as orders make their way through the building."
          />
        </div>
      ) : (
        <ul className="mt-5 space-y-3">
          {activity.map((entry) => (
            <li
              key={entry.id}
              className="rounded-[1.5rem] border border-border/70 bg-background/80 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">
                  {entry.po_number}
                  {entry.buyer ? (
                    <span className="text-muted-foreground"> · {entry.buyer}</span>
                  ) : null}
                </p>
                <StatusBadge value={entry.to_status} />
              </div>

              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                {entry.from_status ? (
                  <>
                    {entry.from_status} &rarr; {entry.to_status}
                  </>
                ) : (
                  <>Raised as {entry.to_status}</>
                )}
                {entry.changed_by ? ` by ${entry.changed_by}` : ""}
              </p>

              {entry.remarks ? (
                <p className="mt-1 text-sm leading-6">{entry.remarks}</p>
              ) : null}

              <p className="mt-3 text-xs tracking-[0.18em] text-muted-foreground uppercase">
                {shortDate(entry.changed_at.slice(0, 10))}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Standing({
  label,
  value,
  tone,
}: {
  label: string
  value: string
  tone: "good" | "warn" | "bad"
}) {
  const background = {
    good: "bg-[linear-gradient(135deg,_rgba(34,197,94,0.14),_rgba(15,23,42,0))]",
    warn: "bg-[linear-gradient(135deg,_rgba(245,158,11,0.14),_rgba(15,23,42,0))]",
    bad: "bg-[linear-gradient(135deg,_rgba(244,63,94,0.14),_rgba(15,23,42,0))]",
  }[tone]

  return (
    <div className={`rounded-[1.5rem] p-5 ${background}`}>
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-2 text-3xl font-semibold tabular-nums">{value}</p>
    </div>
  )
}
