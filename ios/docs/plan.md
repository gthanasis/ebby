# ebby for iPhone: the plan

The iPhone app shows where your money stands and asks the few things ebby can't work out. The server does the rest.

```
 Banks (Enable Banking, PSD2)
        │  about four fetches a day per connection
        ▼
 ┌──────────────────────────────────────────────┐
 │ Server: store + the thinking                  │  categories, fixed costs, own transfers,
 │ (Hono, Postgres, one person per row)          │  pay months, extra pay, one-offs, questions
 └──────────────────────┬───────────────────────┘
                        │  REST: /api/phone/* , one call per screen
                        ▼
 ┌──────────────────────────────────────────────┐
 │ iPhone: shows and asks                        │  no sums, no rules, no categories of its own
 └──────────────────────────────────────────────┘
```

- **The phone shows.** Each screen is one call, already worked out: the number on top, the rows under it, the words
  for status ("late, usually the 6th"). The phone formats money and dates and nothing else.
- **The phone asks.** When ebby isn't sure (is this rent? is this your electricity bill?), the server writes a
  question with its best guess. The phone shows it and sends back the tap.
- **The server thinks.** Sorting, matching payments to bills, telling own transfers apart, pay months, extra pay,
  one-offs. The person never manages any of it. They confirm a guess, once, when it matters.

## 1. Who it's for

ebby is for people in Greece and the rest of the eurozone who have money in more than one place: a salary account,
a card, Revolut, maybe a savings account. They want it seen together, in plain words, without becoming accountants.
Greek banks set the limits: no time of day on a payment, card purchases often only a merchant type, IRIS transfers
that read "IRIS-Δ.Ε.Η." in one bank and "ΔΕΗ" in another, and about four refreshes a day.

### User groups

| Group | How money comes in | What makes it hard |
|---|---|---|
| Salaried, single | One salary on a fixed day; 14 salaries a year (Christmas, Easter, summer bonuses) | Bonuses hide bad months; rent and bills look like spending |
| Couples and housemates | Two salaries, often one shared account or split by IRIS/Revolut | Money sent to each other looks like spending; who paid what |
| Freelancers (μπλοκάκι) | Uneven invoices, any day; EFKA every month, tax in instalments | No payday; a good month and a bad month look alike until tax is due |
| Students | A transfer from parents, a part-time job, Revolut | Small sums, delivery and coffee; "how long until the next transfer?" |
| Parents | One or two salaries, kids' costs: frontistirio, activities, September school costs | Big yearly costs arrive as surprises; many fixed costs |
| Pensioners | A pension on a fixed day, few cards | Are the bills paid, did anything odd come out? Small type and jargon shut them out |

### Personas

Six people, each a different shape of the same question. None of them is the maintainer, although Eleni comes close.

**Eleni, 34, salaried in Athens.** Marketing at a mid-size company. Salary into Eurobank on the last working day,
14 salaries a year. Rent €750 by IRIS on the 1st. A credit card at Alpha, Revolut for travel and splitting dinners.
Saves into a Eurobank savings account "when there's something left".

| # | Job: "When …, I want to …, so I can …" | Done feels like |
|---|---|---|
| 1 | When I'm about to buy something, I want to know how much I can still spend until payday, so I don't end the month in the red. | One glance, one number, phone back in the pocket. |
| 2 | When the month ends, I want to see whether I kept anything, so I know if I'm getting ahead. | "Kept €340, goal €300." Without the Christmas bonus flattering it. |
| 3 | When a month felt expensive, I want to see where it went, so I know what to cut. | The two categories that ran over, and the payments in them. |
| 4 | When it's the 3rd, I want to know rent, power and phone went out, so I don't get a late fee. | A list with ticks. |
| 5 | When a bonus lands, I want it kept apart, so I decide what it's for instead of it melting into the month. | "Extra pay €1,100" on its own line. |

**Nikos and Anna, 38 and 36, a couple in Thessaloniki.** Each has their own salary account. A joint account at
Piraeus pays rent, the supermarket and the electricity. They settle the rest over IRIS: "you paid dinner, I'll send
you half".

| # | Job | Done feels like |
|---|---|---|
| 1 | When we talk about money, I want to see what the household spent this month, so we argue less. | The joint account's spending, in categories, the same on both phones. |
| 2 | When I send Anna half of dinner, I want it not to count twice, so my month reads true. | Money between us is "moved", not spending. |
| 3 | When the shared bills are due, I want to know they're paid, so neither of us has to check. | Bills: all ticked. |
| 4 | When the month ends, I want my own kept, so I can save on my own too. | My kept, not ours. |

**Dimitris, 41, freelance developer in Chania.** Invoices clients in Greece and Germany; money arrives on any day,
sometimes nothing for six weeks. Pays EFKA every month, income tax in instalments, ΕΝΦΙΑ once a year. National Bank
for business, Revolut for personal, Wise for euros from abroad.

| # | Job | Done feels like |
|---|---|---|
| 1 | When an invoice is late, I want to know how many weeks I can last, so I don't panic or overspend. | "Your usual month is covered for 7 weeks." |
| 2 | When money comes in, I want to know how much of it is really mine after EFKA and tax, so I don't spend the tax. | The tax share set aside, the rest spendable. |
| 3 | When I look back, I want to see a quarter, not a month, so a slow month doesn't scare me. | Kept over three months. |
| 4 | When a bill like EFKA is due, I want to see it coming, so it's never a surprise. | It's on the bills list with a date. |

**Sofia, 21, student in Thessaloniki.** Her parents send €450 on the 1st; a café job pays about €300 into Revolut.
Piraeus account from home, Revolut for everything else.

| # | Job | Done feels like |
|---|---|---|
| 1 | When I'm out, I want to know what I can spend today, so I make it to the 1st. | "€14 a day until the 1st." |
| 2 | When the month runs out early, I want to see what ate it, so I know (it's delivery). | Delivery, biggest, with the count: "23 orders". |
| 3 | When I want something big (a trip), I want to see if I can save for it, so I know when. | Later: a goal. Not in the first version. |

**Giorgos, 45, parent of two in Larissa.** Civil servant; his wife works too, separate accounts. Car loan, mortgage at
Alpha, frontistirio for the elder, swimming for the younger. September (books, fees) and summer holidays hit hard.

| # | Job | Done feels like |
|---|---|---|
| 1 | When the month starts, I want to know all the fixed costs are covered, so the rest is free to spend. | Bills: "11 paid · 2 to come · €180 left". |
| 2 | When a big yearly cost comes (car insurance, ΕΝΦΙΑ, September), I want it spread over the year, so its month isn't a disaster. | "Car insurance €32/month, €384 on 14 March." |
| 3 | When I check the month, I want one number for what's left, so I don't have to add anything up. | Same as Eleni. |
| 4 | When the kids' costs grow, I want to see them over the year, so I can plan next September. | A category over 12 months. |

**Kostas, 68, retired in Patras.** Pension into the National Bank on the same day each month, one debit card. His
daughter set ebby up. He reads with large text.

| # | Job | Done feels like |
|---|---|---|
| 1 | When I wonder if the bills went out, I want to see them paid, so I don't go to the bank. | Ticks, in big type. |
| 2 | When something odd comes out (a double charge, a subscription he didn't take), I want it to stand out, so I can call the bank. | A plain question: "Is this €39.99 to an app something you pay for?" |
| 3 | When the pension arrives, I want to know what's left after the bills, so I know what I have. | One number. |

### What the groups share

Put the jobs side by side and the same five come back, in nearly the same order:

| Job | Eleni | Couple | Dimitris | Sofia | Giorgos | Kostas |
|---|---|---|---|---|---|---|
| **A. How much can I still spend?** | 1 | – | 1 (as runway) | 1 | 3 | 3 |
| **B. Are my bills paid? What's still to come?** | 4 | 3 | 4 | – | 1, 2 | 1 |
| **C. Did I keep anything?** | 2, 5 | 4 | 3 | – | – | – |
| **D. Where did it go?** | 3 | 1 | – | 2 | 4 | – |
| **E. Is anything wrong? Answer what ebby can't tell.** | – | 2 | 2 | – | – | 2 |

## 2. The jobs the app does brilliantly

Five jobs, in this order. Everything else waits.

| Job | The one answer | Screen |
|---|---|---|
| **A. How much can I still spend?** | **€612 left until payday**, €31 a day. Free spending only: bills, rent, own transfers, savings and one-offs are never in it. | Month (the first screen) |
| **B. Are my bills paid?** | **€164 left to pay**: 4 paid, 3 to come, every bill listed with "paid 3 Dec", "around 6 Jan" or "late, usually the 6th". | Bills (one tap from Month) |
| **C. Did I keep anything?** | **Kept €787 in November**: pay − bills − spending = kept, against the goal. Extra pay and one-offs join it once #46's shape is settled (§3). | Kept (a tab), a month's statement behind each bar |
| **D. Where did it go?** | **€2,404 spent this month**, categories biggest first, each against a usual month; a tap shows the payees and payments. | Spending (a tab) |
| **E. Answer what ebby can't tell** | **2 questions**, each with ebby's guess as the first button. Empty most weeks. | Questions (shown on Month only when there are some) |

Connecting a bank is the job before all of these. It's done once, so it's in Settings and on the first screen of
an empty install, not a tab.

### Left for later, on purpose

| Later | Why not now |
|---|---|
| Goals (Lisbon in March), habits, the wishlist, the 48-hour rule | They nudge behaviour. Useful, but they're the web's breadth, and each is a screen. Goals come back as one line on Kept. |
| The assistant chat | It can already change anything you can. The phone first needs to be good without it. |
| Freelancer runway, tax set-aside | Needs "pay" without a payday: a server change to how months are cut (calendar months and average income). Written down below as the next step. |
| Couples and a shared view | ebby fences each person's rows. A shared account is two people's data: a design of its own. |
| Logging cash by hand | Rare, and the server already infers most cash. |
| Budgets per category, editing the plan | The server sets them from habits. The person sets one thing: what to keep a month. |

## 3. What stays on the server, never on the phone

The person never manages these. They only confirm a guess when it changes the bottom line.

| The server works out | How (today, or to build) | When it asks |
|---|---|---|
| **Categories** | Merchant names, merchant codes, the rules in `shared/categories.ts`; Claude for what's left. | A payee left in Other: "What was €42 at ΚΑΤΑΣΤΗΜΑ 4411?" with its guess first. |
| **Own transfers and savings** | Owner names, own accounts, card repayments, Revolut pockets and top-ups. Out of spending. | Never. Settings has "your names as banks print them". |
| **Pay months** | Payday found from the biggest monthly deposit; "last working day" understood. | Once at setup: "Is €2,400 from ACME your pay?" |
| **Extra pay** | Deposits from the employer besides the salary: the 14-salary bonuses. Its own line in Kept, never in "left to spend". | Never. |
| **Bills (fixed costs)** | Payments that come back most months at a steady amount become **suggested bills**. Today: subscriptions and the commitment suggestions. To build: matching look-alike names (ΙRΙS-Δ.Ε.Η. = ΔΕΗ = DEI). | "Is €650 to ΕΝΟΙΚΙΟ ΔΙΑΜΕΡΙΣΜΑΤΟΣ a bill?" **Yes, a bill** / No. And "Is Gym Fitness Athletic your Gym?" when a bill has no payments yet. |
| **Due dates** | The usual day from the last payments; never a date in the past ("late, usually the 6th"). | Never. |
| **One-offs** | A payment ≥ €500 and ≥ 3× the biggest in its category for 6 months. From savings when money came in from your own savings account the same day or the day before. | "€4,299 to a person: a one-off?" **Paid from savings** / From this month's pay / No. |
| **Cash** | A withdrawal is spending in Cash, unless it paid a bill marked as paid in cash. | "Was this €800 withdrawal for Rent?" (later) |

### One-offs: the shape the phone needs

PR gthanasis/ebby#46 adds `transactions.from_savings boolean` (null = not answered). The app's question has three
answers, so it needs three values. **The shape I'd like: `one_off text`, null (not answered), `'savings'`, `'pay'`
or `'no'`.**

- `'savings'`: out of the month's spending and out of kept. Money from savings paid it.
- `'pay'`: out of the month's spending (so "left to spend" and the per-day number don't collapse), but in kept,
  because this month's pay paid it.
- `'no'`: a normal payment. Stop asking.

Changing a merged boolean into this later means rewriting stored rows, which is a breaking change under `AGENTS.md`,
while doing it before #46 merges costs nothing. If #46 merges as a boolean, the phone can still work: it shows only
"Paid from savings" / "No", and "from this month's pay" waits. The decision is the maintainer's (§8).

## 4. The screens

Three tabs and four sheets. Every screen has **one number at the top** and plain rows under it. Anything more is a
tap away.

```
 Month ─┬─ Bills ──── a bill (payments)
        ├─ Questions
        └─ Settings (gear)
 Spending ─┬─ a category ── a payment
           └─ search ────── a payment
 Kept ─── a month's statement
```

### Month (tab 1, the first screen)

| | |
|---|---|
| **The number** | **€254 left to spend** (green), or **€180 over** (red). |
| Under it | "€85 a day for 3 days, until payday on 25 Dec." A thin bar: spent so far against the month's budget, with today's mark. |
| Row: Bills | "€87 left to pay · 4 paid, 3 to come" → Bills |
| Row: Kept | "On track to keep €310 · goal €300" → this month's statement |
| Row: Questions | Only when there are some: "2 things to check" → Questions. The orange dot is the only badge in the app. |
| Row: Biggest this month | The two categories furthest past a usual month: "Delivery €320, usually €257". → the category |
| Footer | "Updated 08:14 from 3 accounts." Pull to refresh asks the server, which syncs only if the banks allow it. |

### Bills (sheet from Month)

| | |
|---|---|
| **The number** | **€87 left to pay** this month. |
| Under it | "4 paid · 3 to come". |
| To come | Each bill: name, amount, "around 6 Jan" or "late, usually the 6th". Soonest first. |
| Paid | Each bill: name, amount, "paid 3 Dec". Amber when it was far from usual: "€330, usually €120". |
| Set aside | Bills paid every few months: "Car insurance · €32 a month · €384 on 14 Mar". |
| Suggested | "Looks like a bill": recurring payments not yet bills, with **Add** (the same answer as in Questions). |

### Questions (sheet from Month)

One card per question, biggest effect first. Each card: what ebby saw (payee, amount, how often), the question in one
line, and two or three buttons, ebby's guess filled. One tap answers and the card goes. Nothing waits on an answer:
until then a payment counts where the rules put it.

### Spending (tab 2)

| | |
|---|---|
| **The number** | **€2,404 spent** this pay month. |
| Under it | "€180 more than a usual month by now." Bills, transfers and one-offs aren't in it, and it says so in one line. |
| Rows | Categories, biggest first: icon, name, amount, a thin bar against the biggest, "usually €257". |
| Search | Pull down for the search field: any payee or amount, across months. Results are payments. |
| Month | ‹ › in the title to step back through pay months. |
| → a category | **€320 on Delivery**; vs usual; payees (Wolt 15 × €21); the payments by day. |
| → a payment | The amount; payee, date, account; its category (change it: "always for Wolt" / just this one); "This is a bill" link. |

### Kept (tab 3)

| | |
|---|---|
| **The number** | **€437 kept** over the last 6 months, or "€73 a month". |
| Under it | "Goal €300 a month." Bars per month: green above zero, red below, the running month hollow. |
| Rows | Each month: "November · kept €204", "December · on track for −€419". |
| → a month | The statement: Pay − Bills − Spending = **Kept**. Later, under it and not in it: extra pay, one-offs from savings, put aside. |

### Settings (gear on Month)

Banks and when each last synced; payday; "keep each month" (the one plan setting); your names as banks print them;
the server address (debug builds); sign out.

## 5. Rules that keep it simple

1. **One call per screen.** Every screen loads from one `/api/phone/*` read. The phone never joins two answers or
   adds anything up.
2. **The phone holds no rules.** No category list of its own (the server sends labels and icons), no due-date logic,
   no "is this spending". If it's a decision, it's on the server.
3. **One number per screen,** chosen by the server, with the sentence under it.
4. **Questions are the only way ebby asks.** One list, one tap each, the guess first, remembered. At most two or three
   a month after the first week. Never a form.
5. **Free spending is the only spending.** Bills, rent, own transfers, savings, investing and one-offs are never in
   "left to spend" or "spent". They're shown where they belong (Bills, Kept), and each total says what it leaves out.
6. **Kept adds up.** Pay − bills − spending − one-offs from pay = kept. Extra pay and one-offs from savings are
   their own lines, so a bonus never hides a bad month and a bike never wrecks a good one.
7. **No dates in the past for what's to come.** "Late, usually the 6th."
8. **Native and plain.** System fonts, Dynamic Type, light and dark, SF Symbols, standard lists and sheets. No
   custom chrome. Words a person says: "bills", not "commitments"; "kept", not "net savings".
9. **The server is the truth.** The phone keeps the last answer of each screen to show at once on open, then
   refreshes. Writes go straight to the server and the screen reloads.

## 6. What the API gives the app

A new feature folder, `server/src/modules/phone/`, with reads shaped for the screens. It composes what the other
features already work out (plan, kept, fixed costs, spending, subscriptions) and adds no SQL of its own beyond one
meta document. The web keeps its own routes.

| Route | Screen | Returns |
|---|---|---|
| `GET /api/phone/month` | Month | `left` (amount, per day, days left, payday, budget, spent, status), `bills` (left to pay, paid and to-come counts), `kept` (so far, heading for, goal), `questions` count, `watch` (categories past usual), `updated_at`, `accounts` |
| `GET /api/phone/bills?month=` | Bills | `left`, `paid_count`, `to_come_count`, `items` with `status` (`paid`, `to_come`, `late`, `set_aside`), dates and `usual`, `suggested` |
| `GET /api/phone/spending?month=` | Spending | `total`, `usual_by_now`, `categories` (id, label, symbol, amount, count, usual), `prev_month`, `next_month`, `not_in_it` |
| `GET /api/phone/category?category=&month=` | a category | `total`, `usual`, `payees`, `payments` |
| `GET /api/phone/kept?months=` | Kept | `total`, `average`, `goal`, `months` (month, label, kept, partial, projected) |
| `GET /api/phone/statement?month=` | a month | `pay`, `bills`, `spending`, `kept`, `goal`, `partial`, `projected` |
| `GET /api/phone/questions` | Questions | `items`: id, kind, title, detail, `choices` (id, label, primary) |
| `POST /api/phone/answer` | Questions | `{ id, choice }` → the questions left |
| `GET /api/phone/search?q=` | search | payments matching a payee or an amount, newest first |
| `GET /api/payment?id=`, `PUT /api/transactions/:id/category` | a payment | as the web uses them |

Categories go out with an SF Symbol name (`cart`, `fork.knife`, `bicycle`…) chosen on the server, so a new category
never renders blank on an old phone. Amounts are numbers in euros; dates are ISO; the phone formats both.

### Sign-in (not in the first version)

Locally the server acts as its admin (here the demo person), which is enough to build against. A real install signs
in with Google. The plan for the phone: open `/auth/google?client=ios` in `ASWebAuthenticationSession`; the callback
redirects to `ebby://signed-in#token=…` instead of setting a cookie; the phone keeps the token in the Keychain and
sends `Authorization: Bearer`. The server checks a bearer token exactly like the session cookie (same table, same
hash) and skips the Origin check for it, since a bearer header can't be sent by another site. That's additive: no
migration, no setting.

## 7. Build order

1. **This pull request.** The plan, the module map, `modules/phone/` reads (month, bills, spending, category, kept,
   statement, questions, search) with schemas and snapshots, the bill questions with one answer stored in meta,
   and the SwiftUI app with the three tabs and the sheets, run against a local demo server.
2. Sign-in from the phone (bearer tokens, the `ebby://` callback). Then TestFlight.
3. One-offs in Questions and in Kept, once the shape of #46 is decided.
4. Look-alike matching for bills (ΙRΙS-Δ.Ε.Η. = ΔΕΗ) and "usually" from real charges; due dates from history.
5. Connecting a bank from the phone: Enable Banking's redirect through `ASWebAuthenticationSession`.
6. Push: the cool-down alerts and "a bill is late" as APNs, beside the web push.
7. Freelancers: months without a payday, runway, a tax share.
8. A widget: "€254 left · €85 a day".

## 8. Open questions for the maintainer

1. **One-offs:** `one_off text` (null, `savings`, `pay`, `no`) instead of `from_savings boolean`, before #46 merges?
   (Recommended; §3.)
2. **"Bills" for every fixed and chosen cost?** The app calls both kinds bills and doesn't tell them apart. The gym
   is a bill to the person even if they chose it. OK to merge the words on the phone, keeping `kind` on the server?
   (The findings' C6 argues the opposite for alerts: must-pay vs chosen. The phone could sort by it later without a
   second word.)
3. **Rent in the demo is spending** (housing), and the demo has only one fixed cost. Should `demo-seed` make rent,
   power and the phone bills fixed costs, so the demo shows what a set-up person sees? The first version asks
   about them in Questions instead, which also shows the flow.
4. **The goal:** the phone shows one setting, "keep each month". Budgets per category stay automatic and aren't
   shown. Is hiding them right, or do some people need them?
5. **Sign-in:** bearer tokens through the Google flow (§6), or a pairing code from the web's Settings like Ember's?
   The code is simpler for friends on a self-hosted install.
6. **Where it ships:** the App Store (one app that points at any install's address), or TestFlight for the people
   on each install? An address field on first launch suits self-hosting.
7. **Couples:** a shared account is in two people's data. Out of scope here, but should the server learn "this
   account is shared" so each person sees half?
8. **Freelancers:** months without a payday need the server to cut months by calendar and average income. Worth
   doing before the App Store, or after?
9. **Language:** the app is in English for now. Greek copy for Greek phones before release?
10. **The "bills" category** (power, water, phone) is labelled "Utilities & phone" on the phone, so it isn't read as
    the Bills screen. Rename it on the server and the web too, or keep the label phone-only?
