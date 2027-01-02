// Patches Express 4 to forward rejected promises from async route handlers
// to the error middleware below. Without it an async throw becomes an
// unhandled rejection, which leaves the request hanging and (on modern
// Node) terminates the process. Must be imported before the routes.
import "express-async-errors";
import cors from "cors";
import express, { NextFunction, Request, Response } from "express";
import { accountsRouter } from "./modules/accounts/accounts.routes";
import { aiRouter } from "./modules/ai/ai.routes";
import { KidEmailError, authRouter } from "./modules/auth/auth.routes";
import { categoriesRouter } from "./modules/categories/categories.routes";
import { contactsRouter } from "./modules/contacts/contacts.routes";
import { familyRouter } from "./modules/family/family.routes";
import { familyMembersRouter } from "./modules/familyMembers/familyMembers.routes";
import { fundsRouter } from "./modules/funds/funds.routes";
import { goalsRouter } from "./modules/funds/goals.routes";
import { depositsRouter } from "./modules/deposits/deposits.routes";
import { savingsGoalsRouter } from "./modules/goals/savingsGoals.routes";
import { savingsGamesRouter } from "./modules/games/savingsGames.routes";
import { rewardsRouter } from "./modules/rewards/rewards.routes";
import { metalsRouter } from "./modules/metals/metals.routes";
import { metalHoldingsRouter } from "./modules/metals/metals.holdings.routes";
import { investmentsRouter } from "./modules/metals/investments.overview";
import { ipoRouter } from "./modules/ipos/ipos.routes";
import { trippinRouter } from "./modules/integrations/trippin.routes";
import { kidRouter } from "./modules/family/kid.routes";
import { analyticsRouter } from "./modules/analytics/analytics.routes";
import { budgetRouter } from "./modules/budget/budget.routes";
import { cardsRouter } from "./modules/cards/cards.routes";
import { dashboardRouter } from "./modules/dashboard/dashboard.routes";
import { perksRouter } from "./modules/perks/perks.routes";
import { dealsRouter } from "./modules/deals/deals.routes";
import { emiRouter } from "./modules/emi/emi.routes";
import { loansRouter } from "./modules/loans/loans.routes";
import { presetsRouter } from "./modules/presets/presets.routes";
import { emailRouter } from "./modules/ingestion/email.routes";
import { GmailNeedsReconnectError } from "./modules/ingestion/gmail.service";
import { smsRouter } from "./modules/ingestion/sms.routes";
import { statementsRouter } from "./modules/statements/statements.routes";
import { ledgerRouter } from "./modules/ledger/ledger.routes";
import { vaultRouter } from "./modules/vault/vault.routes";
import { transactionsRouter } from "./modules/transactions/transactions.routes";
import { receiptsRouter } from "./modules/receipts/receipts.routes";
import { groupsRouter, tripsRouter } from "./modules/groups/groups.routes";
import { subscriptionsRouter } from "./modules/subscriptions/subscriptions.routes";
import { blocklistRouter } from "./modules/blocklist/blocklist.routes";
import { APP_VERSION, offeredVersion } from "./version";

export const app = express();

// Behind the frontend's /api proxy, req.ip and req.protocol would otherwise
// report the loopback hop. Only headers arriving from loopback are trusted,
// so a direct client can't spoof them.
app.set("trust proxy", "loopback");

app.use(cors());

// Trippin's server-to-server calls. Ahead of the JSON parser on purpose:
// they are signed over the exact bytes sent, which the router reads raw,
// and they are authorised by that signature rather than requireAuth.
app.use("/integrations/trippin", trippinRouter);

app.use(express.json());

app.get("/health", (_req, res) => res.json({ ok: true, version: APP_VERSION }));

// The version phones can update to. Public on purpose: the Android app checks
// it on startup to see whether the APK it's running is behind, which has to
// work before anyone signs in.
app.get("/version", (_req, res) => res.json({ version: offeredVersion() }));

app.use("/auth", authRouter);
app.use("/accounts", accountsRouter);
app.use("/categories", categoriesRouter);
// Bills and invoices kept against a payment, under "Paid for".
app.use("/transactions/:transactionId/receipts", receiptsRouter);
app.use("/transactions", transactionsRouter);
app.use("/ingestion/sms", smsRouter);
app.use("/ingestion/email", emailRouter);
app.use("/analytics", analyticsRouter);
app.use("/emi", emiRouter);
app.use("/loans", loansRouter);
app.use("/groups", groupsRouter);
// The same routes under their old name, for apps from before groups. One
// release; see buildGroupsRouter for the little that differs.
app.use("/trips", tripsRouter);
app.use("/merchant-presets", presetsRouter);
app.use("/cards", cardsRouter);
app.use("/budget", budgetRouter);
app.use("/subscriptions", subscriptionsRouter);
app.use("/statements", statementsRouter);
app.use("/vault", vaultRouter);
app.use("/ledger", ledgerRouter);
app.use("/perks", perksRouter);
app.use("/deals", dealsRouter);
app.use("/ipos", ipoRouter);
app.use("/funds", fundsRouter);
app.use("/goals", goalsRouter);
app.use("/deposits", depositsRouter);
app.use("/savings-goals", savingsGoalsRouter);
app.use("/savings-games", savingsGamesRouter);
app.use("/rewards", rewardsRouter);
// Before /metals, whose router would otherwise take /metals/holdings.
app.use("/metals/holdings", metalHoldingsRouter);
app.use("/metals", metalsRouter);
app.use("/investments", investmentsRouter);
app.use("/dashboard", dashboardRouter);
app.use("/ai", aiRouter);
app.use("/contacts", contactsRouter);
app.use("/family", familyRouter);
app.use("/family-members", familyMembersRouter);
app.use("/kid", kidRouter);
// Accounts, statements and messages the user never wants in the app.
app.use("/blocked", blocklistRouter);

app.use((_req, res) => res.status(404).json({ error: "Not found" }));

// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  // Google dropped the saved Gmail sign-in. Not the server's fault and not
  // fixable by retrying - the user has to reconnect, so say exactly that.
  if (err instanceof GmailNeedsReconnectError) {
    return res.status(409).json({ error: err.message, needsReconnect: true });
  }
  if (err instanceof KidEmailError) {
    return res.status(403).json({ error: err.message });
  }

  console.error("Unhandled error:", err);

  // Mongoose validation failures are the caller's fault, not the server's.
  if (err.name === "ValidationError" || err.name === "CastError") {
    return res.status(400).json({ error: err.message });
  }
  if (err.name === "DocumentNotFoundError") {
    return res.status(404).json({ error: "Not found" });
  }

  res.status(500).json({ error: "Internal server error" });
});
