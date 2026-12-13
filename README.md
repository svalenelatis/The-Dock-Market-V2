# Dock Market

An open-source market simulator game. Trade goods between islands, manage your empire of ships, collect factories and goods, and try to make a fortune.

Dock Market is built with the intent of being self-hosted via free online hosting tools — primarily **Vercel** (frontend), **Railway** (backend), and **Supabase** (database & auth).

## Architecture

```
┌─────────────┐       ┌─────────────────┐       ┌──────────────┐
│   Frontend  │──────▶│     Backend     │──────▶│   Supabase   │
│  React/Vite │       │    Express.js   │       │  PostgreSQL  │
│   Vercel    │       │    Railway      │       │  + Auth      │
└─────────────┘       └─────────────────┘       └──────────────┘
```

### Frontend
- **React 18** with React Router for SPA navigation
- **Vite** for dev server and production builds
- **Tailwind CSS** for styling
- Hosted on **Vercel**

### Backend
- **Express.js** REST API
- Admin-protected routes for game management
- A game clock that runs the market, trades and factories once per game day, with a day length admins can change
- Structured logging with **Pino**
- Hosted on **Railway**

### Database & Auth
- **Supabase** PostgreSQL for all persistent data
- **Supabase Auth** for player and admin authentication
- Row-Level Security policies for data isolation

## Game Systems

- **Dynamic Market** — Prices follow supply and demand in each city, which change with its traits, random events and what players buy and sell
- **Trading** — Buy and sell 18 goods across 14 cities with ships that sail out and back
- **Ships** — Ships have their own speed and cargo capacity. Players start with one, and admins can grant more.
- **Factories** — Production facilities that turn inputs into outputs every game day
- **Random Events** — Temporary city tags that shake up local market conditions

## Project Structure

```
├── frontend/          React SPA (Vite + Tailwind)
├── backend/           Express API server
│   ├── routes/        API route handlers
│   ├── middleware/    Auth, admin, error handling
│   ├── game/          Game rules: market, trades, factories, travel, clock
│   ├── utils/         Validators, audit log, route helpers
│   └── lib/           Supabase client, logger, lifecycle, scheduler
├── supabase/          Migrations and seed data
├── docs/              Game design, architecture, decisions and backlog
└── CLAUDE.md          Developer/agent guide: commands, conventions, gotchas
```

New to the codebase? Start with [docs/game-design.md](docs/game-design.md), then [docs/architecture.md](docs/architecture.md).

## Getting Started

### Prerequisites
- Node.js 20 or later (tested on 22)
- A Supabase project (free tier works)

### Setup

1. **Clone the repo**
   ```bash
   git clone <repo-url>
   cd dock-market
   ```

2. **Backend**
   ```bash
   cd backend
   cp .env.example .env
   # Fill in your Supabase URL and keys in .env
   npm install
   npm start
   ```

3. **Frontend**
   ```bash
   cd frontend
   cp .env.example .env
   # Fill in your Supabase public URL and anon key in .env
   npm install
   npm run dev
   ```

4. **Set up the database**
   ```bash
   npx supabase link
   npx supabase db push --remote
   ```
   Then run `supabase/seed.sql` in the Supabase SQL editor to add the starting cities, items and tags.

5. **Make yourself an admin**

   Sign up in the app and verify your email. Then run this in the SQL editor, with your email:
   ```sql
   INSERT INTO admin_users (id, email, role)
   SELECT id, email, 'super_admin' FROM auth.users WHERE email = 'you@example.com';
   ```
   Reload the app and open **Admin**. You can add other admins there.

### Environment Variables

**Backend** (`.env`):
- `SUPABASE_URL` — Your Supabase project URL
- `SUPABASE_SERVICE_ROLE_KEY` — Service role key (server-side only)
- `SUPABASE_ANON_KEY` - Generated anon key
- `PORT` — Server port (default 3001)
- `FRONTEND_URL` - Frontend URL pointer

**Frontend** (`.env`):
- `VITE_SUPABASE_URL` — Your Supabase project URL
- `VITE_SUPABASE_ANON_KEY` — Supabase anon/public key
- `VITE_API_URL` - Backend URL, Railway if hosted on Railway

## Development

```bash
# Run backend
cd backend && npm start

# Run frontend dev server
cd frontend && npm run dev

# Run tests
cd backend && npm test         # `npm run test:watch` keeps watching
cd frontend && npm test

# Lint
cd backend && npm run lint
cd frontend && npm run lint
```

## Deployment

| Service | Platform | Notes |
|---------|----------|-------|
| Frontend | Vercel | Connect repo, set root to `frontend/` |
| Backend | Railway | Connect repo, set root to `backend/`. Set the draining time to 40 seconds or more, so a running game day can finish during a redeploy. |
| Database | Supabase | Free tier. Apply `supabase/migrations/` with `npx supabase db push --remote`, then `supabase/seed.sql` |

## License

Licensed under the Apache License 2.0. See [LICENSE](LICENSE) for details.
