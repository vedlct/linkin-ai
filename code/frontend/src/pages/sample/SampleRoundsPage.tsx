import {
  ArrowRight,
  ArrowRightLeft,
  CheckCircle2,
  Layers,
  MessageSquare,
  Paperclip,
  Pencil,
  Send,
  X,
  XCircle,
} from "lucide-react"
import { useMemo, useState } from "react"
import { useForm, useWatch } from "react-hook-form"
import { toast } from "sonner"

import { DataTable } from "@/components/shared/data-table"
import { EmptyState } from "@/components/shared/empty-state"
import { LoadingState } from "@/components/shared/loading-state"
import { MetricCard } from "@/components/shared/metric-card"
import { PageHeader } from "@/components/shared/page-header"
import {
  RecordFormModal,
  type ModalFormField,
} from "@/components/shared/record-form-modal"
import { StatusBadge } from "@/components/shared/status-badge"
import { Button } from "@/components/ui/button"
import type { ApiError } from "@/lib/api"
import { cn } from "@/lib/utils"
import { useAuth } from "@/hooks/use-auth"
import {
  openSampleAttachment,
  useAdvanceSamplePhaseMutation,
  useDecideSampleRoundMutation,
  useDeleteSampleAttachmentMutation,
  useGetReferenceDataQuery,
  useGetSampleRoundsQuery,
  useOpenSampleRoundMutation,
  useUpdateSampleRoundMutation,
  useHandOverSampleMutation,
  useRecordSampleFeedbackMutation,
  useUploadSampleAttachmentMutation,
  type SampleAspect,
  type SampleAttachment,
  type SampleCustody,
  type SampleAttachmentKind,
  type SampleBoardPayload,
  type SamplePriority,
  type SampleRoundRow,
  type SampleVerdict,
} from "@/services/linkin-api"
import type { DataTableColumn } from "@/types/data-table"

/**
 * Sample rounds — sending a garment to the buyer and recording what they said.
 *
 * Two behaviours here follow from how the business works rather than from a
 * preference:
 *
 *   - a rejection opens the next round automatically, because a buyer saying no
 *     is the start of the next sample, not the end of the conversation;
 *   - rounds are unlimited, so a style on its seventh round raises a warning for
 *     someone to look at rather than a refusal.
 *
 * Both are decided by the server. This screen shows what it decided.
 *
 * Alongside them sits the status board — merchandiser, designer, yarn and trims
 * position, ex-factory and receiving dates, priority, quality comment. That is
 * the half the client's weekly workbook reports on, and it is revised daily
 * rather than decided once, so it has its own edit rather than riding on the
 * form that opens a round. The board reads best on the Sample Status Board
 * screen; this one is where it is filled in.
 */

type OpenRoundForm = {
  buyerId: string
  styleId: string
  phaseId: string
  brandId: string
  sampleTypeId: string
  sampleName: string
  sampleQty: string
  merchandiserId: string
  merchandiser2Id: string
  designerId: string
  designer2Id: string
  requiredBy: string
  priority: string
  yarnPosition: string
  trimsPosition: string
  remarks: string
}

type BoardForm = {
  brandId: string
  sampleTypeId: string
  sampleName: string
  merchandiserId: string
  merchandiser2Id: string
  designerId: string
  designer2Id: string
  yarnPosition: string
  trimsPosition: string
  requiredBy: string
  tpSendingDate: string
  receivedDate: string
  priority: string
  priorityNote: string
  merchandiserComment: string
  remarks: string
  attachmentKind: string
  files: FileList | null
}

type DecisionForm = {
  buyerReference: string
  remarks: string
}

/**
 * What the buyer said, on the three things they judge.
 *
 * Style, size and colour each carry their own verdict, because a sample passes
 * on one and fails on another — and the next round is made by someone who needs
 * to know which.
 */
type FeedbackForm = {
  receivedOn: string
  styleVerdict: string
  styleComment: string
  sizeVerdict: string
  sizeComment: string
  colourVerdict: string
  colourComment: string
  otherVerdict: string
  otherComment: string
}

const VERDICTS: SampleVerdict[] = ["Accepted", "Change Requested", "Rejected"]

const emptyFeedbackForm: FeedbackForm = {
  receivedOn: "",
  styleVerdict: "",
  styleComment: "",
  sizeVerdict: "",
  sizeComment: "",
  colourVerdict: "",
  colourComment: "",
  otherVerdict: "",
  otherComment: "",
}

const PRIORITIES: SamplePriority[] = [
  "Normal",
  "High",
  "First Priority",
  "Urgent",
  "Fire Urgent",
]

const ATTACHMENT_KINDS: SampleAttachmentKind[] = [
  "Sample Photo",
  "Buyer Comment",
  "Tech Pack",
  "Other",
]

const emptyOpenForm: OpenRoundForm = {
  buyerId: "",
  styleId: "",
  phaseId: "",
  brandId: "",
  sampleTypeId: "",
  sampleName: "",
  sampleQty: "1",
  merchandiserId: "",
  merchandiser2Id: "",
  designerId: "",
  designer2Id: "",
  requiredBy: "",
  priority: "Normal",
  yarnPosition: "",
  trimsPosition: "",
  remarks: "",
}

const emptyDecisionForm: DecisionForm = { buyerReference: "", remarks: "" }

/** Read a message out of an RTK Query rejection without assuming its shape. */
function messageOf(error: unknown, fallback: string) {
  const data = (error as { data?: ApiError } | undefined)?.data
  return data?.message ?? fallback
}

/**
 * Send a cleared field as null rather than as "".
 *
 * The API treats an absent key as "leave it alone" and an explicit null as
 * "clear it", which is what lets a priority note be removed once a sample stops
 * being urgent. An empty string would be stored as one.
 */
function orNull(value: string) {
  return value.trim() === "" ? null : value.trim()
}

export function SampleRoundsPage() {
  const { user } = useAuth()
  const { data: rounds, isLoading, error } = useGetSampleRoundsQuery(undefined)
  const { data: reference } = useGetReferenceDataQuery(
    "buyers,styles,brands,merchandisers,designers,sample_types,sample_phases"
  )

  const [openSampleRound] = useOpenSampleRoundMutation()
  const [decideRound] = useDecideSampleRoundMutation()
  const [advancePhase] = useAdvanceSamplePhaseMutation()
  const [updateRound] = useUpdateSampleRoundMutation()
  const [uploadAttachment] = useUploadSampleAttachmentMutation()
  const [deleteAttachment] = useDeleteSampleAttachmentMutation()
  const [handOver] = useHandOverSampleMutation()
  const [recordFeedback] = useRecordSampleFeedbackMutation()

  const [isOpenModalVisible, setOpenModalVisible] = useState(false)
  const [boardFor, setBoardFor] = useState<SampleRoundRow | null>(null)
  const [decisionFor, setDecisionFor] = useState<{
    round: SampleRoundRow
    decision: "Approved" | "Rejected"
  } | null>(null)
  const [feedbackFor, setFeedbackFor] = useState<SampleRoundRow | null>(null)

  const openForm = useForm<OpenRoundForm>({ defaultValues: emptyOpenForm })
  const boardForm = useForm<BoardForm>()
  const decisionForm = useForm<DecisionForm>({ defaultValues: emptyDecisionForm })
  const feedbackForm = useForm<FeedbackForm>({ defaultValues: emptyFeedbackForm })

  const buyers = reference?.buyers ?? []
  const styles = reference?.styles ?? []
  // Held steady between renders: it is a dependency of the "who am I" lookup
  // below, and a fresh array each render would recompute it every time.
  const merchandisers = useMemo(
    () => reference?.merchandisers ?? [],
    [reference?.merchandisers]
  )
  const designers = reference?.designers ?? []
  const brands = reference?.brands ?? []
  const sampleTypes = reference?.sample_types ?? []
  const phases = reference?.sample_phases ?? []

  /**
   * The signed-in person, when they are someone a sample can be assigned to.
   *
   * A merchandiser raising a sample is chasing it, so their own name is already
   * in the box — the server assumes the same if the field is left empty, and
   * the two must not disagree.
   */
  const myMerchandiserId = useMemo(() => {
    const mine = merchandisers.find((person) => String(person.id) === String(user?.id))
    return mine ? String(mine.id) : ""
  }, [merchandisers, user?.id])

  const freshOpenForm = (): OpenRoundForm => ({
    ...emptyOpenForm,
    merchandiserId: myMerchandiserId,
  })

  // Brands belong to a buyer, so the list narrows as soon as one is chosen —
  // and the server refuses a brand from another buyer either way.
  const openFormBuyerId = useWatch({ control: openForm.control, name: "buyerId" })

  const brandOptionsFor = (buyerId: string | number | undefined | null) =>
    brands
      .filter((brand) => !buyerId || String(brand.buyer_id) === String(buyerId))
      .map((brand) => ({
        label: brand.name ?? String(brand.id),
        value: String(brand.id),
      }))

  const metrics = useMemo(() => {
    const list = rounds ?? []
    return {
      total: list.length,
      awaiting: list.filter((round) => round.status === "Submitted").length,
      approved: list.filter((round) => round.status === "Approved").length,
      // Past its ex-factory date and still owed — the thing the status board
      // exists to surface.
      overdue: list.filter((round) => round.is_overdue).length,
    }
  }, [rounds])

  const typeOptions = sampleTypes.map((type) => ({
    label: type.name ?? String(type.id),
    value: String(type.id),
  }))

  const merchandiserOptions = merchandisers.map((person) => ({
    label: person.name ?? String(person.id),
    value: String(person.id),
  }))

  const designerOptions = designers.map((person) => ({
    label: person.name ?? String(person.id),
    value: String(person.id),
  }))

  const priorityOptions = PRIORITIES.map((priority) => ({
    label: priority,
    value: priority,
  }))

  /**
   * Four named groups rather than one run of fourteen boxes.
   *
   * The order is the order the work happens in: what is being made, who is
   * making it, when it is due, and where the materials are. Nothing is hidden —
   * a merchandiser who wants to fill the whole thing in at once still can.
   */
  const openFields: ModalFormField[] = [
    {
      section: "What is being made",
      name: "phaseId",
      label: "Phase",
      type: "select",
      required: false,
      options: phases.map((phase) => ({
        label: phase.name ?? String(phase.id),
        value: String(phase.id),
      })),
      hint: "Leave empty to start in development — that is where a buyer's idea goes.",
    },
    {
      name: "buyerId",
      label: "Buyer",
      type: "select",
      required: true,
      options: buyers.map((buyer) => ({
        label: buyer.name ?? String(buyer.id),
        value: String(buyer.id),
      })),
    },
    {
      name: "brandId",
      label: "Brand",
      type: "select",
      required: false,
      options: brandOptionsFor(openFormBuyerId),
      hint: openFormBuyerId
        ? "Leave empty if the buyer runs one label. The status board cuts a sheet per brand."
        : "Choose the buyer first — brands belong to a buyer.",
    },
    {
      name: "styleId",
      label: "Style",
      type: "select",
      required: true,
      options: styles.map((style) => ({
        label: style.code ?? String(style.id),
        value: String(style.id),
      })),
    },
    {
      name: "sampleTypeId",
      label: "Type of Sample",
      type: "select",
      required: false,
      options: typeOptions,
    },
    {
      name: "sampleName",
      label: "Sample Name",
      required: false,
      placeholder: "3 combo PP, size set cum PP",
      hint: "The buyer's own wording, kept beside the tidied type.",
    },
    { name: "sampleQty", label: "Qty Required", type: "number", placeholder: "1" },
    {
      section: "Who is chasing it",
      name: "merchandiserId",
      label: "Merchandiser",
      type: "select",
      required: false,
      options: merchandiserOptions,
      hint: "Yours by default. Left empty, it becomes yours anyway.",
    },
    {
      name: "merchandiser2Id",
      label: "Second Merchandiser",
      type: "select",
      required: false,
      options: merchandiserOptions,
      hint: "For a sheet two people run together.",
    },
    {
      name: "designerId",
      label: "Designer",
      type: "select",
      required: false,
      options: designerOptions,
    },
    {
      name: "designer2Id",
      label: "Second Designer",
      type: "select",
      required: false,
      options: designerOptions,
      hint: "For a style two designers developed together.",
    },
    {
      section: "When it is needed",
      name: "requiredBy",
      label: "Required Ex-Factory Date",
      type: "date",
      required: false,
    },
    {
      name: "priority",
      label: "Priority",
      type: "select",
      required: false,
      options: priorityOptions,
    },
    {
      section: "Materials",
      name: "yarnPosition",
      label: "Yarn Position",
      required: false,
      placeholder: "In-house / one colour due, will in-house 2nd Feb",
      hint: "Write it as you would on the sheet — \"in-house\" is counted, a promised date is not.",
    },
    {
      name: "trimsPosition",
      label: "Trims Position",
      required: false,
      placeholder: "In-house / button ordered",
    },
    { name: "remarks", label: "Remarks", type: "textarea", required: false },
  ]

  const boardFields: ModalFormField[] = [
    {
      section: "Materials",
      name: "yarnPosition",
      label: "Yarn Position",
      required: false,
      placeholder: "In-house / one colour due",
    },
    { name: "trimsPosition", label: "Trims Position", required: false },
    {
      section: "Dates",
      name: "requiredBy",
      label: "Required Ex-Factory Date",
      type: "date",
      required: false,
    },
    { name: "tpSendingDate", label: "TP Sending Date", type: "date", required: false },
    {
      name: "receivedDate",
      label: "Receiving Date",
      type: "date",
      required: false,
      hint: "Past the ex-factory date, the board reports the gap as a delayed submission.",
    },
    {
      name: "priority",
      label: "Priority",
      type: "select",
      required: false,
      options: priorityOptions,
    },
    {
      name: "priorityNote",
      label: "Why It Is Urgent",
      required: false,
      placeholder: "Actual button received, needed by 15th February",
    },
    {
      section: "Who is chasing it",
      name: "merchandiserId",
      label: "Merchandiser",
      type: "select",
      required: false,
      options: merchandiserOptions,
    },
    {
      name: "merchandiser2Id",
      label: "Second Merchandiser",
      type: "select",
      required: false,
      options: merchandiserOptions,
    },
    {
      name: "designerId",
      label: "Designer",
      type: "select",
      required: false,
      options: designerOptions,
    },
    {
      name: "designer2Id",
      label: "Second Designer",
      type: "select",
      required: false,
      options: designerOptions,
    },
    {
      section: "What is being made",
      name: "brandId",
      label: "Brand",
      type: "select",
      required: false,
      options: brandOptionsFor(boardFor?.buyer_id),
    },
    {
      name: "sampleTypeId",
      label: "Type of Sample",
      type: "select",
      required: false,
      options: typeOptions,
    },
    { name: "sampleName", label: "Sample Name", required: false },
    {
      section: "What the buyer said",
      name: "merchandiserComment",
      label: "Merchandiser Comment",
      type: "textarea",
      required: false,
      placeholder: "Approved / rejected from ECI office, hand feel problem",
    },
    { name: "remarks", label: "Remarks", type: "textarea", required: false },
    {
      section: "Files",
      name: "attachmentKind",
      label: "These Files Are",
      type: "select",
      required: false,
      options: ATTACHMENT_KINDS.map((kind) => ({ label: kind, value: kind })),
    },
    {
      name: "files",
      label: "Attach Photographs or Documents",
      type: "file",
      required: false,
      multiple: true,
      accept: "image/*,.pdf,.doc,.docx,.xls,.xlsx",
      hint: "A marked-up photograph of the garment settles more arguments than a sentence. Up to 15 MB each.",
    },
  ]

  /** One verdict and one comment per aspect, in the order a buyer says them. */
  const feedbackFields: ModalFormField[] = [
    {
      section: "When",
      name: "receivedOn",
      label: "Date the Buyer Said It",
      type: "date",
      required: false,
      hint: "Not always the day it is keyed in.",
    },
    ...(["Style", "Size", "Colour", "Other"] as SampleAspect[]).flatMap<ModalFormField>(
      (aspect) => {
        const key = aspect.toLowerCase()

        return [
          {
            section: aspect,
            name: `${key}Verdict`,
            label: `${aspect} — Verdict`,
            type: "select",
            required: false,
            options: VERDICTS.map((verdict) => ({ label: verdict, value: verdict })),
            hint: aspect === "Other" ? "Anything the three above do not cover." : undefined,
          },
          {
            name: `${key}Comment`,
            label: `${aspect} — What They Said`,
            required: false,
            placeholder:
              aspect === "Size"
                ? "Body length 2 cm long"
                : aspect === "Colour"
                  ? "Navy too dark against the swatch"
                  : undefined,
          },
        ]
      }
    ),
  ]

  const decisionFields: ModalFormField[] = [
    {
      name: "buyerReference",
      label: "Buyer Reference",
      placeholder: "Their email subject or comment reference",
    },
    {
      name: "remarks",
      label:
        decisionFor?.decision === "Approved"
          ? "Remarks"
          : "What the buyer asked to change",
      type: "textarea",
      placeholder: "Neckline too tight",
      // The server refuses a rejection with no reason; asking here saves a
      // round trip and says why.
      required: decisionFor?.decision !== "Approved",
    },
  ]

  /**
   * Where the sample goes next, given where it is now.
   *
   * The cycle the factory runs: the merchandiser passes the buyer's idea to
   * whoever makes it, they hand the sample back, and the merchandiser sends it
   * to the buyer. Only development goes to the designer team — every later phase
   * is made by the sample section, and the server refuses the wrong one anyway.
   */
  function nextHandsFor(round: SampleRoundRow): SampleCustody[] {
    const maker: SampleCustody =
      round.phase_made_by === "Designer" ? "Designer" : "Sample Section"

    if (round.custody === "Merchandiser") {
      return [maker, "Buyer"]
    }

    if (round.custody === "Designer" || round.custody === "Sample Section") {
      return ["Merchandiser"]
    }

    if (round.custody === "Buyer") {
      return ["Merchandiser"]
    }

    return []
  }

  /**
   * The one thing that has to happen next.
   *
   * Sampling only leaves a category when the buyer settles it, and until then
   * the screen offers a handover button and no reason. Said plainly here, in
   * the column that names the category, so the way forward is readable from the
   * row rather than from the manual.
   */
  function nextStepFor(round: SampleRoundRow): string {
    if (round.decision) {
      return round.next_phase
        ? `Settled — open ${round.next_phase.phase} next`
        : "Settled — the last category"
    }

    if (round.custody === "Buyer") {
      return "Record the buyer's feedback, then approve"
    }

    if (round.custody === "Designer" || round.custody === "Sample Section") {
      return `With the ${round.custody.toLowerCase()} — take it back when ready`
    }

    return "Send it to the buyer"
  }

  async function handleHandOver(round: SampleRoundRow, to: SampleCustody) {
    const result = await handOver({ id: round.sample_round_id, to })

    if ("error" in result) {
      toast.error(messageOf(result.error, "Could not record the handover."))
      return
    }

    toast.success(
      to === "Buyer"
        ? `Round ${round.round_number} sent to the buyer.`
        : `Passed to ${to.toLowerCase()}.`
    )
  }

  /**
   * Carry a settled category into the next one.
   *
   * The buyer approving a development design does not finish the sampling —
   * it is what the SMS product is then made from, and pre-production follows
   * that. The new round carries the buyer, brand and merchandiser across and
   * starts at round 1, because it is a new conversation.
   */
  async function handleAdvance(round: SampleRoundRow) {
    const next = round.next_phase

    if (!next) return

    const result = await advancePhase({ id: round.sample_round_id })

    if ("error" in result) {
      toast.error(messageOf(result.error, `Could not open the ${next.phase} sample.`))
      return
    }

    toast.success(
      `${next.phase} round 1 opened for ${round.style_no ?? "this style"}. ` +
        `Hand it to the ${next.made_by.toLowerCase()} when it is ready to be made.`
    )
  }

  function openFeedbackFor(round: SampleRoundRow) {
    const of = (aspect: SampleAspect) =>
      round.feedback.find((entry) => entry.aspect === aspect)

    feedbackForm.reset({
      receivedOn: new Date().toISOString().slice(0, 10),
      styleVerdict: of("Style")?.verdict ?? "",
      styleComment: of("Style")?.comment ?? "",
      sizeVerdict: of("Size")?.verdict ?? "",
      sizeComment: of("Size")?.comment ?? "",
      colourVerdict: of("Colour")?.verdict ?? "",
      colourComment: of("Colour")?.comment ?? "",
      otherVerdict: of("Other")?.verdict ?? "",
      otherComment: of("Other")?.comment ?? "",
    })
    setFeedbackFor(round)
  }

  function openBoardFor(round: SampleRoundRow) {
    boardForm.reset({
      brandId: round.brand_id ? String(round.brand_id) : "",
      sampleTypeId: round.sample_type_id ? String(round.sample_type_id) : "",
      sampleName: round.sample_name ?? "",
      merchandiserId: round.merchandiser_id ? String(round.merchandiser_id) : "",
      merchandiser2Id: round.merchandiser_2_id ? String(round.merchandiser_2_id) : "",
      designerId: round.designer_id ? String(round.designer_id) : "",
      designer2Id: round.designer_2_id ? String(round.designer_2_id) : "",
      yarnPosition: round.yarn_position ?? "",
      trimsPosition: round.trims_position ?? "",
      requiredBy: round.required_by_date ?? "",
      tpSendingDate: round.tp_sending_date ?? "",
      receivedDate: round.received_date ?? "",
      priority: round.priority,
      priorityNote: round.priority_note ?? "",
      merchandiserComment: round.merchandiser_comment ?? "",
      remarks: round.remarks ?? "",
      attachmentKind: "Sample Photo",
      files: null,
    })
    setBoardFor(round)
  }

  /**
   * Send the chosen files up, one request each.
   *
   * Reported rather than swallowed: a merchandiser who attached four
   * photographs and had one refused needs to know which, and that the other
   * three are safe.
   */
  async function uploadChosenFiles(
    roundId: number,
    files: FileList | null,
    kind: SampleAttachmentKind
  ) {
    const chosen = Array.from(files ?? [])

    if (chosen.length === 0) {
      return
    }

    const failed: string[] = []

    for (const file of chosen) {
      const result = await uploadAttachment({ id: roundId, file, kind })

      if ("error" in result) {
        failed.push(file.name)
      }
    }

    if (failed.length > 0) {
      toast.error(`Could not attach ${failed.join(", ")}.`)
      return
    }

    toast.success(
      `${chosen.length} file${chosen.length === 1 ? "" : "s"} attached.`
    )
  }

  async function removeAttachment(round: SampleRoundRow, attachment: SampleAttachment) {
    const result = await deleteAttachment({
      id: round.sample_round_id,
      attachmentId: attachment.attachment_id,
    })

    if ("error" in result) {
      toast.error(messageOf(result.error, "Could not remove the file."))
      return
    }

    // The modal holds a copy of the row from before the delete; drop the file
    // from it so the list agrees with the server without a refetch.
    setBoardFor((current) =>
      current && current.sample_round_id === round.sample_round_id
        ? {
            ...current,
            attachments: current.attachments.filter(
              (item) => item.attachment_id !== attachment.attachment_id
            ),
          }
        : current
    )

    toast.success("File removed.")
  }

  const columns: DataTableColumn<SampleRoundRow>[] = [
    {
      key: "round_number",
      header: "Round",
      render: (round) => (
        <div className="font-medium">
          {/* Round 2 of 4 reads very differently from round 2 — a style that
              keeps coming back is what someone needs to notice. */}
          <span
            className={cn(
              round.total_rounds > 3 && "text-amber-700 dark:text-amber-400"
            )}
          >
            {round.round_number} of {round.total_rounds}
          </span>
          {round.is_final ? (
            <span className="ml-2 text-xs font-normal text-emerald-600">final</span>
          ) : null}
        </div>
      ),
    },
    {
      key: "phase",
      header: "Phase",
      render: (round) => (
        <div>
          <p className="font-medium">{round.phase ?? "—"}</p>
          <p className="text-[11px] text-muted-foreground">
            {round.phase_made_by === "Designer" ? "with design team" : "sample section"}
          </p>
          {/* What has to happen before this category can be left.
              A merchandiser looking for the way to the next phase found only
              two buttons and no explanation of why neither was it; a category
              is left when the buyer settles it, and now the screen says so. */}
          <p className="mt-0.5 text-[11px] text-muted-foreground">{nextStepFor(round)}</p>
        </div>
      ),
    },
    {
      key: "custody",
      header: "Now With",
      render: (round) => (
        <div>
          <span
            className={cn(
              "inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold",
              round.custody === "Buyer"
                ? "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300"
                : round.custody === "Designer" || round.custody === "Sample Section"
                  ? "bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300"
                  : "bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300"
            )}
          >
            {round.custody}
          </span>
          {round.days_in_custody !== null && round.days_in_custody > 0 ? (
            <p
              className={cn(
                "mt-1 text-[11px]",
                round.days_in_custody > 7
                  ? "font-medium text-amber-700 dark:text-amber-400"
                  : "text-muted-foreground"
              )}
            >
              {round.days_in_custody}d
            </p>
          ) : null}
        </div>
      ),
    },
    {
      key: "sample_name",
      header: "Sample",
      render: (round) => (
        <div>
          <p>{round.sample_type ?? round.sample_name ?? "—"}</p>
          {round.sample_type && round.sample_name ? (
            <p className="text-[11px] text-muted-foreground">{round.sample_name}</p>
          ) : null}
        </div>
      ),
    },
    {
      key: "buyer",
      header: "Buyer / Brand",
      render: (round) => (
        <div>
          <p>{round.buyer ?? "—"}</p>
          {round.brand ? (
            <p className="text-[11px] text-muted-foreground">{round.brand}</p>
          ) : null}
        </div>
      ),
    },
    { key: "style_no", header: "Style", render: (round) => round.style_no ?? "—" },
    {
      key: "merchandiser",
      header: "Merchandiser",
      render: (round) => (
        <div>
          <p>{round.merchandiser ?? "—"}</p>
          {round.designer ? (
            <p className="text-[11px] text-muted-foreground">{round.designer}</p>
          ) : null}
        </div>
      ),
    },
    {
      key: "feedback",
      header: "Buyer Says",
      render: (round) =>
        round.feedback.length === 0 ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <div className="space-y-0.5">
            {round.feedback.map((entry) => (
              <p
                key={entry.feedback_id}
                className={cn(
                  "text-[11px]",
                  entry.verdict === "Accepted"
                    ? "text-emerald-700 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                )}
                title={entry.comment ?? undefined}
              >
                {entry.aspect}: {entry.verdict === "Accepted" ? "ok" : entry.verdict.toLowerCase()}
              </p>
            ))}
          </div>
        ),
    },
    {
      key: "attachments",
      header: "Files",
      render: (round) =>
        round.attachments.length === 0 ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <button
            type="button"
            onClick={() => openBoardFor(round)}
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            <Paperclip className="size-3.5" />
            {round.attachments.length}
          </button>
        ),
    },
    { key: "sample_qty", header: "Qty", render: (round) => String(round.sample_qty ?? "—") },
    {
      key: "yarn_position",
      header: "Yarn / Trims",
      render: (round) => (
        <div className="text-[11px]">
          <p className={cn(!round.yarn_in_house && "text-amber-700 dark:text-amber-400")}>
            {round.yarn_position ?? "—"}
          </p>
          <p className={cn(!round.trims_in_house && "text-amber-700 dark:text-amber-400")}>
            {round.trims_position ?? "—"}
          </p>
        </div>
      ),
    },
    {
      key: "required_by_date",
      header: "Required By",
      render: (round) => (
        <span className={cn(round.is_overdue && "font-medium text-rose-600 dark:text-rose-400")}>
          {round.required_by_date ?? "—"}
        </span>
      ),
    },
    {
      key: "received_date",
      header: "Received",
      render: (round) => (
        <div>
          <p>{round.received_date ?? "—"}</p>
          {round.delay_days !== null && round.delay_days > 0 ? (
            <p className="text-[11px] text-rose-600 dark:text-rose-400">
              {round.delay_days}d late
            </p>
          ) : null}
        </div>
      ),
    },
    {
      key: "priority",
      header: "Priority",
      render: (round) =>
        round.priority === "Normal" ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <span className="inline-flex rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
            {round.priority}
          </span>
        ),
    },
    {
      key: "status",
      header: "Status",
      render: (round) => <StatusBadge value={round.status} />,
    },
    {
      key: "actions",
      header: "Action",
      render: (round) => (
        <div className="flex flex-wrap gap-1.5">
          {/* The board is editable whatever the round's state: a receiving date
              and a quality comment are usually filled in after the buyer has
              already answered. */}
          <Button size="sm" variant="outline" onClick={() => openBoardFor(round)}>
            <Pencil className="mr-1 size-3.5" />
            Update
          </Button>
          {round.decision ? (
            // A round the buyer has decided on is closed. Changing that
            // decision is not an edit — it is a new round.
            <>
              <span className="self-center text-xs text-muted-foreground">
                {round.decision}
              </span>
              {/* Approval settles this category, not the sampling: the goods
                  have not shipped. The next conversation is offered here. */}
              {round.next_phase ? (
                <Button size="sm" onClick={() => handleAdvance(round)}>
                  <ArrowRight className="mr-1 size-3.5" />
                  Start {round.next_phase.phase}
                </Button>
              ) : null}
            </>
          ) : round.custody !== "Buyer" ? (
            // The cycle, as buttons: pass it to whoever makes it, take it back,
            // send it to the buyer.
            <>
              {nextHandsFor(round).map((to) => (
                <Button
                  key={to}
                  size="sm"
                  variant="outline"
                  onClick={() => handleHandOver(round, to)}
                >
                  {to === "Buyer" ? (
                    <Send className="mr-1 size-3.5" />
                  ) : (
                    <ArrowRightLeft className="mr-1 size-3.5" />
                  )}
                  {to === "Buyer" ? "Send to Buyer" : `To ${to}`}
                </Button>
              ))}
            </>
          ) : (
            <>
              <Button size="sm" variant="outline" onClick={() => openFeedbackFor(round)}>
                <MessageSquare className="mr-1 size-3.5" />
                Feedback
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  decisionForm.reset(emptyDecisionForm)
                  setDecisionFor({ round, decision: "Approved" })
                }}
              >
                <CheckCircle2 className="mr-1 size-3.5" />
                Approve
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  decisionForm.reset(emptyDecisionForm)
                  setDecisionFor({ round, decision: "Rejected" })
                }}
              >
                <XCircle className="mr-1 size-3.5" />
                Reject
              </Button>
            </>
          )}
        </div>
      ),
    },
  ]

  if (isLoading) {
    return <LoadingState />
  }

  // A failed list is not a dead end. The header — and with it the only way to
  // start a round — stays put, because being unable to read the existing
  // rounds is no reason to be unable to open a new one.
  return (
    <div className="space-y-6">
      <PageHeader
        title="Sample Rounds"
        actions={
          <Button
            onClick={() => {
              openForm.reset(freshOpenForm())
              setOpenModalVisible(true)
            }}
            disabled={buyers.length === 0 || styles.length === 0}
            title={
              buyers.length === 0 || styles.length === 0
                ? "Add a buyer and a style first — a round needs both"
                : undefined
            }
          >
            <Layers className="mr-2 size-4" />
            Open a Round
          </Button>
        }
      />

      {error ? null : (
        <section className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <MetricCard label="Rounds" value={String(metrics.total)} icon={Layers} />
          <MetricCard label="Awaiting Buyer" value={String(metrics.awaiting)} tone="warning" />
          <MetricCard label="Approved" value={String(metrics.approved)} tone="success" />
          <MetricCard
            label="Overdue"
            value={String(metrics.overdue)}
            tone={metrics.overdue > 0 ? "danger" : "default"}
          />
        </section>
      )}

      {error ? (
        <EmptyState
          title="Could not load the rounds already on file"
          description={`${messageOf(error, "The server did not answer.")} You can still open a new round.`}
        />
      ) : rounds && rounds.length > 0 ? (
        <DataTable columns={columns} data={rounds} compact />
      ) : (
        <EmptyState
          title="No sample rounds yet"
          description="Open the first round to send a sample to the buyer."
        />
      )}

      <RecordFormModal
        open={isOpenModalVisible}
        title="Open a Sample Round"
        description="A sample is a complete garment, so record what is actually being made. Rounds are unlimited."
        fields={openFields}
        register={openForm.register}
        submitLabel="Open Round"
        onClose={() => setOpenModalVisible(false)}
        onReset={() => openForm.reset(freshOpenForm())}
        onSubmit={openForm.handleSubmit(async (values) => {
          const result = await openSampleRound({
            buyer_id: Number(values.buyerId),
            style_id: Number(values.styleId),
            phase_id: values.phaseId ? Number(values.phaseId) : undefined,
            sample_name: values.sampleName || undefined,
            sample_qty: values.sampleQty ? Number(values.sampleQty) : undefined,
            brand_id: values.brandId ? Number(values.brandId) : null,
            sample_type_id: values.sampleTypeId ? Number(values.sampleTypeId) : null,
            merchandiser_id: values.merchandiserId ? Number(values.merchandiserId) : null,
            merchandiser_2_id: values.merchandiser2Id ? Number(values.merchandiser2Id) : null,
            designer_id: values.designerId ? Number(values.designerId) : null,
            designer_2_id: values.designer2Id ? Number(values.designer2Id) : null,
            required_by_date: orNull(values.requiredBy),
            priority: (values.priority || "Normal") as SamplePriority,
            yarn_position: orNull(values.yarnPosition),
            trims_position: orNull(values.trimsPosition),
            remarks: orNull(values.remarks),
          })

          if ("error" in result || !result.data) {
            toast.error(messageOf((result as { error?: unknown }).error, "Could not open the round."))
            return
          }

          const opened = result.data

          setOpenModalVisible(false)
          toast.success(`Round ${opened.round.round_number} opened.`)

          // Unlimited rounds, but a style well past the usual range deserves
          // someone's attention.
          if (opened.warning) {
            toast.warning(opened.warning)
          }
        })}
      />

      <RecordFormModal
        open={boardFor !== null}
        title={`Update ${boardFor?.style_no ?? "Sample"} · Round ${boardFor?.round_number ?? ""} of ${boardFor?.total_rounds ?? ""}`}
        description="Where the sample stands today — yarn and trims, the dates, and what the buyer has said. This is what the status board reports."
        fields={boardFields}
        register={boardForm.register}
        submitLabel="Save"
        onClose={() => setBoardFor(null)}
        onReset={() => boardFor && openBoardFor(boardFor)}
        onSubmit={boardForm.handleSubmit(async (values) => {
          if (!boardFor) return

          const payload: SampleBoardPayload = {
            brand_id: values.brandId ? Number(values.brandId) : null,
            sample_type_id: values.sampleTypeId ? Number(values.sampleTypeId) : null,
            merchandiser_id: values.merchandiserId ? Number(values.merchandiserId) : null,
            merchandiser_2_id: values.merchandiser2Id ? Number(values.merchandiser2Id) : null,
            designer_id: values.designerId ? Number(values.designerId) : null,
            designer_2_id: values.designer2Id ? Number(values.designer2Id) : null,
            yarn_position: orNull(values.yarnPosition),
            trims_position: orNull(values.trimsPosition),
            required_by_date: orNull(values.requiredBy),
            tp_sending_date: orNull(values.tpSendingDate),
            received_date: orNull(values.receivedDate),
            priority: (values.priority || "Normal") as SamplePriority,
            priority_note: orNull(values.priorityNote),
            merchandiser_comment: orNull(values.merchandiserComment),
            remarks: orNull(values.remarks),
          }

          const result = await updateRound({ id: boardFor.sample_round_id, ...payload })

          if ("error" in result || !result.data) {
            toast.error(
              messageOf((result as { error?: unknown }).error, "Could not save the update.")
            )
            return
          }

          // Files go up after the row is saved. Failing the other way round, a
          // refused update would leave photographs attached to a sample whose
          // status never changed.
          await uploadChosenFiles(
            boardFor.sample_round_id,
            values.files,
            (values.attachmentKind || "Other") as SampleAttachmentKind
          )

          setBoardFor(null)
          toast.success("Status updated.")
        })}
      >
        {boardFor && boardFor.attachments.length > 0 ? (
          <div className="space-y-2">
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              Already attached
            </p>
            <ul className="space-y-1.5">
              {boardFor.attachments.map((attachment) => (
                <li
                  key={attachment.attachment_id}
                  className="flex items-center gap-3 rounded-2xl border border-border/70 px-3 py-2 text-sm"
                >
                  <Paperclip className="size-3.5 shrink-0 text-muted-foreground" />
                  <button
                    type="button"
                    onClick={() => {
                      openSampleAttachment(attachment).catch(() =>
                        toast.error("Could not open that file.")
                      )
                    }}
                    className="flex-1 truncate text-left hover:underline"
                  >
                    {attachment.file_name}
                  </button>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {attachment.kind}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeAttachment(boardFor, attachment)}
                    className="shrink-0 rounded-full p-1 text-muted-foreground transition hover:bg-secondary hover:text-foreground"
                    title="Remove this file"
                  >
                    <X className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </RecordFormModal>


      <RecordFormModal
        open={feedbackFor !== null}
        title={`What the Buyer Said · ${feedbackFor?.style_no ?? "Sample"}`}
        description="Style, size and colour are what a buyer judges. Record each on its own — a sample can pass on one and come back on another, and whoever makes the next one needs to know which."
        fields={feedbackFields}
        register={feedbackForm.register}
        submitLabel="Save Feedback"
        onClose={() => setFeedbackFor(null)}
        onReset={() => feedbackFor && openFeedbackFor(feedbackFor)}
        onSubmit={feedbackForm.handleSubmit(async (values) => {
          if (!feedbackFor) return

          const aspects = (
            [
              ["Style", values.styleVerdict, values.styleComment],
              ["Size", values.sizeVerdict, values.sizeComment],
              ["Colour", values.colourVerdict, values.colourComment],
              ["Other", values.otherVerdict, values.otherComment],
            ] as Array<[SampleAspect, string, string]>
          )
            // Only what the buyer actually commented on. A verdict left empty is
            // silence, not acceptance.
            .filter(([, verdict]) => verdict !== "")
            .map(([aspect, verdict, comment]) => ({
              aspect,
              verdict: verdict as SampleVerdict,
              comment: comment.trim() || undefined,
            }))

          if (aspects.length === 0) {
            toast.error("Say what the buyer commented on.")
            return
          }

          const unexplained = aspects.find(
            (entry) => entry.verdict !== "Accepted" && !entry.comment
          )

          if (unexplained) {
            // The server refuses this too; saying so here saves a round trip.
            toast.error(`Say what the buyer wants changed on ${unexplained.aspect.toLowerCase()}.`)
            return
          }

          const result = await recordFeedback({
            id: feedbackFor.sample_round_id,
            receivedOn: values.receivedOn || undefined,
            aspects,
          })

          if ("error" in result || !result.data) {
            toast.error(
              messageOf((result as { error?: unknown }).error, "Could not save the feedback.")
            )
            return
          }

          const open = result.data.open_aspects

          setFeedbackFor(null)
          toast.success(
            open.length === 0
              ? "Feedback saved. Nothing outstanding."
              : `Feedback saved. Still open: ${open.join(", ")}.`
          )
        })}
      />

      <RecordFormModal
        open={decisionFor !== null}
        title={
          decisionFor?.decision === "Approved"
            ? "Record the Buyer's Approval"
            : "Record the Buyer's Rejection"
        }
        description={
          decisionFor?.decision === "Approved"
            ? "An approved round is what releases the bulk order for this style."
            : "A rejection opens the next round automatically. Say what they asked to change."
        }
        fields={decisionFields}
        register={decisionForm.register}
        submitLabel={decisionFor?.decision === "Approved" ? "Approve" : "Reject"}
        onClose={() => setDecisionFor(null)}
        onReset={() => decisionForm.reset(emptyDecisionForm)}
        onSubmit={decisionForm.handleSubmit(async (values) => {
          if (!decisionFor) return

          const result = await decideRound({
            id: decisionFor.round.sample_round_id,
            decision: decisionFor.decision,
            decisionDate: new Date().toISOString().slice(0, 10),
            remarks: values.remarks || undefined,
            buyerReference: values.buyerReference || undefined,
          })

          if ("error" in result || !result.data) {
            toast.error(
              messageOf((result as { error?: unknown }).error, "Could not record the decision.")
            )
            return
          }

          const decided = result.data

          setDecisionFor(null)

          if (decided.nextRound) {
            toast.success(
              `Recorded. Round ${decided.nextRound.round_number} opened for the next sample.`
            )
          } else {
            toast.success("Approved. The bulk order can now be confirmed.")
          }

          if (decided.warning) {
            toast.warning(decided.warning)
          }
        })}
      />
    </div>
  )
}
