# ebby today: module map

Survey of `main` (b55e0a8), 2026-12-20. About 6.2k lines of server features and 2k of shared code (TypeScript), plus
4.7k lines of the web app (React PWA).

Verdicts, for the iPhone app:
- **Keep**: the phone uses it as it is, through an `/api/phone/*` read or an existing route.
- **Rewrite**: the job stays; the phone gets a new read shaped for its screen.
- **Hide**: it stays on the server and the person never manages it. At most it asks one question.
- **Cut**: not on the phone. It stays on the web and the server keeps running it.

Nothing is deleted from the server or the web. "Cut" is only about the phone.

## Server (`server/src/`)

| Module | Main files | ~Lines | What it does | Phone |
|---|---|---|---|---|
| `account/` auth, people | auth.ts, authenticate.ts, repo.ts | 470 | Google sign-in with server sessions; local runs act as the admin; inviting people | **Keep**, plus bearer tokens for the phone (plan §6, next PR) |
| `account/` settings | settings.ts | | Payday, alerts, owner names, the month's start | **Keep**: payday and owner names in Settings |
| `banks/` connect, sync | routes.ts, sync.ts, enable_banking.ts | 850 | Connecting a bank (Enable Banking redirect), fetching history, about four unattended fetches a day | **Keep** sync as is; connecting from the phone **later** (needs the redirect in `ASWebAuthenticationSession`) |
| `banks/` keys | credentials.ts | | Each person's Enable Banking and Anthropic keys, encrypted | **Cut** (web only: a one-time setup) |
| `banks/` ingest | ingest.ts | | Bank rows → stored rows; categories; pairing debit-card copies with their current-account rows | **Hide** |
| `transactions/` | service.ts, routes.ts | 280 | The transaction list and search, one payment's sheet, moving a payment, linking it to a fixed cost | **Keep** the payment sheet and category change; search **Rewrite** as `/api/phone/search` |
| `spending/` periods | service.ts | 750 | Day, week, pay month and year; usual months; highlights | **Rewrite**: `/api/phone/spending` (pay month only, categories against usual) |
| `spending/` services | services.ts | | One name per merchant ("Wolt" for every way a bank writes it) | **Hide**: the phone shows payee names, already clean |
| `spending/` subscriptions | subscriptions.ts | | Services charged most months at a steady amount | **Hide**: feeds "looks like a bill" |
| `spending/` cash | cash.ts | | Cash spending logged by hand | **Cut** |
| `spending/` questions | questions.ts | | Payees left in Other | **Rewrite** into Questions |
| `commitments/` | service.ts | 360 | Fixed and chosen costs, kept out of free spending; due and paid per month; suggestions | **Rewrite** as Bills: one word for both kinds, every bill on one screen, never a past date; suggestions become questions |
| `plan/` plan, budgets | service.ts | 785 | Take-home, keep, a budget per category from habits | **Hide** the budgets; **Keep** "keep each month" as the one setting |
| `plan/` today, pace | today.ts, pace.ts | | The month card: spent, budget, per day, projected; pace per category | **Rewrite** as `/api/phone/month`: one number, left to spend |
| `plan/` kept | kept.ts | | Income − spending − fixed per pay month, every-few-months costs at their share | **Keep** the logic; **Rewrite** the read as `/api/phone/kept` and `/statement` |
| `plan/` payday, extra pay | payday.ts, extra_pay.ts | | Finding payday; 14-salary bonuses | **Hide** |
| `plan/` savings accounts | savings.ts | | Which accounts are savings | **Hide** |
| `plan/` year, category | year.ts, category.ts | | A year of spending; one category over a month | **Rewrite**: Kept covers the year; `/api/phone/category` covers a category |
| `goals/` | service.ts | 270 | Goals with a price and a date; where the money comes from | **Cut** for now; later one line on Kept |
| `habits/` | service.ts, wishlist, yearly costs | 700 | Pay yourself first, no-spend days, the 48-hour wishlist, yearly costs | **Cut** (web). Yearly costs return as bills paid every few months |
| `alerts/` | service.ts, push.ts | 230 | Cool-down alerts after each sync, web push | **Keep** the rules; APNs **later** |
| `assistant/` chat | service.ts, app.ts | 1,360 | Claude chat that reads everything and can change anything you can | **Cut** for now |
| `assistant/` sorter | sorter.ts | | Claude's guess for a payee left in Other | **Hide**: its guess is the first button of a question |
| `assistant/` weekly read, explain | ai.ts | | A weekly paragraph; "explain this month" | **Cut** for now |
| `assistant/` allowance | ai_usage.ts | | What Claude costs per person | **Hide** |
| `demo/` | seed.ts | 170 | A made-up person's six months | **Keep**: the app is built against it |
| `shared/` | db, months, categories, spend_sql, clock, vault, ledger | 2,040 | Row-level security, pay calendar, category rules, what counts as spending | **Hide** (it's the server) |
| `scheduler.ts` | | | Each person's round: sync, alerts, weekly read | **Hide** |

## Web (`web/src/`)

| Screen | ~Lines | What it does | Phone |
|---|---|---|---|
| Home (Overview) | 320 | Month card, fixed costs, goal, sync status | **Rewrite** as Month |
| Spending, CategoryView, ServiceView | 700 | Range switch, categories, services, a service's payments | **Rewrite** as Spending → category → payment |
| Transactions, PaymentSheet | 280 | Search and the payment sheet | **Rewrite**: search in Spending; the payment sheet as a native sheet |
| Committed, Subscriptions | 150 | Fixed costs and subscriptions | **Rewrite** as Bills |
| Sorter | 160 | Sorting payments left in Other | **Rewrite** into Questions |
| Goals | 580 | Goals and habits | **Cut** for now |
| Assistant | 120 | Chat | **Cut** for now |
| Settings, Accounts, BankPicker, Account | 1,070 | Plan, settings, banks, keys, people | **Rewrite** small: banks, payday, keep, names, sign out. Keys and people stay on the web |
| Onboarding | 440 | Setup: keys, banks, payday, plan | **Cut**: the first install is set up on the web; the phone signs in to it |
| Login | 50 | Google sign-in | **Rewrite** with `ASWebAuthenticationSession` (next PR) |

## What made it complicated

1. **Spending meant three things.** Free spending (Today), all spending (Overview, Spending, year) and spending with
   fixed costs (kept). The same month showed different totals on different screens.
2. **Fixed costs had two kinds** (fixed, chosen) the person had to pick between, and matched payments only by the
   exact payee name. Rent paid by IRIS under three spellings never matched.
3. **Every setting was a screen.** Budgets per category, the split, limits per month, owner names, savings accounts,
   pay waiting days: each is right for someone, and all of them were in front of everyone.
4. **Questions lived in four places.** The sorter in the Assistant tab, commitment suggestions under Fixed, the
   payday hint on Home, the autofill hint in Settings.
5. **Dates in the past for what's to come.** "Due around 25 Nov" read on 20 Dec.
6. **Five tabs** for one person's month.

What the phone does about each: one meaning of spending (free spending) with every other kind on its own line; one
word, bills; one setting; one Questions list; "late, usually the 6th"; three tabs.
