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

## Screens

| Month | Over budget | Questions | Bills |
|---|---|---|---|
| ![](docs/screens/01-month-light.png) | ![](docs/screens/02-month-over-dark.png) | ![](docs/screens/03-questions-light.png) | ![](docs/screens/04-bills-light.png) |

| Spending | A category | A payment | Search |
|---|---|---|---|
| ![](docs/screens/05-spending-light.png) | ![](docs/screens/06-category-light.png) | ![](docs/screens/07-payment-light.png) | ![](docs/screens/10-search-light.png) |

| Kept | A running month | A finished month | Month, dark |
|---|---|---|---|
| ![](docs/screens/08-kept-light.png) | ![](docs/screens/09-statement-running-light.png) | ![](docs/screens/09-statement-dark.png) | ![](docs/screens/01-month-dark.png) |

More of them, in dark, are in `docs/screens/`.
