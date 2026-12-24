// One list drives both the sidebar and the routes, so they can't drift apart.
// `milestone` = when the page gets real content (see docs/04 roadmap).
// `managers` = only owners and admins see it (M12: agents work in the inbox).
import {
  Activity, Bot, CircleHelp, Clock, Hand, Headset, LayoutDashboard, ListOrdered, MessagesSquare, Moon, Settings, ShieldAlert, ShoppingBag, Smartphone, Sparkles, Tag, UserCog, Users,
} from 'lucide-react';

export const NAV_GROUPS = [
  {
    key: 'inbox',
    items: [
      { key: 'overview', path: 'overview', icon: LayoutDashboard, milestone: 'M13' },
      { key: 'conversations', path: 'conversations', icon: MessagesSquare, milestone: 'M6' },
      { key: 'orders', path: 'orders', icon: ShoppingBag },
      { key: 'customers', path: 'customers', icon: Users, milestone: 'M13' },
    ],
  },
  {
    key: 'automation',
    items: [
      { key: 'aiAssistant', path: 'ai-assistant', icon: Sparkles, milestone: 'AI', managers: true },
      { key: 'automatedReplies', path: 'automated-replies', icon: Bot, milestone: 'M10', managers: true },
      { key: 'welcomeMessages', path: 'welcome-messages', icon: Hand, milestone: 'M8', managers: true },
      { key: 'faqs', path: 'faqs', icon: CircleHelp, milestone: 'M10', managers: true },
      { key: 'menus', path: 'menus', icon: ListOrdered, milestone: 'M11', managers: true },
      { key: 'keywordRules', path: 'keyword-rules', icon: Tag, milestone: 'M10', managers: true },
      { key: 'workingHours', path: 'working-hours', icon: Clock, milestone: 'M9', managers: true },
      { key: 'awayMessages', path: 'away-messages', icon: Moon, milestone: 'M9', managers: true },
      { key: 'handoff', path: 'human-handoff', icon: Headset, milestone: 'M12', managers: true },
      { key: 'spamProtection', path: 'spam-protection', icon: ShieldAlert, managers: true },
    ],
  },
  {
    key: 'system',
    items: [
      { key: 'connections', path: 'connections', icon: Smartphone, milestone: 'M3', managers: true },
      { key: 'automationStatus', path: 'automation-status', icon: Activity, milestone: 'M7', managers: true },
      { key: 'team', path: 'team', icon: UserCog, milestone: 'M12' },
      { key: 'settings', path: 'settings', icon: Settings },
    ],
  },
];

export const NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

// The groups and items a member with this role sees.
export function navFor(role) {
  const manager = role === 'owner' || role === 'admin';
  return NAV_GROUPS
    .map((g) => ({ ...g, items: g.items.filter((i) => manager || !i.managers) }))
    .filter((g) => g.items.length);
}
