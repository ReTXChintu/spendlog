/**
 * Investments as the server sends them: mutual funds, gold and silver,
 * deposits, the IPO calendar, fund goals and the overview that adds them
 * up. Mirrors the app's models field for field.
 */

export interface FundSip {
  amountMinor: number;
  dayOfMonth: number;
  startOn: string;
  endOn: string | null;
  active: boolean;
  steps: { fromOn: string; amountMinor: number; dayOfMonth: number | null }[];
  skips: string[];
  pauses: { fromOn: string; toOn: string | null }[];
  currentAmountMinor: number;
  currentDayOfMonth: number;
}

export interface FundOpening {
  units: number;
  investedMinor: number;
  asOf: string;
  firstOn?: string | null;
}

export interface FundCharge {
  fixedMinor: number | null;
  percent: number | null;
}

export interface FundHolding {
  id: string;
  schemeCode: number;
  schemeName: string;
  fundHouse: string | null;
  category: string | null;
  categoryLabel: string;
  assetClass: "equity" | "debt" | "hybrid" | "other";
  isDirect: boolean;
  isGrowth: boolean;
  isRegular: boolean;
  folio: string | null;
  sip: FundSip | null;
  opening: FundOpening | null;
  purchaseCharge: FundCharge | null;
  commitmentId: string | null;
  units: number;
  investedMinor: number;
  valueMinor: number;
  gainMinor: number;
  gainPercent: number | null;
  realisedGainMinor: number;
  xirrPercent: number | null;
  dayChangeMinor: number;
  dayChangePercent: number | null;
  nav: { day: string; nav: number } | null;
  firstOn: string | null;
  heldDays: number;
  monthlySipMinor: number;
  sipPaused: boolean;
  returns: { oneYearPercent: number | null; threeYearPercent: number | null };
  /// lagging_category | low_xirr | regular_plan
  flags: string[];
  pendingCount: number;
  stale: boolean;
}

export type FundTxnKind = "OPENING" | "SIP_SCHEDULED" | "LINKED" | "MANUAL_BUY" | "REDEEM";

export interface FundLedgerEntry {
  kind: FundTxnKind;
  on: string;
  navDay: string | null;
  nav: number | null;
  amountMinor: number;
  chargeMinor: number;
  units: number;
  counted: boolean;
  pending: boolean;
  note: string | null;
  transactionId: string | null;
  txnId: string | null;
  via: "link" | "commitment" | null;
  month: string | null;
  plannedMinor: number | null;
  inSkippedMonth: boolean;
}

export interface FundPlanMonth {
  month: string;
  due: string | null;
  plannedMinor: number;
  status: "invested" | "skipped" | "paused" | "pending_nav" | "upcoming";
  linkedTransactionId: string | null;
  actualMinor: number | null;
  units: number | null;
  nav: number | null;
  navDay: string | null;
  covered: boolean;
  markedSkipped: boolean;
}

export interface FundDetail extends FundHolding {
  txns: FundLedgerEntry[];
  sipPlan: FundPlanMonth[];
  sparkline: { day: string; nav: number }[];
  navError: string | null;
}

export interface FundPortfolio {
  holdings: FundHolding[];
  totals: {
    investedMinor: number;
    valueMinor: number;
    gainMinor: number;
    gainPercent: number | null;
    xirrPercent: number | null;
    dayChangeMinor: number;
    dayChangePercent: number | null;
    monthlySipMinor: number;
  };
  allocation: { assetClass: string; valueMinor: number; percent: number }[];
  lastNavDate: string | null;
  stale: boolean;
  error: string | null;
}

export interface FundSearchResult {
  schemeCode: number;
  schemeName: string;
  isDirect: boolean;
  isGrowth: boolean;
  isRegular: boolean;
}

export interface LinkSuggestion {
  transactionId: string;
  holdingId: string;
  schemeName: string;
  occurredAt: string;
  amountMinor: number;
  merchant: string | null;
  score: number;
  reasons: string[];
}

/** A SIP fixed cost that could be a fund's, so its payments count as instalments. */
export interface CommitmentSuggestion {
  commitmentId: string;
  name: string;
  amountMinor: number;
  dayOfMonth: number;
  isActive: boolean;
  matchedDebits: number;
  suggestedHoldingId: string | null;
}

export interface LinkSuggestions {
  suggestions: LinkSuggestion[];
  commitments: CommitmentSuggestion[];
}

export interface FundGoal {
  id: string;
  name: string;
  targetMinor: number;
  targetOn: string;
  savedMinor: number;
  holdingIds: string[];
  progress: { currentMinor: number; holdingsValueMinor: number; savedMinor: number; percent: number };
  monthsLeft: number;
  requiredMonthlyMinor: number;
  lumpSumNeededMinor: number;
  actualMonthlyMinor: number;
  projectedMinor: number;
  shortfallMonthlyMinor: number;
  status: "on_track" | "behind" | "done" | string;
  warning: string | null;
  assumption: { id: string; annualReturnPercent: number; category: string; why: string };
  exampleFunds: { schemeCode: number; name: string; fundHouse: string; oneYearPercent: number | null; threeYearPercent: number | null }[];
}

export interface FundAdvice {
  advice: {
    summary: string;
    underperformers: { holdingId: string; schemeName: string; reason: string }[];
    actions: { title: string; detail: string; amountMinor: number | null; category: string | null; exampleFunds: { schemeCode: number; name: string }[] }[];
    goals: { goalId: string; name: string; line: string }[];
    disclaimer: string;
    generatedAt: string;
  } | null;
  day: string | null;
  model: string | null;
  cached: boolean;
  hasKey: boolean;
}

export type MetalPurity = "24K" | "22K" | "18K" | "SILVER";

export interface MetalSignal {
  averageMinor: number | null;
  belowAveragePercent: number | null;
  isGoodDay: boolean;
  changePercent: number | null;
}

export interface MetalsView {
  available: boolean;
  day: string | null;
  session: string | null;
  isToday: boolean;
  source: { name: string; url: string };
  gold: {
    perGramMinor: { "24K": number | null; "22K": number | null; "18K": number | null };
    withGstPerGramMinor: number | null;
    signal: MetalSignal;
    history: { day: string; perGramMinor: number }[];
  };
  silver: {
    perGramMinor: number | null;
    perKgMinor: number | null;
    withGstPerGramMinor: number | null;
    signal: MetalSignal;
    history: { day: string; perGramMinor: number }[];
  };
  push: boolean;
}

export interface MetalHolding {
  id: string;
  name: string;
  purity: MetalPurity;
  kind: "DIGITAL" | "JEWELLERY" | "OTHER";
  payee: string | null;
  isActive: boolean;
  grams: number;
  openingGrams: number;
  investedMinor: number | null;
  valueMinor: number | null;
  gainMinor: number | null;
  purchases: number;
  boughtThisMonthGrams: number;
  /// The day the opening grams are as of.
  openingOn?: string;
  openingInvestedMinor?: number | null;
  /// A monthly SIP, in the same shape as a fund's.
  sip?: FundSip | null;
  commitmentId?: string | null;
  monthlySipMinor?: number;
  sipRunning?: boolean;
  sipPaused?: boolean;
}

/** One line of a gold or silver holding's history. */
export interface MetalEntry {
  kind: "OPENING" | "PURCHASE" | "SIP_SCHEDULED";
  on: string;
  amountMinor: number;
  grams: number;
  /// Per gram with GST, in paise.
  rateMinor: number | null;
  gramsTyped: boolean;
  counted: boolean;
  /// No rate kept for its day.
  pending: boolean;
  note: string | null;
  transactionId: string | null;
  via: "link" | "commitment" | null;
  merchant: string | null;
  month: string | null;
  plannedMinor: number | null;
  inSkippedMonth: boolean;
}

/**
 * A holding with its history (newest first) and its SIP month by month -
 * grams in `units`, the rate per gram in rupees in `nav`.
 */
export interface MetalDetail extends MetalHolding {
  entries: MetalEntry[];
  sipPlan: FundPlanMonth[];
}

/** A SIP fixed cost from Budget that could be a holding's. */
export interface MetalCommitment extends CommitmentSuggestion {
  connectedHoldingId: string | null;
}

export interface MetalPurchase {
  transactionId: string;
  merchant: string | null;
  occurredAt: string;
  amountMinor: number;
  grams: number;
  rateMinor: number | null;
  gramsTyped: boolean;
}

export interface Deposit {
  id: string;
  name: string;
  kind: "RD" | "FD";
  institution: string | null;
  monthlyMinor: number | null;
  isActive: boolean;
  totalMinor: number;
  addedThisMonthMinor: number;
  lastAddedAt: string | null;
}

export interface DepositList {
  deposits: Deposit[];
  totalMinor: number;
  monthlyMinor: number;
}

export interface DepositPayment {
  transactionId: string;
  merchant: string | null;
  occurredAt: string;
  amountMinor: number;
}

export interface Ipo {
  slug: string;
  name: string;
  type: "MAINBOARD" | "SME";
  status: "UPCOMING" | "OPEN" | "CLOSED";
  openDate: string | null;
  closeDate: string | null;
  allotmentDate: string | null;
  listingDate: string | null;
  priceBand: string | null;
  priceMaxMinor: number | null;
  lotSize: number | null;
  minInvestmentMinor: number | null;
  gmp: { premiumMinor: number; percent: number | null; updatedAtLabel: string | null } | null;
  subscriptionTimes: number | null;
  webUrl: string | null;
  perLot: { costMinor: number; atGmpMinor: number; gainMinor: number; gainPercent: number | null } | null;
  appliedMinor?: number;
}

export interface IpoList {
  available: boolean;
  fetchedAt?: string | null;
  stale?: boolean;
  error?: string | null;
  source?: { name: string; url: string };
  open?: Ipo[];
  upcoming?: Ipo[];
  closed?: Ipo[];
}

export interface InvestmentsOverview {
  valueMinor: number;
  investedMinor: number;
  gainMinor: number;
  gainPercent: number | null;
  partial: boolean;
  parts: { kind: "FUNDS" | "DEPOSITS" | "GOLD" | "SILVER"; label: string; valueMinor: number; investedMinor: number | null; count: number }[];
}

/** "+12.4%" or "−3.1%", or a dash. */
export function signedPercent(value: number | null | undefined, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const fixed = Math.abs(value).toFixed(digits);
  return value > 0 ? `+${fixed}%` : value < 0 ? `−${fixed}%` : `${fixed}%`;
}

/** The scheme's name without the plan and option every one of them carries. */
export function shortSchemeName(name: string): string {
  return name
    .replace(/\s*[-–]\s*(direct|regular)\s*(plan)?\s*[-–]?\s*(growth|idcw|dividend)?(\s*option)?\s*$/i, "")
    .replace(/\s*\((direct|regular)[^)]*\)\s*$/i, "")
    .trim();
}
