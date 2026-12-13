# Frontend Navigation & Route Guards

This page covers the frontend's routes, the guards that protect them, and the shared nav bar. It was migrated from `.kiro/steering/navigation.md` and updated to match `frontend/src/router.jsx`.

## Routes

| Path | Page | Wrapper | Guard |
|------|------|---------|-------|
| `/` | Landing | standalone | none |
| `/auth` | Auth (sign in / sign up) | standalone | none |
| `/verify-email` | VerifyEmail | standalone | none |
| `/onboarding` | Onboarding | standalone | none. The page reads the session itself |
| `/market` | Market (map + price modal) | Layout | none (public) |
| `/dashboard` | Dashboard | Layout | `ProtectedRoute` |
| `/inventories` | Inventories | Layout | `ProtectedRoute` |
| `/transactions` | Transactions | Layout | `ProtectedRoute` |
| `/factories` | Factories | Layout | `ProtectedRoute` |
| `/admin` | Admin (tabbed panel) | Layout | `AdminRoute` |

**Standalone** pages render with no nav bar. **Layout** pages are children of `components/Layout.jsx`, which renders `NavBar` above an `<Outlet />`.

## Guards

### `ProtectedRoute` (`components/ProtectedRoute.jsx`)
1. Shows a spinner while auth is loading.
2. If there's no session, redirects to `/auth`.
3. Checks onboarding status through `useOnboardingStatus`, which calls the backend at `GET /api/onboarding/status`, and shows a spinner while that loads.
4. If the player exists and `onboardingComplete === false`, redirects to `/onboarding`.
5. Otherwise renders the page.

### `AdminRoute` (`components/AdminRoute.jsx`)
Queries the `admin_users` table in Supabase directly and only allows the `admin` and `super_admin` roles. The backend checks admin status again on every `/api/admin/*` request (`middleware/admin.js`), so this guard only affects the UI.

## NavBar (`components/NavBar.jsx`)

```
┌──────────────────────────────────────────────────────────────────────┐
│ [Dock Market] Market        Dashboard Inventories Transactions       │
│                             Factories [Admin] Sign Out   / Sign In   │
└──────────────────────────────────────────────────────────────────────┘
```

- **Left (always shown)**: the brand link to `/` and a Market link.
- **Right, signed in**: Dashboard, Inventories, Transactions and Factories. Admin appears only for admin roles; NavBar runs its own `admin_users` query, the same check `AdminRoute` does. A Sign Out button closes the group.
- **Right, signed out**: Sign In.
- **Active link**: compared against `useLocation()` and styled with `text-blue-700 underline underline-offset-4`.

## Adding a new page

1. Create the component in `src/pages/`.
2. Add it to `router.jsx`. Put it inside the `Layout` children if it needs the nav bar, and wrap it in `ProtectedRoute` or `AdminRoute` if it needs a guard.
3. If it belongs in the nav bar, add a `<Link>`: on the left for public pages, or on the right inside the `session` conditional for authenticated pages.
4. Don't render a `<header>` or navigation inside the page itself; Layout already provides them.
