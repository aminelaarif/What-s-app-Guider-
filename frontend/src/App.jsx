// The route table.
//
//   /login, /register        → public (logged-in users are sent to the dashboard)
//   /b/:businessId/<section> → dashboard, logged-in members of that business only
//   /status                  → system health page
import { Navigate, Route, Routes } from 'react-router';
import { RequireAuth, RedirectIfAuthenticated } from './features/auth/RequireAuth.jsx';
import { AuthLayout } from './layouts/AuthLayout.jsx';
import { DashboardLayout } from './layouts/DashboardLayout.jsx';
import { LoginPage } from './pages/auth/LoginPage.jsx';
import { RegisterPage } from './pages/auth/RegisterPage.jsx';
import { SettingsPage } from './pages/settings/SettingsPage.jsx';
import { ConnectionsPage } from './pages/connections/ConnectionsPage.jsx';
import { OverviewPage } from './pages/overview/OverviewPage.jsx';
import { ConversationsPage } from './pages/conversations/ConversationsPage.jsx';
import { AutomationStatusPage } from './pages/automation/AutomationStatusPage.jsx';
import { WelcomeMessagesPage } from './pages/welcome/WelcomeMessagesPage.jsx';
import { WorkingHoursPage } from './pages/availability/WorkingHoursPage.jsx';
import { AwayMessagesPage } from './pages/availability/AwayMessagesPage.jsx';
import { AutomatedRepliesPage } from './pages/replies/AutomatedRepliesPage.jsx';
import { FaqsPage } from './pages/replies/FaqsPage.jsx';
import { KeywordRulesPage } from './pages/replies/KeywordRulesPage.jsx';
import { HandoffPage } from './pages/handoff/HandoffPage.jsx';
import { SpamProtectionPage } from './pages/flood/SpamProtectionPage.jsx';
import { OrdersPage } from './pages/orders/OrdersPage.jsx';
import { AiAssistantPage } from './pages/ai/AiAssistantPage.jsx';
import { TeamPage } from './pages/team/TeamPage.jsx';
import { PlaceholderPage } from './pages/PlaceholderPage.jsx';
import { NotFoundPage } from './pages/NotFoundPage.jsx';
import { StatusPage } from './pages/StatusPage.jsx';
import { RootRedirect } from './pages/RootRedirect.jsx';
import { NAV_ITEMS } from './components/layout/navigation.js';

// Sections that have a real page; the others show a placeholder for now.
const REAL_PAGES = new Set(['overview', 'conversations', 'orders', 'settings', 'connections', 'automationStatus', 'welcomeMessages', 'workingHours', 'awayMessages', 'automatedReplies', 'faqs', 'keywordRules', 'handoff', 'spamProtection', 'aiAssistant', 'team']);

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<RootRedirect />} />
      <Route path="/status" element={<StatusPage />} />

      <Route element={<RedirectIfAuthenticated />}>
        <Route element={<AuthLayout />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
        </Route>
      </Route>

      <Route element={<RequireAuth />}>
        <Route path="/b/:businessId" element={<DashboardLayout />}>
          <Route index element={<Navigate to="overview" replace />} />
          <Route path="overview" element={<OverviewPage />} />
          <Route path="conversations" element={<ConversationsPage />} />
          <Route path="conversations/:conversationId" element={<ConversationsPage />} />
          <Route path="orders" element={<OrdersPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="connections" element={<ConnectionsPage />} />
          <Route path="automation-status" element={<AutomationStatusPage />} />
          <Route path="welcome-messages" element={<WelcomeMessagesPage />} />
          <Route path="working-hours" element={<WorkingHoursPage />} />
          <Route path="away-messages" element={<AwayMessagesPage />} />
          <Route path="automated-replies" element={<AutomatedRepliesPage />} />
          <Route path="faqs" element={<FaqsPage />} />
          <Route path="keyword-rules" element={<KeywordRulesPage />} />
          <Route path="human-handoff" element={<HandoffPage />} />
          <Route path="spam-protection" element={<SpamProtectionPage />} />
          <Route path="ai-assistant" element={<AiAssistantPage />} />
          <Route path="team" element={<TeamPage />} />
          {NAV_ITEMS.filter((item) => !REAL_PAGES.has(item.key)).map((item) => (
            <Route key={item.key} path={item.path} element={<PlaceholderPage item={item} />} />
          ))}
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
