import { Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { RequireAuth } from "./components/RequireAuth";
import { AskPage } from "./pages/AskPage";
import { AuthCallbackPage } from "./pages/AuthCallbackPage";
import { CirclePage, CircleRedirect } from "./pages/CirclePage";
import { HomePage, InsightsPage } from "./pages/HomePage";
import { PerksPage } from "./pages/PerksPage";
import { PlayPage } from "./pages/PlayPage";
import { RewardsPage } from "./pages/RewardsPage";
import { SorterPage } from "./pages/SorterPage";
import { LoginPage } from "./pages/LoginPage";
import { AboutPage, AccountsPage, BudgetPage, ProfilePage, SettingsPage } from "./pages/SettingsPage";
import { LoansPage } from "./pages/LoansPage";
import { LegacyTripsRedirect } from "./pages/GroupsPage";
import { TransactionsPage } from "./pages/TransactionsPage";
import { FundPage } from "./pages/investments/FundPage";
import { InvestmentsPage } from "./pages/investments/InvestmentsPage";
import { MetalPage } from "./pages/investments/MetalPage";
import { SavingsGoalsPage } from "./pages/SavingsGoalsPage";
import { SubscriptionsPage } from "./pages/SubscriptionsPage";
import { MerchantsPage } from "./pages/MerchantsPage";
import { FlaggedPage } from "./pages/FlaggedPage";
import { PassbookPage } from "./pages/PassbookPage";

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/auth/callback" element={<AuthCallbackPage />} />
      <Route
        element={
          <RequireAuth>
            <Layout />
          </RequireAuth>
        }
      >
        {/* The five places on the bar: Home, Spends, Play, Circle, Deals.
            Spends and Deals keep the paths they had as Transactions and
            Perks, so links and bookmarks from before still land on them. */}
        <Route path="/" element={<HomePage />} />
        <Route path="/transactions" element={<TransactionsPage />} />
        <Route path="/play" element={<PlayPage />} />
        {/* Coins, the streak, badges; and "Name your spends", one payment at a time. */}
        <Route path="/rewards" element={<RewardsPage />} />
        <Route path="/sorter" element={<SorterPage />} />
        <Route path="/circle" element={<CirclePage />} />
        <Route path="/perks" element={<PerksPage />} />
        {/* The same places by the names the bar gives them. */}
        <Route path="/spends" element={<Navigate to="/transactions" replace />} />
        <Route path="/deals" element={<Navigate to="/perks" replace />} />
        <Route path="/wealth" element={<Navigate to="/investments" replace />} />
        {/* Family, Groups and People are Circle's tabs now; their old
            paths land on the right one, with whatever they were asked for. */}
        <Route path="/family" element={<CircleRedirect tab="family" />} />
        <Route path="/groups" element={<CircleRedirect tab="groups" />} />
        <Route path="/people" element={<CircleRedirect tab="people" />} />
        {/* Trippin links to /trips?trip=<id>; old links land on the same group. */}
        <Route path="/trips" element={<LegacyTripsRedirect />} />
        {/* Insights was Home's Analytics tab: /?tab=analytics (handled by
            Home) and /analytics both still land on it. */}
        <Route path="/insights" element={<InsightsPage />} />
        <Route path="/analytics" element={<Navigate to="/insights" replace />} />
        <Route path="/settings" element={<SettingsPage />} />
        {/* The menu's places, as on the phone: each its own page. */}
        <Route path="/accounts" element={<AccountsPage />} />
        <Route path="/budget" element={<BudgetPage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/loans" element={<LoansPage />} />
        <Route path="/ask" element={<AskPage />} />
        <Route path="/investments" element={<InvestmentsPage />} />
        <Route path="/investments/funds/:id" element={<FundPage />} />
        <Route path="/investments/gold/:id" element={<MetalPage />} />
        <Route path="/savings-goals" element={<SavingsGoalsPage />} />
        <Route path="/subscriptions" element={<SubscriptionsPage />} />
        <Route path="/merchants" element={<MerchantsPage />} />
        {/* Card EMIs are part of Loans & EMIs now. */}
        <Route path="/emi" element={<Navigate to="/loans" replace />} />
        <Route path="/flagged" element={<FlaggedPage />} />
        <Route path="/accounts/:id/passbook" element={<PassbookPage />} />
      </Route>
    </Routes>
  );
}
