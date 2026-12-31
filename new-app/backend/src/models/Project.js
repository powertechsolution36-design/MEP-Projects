'use strict';

const { Schema, model } = require('mongoose');
const { DIVISIONS, SIGN_RESPONSIBILITIES, PROJECT_STAGES_BY_DIVISION } = require('./shared/enums');

/**
 * projects — the execution record for one SO's division work.
 * See DATABASE_SCHEMA.md §5.
 *
 * Checklist/executionUpdates/deliveryChallans are embedded subdocuments —
 * NEW BACKEND DESIGN (a MongoDB modeling choice), because the PWA always
 * reads/writes them together with the project as one unit and each array is
 * small and bounded, per the schema doc's "embedded vs referenced" rationale.
 *
 * Note on `stage`: verified against the live PWA `STAGES` source (see
 * DOMAIN_MODEL.md / DATABASE_SCHEMA.md §5 "Stage Enum (per division)").
 * `stage` is validated with a division-aware custom validator against
 * `PROJECT_STAGES_BY_DIVISION[this.division]`, NOT a single flattened enum
 * across all divisions — this preserves each division's distinct, ordered
 * stage list rather than allowing cross-division stage values.
 */

const approvalSchema = new Schema(
  {
    // PWA FACT (verified: `by`) — free-text approver name. NOT a User
    // reference: a CLIENT approver is never a system User, so this field
    // cannot be modeled as an ObjectId ref without losing information.
    approverName: { type: String },
    approvedByRole: { type: String },
    approvedDate: { type: Date },
    approvalRemark: { type: String },
    signatureImage: { type: String },
    // PWA FACT (verified: `enteredBy`) -> NEW BACKEND DESIGN (durable ref).
    // The logged-in staff member who recorded this approval — distinct
    // from `approverName`, which is who actually approved it.
    enteredByUserId: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { _id: false }
);

const checklistExecutionItemSchema = new Schema(
  {
    text: { type: String, required: true }, // PWA FACT
    // PWA FACT (verified): SIGN_ROLES has a 5th key `PM`, but it is never
    // reachable from the checklist-point UI — only these 4 values are ever
    // assigned to a point.
    signResponsibility: { type: String, enum: SIGN_RESPONSIBILITIES, required: true },
    done: { type: Boolean, default: false }, // PWA FACT
    completedDate: { type: Date, default: null }, // PWA FACT
    pmSigned: { type: Boolean, default: false }, // PWA FACT
    remark: { type: String }, // PWA FACT
    photos: { type: [String], default: [] }, // PWA FACT
    targetDate: { type: Date, default: null }, // PWA FACT
    approval: { type: approvalSchema, default: null }, // PWA FACT
    // OWNER REQUEST (16 Nov 2026): a payment milestone can be tied to the
    // point of work that earns it, so Finance is asked for the money the
    // moment that work is signed off instead of somebody remembering to
    // press "Raise to Finance". The index is the milestone's position in the
    // sales order's own paymentMilestones array; null means this point
    // releases no payment. Held on the POINT rather than on the milestone so
    // that adding or removing points moves each link with its own point
    // instead of sliding it quietly onto the next one.
    releasesMilestoneIndex: { type: Number, default: null },
    // "collect within N days of this point being signed off" -- becomes the
    // collect-by date on the raise. Null leaves Finance to set their own.
    releaseCollectWithinDays: { type: Number, default: null },
  },
  { _id: false }
);

const deliveryChallanItemSchema = new Schema(
  {
    challanNumber: { type: String, required: true }, // PWA FACT
    date: { type: Date, required: true }, // PWA FACT
    materialName: { type: String, required: true }, // PWA FACT
    quantity: { type: Number, required: true }, // PWA FACT
    unit: { type: String, required: true }, // PWA FACT
    returnable: { type: Boolean, required: true }, // PWA FACT
    returnedQuantity: { type: Number, default: 0 }, // PWA FACT
    // PWA FACT (as name, `by`, "Received By (site)") -> NEW BACKEND DESIGN
    // (durable ref) for the STAFF member who recorded this row.
    recordedByUserId: { type: Schema.Types.ObjectId, ref: 'User' },
    // NEW BACKEND DESIGN (OPEN_DECISIONS.md #25, resolving
    // PWA_COVERAGE_AUDIT_PROJECT.md §30 item 7): free-text on-site
    // person's name, exactly as the PWA captured it in `by` -- the PWA's
    // "Received By (site)" field is frequently NOT a system User at all
    // (a site/warehouse person with no login), so forcing it into
    // `recordedByUserId` alone would silently discard real PWA data. This
    // is an additive, representation-fidelity fix, not a new business
    // rule -- it mirrors the split already correctly modeled between
    // `approval.approverName` (free text) and `approval.enteredByUserId`
    // (durable ref) above.
    receivedByName: { type: String },
    remark: { type: String }, // PWA FACT
    /*
     * Owner request (31 Dec 2026): the challan is sent to the client as a
     * PDF link. The 48-hex-character token is the only key to that link and
     * it authorises ONE challan number. It is written onto every row of the
     * challan, because a challan is its rows and there is no document of its
     * own to hang it on; every row of one challan carries the same value.
     * Minted on the first request for a link, never on entry, so no challan
     * has a live link until somebody asks to send it.
     */
    pdfToken: { type: String, default: null },
  },
  { _id: false }
);

const executionUpdateSchema = new Schema(
  {
    date: { type: Date, required: true }, // PWA FACT
    actionDone: { type: String }, // PWA FACT
    nextAction: { type: String }, // PWA FACT
    nextActionDate: { type: Date }, // PWA FACT
    // PWA FACT (as name) -> NEW BACKEND DESIGN (durable ref).
    enteredByUserId: { type: Schema.Types.ObjectId, ref: 'User' },

    // NEW BACKEND DESIGN (owner decision, 30 Oct 2026) — the customer
    // portal's project feed.
    //
    // An execution update is written for the office: `nextAction` is an
    // internal commitment, and `actionDone` is often shorthand naming a
    // vendor or a problem. So nothing here reaches the client until the PM
    // says so, and the default is false — which means no update already in
    // the database can start being visible because this field was added.
    sharedWithCustomer: { type: Boolean, default: false },
    // What the client reads, when the PM wants different words from
    // `actionDone`. Blank and shared means `actionDone` is shown as it is.
    customerNote: { type: String, default: '' },
  },
  { _id: false }
);

/**
 * NEW BACKEND DESIGN (owner decision, 30 Oct 2026) — append-only record of
 * every stage this project has passed through, so "what stage is my project
 * at" can be answered with dates rather than a single current value.
 *
 * `stage` is NOT validated against the division here: a division's stage
 * list may be edited later, and a historical entry must stay readable even
 * when the stage it names is no longer offered.
 */
const stageHistoryEntrySchema = new Schema(
  {
    stage: { type: String, required: true },
    enteredAt: { type: Date, required: true },
    enteredByUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { _id: false }
);

const projectSchema = new Schema(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'Company', required: true }, // PWA FACT
    salesOrderId: { type: Schema.Types.ObjectId, ref: 'SalesOrder', required: true }, // PWA FACT
    division: { type: String, enum: DIVISIONS, required: true }, // PWA FACT
    name: { type: String, required: true }, // PWA FACT
    siteType: { type: String }, // PWA FACT
    capacity: { type: String }, // PWA FACT
    customer: { type: String }, // PWA FACT
    // Owner request (17 Nov 2026): carried down the chain from the quotation,
    // so a client's projects are theirs exactly rather than by name match.
    clientId: { type: Schema.Types.ObjectId, ref: 'Client' },
    // PWA FACT (verified against `STAGES`) — division-aware validation,
    // NEW BACKEND DESIGN choice to preserve per-division validity instead
    // of a single flattened enum (see class comment above).
    stage: {
      type: String,
      required: true,
      validate: {
        validator: function projectStageIsValidForDivision(value) {
          const allowed = PROJECT_STAGES_BY_DIVISION[this.division];
          return Array.isArray(allowed) && allowed.includes(value);
        },
        message: (props) => `'${props.value}' is not a valid stage for this project's division.`,
      },
    }, // PWA FACT
    startDate: { type: Date, required: true }, // PWA FACT
    endDate: { type: Date }, // PWA FACT
    // PWA FACT (as name strings, `engs[]`) -> NEW BACKEND DESIGN (durable ref).
    assignedEngineerIds: { type: [{ type: Schema.Types.ObjectId, ref: 'User' }], default: [] },
    /*
     * Owner request (19 Nov 2026): the Project Manager this project belongs
     * to. Only sales and admin set it; the Manager it names is the only
     * Manager who can see or work the project.
     *
     * Owner's decision, asked and answered: a project with NOBODY assigned
     * is seen by no Manager at all — not by every Manager in the division,
     * which is how it worked until now. So this being null is a real state
     * with a real consequence, not a default to shrug at.
     */
    projectManagerUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    vendor: { type: String }, // PWA FACT
    status: {
      type: String,
      enum: ['Ongoing', 'Completed', 'In Service'],
      required: true,
      default: 'Ongoing',
    }, // PWA FACT
    checklistTemplateName: { type: String }, // PWA FACT — display only
    checklist: { type: [checklistExecutionItemSchema], default: [] }, // PWA FACT
    executionUpdates: { type: [executionUpdateSchema], default: [] }, // PWA FACT — append-only
    // NEW BACKEND DESIGN (owner decision, 30 Oct 2026) — see
    // stageHistoryEntrySchema. Append-only; projects created before this
    // existed have an empty array, and projectService synthesises a first
    // entry for them at read time rather than back-writing a date nobody
    // recorded.
    stageHistory: { type: [stageHistoryEntrySchema], default: [] },
    deliveryChallans: { type: [deliveryChallanItemSchema], default: [] }, // PWA FACT
    timelineSet: { type: Boolean, default: false }, // PWA FACT
    lastDelayNotifiedDate: { type: Date, default: null }, // PWA FACT — throttle marker
    // NEW BACKEND DESIGN (Completion order, concurrency): optimistic-lock
    // counter. Every read-modify-write of the embedded arrays (checklist,
    // deliveryChallans, executionUpdates) only applies if the project is
    // still at the revision that was read, so two people editing the same
    // project at once can never silently overwrite each other's change.
    revision: { type: Number, default: 0 },
  },
  { timestamps: true, collection: 'projects' }
);

projectSchema.index({ companyId: 1, division: 1, status: 1 });
projectSchema.index({ companyId: 1, salesOrderId: 1 }, { unique: true });
projectSchema.index({ companyId: 1, assignedEngineerIds: 1 });
// A Manager's own list is the commonest read there is now.
projectSchema.index({ companyId: 1, projectManagerUserId: 1 });
/* The client's challan link is looked up by its token alone, with no company
   in hand -- sparse, because almost no challan row ever has one. */
projectSchema.index({ 'deliveryChallans.pdfToken': 1 }, { sparse: true });

module.exports = model('Project', projectSchema);
