# MediVault

A local pharmacy online: patients order and send prescriptions from their phone, the pharmacy
checks, prepares and hands over. You pay at the counter; nothing is delivered.

| Folder | What it is |
|---|---|
| `user-mobile/` | App for patients (Expo, React Native, also runs in a browser) |
| `admin-web/` | Portal for the pharmacy team (React, Vite) |
| `backend/` | API and database (Express 5, PostgreSQL). Also serves the finished portal |

![Staff portal](docs/images/staff-portal.png)
![Patient app](docs/images/patient-app.png)

## Try it in two minutes

No database and no keys needed. Node 20 or newer.

```bash
cd admin-web && npm install && npm run build
cd ../backend && npm install && npm run demo
```

Open http://127.0.0.1:5000 and sign in as `admin@medivault.test`, `pharmacist@medivault.test` or
`assistant@medivault.test`. The password of every demo account is `medivault-demo`. The demo
data is invented and disappears when you stop the server.

The patient app, in a second terminal (`patient@medivault.test`):

```bash
cd user-mobile && npm install && npm run web
```

For Expo Go on a phone in the same network, start the server with `HOST=0.0.0.0` and run `npm start`.

## What it does

**Patients** search medicines, see what is in stock, get told when something is back, send a photo
or PDF of a prescription, order for pickup, show a six-digit code at the counter, order again, enter
allergies, take their data along or delete the account.

**The team** reviews prescriptions and notes which medicines and how many packs the paper covers,
prepares orders, manages batches with expiry dates, prices and interaction rules, imports a CSV,
prints reports, and invites colleagues.

| Role | May |
|---|---|
| Assistant | prepare and hand over orders, register deliveries |
| Pharmacist | also review prescriptions, reject orders, change medicines, stock and rules |
| System Administrator | also manage the team and read the journal |

### Safety rules the server enforces

- A prescription medicine is handed out only with a valid prescription a pharmacist approved, and
  only as many packs as it covers across all orders.
- Every order is checked against allergies, interaction rules, the same substance or group twice, and
  medicines ordered recently. Severe findings stop the order. The others must be confirmed and are
  shown to the pharmacist.
- Expired packs are never sold; the batch that expires first goes out first. Packs are reserved when
  the order is placed, so two people cannot order the last one.
- Prescription pictures are private. Every access by the team is written to the journal.

**The checks support a pharmacist, they do not replace one.** The interaction list is a small sample
and must be completed and confirmed by a professional before real use.

## Run it for real

1. PostgreSQL 14 or newer. Copy `backend/.env.example` to `backend/.env` and fill it in.
2. In `backend/`:
   ```bash
   npm install
   npm run migrate
   npm run create-admin -- you@example.com "Your Name"
   npm start
   ```
3. Invite colleagues on the page *Team*. Nobody can register as staff without an invitation.
4. Put the server behind HTTPS and set `TRUST_PROXY=1`. Back up the database **and** `STORAGE_DIR`.
5. Build the app with `EXPO_PUBLIC_API_URL=https://your-address` (see `user-mobile/.env.example`).

Optional: sign-in with Firebase (`FIREBASE_PROJECT_ID`, only the project id, no secret key), a private
Supabase bucket for the pictures, and Gemini to read a prescription for the pharmacist. The result
of the reading is only a suggestion; the pharmacist enters every line.

### Coming from version 1

- **Make a backup first**, then run `npm run migrate`. It keeps patients, orders and medicines.
- Version 1 let anybody register as a pharmacist. Those accounts are switched off by the upgrade.
  An administrator can switch the real ones on again on the page *Team*.
- The Google service account key is no longer needed. Revoke the old one.
- Set the Supabase bucket `prescriptions` to private.

## Development

```bash
cd backend && npm test                # tests with an embedded database
TEST_DATABASE_URL=postgresql://... npm test   # the same against PostgreSQL (its data is erased!)
cd admin-web && npm run dev           # portal on port 5173
cd user-mobile && npm run check       # types and lint
```

More in [docs/architecture.md](docs/architecture.md).

## Known limits

- Notifications appear inside the app; there are no push messages, emails or SMS.
- With the built-in accounts a forgotten password is reset with a code from the pharmacy.
- On a phone a prescription sent as PDF cannot be opened again inside the app.
- No online payment.
