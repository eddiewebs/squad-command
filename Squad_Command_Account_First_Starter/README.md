# Squad Command — Account-First & Multi-University Starter

This package establishes the account-first entry flow and the Supabase security foundation.

## Registration model

1. A visitor sees Sign In / Register before any team dashboard.
2. **Create a new university:** the user verifies their email, signs in, then completes the founding-university bootstrap. A single SQL transaction creates the university, its first team, and that account's active `head_coach` membership.
3. **Join an existing university:** the user enters a team join code. The database always creates a `player` membership with `pending` status. The Head Coach approves the request and chooses the final role using the protected `approve_team_member` RPC.
4. The frontend reads the authenticated account's active membership and renders the role-specific portal.
5. Users with no approved membership see a pending-approval screen.

There is no public role picker. The browser never decides who is Head Coach.

## Setup

### A. Create a Supabase project
Create a new project at https://supabase.com. Keep the database password safe.

### B. Apply the schema
Open Supabase Dashboard → SQL Editor → New query. Paste and run `supabase/schema.sql`.

This is a starter schema; run it in a fresh project and review it with a Supabase/Postgres engineer before production use.

### C. Configure authentication
In Supabase → Authentication → URL Configuration:
- Set the Site URL to your local test URL, e.g. `http://localhost:8000`.
- Add the same URL to Redirect URLs.
- Configure email confirmation. The recommended production flow requires verified email before university bootstrap or team joining.

### D. Configure the frontend
Edit `frontend/config.js`:
- `SUPABASE_URL`: Project URL.
- `SUPABASE_PUBLISHABLE_KEY`: publishable/anon key only.
Never use the `service_role` key in browser JavaScript.

### E. Run locally
From the `frontend` directory:
```bash
python -m http.server 8000
```
Open `http://127.0.0.1:8000`. If port 8000 is busy, use 5500:
```bash
python -m http.server 5500
```

## Important production hardening still required

- The current frontend is an account-first authentication and role-dashboard foundation, not the complete Squad Command feature CRUD integration.
- The SQL includes the core multi-university, membership, role, permission, training, attendance, assessment, assignment, match, announcement, injury and audit structures. Extend policies for every new table before exposing it to the client.
- Implement the coach UI to call `approve_team_member(membership_id, role)` for pending members.
- Implement an authenticated team join-code display/rotation feature for Head Coaches. Treat join codes as secrets; do not display them publicly.
- Add rate limiting / abuse controls to self-service university creation and join requests (for example, Edge Functions + CAPTCHA / email verification / platform anti-abuse controls).
- The founding coach is unique for the team through a partial unique index. Add a secure ownership-transfer procedure before allowing Head Coach departure; do not let a client directly update role fields.
- For true immutability of audit logs, production should add database triggers that reject UPDATE/DELETE and use a server-side audit trigger for sensitive table changes. The current RLS policies prevent normal authenticated clients from editing/deleting audit rows, but privileged database operators can still alter them.
- Tighten profile updates with a dedicated RPC or column-level grants so players can update only nickname, phone and avatar path. The broad starter `UPDATE` grant on profiles must be replaced before production.
- Add Storage buckets and object policies for profile photos; do not use public buckets for private medical/injury documents.
- Review the assistant permission/scope tables and implement granular checks in each corresponding RLS policy before enabling assistant delegation.
- Add automated tests for cross-university access, role escalation, suspended users, pending users, and direct REST calls.
- The demo dashboard currently shows role-specific feature tiles; connect each module to its real database queries and action handlers in the next integration phase.

## Security model

- Supabase Auth authenticates users.
- `team_memberships` is the source of truth for university/team roles.
- RLS controls data access even if someone edits browser JavaScript or manually calls the REST API.
- A player can request membership but cannot choose a staff role.
- Only the active Head Coach can approve a team membership and assign a non-head-coach role.
- The bootstrap RPC assigns the founding Head Coach role transactionally.
- University/team IDs are checked through membership policies.
- The service-role secret never belongs in frontend code.

## Files
- `frontend/`: account-first website, auth forms, role-specific portal landing page.
- `supabase/schema.sql`: schema, bootstrap/join/approval RPCs, RLS foundation.
