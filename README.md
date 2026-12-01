# Order Desk

An order desk that many companies can use. Each company sees only its own data, with its own settings, roles, users, and branding. The office, the production floor, and the customer all work from the same orders.

**Gift City**, a corporate gifts company in Qatar, is the first company. **Pearl Prints** is a small made-up second company for trying out the separation.

The app is being rebuilt module by module. **Home pages**, **Orders**, **Payments**, **Stock and Purchases**, and **Access** have screens so far.

## Users and Access module

Many companies share one app, each with its own data, users, roles, and permissions.

### Run it

```bash
npm install
npm run db:seed   # erases and reloads both sample companies
npm run dev       # then open http://localhost:5173
```

To add Pearl Prints beside records you want to keep, use `npm run db:seed -- pearl` instead.

### Demo logins and home pages

Every sample account uses the password `giftcity`. In development the sign-in page also has a one-click card for each person. A production build shows no sample accounts.

**Gift City**

| Role | Name | Email | Home page |
|---|---|---|---|
| CEO / Owner | Layla Al-Thani | `layla@giftcity.qa` | **Business overview:** cash collected, orders by stage, late orders, amount owed, profit |
| Admin | Yousef Al-Emadi | `yousef@giftcity.qa` | **Business overview**, as the CEO |
| Sales Manager | Nora Al-Kuwari | `nora@giftcity.qa` | **Team pipeline:** quotations, orders, and dues across the team |
| Sales Executive | Hamad Al-Sulaiti | `hamad@giftcity.qa` | **My work:** their customers, quotations, and orders |
| Accountant | Mariam Hassan | `mariam@giftcity.qa` | **Payments and dues:** collected today, who owes us, recent payments |
| Production Manager | Khalid Al-Mannai | `khalid@giftcity.qa` | **Production board:** orders by stage, quality checks waiting, late jobs |
| Designer | Aisha Khan | `aisha@giftcity.qa` | **Artwork queue:** orders waiting on artwork |
| Production Staff | Ravi Menon | `ravi@giftcity.qa` | **My work items:** product lines waiting on their step |
| Delivery Staff | Saoud Al-Kaabi | `saoud@giftcity.qa` | **Today's deliveries:** due, coming up, delivered today |
| Store Manager | Noor Al-Sayed | `noor@giftcity.qa` | **Stock and shortages** |
| Customer (ABC Trading Company) | Faisal Rahman | `faisal@abctrading.qa` | **My orders:** status, artwork approval, invoices |
| Customer (Katara Hospitality) | Sara Al-Thani | `sara@katara.net` | **My orders** |

**Pearl Prints**

| Role | Name | Email | Home page |
|---|---|---|---|
| CEO / Owner | Dana Rahimi | `dana@pearlprints.example` | **Business overview** |
| Sales Executive | Omar Haddad | `omar@pearlprints.example` | **My work** |
| Accountant | Lina Aziz | `lina@pearlprints.example` | **Payments and dues** |
| Customer (Harbor Foods) | Nadia Karim | `nadia@harborfoods.example` | **My orders** |

These accounts are sample data for local use. Gift City's sample order `GC-<year>-00125` for ABC Trading Company is QAR 15,000, with QAR 10,000 collected and QAR 5,000 pending, across three product lines. `<year>` is the year the data was seeded.

A home page follows permissions, not the role's name. See [Home pages and menus](#home-pages-and-menus).

### The Access screen

The CEO and admin open **Access** from the menu. **Roles** renames roles, creates them, and ticks permissions. **Users** adds, edits, disables, and enables people, and resets passwords. **Activity** shows who changed what, with the old value, new value, and time. One active person must always be able to manage users, and one to manage roles. See [Access](#access).

### How companies are kept apart

Each record carries its company's id, and the database refuses links across companies. The company comes from the signed-in session, never from the request. Pages and the API reach records only through a handle bound to that company, so another company's record answers "not found". See [Companies](#companies).

### Tests

```bash
npm test          # all tests, on temporary databases
npm run lint
npm run build     # type-checks, then builds
```

## Run it

You need Node 22.18 or later.

```bash
npm install
npm run db:seed
npm run dev
```

Open the address Vite prints, usually `http://localhost:5173`.

`npm run dev` starts two processes: the API on port 3001 and Vite beside it, which forwards `/api` to the API. Set `PORT` to move the API and the forwarding together.

> `npm run db:seed` **erases** the records of the sample companies, Gift City included, and loads them again with their users, roles, and permissions. Companies that are not samples are left alone. To reload one company only, name it: `npm run db:seed -- pearl` or `npm run db:seed -- giftcity`.

| Command | What it does |
|---|---|
| `npm run dev` | Runs the API and the screens together |
| `npm run db:seed` | Reloads both sample companies, erasing what was added to them |
| `npm run db:seed -- pearl` | Adds or reloads Pearl Prints and leaves Gift City alone |
| `npm run db:check` | Prints row counts for each company and checks the sample order |
| `npm run platform:admin -- <email> "<name>"` | Creates a platform administrator, or gives one a new password |
| `npm test` | Runs the tests once, on temporary databases |
| `npm run lint` | Checks the code with oxlint |
| `npm run build` | Type-checks the app, server, and tests, then builds the screens |

## Upgrading to the stock module

Just start the app. On first start the API:

1. Saves a copy of the database to `data/backups/giftcity-before-stock-<time>.sqlite`.
2. Rebuilds the order line, quotation line, stock, purchase, and expense tables. If any record cannot be moved, nothing changes and the start fails.
3. Turns each company's catalog into products, and links order and quotation lines to them where the name matches exactly. This is the only time names are matched.
4. Turns the old material-to-product names into bills of materials, and reserves stock for open orders.

The start log lists any material that matched no product, and any expense link cleared because its supplier or purchase was never recorded. Typed stock figures (reserved, and shortage notes) are replaced by calculated ones. A database with no stock records has nothing reserved until materials and bills of materials are entered.

## Upgrading from the single-company version

Just start the app. On first start the API:

1. Saves a copy of the database to `data/backups/giftcity-before-companies-<time>.sqlite`.
2. Moves every record into the Gift City company. If any record cannot be moved, nothing changes and the start fails.

Everyone has to sign in again. To add Pearl Prints and keep your Gift City records, run `npm run db:seed -- pearl`. Do not run `npm run db:seed` on its own, which erases them.

To go back, stop the app, check out the earlier version, delete `data/giftcity.sqlite` with its `-wal` and `-shm` files, and copy the backup to `data/giftcity.sqlite`. Records added after the upgrade are not in the backup.

## Companies

### Separation

- Every business table has `tenant_id`. Primary keys and foreign keys include it, so the database refuses a link from one company's row to another's.
- The company comes from the signed-in session. A request that names a company is refused.
- Routes reach records only through a handle bound to that company (`server/data/tenant.ts`), which adds the company to every statement. A test fails if other server code opens the database.
- Another company's order, payment, user, or role answers "not found".
- Order numbers run separately for each company and year.
- An email address belongs to one account across all companies.

### Settings

Each company has its own name, legal name, tagline, address, phone, email, registration number, currency, VAT rate, time zone, number prefixes, invoice note, delivery areas, payment methods, production teams, manufacturing techniques, stage wording, and branding.

There is no settings screen yet. People with `settings.manage` use `GET` and `PATCH /api/settings`; send only what changes. For example:

```json
{ "vatRate": 5, "paymentMethods": ["Cash", "Card"], "branding": { "primary": "#1f2f5c" } }
```

- Products are managed on the Stock page, not through the settings.
- Only currencies with two decimal places are accepted, and the currency cannot change once orders, payments, or purchases exist.
- The ten stages and the rules between them are fixed. Their names, button text, and "waiting on" text can change.
- A logo is a PNG, JPEG, or WebP data URL of at most 200 KB. Colours must stay readable, so a pale main colour is refused.
- The sign-in page shows the product name only, because the company is not known yet.
- Open screens pick up new settings and permissions when reloaded. The server applies them at once.

## Home pages and menus

Everyone lands on `/home`. What it shows, what the menu holds, and which links open all follow the person's permissions, so renaming a role or creating a new one needs no code. The rules are in `src/shared/navigation.ts`.

The first rule that matches picks the home page:

| Home page | Matches a person who | Shows |
|---|---|---|
| My orders | has a customer account | Order status, artwork approval, invoices |
| Team pipeline | is listed as a salesperson and sees all orders | Quotations, orders by stage, dues by salesperson |
| My work | is listed as a salesperson and sees only their own orders | Their customers, quotations, and orders |
| Payments and dues | opens the payments page, records payments, and cannot edit orders | Collected today and this month, who owes, recent payments |
| Business overview | can see reports | Cash collected, orders by stage, late orders, amount owed, profit |
| Production board | signs the quality check | Orders by stage, checks waiting, late jobs |
| Artwork queue | updates artwork and cannot move lines past design | Orders waiting on artwork |
| My work items | moves product lines past design | Lines waiting on a stage they can move on |
| Today's deliveries | arranges delivery | Due, coming up, and delivered today |
| Stock and shortages | sees stock and can change it or manage purchases | Shortages on open orders, stock levels |
| Home | matches none of these but can see something | Whatever the role is allowed to see |

The production, artwork, work item, and delivery pages also need the production screens. A role with nothing ticked sees the no-access page.

- Changing a role's permissions can move its people to a different home page.
- Anyone who can see reports also has **Business overview** in the menu, when it is not already their home.
- A link to a page outside the person's permissions opens the no-access page.
- A button someone cannot use is not shown.
- Stock is loaded with the Gift City sample. A database with no stock records starts empty, and materials are added on the Stock page.

## Access

`/office/access` has three tabs.

| Tab | Needs | What you can do |
|---|---|---|
| Roles | `roles.manage` | Rename roles, create roles, tick permissions |
| Users | `users.manage` | Add a user, edit name, job title, and role, disable or enable, reset a password |
| Activity | either | See who changed what, with the old value, the new value, and the time |

- A new company starts with eleven roles. Each company changes its own copy.
- A disabled user cannot sign in, and their open sessions end.
- At least one active person must always be able to manage users, and one to manage roles. The last one cannot be disabled, demoted, or unticked.
- Someone with `users.manage` but not `roles.manage` cannot manage a person who has more access than they do.
- A **customer** role can only hold "See orders", "See selling prices", and "Approve their own artwork", and always reaches only that customer's records.
- There is no email invitation. The person adding a user sets the first password and passes it on.
- Passwords are never written to the activity log.

### Default permissions

"Own" means the person's own sales, or for a customer their own company. "Sales" means the sales manager and sales executive.

| Action | Roles at the start |
|---|---|
| Open or edit an order | CEO, admin, sales (executive: own) |
| Record a payment | CEO, admin, sales (executive: own), accountant |
| Void a payment | CEO, admin, accountant |
| Open the payments page | CEO, admin, sales manager, accountant |
| Record or change artwork | CEO, admin, production manager, designer, sales. Only the studio side can lock it |
| Approve artwork as the customer | Customer, for their own company |
| Move a product line | CEO, admin, production manager, production staff, designer (design stages only) |
| Sign the quality check | CEO, admin, production manager |
| Arrange or confirm delivery | CEO, admin, production manager, delivery |
| Set any stage directly | CEO, admin |
| Cancel an order | CEO, admin, sales manager |
| See stock | CEO, admin, accountant, store manager |
| Change stock and bills of materials, manage purchases | CEO, admin, store manager |
| Manage users, roles, and settings | CEO, admin |

- Designers, production staff, and delivery staff start with no sight of prices, totals, discounts, or payments.
- Customers see their prices, totals, payments, and delivery. They never see cost, profit, the activity log, or internal blocker messages.
- Cost and profit start visible to the CEO, admin, sales, accountant, store manager, and production manager.

The server applies these rules, so a hidden value is never sent to the browser. The permission list and the starting roles are in `src/shared/permissions.ts`.

## Platform administrators

A level above companies, for whoever runs the service. Administrators have their own accounts and sessions, and no route to any company's orders, money, or people. There is no screen yet.

```bash
npm run platform:admin -- you@example.com "Your Name"
```

The password is printed once.

| Route | Notes |
|---|---|
| `POST /api/platform/login`, `logout`, `GET me` | `email`, `password` |
| `GET /api/platform/tenants` | Lists companies |
| `POST /api/platform/tenants` | `name`, `slug`, `owner` (`name`, `email`, `password`), optional `plan`, `currency`. Adds default settings, roles, and the first owner |
| `PATCH /api/platform/tenants/:id` | `name`, `plan`, `status` (`active`, `suspended`) |

A suspended company cannot sign in, and its open sessions stop working. Companies cannot be deleted.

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

| Stage | Needed before the next step | Who can take the step at the start |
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

The Deliveries screen can also record proof and close a ready order in one step. Setting a stage directly skips these checks.

## The Payments module

`/office/payments` shows:

- Four totals: collected today, collected this month, total owed, and orders with a balance.
- Every payment, with filters for date range, method, and customer, and a search by order number.
- **Record payment:** pick an order with a balance, enter the payment, read the check message, then save.
- **Who owes us:** orders with a balance, oldest order first.

An order is **Unpaid**, **Partially paid**, or **Fully paid**, worked out from the payments that are not void.

- Totals are rounded to whole hundredths, with VAT rounded half up.
- An order is **Fully paid** only when nothing is pending. There is no tolerance.
- A payment cannot be more than the pending balance or dated in the future. Without a date, it is dated today in the company's time zone.
- A recorded payment cannot be edited or deleted. It can be voided.

### Voiding a payment

A reason is required, and voiding cannot be undone. The record stays, marked **Void**, and stops counting in every total, so the balance is owed again. The action is written to the order's activity log. Customers see that the payment is void, without the reason or staff names.

## The Stock and Purchases module

`/office/stock` has four tabs.

| Tab | What it shows | Who can change it |
|---|---|---|
| Materials | On hand, reserved, available, damaged, reorder level, and the latest movements | `stock.edit`: add and edit materials, count, record damage |
| Bills of materials | What one unit of each product takes | `stock.edit` |
| Bills of materials, Products section | The catalog offered on a new order | `settings.manage`: add and edit products. Read only to others |
| Purchases | Each purchase and how much has arrived | `purchases.manage`: receive and cancel. Raising one also needs `cost.view` |
| Suppliers | Contact details | `purchases.manage` |

The tabs need `stock.view`. Someone with `settings.manage` alone sees the products only. Costs and buying prices are sent only to people with `cost.view`. At the start the CEO, admin, and store manager can change stock and purchases, and the accountant can look.

### How orders use stock

- Opening an order, or turning a quotation into one, **reserves** the materials its products take.
- Delivering it, by any route, **uses** them: the reservation ends, on hand goes down, and a movement is recorded. Moving the order back out of Delivered puts them back.
- Cancelling it **releases** them without touching the shelf.
- An order is accepted even when stock is short. Short lines are marked on the order and on the home page. Goods already made (quality check onwards) keep their material first, then the order due soonest.
- A product typed over on the order form, or one with no bill of materials, reserves nothing, and the form says so.
- Changing a bill of materials applies to new orders, and to open orders holding nothing for that product. Orders already holding material keep it.
- Quantities are whole numbers, so choose a unit to suit, such as millilitres rather than litres.
- Material is counted as used at delivery, so made but undelivered goods still show as on hand. A count taken then will differ by that amount.
- On hand below zero means more was used than had been recorded. Count the material to correct it.

### Purchases

A purchase can have several lines, and each can be received in parts. It is **Sent**, **Partly received**, **Received**, or **Cancelled**. Each receipt adds the goods to stock and records a supplier expense for that receipt's value only. A receipt sent twice is refused the second time. Cancelling keeps what already arrived, with its expense. A wrong receipt cannot be undone: correct the shelf with a count. The expense stays.

### Cancelling an order

People with `orders.cancel` (CEO, admin, and sales manager at the start) can cancel an order that is not delivered, giving a reason. An order with a payment that is not void cannot be cancelled, because refunds are not recorded. A cancelled order stays on record, can no longer change, and leaves dues, late lists, and delivery lists. The customer sees that it is cancelled, without the reason or staff name.

### Sample data

Gift City starts with one shortage: its mugs are 150 short on order `GC-<year>-00125`. Receiving the open purchase `PO-<year>-00014` clears it. Pearl Prints starts with no stock.

## API

Sign in first. Passwords are stored as bcrypt hashes, and the session is an httpOnly cookie. Every route below works inside the signed-in person's company.

| Route | Notes |
|---|---|
| `POST /api/auth/login` | `email`, `password` |
| `POST /api/auth/logout` | Ends the session |
| `GET /api/auth/me` | The signed-in user, their permissions, and their company's settings |
| `GET /api/home` | The parts of the home page this person may see: orders, and where allowed payments, cash collected, customers, quotations, and stock |
| `GET /api/orders` | Filters: `search`, `stage`, `payment` (`unpaid`, `partial`, `paid`), `from`, `to` (order date, `YYYY-MM-DD`) |
| `GET /api/orders/options` | Customers, salespeople, and the products for a new order |
| `GET /api/orders/:id` | Items, money, payments, delivery, activity, and what blocks the next stage |
| `POST /api/orders` | `customerId`, `deliveryDate`, `items[]` (`name`, `qty`, `unitPrice`, `unitCost`), optional `salespersonId`, `discount`, `vatRate`, `instructions`, `address`, `productionTeam`, and per item `productId`, `category`, `technique` |
| `PATCH /api/orders/:id` | `deliveryDate`, `discount`, `vatRate`, `instructions`, `address`, `productionTeam`, `artworkStatus`, `artworkNote`, `items[]` (`id`, `stage`), `qc`, `delivery` |
| `POST /api/orders/:id/payments` | `amount`, `method`, optional `date`, `note` |
| `POST /api/orders/:id/advance` | Moves one stage. Optional `from`, the stage you expect the order to be at |
| `POST /api/orders/:id/deliver` | Driver and proof, then closes the order |
| `POST /api/orders/:id/override-stage` | `stage` |
| `POST /api/orders/from-quotation/:quoteId` | The quotation must be approved |
| `POST /api/orders/:id/cancel` | `reason` |
| `GET /api/payments` | Totals, orders with a balance, and every payment |
| `POST /api/orders/:id/payments/:paymentId/void` | `reason` |
| `GET /api/stock` | Products, and for those who may see stock: materials, movements, purchases, and suppliers. Every change below answers with the same |
| `POST /api/stock/materials`, `PATCH .../:id` | `sku`, `name`, `unit`, optional `reorderLevel`, `supplierId`, `purchasePrice`, and for a new one `openingCount` |
| `POST /api/stock/materials/:id/count` | `counted`, `from` (the quantity on record when counting), optional `note` |
| `POST /api/stock/materials/:id/damage` | `qty`, optional `note` |
| `POST /api/stock/products`, `PATCH .../:id` | `name`, `qty`, optional `category`, `technique`, `unitPrice`, `unitCost` |
| `PUT /api/stock/products/:id/materials` | `materials[]` (`stockId`, `qty`) |
| `POST /api/stock/suppliers`, `PATCH .../:id` | `name`, optional `contact`, `phone`, `email`, `category` |
| `POST /api/stock/purchases` | `supplierId`, `lines[]` (`stockId`, `qty`, `unitCost`), optional `expectedOn`, `note` |
| `POST /api/stock/purchases/:id/receive` | `lines[]` (`lineId`, `qty`, `from`: how much had already arrived) |
| `POST /api/stock/purchases/:id/cancel` | Stops waiting for the rest |
| `GET`, `PATCH /api/settings` | The company's settings |
| `GET`, `POST /api/access/users` | `name`, `email`, `role`, `password`, optional `title`, `customerId` |
| `PATCH /api/access/users/:id` | `name`, `title`, `role`, `active` |
| `POST /api/access/users/:id/reset-password` | `password` |
| `GET`, `POST /api/access/roles` | `name`, optional `kind` (`staff`, `customer`), `permissions` |
| `PATCH /api/access/roles/:id` | `name`, `permissions`, such as `{ "payments.void": false, "orders.view": "own" }` |
| `GET /api/access/activity` | The latest 500 user, role, and permission changes |
| `POST /api/db/reset` | Restores the signed-in person's company, if it is a sample company |

Money is in the company's currency in requests and responses, and stored as whole hundredths. Errors are `{ "error": "..." }` with a message that can be shown as it is. Every change to orders, stock, products, suppliers, and purchases is written to the `activities` table.

## Layout

| Folder | Contents |
|---|---|
| `server/` | Express API |
| `server/data/` | The only code that touches the database: schema, repositories, upgrades, and sample loading |
| `src/pages/`, `src/components/` | Screens |
| `src/domain.ts`, `src/mutations.ts` | Business rules, used by the server |
| `src/shared/` | Permissions, settings, and API types, used by both sides |
| `tests/` | Vitest and Supertest tests for separation between companies, access, upgrades, totals, payments, stock, blockers, and sign-in |

### Moving to Postgres later

Routes call an asynchronous repository, and only `server/data/sqlite.ts` is specific to SQLite. A Postgres move needs a new adapter with the same `Driver` shape (rewriting `?` placeholders), a schema run, and a data copy. `migrate.ts`, `stock-upgrade.ts`, `upgrade.ts`, and `report.ts` are SQLite tools and would not be carried over. Postgres row-level security can be added as a second guard.

## Not built yet

- Billing, public sign-up, and custom domains. Companies already have a plan, status, and short name, and creating a company is one function a sign-up page can call.
- Screens for company settings and platform administration.
- Quotations, customers, expenses, tasks, reports, and alerts have no screens. Some of their data is seeded. Supplier expenses are recorded when goods are received, and nothing lists them yet. The earlier screens are in commit `ab1b32c`.
- Undoing a receipt, deleting materials, products, or suppliers, and fractional quantities.
- Order details such as discount and delivery date can be changed through the API but have no editing screen.
- Deleting roles, users, or companies. Users are disabled and companies suspended instead.
- Changing your own password without the permission to manage users.
- There are no refunds, and a voided payment cannot be restored.
- A cancelled order cannot be reopened.
- This is not ready for production: sign-in has no rate limit, and the session cookie is marked `Secure` only when `NODE_ENV=production`.
