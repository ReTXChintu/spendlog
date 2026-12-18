import { Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "./components/Layout";
import { RequireAuth } from "./components/RequireAuth";
import { AskPage } from "./pages/AskPage";
import { AuthCallbackPage } from "./pages/AuthCallbackPage";
import { HomePage } from "./pages/HomePage";
import { PeoplePage } from "./pages/PeoplePage";
import { PerksPage } from "./pages/PerksPage";
import { LoginPage } from "./pages/LoginPage";
import { AboutPage, AccountsPage, BudgetPage, ProfilePage, SettingsPage } from "./pages/SettingsPage";
import { LoansPage } from "./pages/LoansPage";
import { GroupsPage, LegacyTripsRedirect } from "./pages/GroupsPage";
import { TransactionsPage } from "./pages/TransactionsPage";
import { FundPage } from "./pages/investments/FundPage";
import { InvestmentsPage } from "./pages/investments/InvestmentsPage";
import { MetalPage } from "./pages/investments/MetalPage";
import { SavingsGoalsPage } from "./pages/SavingsGoalsPage";
import { SubscriptionsPage } from "./pages/SubscriptionsPage";
import { MerchantsPage } from "./pages/MerchantsPage";
import { FlaggedPage } from "./pages/FlaggedPage";
import { PassbookPage } from "./pages/PassbookPage";
import { FamilyPage } from "./pages/FamilyPage";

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
        {/* Home is what you land on: the dashboard, with analytics as its
            second tab. The ledger keeps its own path rather than sharing
            the root. */}
        <Route path="/" element={<HomePage />} />
        <Route path="/transactions" element={<TransactionsPage />} />
        <Route path="/perks" element={<PerksPage />} />
        <Route path="/groups" element={<GroupsPage />} />
        {/* Trippin links to /trips?trip=<id>; old links land on the same group. */}
        <Route path="/trips" element={<LegacyTripsRedirect />} />
        {/* Old links and bookmarks still land on the analytics. */}
        <Route path="/analytics" element={<Navigate to="/?tab=analytics" replace />} />
        <Route path="/settings" element={<SettingsPage />} />
        {/* The menu's places, as on the phone: each its own page. */}
        <Route path="/accounts" element={<AccountsPage />} />
        <Route path="/budget" element={<BudgetPage />} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/loans" element={<LoansPage />} />
        <Route path="/ask" element={<AskPage />} />
        <Route path="/people" element={<PeoplePage />} />
        <Route path="/family" element={<FamilyPage />} />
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
