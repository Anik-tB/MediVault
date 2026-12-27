# Architecture

```
user-mobile (Expo) ──┐
                     ├── HTTPS /api/v1 ──► backend (Express) ──► PostgreSQL
admin-web (React) ───┘                         └──► STORAGE_DIR or private Supabase bucket
```

## Backend

| File | Job |
|---|---|
| `src/server.js`, `src/app.js` | start, headers, CORS, limits, errors, serves the built portal |
| `src/routes/patient.js` | everything under `/api/v1` for patients |
| `src/routes/staff.js` | everything under `/api/v1/admin` for the team |
| `src/auth.js` | passwords (scrypt), sessions, one-time codes, Firebase tokens, roles |
| `src/safety.js` | substances, groups, allergies, interactions |
| `src/stock.js` | batches: reserve, return, first expiring first |
| `src/orders.js` | price, prescription cover, life of an order |
| `src/storage.js` | prescription files, checked by content and not by name |
| `src/ai.js` | optional reading of a prescription |
| `src/db.js` | PostgreSQL, or PGlite for tests and the demo |
| `database/schema.sql` | whole schema; can run again at any time and upgrades version 1 |

## Life of an order

```
Waiting ──► Preparing ──► Ready for pickup ──► Picked up
   │             │               │
   ├─ cancelled  ├─ rejected     ├─ rejected
   └─ rejected   └─ cancelled    └─ not picked up (after HOLD_DAYS)
```

Packs leave the shelf when the order is placed and return on the lower paths. Each change of an order
locks its row, so two people cannot do the same step twice.

## Sign-in

- Patients: accounts of this server, or Firebase when `FIREBASE_PROJECT_ID` is set. Tokens are checked
  with Google's public certificates.
- Team: email and password, or Google for an address that is already in the team. Only the hash of a
  session token is stored. A new password ends all other sessions.
