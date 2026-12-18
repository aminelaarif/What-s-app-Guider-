# M2: Dashboard shell (login, layout, languages, RTL)

**Status:** done (approved 2026-12-18). The test steps below were run in headless Chrome against the Docker stack. 39 backend tests pass.

> **Review needed:** the Arabic and especially the Tunisian (Derja) texts in `frontend/src/i18n/locales/ar.json` and `ar-TN.json` are drafts. Any phrase missing from `ar-TN.json` falls back to Modern Standard Arabic. Validation messages that come from the server are still in English for now.

## Goal

A business user opens the app, signs up or logs in, and lands in a professional dashboard. The dashboard has a sidebar with all 13 sections, a business switcher, a language menu and a user menu. Switching to Arabic or Tunisian Arabic mirrors the whole layout to right-to-left. The pages themselves are clean placeholders ("coming in M6") that later milestones fill in. The **Settings** page is the exception: it works now, because the M1 API already supports editing the business profile.

## What you'll learn

- **Routing:** public pages (login, sign-up) versus protected pages that send you to the login page if you aren't logged in.
- **Server state with TanStack Query:** fetching, caching and refreshing data from the API without writing loading/error logic by hand on every page.
- **Using the M1 security from the browser:** the cookie is sent automatically, the CSRF token is attached to every change request, and a 401 anywhere sends the user back to login.
- **i18n and RTL:** translation files per language, and Tailwind's logical utilities (`ms-4` / `pe-2` instead of `ml-4` / `pr-2`), so one layout works in both directions without duplicate CSS.
- **Reusable components:** a small UI kit (button, input, select, card, badge, page header, empty state) that every later page uses, so the product stays visually consistent.

## Screens

| Route | Screen | Works in M2? |
|---|---|---|
| `/login` | Email + password, error messages, link to sign-up | Yes |
| `/register` | Name, email, password (with strength hints), business name, business language and timezone | Yes |
| `/b/:businessId/overview` | Overview | Placeholder cards (filled in M13) |
| `/b/:businessId/connections` | WhatsApp Connections | Placeholder (M3) |
| `/b/:businessId/conversations` | Conversations | Placeholder (M6) |
| `/b/:businessId/customers` | Customers | Placeholder (M6) |
| `/b/:businessId/automated-replies` | Automated Replies hub | Placeholder (M8–M11) |
| `/b/:businessId/welcome-messages` | Welcome Messages | Placeholder (M8) |
| `/b/:businessId/faqs` | FAQs | Placeholder (M10) |
| `/b/:businessId/menus` | Chat Menus | Placeholder (M11) |
| `/b/:businessId/working-hours` | Working Hours | Placeholder (M9) |
| `/b/:businessId/away-messages` | Away Messages | Placeholder (M9) |
| `/b/:businessId/keyword-rules` | Keyword Rules | Placeholder (M10) |
| `/b/:businessId/automation-status` | Automation Status | Placeholder (M13) |
| `/b/:businessId/settings` | Business profile: name, timezone, languages, contact info, location link, automation on/off switch. Your account: change password. | **Yes** (agents see it read-only) |

The business ID is in the URL. Bookmarks and shared links open the right business, and the backend checks access on every request (M1). The frontend never decides who can see what. It only hides buttons the user can't use.

## Design direction

- Light, calm SaaS look: white surfaces on a light slate background, one accent color (WhatsApp-adjacent green, used sparingly for primary actions and "connected" states), clear typography, generous spacing.
- No gradients, glows or decorative animation. Only short transitions on hover and when menus open.
- Sidebar grouped into **Inbox** (Overview, Conversations, Customers), **Automation** (Automated Replies, Welcome, FAQs, Menus, Keywords, Working Hours, Away), and **System** (Connections, Automation Status, Settings). On mobile the sidebar becomes a slide-in drawer.
- The top bar has the business switcher (with "Create business"), the language menu (English, Français, العربية, تونسي) and the user menu (name, log out).
- The font stack covers Arabic properly (Noto Sans Arabic as fallback), and numbers and phone numbers stay left-to-right inside RTL text.

## Files to be created or changed

### Frontend (`frontend/`)
| File | Purpose |
|---|---|
| `package.json` | Adds `react-router`, `@tanstack/react-query`, `i18next`, `react-i18next` |
| `src/main.jsx` | Changed: wraps the app in QueryClient, Router and i18n providers |
| `src/App.jsx` | Changed: becomes the route table (the M0 status page moves to `/status`) |
| `src/lib/apiClient.js` | `fetch` wrapper: JSON, sends the cookie, attaches `X-CSRF-Token`, turns API errors into readable messages, handles 401 globally |
| `src/features/auth/` | `useMe()`, `useLogin()`, `useRegister()`, `useLogout()`, `useChangePassword()`; `AuthProvider` (keeps the CSRF token); `RequireAuth` route guard |
| `src/features/businesses/` | `useBusinesses()`, `useBusiness(id)`, `useUpdateBusiness()`, `useCreateBusiness()`; `useCurrentBusiness()` (from the URL) |
| `src/layouts/DashboardLayout.jsx` | Sidebar + top bar + content area, responsive drawer |
| `src/layouts/AuthLayout.jsx` | Centered card layout for login and sign-up |
| `src/components/layout/` | `Sidebar.jsx`, `Topbar.jsx`, `BusinessSwitcher.jsx`, `LanguageMenu.jsx`, `UserMenu.jsx`, `navigation.js` (one list that drives the sidebar and routes) |
| `src/components/ui/` | `Button`, `Input`, `Select`, `Textarea`, `Toggle`, `Card`, `Badge`, `PageHeader`, `EmptyState`, `Spinner`, `FormField` (label + error + hint), `Alert` |
| `src/pages/auth/LoginPage.jsx`, `RegisterPage.jsx` | |
| `src/pages/settings/SettingsPage.jsx` | Business profile form + change password form |
| `src/pages/PlaceholderPage.jsx` | Shared "Coming in milestone X" page, with a short description of the section |
| `src/pages/NotFoundPage.jsx`, `src/pages/StatusPage.jsx` | 404 page; the M0 status page moved here |
| `src/i18n/index.js` | i18next setup; sets `<html lang dir>` when the language changes; remembers the choice; starts from the user's preferred language |
| `src/i18n/locales/{en,fr,ar,ar-TN}.json` | All UI text. English and French written in full. Arabic and Tunisian Arabic drafted by me, **to be reviewed by you** (especially the Derja wording). |
| `src/index.css` | Changed: theme colors, Arabic font fallback, focus styles |

### Backend
| File | Purpose |
|---|---|
| `src/modules/auth/…` | Small addition: `PATCH /api/v1/auth/me` so a user can save their preferred UI language, with a test |

## How you'll test it

1. `docker compose up --build`, then open http://localhost:5173.
2. You're sent to `/login`. Click "Create account", sign up, and you land on Overview for your new business.
3. Click through every sidebar item. Each one shows its page and is highlighted in the sidebar, and the URL changes.
4. Switch the language to العربية. The sidebar moves to the right, the text is Arabic, and the icons and spacing mirror. Reload the page and the language stays.
5. Settings: change the timezone and enabled languages, then save. You see a success message, and the change is still there after reloading.
6. Business switcher: create a second business and switch between them. The URL and the name in the top bar change.
7. Log out, then try to open a dashboard URL directly. You're sent to login, and after logging in you return to that page.
8. Resize the window to phone width. The sidebar becomes a menu button with a drawer.
9. Log in as a user from another business and paste the first business's URL. You see "Business not found", because the backend refuses it.
10. `npm run build` in `frontend/` succeeds with no warnings.

## Not in M2

Real content for the placeholder pages, inviting employees, password reset, dark mode, and the production web server for the frontend (M14).
