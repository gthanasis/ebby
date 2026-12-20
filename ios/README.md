# ebby for iPhone

How much is left to spend until payday, whether the bills are paid, and what each month kept. The phone shows and
asks; the server works it out (`server/src/modules/phone/`).

- [docs/plan.md](docs/plan.md): who it's for, the five jobs, the screens, the rules, the API, open questions
- [docs/today.md](docs/today.md): the server and web app module by module, and what the phone does with each

## Run it

The app talks to a local ebby server with the demo person. Never point a debug build at a real install.

```bash
cd server && npx tsx src/main.ts demo-seed     # with DEMO=1, PORT=8010, PUBLIC_URL=http://localhost:8010 in ../.env
cd server && npm run dev                       # the server on :8010
```

Open `ios/app/Ebby.xcodeproj` and run the Ebby scheme on an iOS 18 simulator. Debug builds use
`http://localhost:8010`; Settings (the gear on Month) changes the address. `EbbyTests` decodes the server's own
`phone_*` snapshots, so a field renamed on either side fails there.

## Signing in and TestFlight

On a real install the app asks for the server's address and signs in with Google, through the server's own flow
(`/auth/google?app=ios`, plan §6). A local server without sign-in needs none.

Pushing to `staging` builds the app and uploads it to TestFlight (`.github/workflows/testflight.yml`, like Ember's).
Before the first run, add an app record for `com.thanasis.ebby` in App Store Connect and these repository secrets,
from an App Store Connect API key with the App Manager role:

| Secret | What |
|---|---|
| `ASC_KEY_ID` | the key's id |
| `ASC_ISSUER_ID` | the issuer id on the keys page |
| `ASC_KEY_P8_BASE64` | the `.p8` file, base64-encoded |

## Screens

| Month | Over budget | Questions | Bills |
|---|---|---|---|
| ![](docs/screens/01-month-light.png) | ![](docs/screens/02-month-over-dark.png) | ![](docs/screens/03-questions-light.png) | ![](docs/screens/04-bills-light.png) |

| Spending | A category | A payment | Search |
|---|---|---|---|
| ![](docs/screens/05-spending-light.png) | ![](docs/screens/06-category-light.png) | ![](docs/screens/07-payment-light.png) | ![](docs/screens/10-search-light.png) |

| One-offs, under the month | Subscriptions & memberships | A category's budget | A one-off question, dark |
|---|---|---|---|
| ![](docs/screens/01b-month-one-offs-light.png) | ![](docs/screens/04b-subscriptions-light.png) | ![](docs/screens/06b-budget-light.png) | ![](docs/screens/03-questions-dark.png) |

| Kept | A month's statement | The statement, dark | Month, dark |
|---|---|---|---|
| ![](docs/screens/08-kept-light.png) | ![](docs/screens/09-statement-running-light.png) | ![](docs/screens/09-statement-dark.png) | ![](docs/screens/01-month-dark.png) |

More of them, in dark, are in `docs/screens/`.
