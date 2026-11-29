# Gift City

Order desk for a corporate gifts company in Qatar. The office, the production floor, and the customer all work from the same orders.

The app is being rebuilt module by module. **Orders** and **Payments** have screens so far.

## Run it

You need Node 22.18 or later.

```bash
npm install
npm run db:seed
npm run dev
```

Open the address Vite prints, usually `http://localhost:5173`.

`npm run dev` starts two processes: the API on port 3001 and Vite beside it, which forwards `/api` to the API. Set `PORT` to move the API and the forwarding together.

> `npm run db:seed` **erases** every record in `data/giftcity.sqlite` and loads the sample company again.

After pulling a newer version, just run `npm run dev`. The API adds any new database fields when it starts and keeps your records.

| Command | What it does |
|---|---|
| `npm run dev` | Runs the API and the screens together |
| `npm run db:seed` | Erases the database records and loads the sample data |
| `npm run db:check` | Prints row counts and checks the sample order. Changes no records |
| `npm test` | Runs the tests once, on temporary databases |
| `npm run lint` | Checks the code with oxlint |
| `npm run build` | Type-checks the app, server, and tests, then builds the screens |

## Demo logins

Every account uses the password `giftcity`. The sign-in page also has a one-click card for each person.

| Name | Email | Role | Starts at |
|---|---|---|---|
| Layla Al-Thani | `layla@giftcity.qa` | CEO / Owner | Office orders |
| Yousef Al-Emadi | `yousef@giftcity.qa` | Admin | Office orders |
| Nora Al-Kuwari | `nora@giftcity.qa` | Sales Manager | Office orders |
| Hamad Al-Sulaiti | `hamad@giftcity.qa` | Sales Executive | Office orders |
| Mariam Hassan | `mariam@giftcity.qa` | Accountant | Office orders |
| Noor Al-Sayed | `noor@giftcity.qa` | Store Manager | Office orders |
| Khalid Al-Mannai | `khalid@giftcity.qa` | Production Manager | Production orders |
| Aisha Khan | `aisha@giftcity.qa` | Designer | Production orders |
| Ravi Menon | `ravi@giftcity.qa` | Production Staff | Production orders |
| Saoud Al-Kaabi | `saoud@giftcity.qa` | Delivery Staff | Deliveries |
| Faisal Rahman | `faisal@abctrading.qa` | Customer (ABC Trading Company) | Customer portal |
| Sara Al-Thani | `sara@katara.net` | Customer (Katara Hospitality) | Customer portal |

These accounts are sample data for local use.

Sample order `GC-<year>-00125` for ABC Trading Company is QAR 15,000, with QAR 10,000 collected and QAR 5,000 pending, across three product lines. `<year>` is the year the data was seeded.

## The Orders module

An order moves through ten stages:

Confirmed → Design → Artwork approved → Materials → In production → Quality check → Packing → Ready for delivery → Out for delivery → Delivered

### Screens

| Screen | Path | What you can do |
|---|---|---|
| Orders | `/office/orders`, `/production/orders` | Search by order number or customer, filter by stage, payment status, or lateness, and open a new order |
| Order | `/office/orders/:id` | See progress, take the next step, record payments, approve artwork, print the invoice, and override the stage |
| Work order | `/production/orders/:id` | Move product lines, manage artwork, tick the quality check, and take the next step |
| Deliveries | `/production/deliveries` | Assign a driver, record proof, and confirm delivery |
| Your orders | `/portal` | A customer's own orders |
| Customer order | `/portal/orders/:id` | Progress, items, payments, delivery, artwork approval, and the invoice |

Order lists become cards on a phone. Open screens refresh every three seconds, so one desk sees what another changes.

### What blocks a stage

An order moves on only when the role is allowed and nothing blocks it. When something does, the screen shows the reason instead of the button.

| Stage | Needed before the next step | Who can take the step |
|---|---|---|
| Confirmed | Nothing | CEO, admin, sales, production manager |
| Design | The customer's artwork approval | CEO, admin, production manager, production staff, designer |
| Artwork approved | Locked artwork | CEO, admin, production manager, designer |
| Materials | Nothing | CEO, admin, production manager, production staff |
| In production | Nothing | CEO, admin, production manager, production staff |
| Quality check | All six checks ticked | CEO, admin, production manager |
| Packing | No line still pending, in design, printing, or manufacturing | CEO, admin, production manager, production staff |
| Ready for delivery | A driver | CEO, admin, production manager, delivery |
| Out for delivery | A proof note or a signature name | CEO, admin, production manager, delivery |

The Deliveries screen can also record proof and close a ready order in one step. The CEO and admin can set any stage directly, which skips these checks.

### Who can do what

"Sales" means the sales manager and sales executive.

| Action | Roles |
|---|---|
| Open an order | CEO, admin, sales |
| Record a payment | CEO, admin, sales, accountant |
| Void a payment | CEO, admin, accountant |
| Record or change artwork | CEO, admin, production manager, designer, sales. Only the studio side can lock it |
| Approve artwork as the customer | Customer, for their own company |
| Move a product line | CEO, admin, production manager, production staff, designer (design stages only) |
| Tick the quality check | CEO, admin, production manager |
| Arrange or confirm delivery | CEO, admin, production manager, delivery |
| Override the stage | CEO, admin |

### What each role sees

- A sales executive sees only their own orders. A customer sees only their company's orders. Anyone else's order answers "Order not found."
- Designers, production staff, and delivery staff see no prices, totals, discounts, or payments.
- Customers see their prices, totals, payments, and delivery. They do not see cost, profit, the activity log, or internal blocker messages.
- Cost and profit are visible to the CEO, admin, sales, accountant, store manager, and production manager.

The server applies these rules, so a hidden value is never sent to the browser. The rules live in `src/shared/permissions.ts`, and the screens use the same file.

## The Payments module

`/office/payments` shows:

- Four totals: collected today, collected this month, total owed, and orders with a balance.
- Every payment, with filters for date range, method, and customer, and a search by order number.
- **Record payment:** pick an order with a balance, enter the payment, read the check message, then save.
- **Who owes us:** orders with a balance, oldest order first.

The CEO, admin, sales manager, and accountant can open this page. Sales executives record and see payments on their own order pages only. Customers, designers, store, production, and delivery staff cannot record payments.

An order is **Unpaid**, **Partially paid**, or **Fully paid**, worked out from the payments that are not void.

- Totals are rounded to whole fils, with VAT rounded half up.
- An order is **Fully paid** only when nothing is pending. There is no tolerance.
- A payment cannot be more than the pending balance or dated in the future. Without a date, it is dated today.
- A recorded payment cannot be edited or deleted. It can be voided.

### Voiding a payment

The CEO, admin, and accountant can void a payment from the Payments page. A reason is required, and voiding cannot be undone. The record stays, marked **Void**, and stops counting in every total, so the balance is owed again. The action is written to the activity log. Customers see that the payment is void, without the reason or staff names.

## API

Sign in first. Passwords are stored as bcrypt hashes, and the session is an httpOnly cookie.

| Route | Notes |
|---|---|
| `POST /api/auth/login` | `email`, `password` |
| `POST /api/auth/logout` | Ends the session |
| `GET /api/auth/me` | The signed-in user |
| `GET /api/orders` | Filters: `search`, `stage`, `payment` (`unpaid`, `partial`, `paid`), `from`, `to` (order date, `YYYY-MM-DD`) |
| `GET /api/orders/options` | Customers, salespeople, and the product list for a new order |
| `GET /api/orders/:id` | Items, money, payments, delivery, activity, and what blocks the next stage |
| `POST /api/orders` | `customerId`, `deliveryDate`, `items[]` (`name`, `qty`, `unitPrice`, `unitCost`), optional `salespersonId`, `discount`, `vatRate`, `instructions`, `address`, `productionTeam`, and per item `category`, `technique` |
| `PATCH /api/orders/:id` | `deliveryDate`, `discount`, `vatRate`, `instructions`, `address`, `productionTeam`, `artworkStatus`, `artworkNote`, `items[]` (`id`, `stage`), `qc`, `delivery` |
| `POST /api/orders/:id/payments` | `amount`, `method`, optional `date`, `note` |
| `POST /api/orders/:id/advance` | Moves one stage. Optional `from`, the stage you expect the order to be at |
| `POST /api/orders/:id/deliver` | Driver and proof, then closes the order |
| `POST /api/orders/:id/override-stage` | `stage`. CEO and admin only |
| `POST /api/orders/from-quotation/:quoteId` | The quotation must be approved |
| `GET /api/payments` | Totals, orders with a balance, and every payment. CEO, admin, sales manager, and accountant |
| `POST /api/orders/:id/payments/:paymentId/void` | `reason`. CEO, admin, and accountant |
| `POST /api/db/reset` | Restores the sample data. CEO and admin only |

Money is in QAR in requests and responses, and stored as whole fils (100 to one riyal). Errors are `{ "error": "..." }` with a message that can be shown as it is. Every change made through the API is written to the `activities` table.

## Layout

| Folder | Contents |
|---|---|
| `server/` | Express API, SQLite schema, and seed script |
| `src/pages/`, `src/components/` | Screens |
| `src/domain.ts`, `src/mutations.ts` | Business rules, used by the server |
| `src/shared/` | Permission rules and API types, used by both sides |
| `tests/` | Vitest and Supertest tests for totals, payments, blockers, role access, and sign-in |

## Not built yet

- Quotations, customers, stock, purchases, expenses (including supplier bills), tasks, reports, and alerts have no screens. Some of their data is seeded. The earlier screens are in commit `ab1b32c`.
- Order details such as discount and delivery date can be changed through the API but have no editing screen.
- There are no refunds, and a voided payment cannot be restored.
- This is not ready for production: sign-in has no rate limit, the session cookie is marked `Secure` only when `NODE_ENV=production`, and the sign-in page shows the demo accounts.
