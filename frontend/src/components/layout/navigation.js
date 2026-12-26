// The sidebar. The routes are in App.jsx.
// `managers` = only owners and admins see it (M12: agents work in the inbox).
import {
  Activity, Bot, CircleHelp, Clock, Hand, Headset, LayoutDashboard, ListOrdered, MessagesSquare, Moon, Settings, ShieldAlert, ShoppingBag, Smartphone, Sparkles, Tag, UserCog, Users,
} from 'lucide-react';

export const NAV_GROUPS = [
  {
    key: 'inbox',
    items: [
      { key: 'overview', path: 'overview', icon: LayoutDashboard },
      { key: 'conversations', path: 'conversations', icon: MessagesSquare },
      { key: 'orders', path: 'orders', icon: ShoppingBag },
      { key: 'customers', path: 'customers', icon: Users },
    ],
  },
  {
    key: 'automation',
    items: [
      { key: 'aiAssistant', path: 'ai-assistant', icon: Sparkles, managers: true },
      { key: 'automatedReplies', path: 'automated-replies', icon: Bot, managers: true },
      { key: 'welcomeMessages', path: 'welcome-messages', icon: Hand, managers: true },
      { key: 'faqs', path: 'faqs', icon: CircleHelp, managers: true },
      { key: 'menus', path: 'menus', icon: ListOrdered, managers: true },
      { key: 'keywordRules', path: 'keyword-rules', icon: Tag, managers: true },
      { key: 'workingHours', path: 'working-hours', icon: Clock, managers: true },
      { key: 'awayMessages', path: 'away-messages', icon: Moon, managers: true },
      { key: 'handoff', path: 'human-handoff', icon: Headset, managers: true },
      { key: 'spamProtection', path: 'spam-protection', icon: ShieldAlert, managers: true },
    ],
  },
  {
    key: 'system',
    items: [
      { key: 'connections', path: 'connections', icon: Smartphone, managers: true },
      { key: 'automationStatus', path: 'automation-status', icon: Activity, managers: true },
      { key: 'team', path: 'team', icon: UserCog },
      { key: 'settings', path: 'settings', icon: Settings },
    ],
  },
];

// The groups and items a member with this role sees.
export function navFor(role) {
  const manager = role === 'owner' || role === 'admin';
  return NAV_GROUPS
    .map((g) => ({ ...g, items: g.items.filter((i) => manager || !i.managers) }))
    .filter((g) => g.items.length);
}
