// One list drives both the sidebar and the routes, so they can't drift apart.
// `milestone` = when the page gets real content (see docs/04 roadmap).
import {
  Activity, Bot, CircleHelp, Clock, Hand, LayoutDashboard, ListOrdered, MessagesSquare, Moon, Settings, Smartphone, Tag, Users,
} from 'lucide-react';

export const NAV_GROUPS = [
  {
    key: 'inbox',
    items: [
      { key: 'overview', path: 'overview', icon: LayoutDashboard, milestone: 'M13' },
      { key: 'conversations', path: 'conversations', icon: MessagesSquare, milestone: 'M6' },
      { key: 'customers', path: 'customers', icon: Users, milestone: 'M12' },
    ],
  },
  {
    key: 'automation',
    items: [
      { key: 'automatedReplies', path: 'automated-replies', icon: Bot, milestone: 'M10' },
      { key: 'welcomeMessages', path: 'welcome-messages', icon: Hand, milestone: 'M8' },
      { key: 'faqs', path: 'faqs', icon: CircleHelp, milestone: 'M10' },
      { key: 'menus', path: 'menus', icon: ListOrdered, milestone: 'M11' },
      { key: 'keywordRules', path: 'keyword-rules', icon: Tag, milestone: 'M10' },
      { key: 'workingHours', path: 'working-hours', icon: Clock, milestone: 'M9' },
      { key: 'awayMessages', path: 'away-messages', icon: Moon, milestone: 'M9' },
    ],
  },
  {
    key: 'system',
    items: [
      { key: 'connections', path: 'connections', icon: Smartphone, milestone: 'M3' },
      { key: 'automationStatus', path: 'automation-status', icon: Activity, milestone: 'M7' },
      { key: 'settings', path: 'settings', icon: Settings },
    ],
  },
];

export const NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);
