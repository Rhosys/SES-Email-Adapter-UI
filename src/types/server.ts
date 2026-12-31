// Verbatim mirror of the backend API contract at:
// https://api.email.rhosys.cloud/.well-known/api-catalog
// Do NOT add fields that don't exist in the wire shape.

// ─── Enums & Shared Types ─────────────────────────────────────────────────────

// Single source of truth for workflow names — mirrors the backend WORKFLOWS
// (email-catcher/backend src/types/index.ts). The Workflow type is derived from
// this array so the two can never drift, and dropdowns iterate it at runtime.
export const WORKFLOWS = [
  'auth',
  'conversation',
  'crm',
  'package',
  'travel',
  'payments',
  'content',
  'onboarding',
  'notice',
  'healthcare',
  'job',
  'support',
  'events',
  'healthcheck',
  'test',
  'unspecified',
] as const

export type Workflow = (typeof WORKFLOWS)[number]

// Workflows a user can filter/build rules on. Excludes healthcheck (backend-only
// pipeline validation — never user-actionable). Keeps unspecified ("no workflow")
// and test, which are meaningful filter targets.
export const FILTERABLE_WORKFLOWS: readonly Workflow[] = WORKFLOWS.filter((w) => w !== 'healthcheck')

export type ThreadStatus = 'active' | 'archived' | 'deleted' | 'report_violation'

export type ThreadUrgency = 'critical' | 'high' | 'normal' | 'low' | 'silent'

export type SignalStatus =
  | 'active'
  | 'block_hidden'
  | 'block_reject'
  | 'report_violation'
  | 'quarantine_visible'
  | 'quarantine_hidden'
  | 'draft'
  | 'pending_send'
  | 'sent'

export type QuarantineStatus = 'quarantine_visible' | 'quarantine_hidden'

export type SignalSource = 'system' | 'user'

export type RetentionDuration =
  | 'P1M' | 'P2M' | 'P3M' | 'P5M' | 'P6M' | 'P1Y' | 'P2Y' | 'P5Y' | 'P10Y' | 'P100Y' | 'Infinity'
  // Unsaving a thread lengthens its retention to whole months so at least a month remains (e.g. 'P27M').
  | `P${number}M` | `P${number}Y`

export type UnknownSenderPolicy =
  | 'allow_all'
  | 'quarantine_visible'
  | 'quarantine_hidden'
  | 'block_hidden'
  | 'block_reject'
  | 'report_violation'

export type SenderPolicy = 'allow' | 'block_hidden' | 'block_reject' | 'report_violation'

export type UserRole = 'admin' | 'member' | 'viewer'

export const RULE_ACTION_TYPES = [
  'assign_label',
  'assign_workflow',
  'archive',
  'forward',
  'block_hidden',
  'block_reject',
  'quarantine_visible',
  'quarantine_hidden',
  'set_urgency',
  'suppress_notification',
  'approve_sender',
  'auto_draft',
  'forwardCalendarInvite',
  'approve_signal',
] as const
export type RuleActionType = (typeof RULE_ACTION_TYPES)[number]

// ─── Account ──────────────────────────────────────────────────────────────────

export interface EmailNotificationSettings {
  enabled: boolean
  address: string
  frequency: 'instant' | 'hourly' | 'daily'
}

export interface PushNotificationSettings {
  enabled: boolean
}

export interface NotificationSettings {
  email?: EmailNotificationSettings
  push?: PushNotificationSettings
}

export interface AccountFilteringConfig {
  defaultUnknownSenderPolicy: UnknownSenderPolicy
}

export interface AccountOnboarding {
  completed: boolean
  completedAt?: string
  testEmailReceived?: boolean
  testEmailReceivedAt?: string
}

export const AMBIGUOUS_DATE_FORMATS = ['month_then_day', 'day_then_month', 'skip'] as const
export type AmbiguousDateFormat = (typeof AMBIGUOUS_DATE_FORMATS)[number]

export interface Account {
  accountId: string
  name: string
  timezone?: string
  ambiguousDateFormat?: AmbiguousDateFormat
  retentionDuration?: RetentionDuration
  notifications?: NotificationSettings
  filtering: AccountFilteringConfig
  onboarding?: AccountOnboarding
  billingPlan?: string
  defaultCalendarInviteForwardingTargetId?: string
  digest?: { frequency: 'daily' | 'weekly' | 'monthly'; forwardingTargetId: string } | null
  createdAt: string
  updatedAt: string
}

// ---------------------------------------------------------------------------
// User Configuration (per-user, global — not account-scoped)
// ---------------------------------------------------------------------------

export type PostSendView = 'return_to_inbox' | 'stay_on_thread'

export interface UserConfiguration {
  postSendView: PostSendView
}

// ─── Thread ──────────────────────────────────────────────────────────────────────

export interface Thread {
  threadId: string
  workflow: Workflow
  labels: string[]
  status: ThreadStatus
  summary: string
  // Null once the thread has no signals (e.g. its only signal was reprocessed onto
  // another thread or back to quarantine). Such threads are hidden from the inbox.
  lastSignalAt: string | null
  deletedAt?: string
  createdAt: string
  updatedAt: string
  // Absent while the thread is saved — a saved thread has no retention to speak of.
  retentionDuration?: RetentionDuration
  // Pinned permanently: neither the thread nor any signal under it expires.
  saved?: boolean
  urgency?: ThreadUrgency
  followupAt?: string
  // Denormalised from latest inbound signal
  sender: { address: string; name?: string }
  recipientAddress?: string
  subject?: string
}

/**
 * A thread as returned by the thread list endpoint. Named separately from `Thread` (the
 * single-thread GET) because the two responses are not guaranteed to carry the same fields.
 */
export type ThreadListItem = Thread

// ─── Signal (Discriminated Union) ─────────────────────────────────────────────

export interface SignalBase {
  signalId: string
  threadId?: string | null
  source: SignalSource
  status: SignalStatus
  createdAt: string
}

// Email types

export interface EmailAddress {
  address: string
  name?: string
}

export interface Attachment {
  filename: string
  mimeType: string
  sizeBytes: number
  url?: string
}

export interface MatchedRuleAction {
  type: RuleActionType
  value?: string
}

export interface MatchedRuleResult {
  ruleId: string
  actions: MatchedRuleAction[]
  labelsAdded: string[]
  statusChange?: string
  text?: string
}

export type UnsubscribeMethod = 'server' | 'website' | 'mailto'

export interface UnsubscribeInfo {
  type: UnsubscribeMethod
  url: string
}

export interface SignalAction {
  url: string
  text: string | null
}

export interface BodyHeightEstimate {
  width: number
  height: number
}

export interface InboundEmailSignalData {
  receivedAt: string
  summary: string
  urgency?: ThreadUrgency
  from: EmailAddress
  to: EmailAddress[]
  cc: EmailAddress[]
  replyTo?: EmailAddress
  subject: string
  body?: string
  /** Estimated rendered height of `body` in CSS px at several frame widths (ascending) — a heuristic hint, not a measurement. */
  bodyHeights?: BodyHeightEstimate[]
  attachments: Attachment[]
  /** Every header line of the email, by lowercased name, values in the order they appear (topmost first). */
  headers: Record<string, string[]>
  recipientAddress: string
  workflow: Workflow
  workflowData?: WorkflowData
  spamScore: number
  matchedRules?: MatchedRuleResult[]
  unsubscribe?: UnsubscribeInfo
  actions?: SignalAction[]
}

export interface OutboundEmailSignalData {
  from: EmailAddress
  to: EmailAddress[]
  cc: EmailAddress[]
  bcc: EmailAddress[]
  replyTo?: EmailAddress
  subject: string
  body?: string
  attachments: Attachment[]
  sentAt?: string
  sendInitiatedAt: string
  sendFailureReason?: string
}

export interface EmailInboundSignal extends SignalBase {
  type: 'email'
  data: InboundEmailSignalData
}

export interface EmailOutboundSignal extends SignalBase {
  type: 'email'
  data: OutboundEmailSignalData
}

// Deliverability

export interface DeliverabilitySignalData {
  linkedSignalId: string
  bouncedRecipients: Array<{
    address: string
    bounceType: 'permanent' | 'transient'
    reason?: string
  }>
  subject: string
}

export interface DeliverabilitySignal extends SignalBase {
  type: 'deliverability'
  data: DeliverabilitySignalData
}

// Invalid rule function

export interface InvalidRuleFunctionData {
  resourceName: string
  issue: string
}

export interface InvalidRuleFunctionSignal extends SignalBase {
  type: 'invalid_rule_function'
  data: InvalidRuleFunctionData
}

// Invalid template function

export interface InvalidTemplateFunctionData {
  resourceName: string
  functionName: string
  issue: string
}

export interface InvalidTemplateFunctionSignal extends SignalBase {
  type: 'invalid_template_function'
  data: InvalidTemplateFunctionData
}

// Auto send blocked

export interface AutoSendBlockedData {
  recipientAddress: string
  reason?: string
}

export interface AutoSendBlockedSignal extends SignalBase {
  type: 'auto_send_blocked'
  data: AutoSendBlockedData
}

// Calendar event

export interface CalendarAttendee {
  address: string
  name?: string
  rsvpStatus?: string
  optional?: boolean
}

// Snapshot of the fields that changed in the most recent update (only changed fields are
// present). Rendered as "previous -> current" by the calendar card. changedAt = when the
// updating invite arrived.
export interface CalendarPreviousValues {
  changedAt: string
  title?: string
  description?: string
  startTime?: string
  endTime?: string
  location?: string
}

export interface CalendarEventData {
  title: string
  description?: string
  /** The organizer's HTML description (STYLED-DESCRIPTION or X-ALT-DESC). Untrusted: sandboxed frames only. */
  descriptionHtml?: string
  startTime: string
  endTime?: string
  location?: string
  url?: string
  organizer: string
  organizerName?: string
  attendees: CalendarAttendee[]
  linkedSignalId: string
  // Whether the latest state of this event solicits an RSVP from the user. The card renders
  // its RSVP control from this flag alone — never from the signal type. False for informational
  // (PUBLISH) events, cancelled events, and any event with no organizer to reply to.
  rsvpable: boolean
  // Present when the event has been cancelled (METHOD:CANCEL). The display fields are
  // retained so the card can render them struck-through rather than blank.
  cancelledAt?: string
  // Present when a later invite changed one or more fields.
  previousValues?: CalendarPreviousValues
  // The account's latest RSVP for this event, from the dashboard or a native calendar reply.
  // Absent when the user has not responded.
  rsvpResponse?: {
    decision: 'accepted' | 'declined' | 'tentative'
    respondedAt: string
  }
}

export interface CalendarEventSignal extends SignalBase {
  type: 'calendar_event'
  data: CalendarEventData
}

// Domain misconfiguration

export interface DomainMisconfigurationData {
  reason: string
  linkedSignalId: string
  aliasAddress: string
  domain: string
}

export interface DomainMisconfigurationSignal extends SignalBase {
  type: 'domain_misconfiguration'
  data: DomainMisconfigurationData
}

// Signal union

export type Signal =
  | EmailInboundSignal
  | EmailOutboundSignal
  | DeliverabilitySignal
  | InvalidRuleFunctionSignal
  | InvalidTemplateFunctionSignal
  | AutoSendBlockedSignal
  | CalendarEventSignal
  | DomainMisconfigurationSignal

export type SignalType = Signal['type']

export type QuarantinedSignal = Signal & { status: QuarantineStatus }

export type BlockedStatus = 'block_hidden' | 'block_reject'
export type BlockedSignal = Signal & { status: BlockedStatus }

// ─── WorkflowData union ───────────────────────────────────────────────────────

export interface AuthData {
  authType: 'verification' | 'password_reset' | 'two_factor' | 'security_alert' | 'other'
  code?: string
  actionUrl?: string
  expiresInMinutes?: string
  service: string
}

export interface ConversationData {
  sentiment: 'positive' | 'neutral' | 'negative' | 'urgent'
  requiresReply: boolean
  muteUrl?: string
}

export interface CrmData {
  senderCompany?: string
  senderRole?: string
}

export interface PackageData {
  packageType: 'confirmation' | 'shipping' | 'out_for_delivery' | 'delivered' | 'return' | 'refund' | 'cancellation'
  retailer: string
  orderNumber?: string
  trackingNumber?: string
  trackingUrl?: string
  estimatedDelivery?: string
  items?: Array<{ name: string; quantity: string; price?: string }>
  totalAmount?: string
  currency?: string
}

export interface TravelData {
  travelType: 'flight' | 'hotel' | 'car_rental' | 'train' | 'cruise' | 'activity' | 'itinerary' | 'check_in_reminder' | 'boarding_pass'
  provider: string
  confirmationNumber?: string
  departureDate?: string
  returnDate?: string
  origin?: string
  destination?: string
  passengers?: Array<{ name: string }>
  totalAmount?: string
  currency?: string
  flightNumber?: string
  seatNumber?: string
  boardingTime?: string
}

export interface PaymentsData {
  paymentType: 'invoice' | 'receipt' | 'subscription_renewal' | 'payment_failed' | 'plan_changed' | 'tax' | 'wire_transfer' | 'refund' | 'statement' | 'other'
  vendor: string
  date: string
  amount?: string
  currency?: string
  dueDate?: string
  invoiceNumber?: string
  accountLastFour?: string
  downloadUrl?: string
  managementUrl?: string
  paymentUrl?: string
}

export interface ContentData {
  contentType: 'newsletter' | 'promotion' | 'social_digest' | 'product_update' | 'announcement'
  publisher: string
  topics?: string[]
  discountCode?: string
  discountAmount?: string
  expiryDate?: string
  eventStartDatetime?: string
  eventEndDatetime?: string
  location?: string
  organizer?: string
  eventUrl?: string
}

export interface NoticeData {
  noticeType: 'terms_update' | 'privacy_policy' | 'data_processor' | 'cookie_policy' | 'compliance' | 'service_notice' | 'government' | 'account_notification' | 'security_awareness' | 'bounce' | 'enforcement_action' | 'other'
  provider: string
  effectiveDate?: string
  referenceNumber?: string
  documentUrl?: string
  requiresAction?: boolean
  actionDeadline?: string
  actionUrl?: string
  failedAddress?: string
  bounceReason?: string
}

export interface HealthcareData {
  eventType: 'appointment_reminder' | 'appointment_confirmation' | 'test_results' | 'prescription' | 'insurance_update' | 'billing' | 'referral'
  provider?: string
  appointmentDate?: string
  location?: string
  requiresAction: boolean
  portalUrl?: string
  patientName?: string
}

export interface JobData {
  jobType: 'application_status' | 'recruiter_outreach' | 'interview_request' | 'offer' | 'rejection' | 'job_posting'
  company?: string
  role?: string
  location?: string
  salary?: string
  interviewDate?: string
  applicationStatus?: 'submitted' | 'reviewing' | 'interview' | 'offer' | 'rejected'
  contactName?: string
  contactEmail?: string
  actionUrl?: string
}

export interface SupportData {
  eventType: 'ticket_opened' | 'ticket_updated' | 'ticket_resolved' | 'ticket_closed' | 'awaiting_response' | 'status_update'
  ticketId?: string
  service: string
  priority?: 'low' | 'normal' | 'high' | 'urgent'
  agentName?: string
  responseUrl?: string
}

export interface EventsData {
  eventType: 'save_the_date' | 'ticket_confirmation' | 'reminder' | 'update' | 'cancellation' | 'venue_change'
  eventName: string
  venueName?: string
  venueAddress?: string
  eventDate?: string
  eventStartDatetime?: string
  eventEndDate?: string
  eventEndDatetime?: string
  description?: string
  performer?: string
  ticketReference?: string
  seatDetails?: string
  ticketCount?: string
  ticketUrl?: string
  eventUrl?: string
  totalAmount?: string
  currency?: string
}

export interface TestData {
  triggeredBy: 'user' | 'system'
}

// Maps each Workflow value that carries structured data to its data shape.
// The signal envelope's own `workflow` field (InboundEmailSignalData.workflow)
// is the only reliable discriminant on the wire — none of these interfaces
// carry a `workflow` field of their own, so callers must key off the envelope,
// never off workflowData itself.
export interface WorkflowDataMap {
  auth: AuthData
  conversation: ConversationData
  crm: CrmData
  package: PackageData
  travel: TravelData
  payments: PaymentsData
  content: ContentData
  notice: NoticeData
  healthcare: HealthcareData
  job: JobData
  support: SupportData
  events: EventsData
  test: TestData
}

export type WorkflowData = WorkflowDataMap[keyof WorkflowDataMap]

// ─── Rule ─────────────────────────────────────────────────────────────────────

export interface RuleAction {
  type: RuleActionType
  value?: string
  disabled?: boolean
}

// UI-only condition model — serialised to JSONLogic before sending to the API
export type ConditionField =
  | 'signal.from.address'
  | 'signal.from.domain'
  | 'signal.subject'
  | 'signal.workflow'
  | 'signal.spamScore'
  | 'signal.hasCalendarInvite'
  | 'thread.labels'
  | 'thread.urgency'
  | 'thread.status'

export type ConditionOperator =
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'not_contains'
  | 'starts_with'
  | 'ends_with'
  | 'greater_than'
  | 'less_than'
  | 'is_present'

export interface ConditionLeaf {
  field: ConditionField
  operator: ConditionOperator
  value: string
}

export interface ConditionGroup {
  mode: 'and' | 'or'
  conditions: ConditionLeaf[]
}

export interface Rule {
  ruleId: string
  name: string
  condition?: string
  conditionType?: 'json_logic' | 'js'
  actions: RuleAction[]
  status: 'enabled' | 'disabled'
  priorityOrder: number
  system?: boolean
  createdAt: string
  updatedAt: string
}

export interface CreateRuleBody {
  name: string
  status?: 'enabled' | 'disabled'
  condition?: string
  conditionType?: 'json_logic' | 'js'
  actions: RuleAction[]
}

export type UpdateRuleBody = Partial<CreateRuleBody> & { priorityOrder?: number }

// ─── Domain + DnsRecord ───────────────────────────────────────────────────────

export type DnsRecordType = 'CNAME' | 'MX' | 'TXT'
export type DnsStatus = 'verified' | 'failing' | 'pending'

export interface DnsRecord {
  name: string
  type: DnsRecordType
  value: string
  currentValue?: string
  status: DnsStatus
}

export interface Domain {
  domainId: string
  domain: string
  receivingSetupComplete: boolean
  senderSetupComplete: boolean
  createdAt: string
  updatedAt: string
}

export interface DomainWithRecords extends Domain {
  records: DnsRecord[]
}

// ─── View ─────────────────────────────────────────────────────────────────────

export interface View {
  viewId: string
  name: string
  icon?: string
  color?: string
  workflow?: Workflow
  labels: string[]
  sortField: 'lastSignalAt' | 'createdAt'
  sortDirection: 'asc' | 'desc'
  position: number
  layout?: unknown[]
  createdAt: string
  updatedAt: string
}

export interface CreateViewBody {
  name: string
  icon?: string
  color?: string
  position?: number
  workflow?: Workflow
  labels?: string[]
  sortField?: 'lastSignalAt' | 'createdAt'
  sortDirection?: 'asc' | 'desc'
}

// ─── Label ────────────────────────────────────────────────────────────────────

export interface Label {
  label: string
  name: string
  color?: string
  icon?: string
  applyInstruction: string
  createdAt: string
}

// ─── ForwardingTarget ─────────────────────────────────────────────────────────

export interface ForwardingTarget {
  target: string
  type: 'email' | 'webhook'
  status: 'pending' | 'verified' | 'disabled'
  createdAt: string
  verifiedAt?: string
}

// ─── TeamMember ───────────────────────────────────────────────────────────────

export interface TeamMember {
  userId: string
  role: UserRole
  // Profile fields — populated once backend resolves from Authress
  name?: string
  email?: string
  picture?: string
}

// ─── Alias ────────────────────────────────────────────────────────────────────

export interface Alias {
  alias: string
  unknownSenderPolicy: UnknownSenderPolicy
  createdAt: string
  updatedAt: string
}

export interface AliasSender {
  alias: string
  sender: string
  policy: SenderPolicy
  createdAt: string
  updatedAt: string
}

// ─── External Mail Exchange ────────────────────────────────────────────────

export interface ExternalMailExchange {
  exchangeId: string
  accountId: string
  platform: "gmail" | "outlook" | "imap" | "jmap"
  emailAddress: string
  status: "active" | "activation_failed"
  syncCursor: string | null
  lastSyncAt: string | null
  nextSyncTime: string | null
  errorReason?: string
  createdAt: string
  imapConfig?: {
    host: string
    tlsConfig: "TLS" | "DISABLED"
    username: string
  }
  jmapConfig?: {
    sessionUrl: string
    username: string
  }
}

// ─── Email Template ───────────────────────────────────────────────────────────

export interface TemplateFunction {
  name: string
  code: string
  lastError?: string
}

export interface EmailTemplate {
  templateId: string
  name: string
  subject: string
  body: string
  functions?: TemplateFunction[]
  createdAt: string
  updatedAt: string
}

// ─── Audit ────────────────────────────────────────────────────────────────────

export type AuditAction = 'created' | 'updated' | 'deleted' | 'reordered'
export type AuditResourceType =
  | 'rule'
  | 'alias'
  | 'domain'
  | 'account'
  | 'label'
  | 'view'
  | 'template'
  | 'forwarding_address'

export interface AuditEvent {
  id: string
  accountId: string
  userId: string
  actorEmail?: string
  action: AuditAction
  resourceType: AuditResourceType
  resourceId?: string
  before?: unknown
  after?: unknown
  timestamp: string
}

// ─── Billing ──────────────────────────────────────────────────────────────────

export type BillingPlan = 'free' | 'pro' | 'premium' | 'team' | 'company' | 'enterprise'
export type BillingStatus = 'active' | 'trialing' | 'past_due' | 'canceled' | 'incomplete'

export interface BillingInfo {
  plan: BillingPlan
  status: BillingStatus
  currentPeriodEnd?: string
  cancelAtPeriodEnd?: boolean
  trialEnd?: string
}

// ─── Pagination ───────────────────────────────────────────────────────────────

export interface Pagination {
  cursor: string | null
}

// ─── Draft signal (Reply composer) ───────────────────────────────────────────

export interface CreateDraftSignalBody {
  from: EmailAddress
  to: EmailAddress[]
  subject: string
  body?: string
  // The specific signal this draft is replying to — sourced for the In-Reply-To/References
  // headers on send. Omit for a thread-level or from-scratch compose with nothing to link.
  linkedSignalId?: string
}

export interface UpdateDraftSignalBody {
  from?: EmailAddress
  to?: EmailAddress[]
  cc?: EmailAddress[]
  bcc?: EmailAddress[]
  subject?: string
  body?: string
}

// ─── Stats ──────────────────────────────────────────────────────────────────

export interface StatsTotals {
  allowed: number
  quarantined: number
  blocked: number
  aliases: number
}

export interface StatsDailyBucket {
  date: string
  allowed: number
  quarantined: number
  blocked: number
  aliases: number
}

export interface StatsResponse {
  totals: StatsTotals
  daily: StatsDailyBucket[]
  monthly: StatsDailyBucket[]
}

// ─── Resource ────────────────────────────────────────────────────────────────

// 'suggested' resources are only returned for their own thread, until the user tracks them.
export type ResourceStatus = 'active' | 'complete' | 'suggested'

export const RESOURCE_WORKFLOWS = ['package', 'travel', 'payments', 'healthcare', 'job', 'events'] as const

export type ResourceWorkflow = (typeof RESOURCE_WORKFLOWS)[number]

export interface ResourceAsset {
  type: 'qr_code' | 'barcode' | 'pkpass'
  label: string
  rawValue: string
  sourceSignalId: string
  url?: string
  extractedAt: string
}

export interface Resource {
  resourceId: string
  threadId: string
  workflow: ResourceWorkflow
  status: ResourceStatus
  expectedResolutionDate: string
  displayDate?: string
  title?: string
  description?: string
  resolvedAt?: string
  assets: ResourceAsset[]
  createdAt: string
  updatedAt: string
}

// ── Health check validation (admin) ────────────────────────────────────────
export type HealthCheckStatus = 'pass' | 'fail' | 'unknown'

export interface HealthCheckItem {
  id: string
  label: string
  status: HealthCheckStatus
  detail?: string
}

export interface HealthCheckValidation {
  status: HealthCheckStatus
  checkedDate: string
  checkedAt: string
  checks: HealthCheckItem[]
}
