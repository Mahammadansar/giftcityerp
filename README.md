# Order Desk

An order desk that many companies can use. Each company sees only its own data, with its own settings, roles, users, and branding. The office, the production floor, and the customer all work from the same orders.

**Gift City**, a corporate gifts company in Qatar, is the first company. **Pearl Prints** is a small made-up second company for trying out the separation.

The app is being rebuilt module by module. **Orders**, **Payments**, **Stock and Purchases**, **Customers**, **Quotations**, **Attendance**, and **Access** have screens so far, plus sign-in and each person's own **Profile**, and **Excel import and export** for lists. **WhatsApp stage notices** tell staff on WhatsApp when an order reaches their stage.

## Users and Access module

Many companies share one app, each with its own data, users, roles, and permissions.

### Run it

```bash
npm install
npm run db:seed   # erases and reloads both sample companies
npm run dev       # then open http://localhost:5173
```

To add Pearl Prints beside records you want to keep, use `npm run db:seed -- pearl` instead.

### Demo logins and where each person lands

Every sample account uses the password `giftcity`. In development the sign-in page also has a one-click card for each person. A production build shows no sample accounts.

**Gift City**

| Role | Name | Email | Lands on |
|---|---|---|---|
| CEO / Owner | Layla Al-Thani | `layla@giftcity.qa` | **Orders** |
| Admin | Yousef Al-Emadi | `yousef@giftcity.qa` | **Access** |
| Sales Manager | Nora Al-Kuwari | `nora@giftcity.qa` | **Orders** |
| Sales Executive | Hamad Al-Sulaiti | `hamad@giftcity.qa` | **Orders**, their own |
| Accountant | Mariam Hassan | `mariam@giftcity.qa` | **Payments** |
| Production Manager | Khalid Al-Mannai | `khalid@giftcity.qa` | **Orders**, the production list |
| Designer | Aisha Khan | `aisha@giftcity.qa` | **Orders**, the production list |
| Production Staff | Ravi Menon | `ravi@giftcity.qa` | **Orders**, the production list |
| Delivery Staff | Saoud Al-Kaabi | `saoud@giftcity.qa` | **Deliveries** |
| Store Manager | Noor Al-Sayed | `noor@giftcity.qa` | **Stock** |
| Customer (ABC Trading Company) | Faisal Rahman | `faisal@abctrading.qa` | **Their orders** |
| Customer (Katara Hospitality) | Sara Al-Thani | `sara@katara.net` | **Their orders** |

**Pearl Prints**

| Role | Name | Email | Lands on |
|---|---|---|---|
| CEO / Owner | Dana Rahimi | `dana@pearlprints.example` | **Orders** |
| Sales Executive | Omar Haddad | `omar@pearlprints.example` | **Orders**, their own |
| Accountant | Lina Aziz | `lina@pearlprints.example` | **Payments** |
| Customer (Harbor Foods) | Nadia Karim | `nadia@harborfoods.example` | **Their orders** |

These accounts are sample data for local use. Gift City's sample order `GC-<year>-00125` for ABC Trading Company is QAR 15,000, with QAR 10,000 collected and QAR 5,000 pending, across three product lines. `<year>` is the year the data was seeded.

The first page and the menu follow permissions, not the role's name. See [Where people land, and menus](#where-people-land-and-menus).

### The Access screen

The CEO and admin open **Access** from the menu. Under **People**, **Users** adds people and manages each one from one drawer, and **Roles** renames roles, creates them, and ticks permissions. The **Activity log** shows who changed what, with the old value, new value, and time. One active person must always be able to manage users, and one to manage roles. See [Access](#access).

### How companies are kept apart

Each record carries its company's id, and the database refuses links across companies. The company comes from the signed-in session, never from the request. Pages and the API reach records only through a handle bound to that company, so another company's record answers "not found". See [Companies](#companies).

### Tests

```bash
npm test          # all tests, on temporary databases
npm run lint
npm run build     # type-checks, then builds
```

### Material requests: try it

1. Sign in as the production manager. On **Required materials**, press **Request** on the mug blanks. The quantity shows what is short. Send it: the row now says "Requested" with the request number, and has no button.
   Then press **Request materials** at the top of the page: it asks you to choose a material, and the one you just asked for is not offered.
2. Sign in as the store manager. **Stock**, **Requests** has a count beside its name. Press **Raise purchase**: the form is filled in. Send it. The request says Ordered with the purchase number, and the count goes.
3. On **Purchases**, receive part of it: the request stays Ordered. Receive the rest: it says Received.
4. Ask for another material and **Decline** it with a reason. The production manager sees it declined, with the reason, and can ask again.
5. As the production manager, ask for a material and then cancel it before the store answers.
6. Cancel a purchase that a request was ordered on: the request goes back to Requested.
7. Sign in as a designer or delivery user: there is no Requests tab and the page is refused.

### Selling price and estimated stock: try it

Sign in as the store manager on a computer, then on a phone (or a narrow window, where the materials list becomes one card per item).

1. **Stock**, **Materials**: the mug, pen, notebook, and polo rows show a Selling price and a Margin. The gift box shows a dash. The polo shirt blanks show **Estimate** under the quantity.
2. **Edit** the gift box, type a selling price, save. The Margin appears. Clear the price and save: it goes back to a dash. The form lists the products that use the box, with their order prices.
3. **Add material** with "This quantity is an estimate" ticked: the row is marked Estimate, and Movements says "Opening estimate of N".
4. **Estimate** on the notebook: enter 500. Movements says "Set estimated quantity to 500". Count it as 480: the mark goes and Movements says "Counted 480, estimate cleared".
5. In **Access**, make a role with **See stock**, **Change stock**, and **See selling prices, totals, and receipts** but not **See cost and profit**, give it to a test person, and sign in as them. Selling price shows. Buying price and Margin do not, and saving a material leaves its buying price alone. The product form calls its price **Order price**.
6. **Export to Excel**: Estimate and Selling price columns are there, and no Margin. Import the file back: nothing is new, updated, or a problem.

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

## Upgrading to selling prices and estimated stock

Just start the app. On first start the API saves a copy of the database to `data/backups/giftcity-before-stock-prices-<time>.sqlite`, then adds two columns to the stock items table: `selling_price_fils` and `on_hand_estimated`. No record is rewritten. After the upgrade every existing item has **no selling price** and is **not an estimate**. Starting again finds the columns and does nothing, and saves no second copy. On Render the copy is on the disk, in `/var/data/backups`.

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

## Where people land, and menus

There is no home page. After signing in, each person opens their first page. What the menu holds and which links open follow the person's permissions, so renaming a role or creating a new one needs no code. The rules are in `src/shared/navigation.ts`.

| Page | Menu entry | Needs |
|---|---|---|
| `/office/orders`, `/office/orders/:id` | Orders | office screens and see orders |
| `/office/customers`, `/office/customers/:id` | Customers | office screens and see customers |
| `/office/quotations`, `/office/quotations/:id` | Quotations | office screens, see quotations, and see prices |
| `/office/payments` | Payments | office screens and the payments page |
| `/office/stock` | Stock | office screens and see stock, or manage company settings |
| `/production/orders`, `/production/orders/:id` | Production orders (Orders, if the person has no office list) | production screens, the production list, and see orders |
| `/production/deliveries` | Deliveries | production screens and arrange delivery |
| `/office/attendance` | Attendance | see attendance, or set it up. See [Attendance](#attendance) |
| `/office/access` | Access | office screens and manage users, roles, or WhatsApp |
| `/portal`, `/portal/orders/:id` | All orders | a customer account that can see orders |
| `/profile` | none: click your name in the top bar | being signed in. See [Your profile](#your-profile) |

The first rule that matches picks the first page, as long as the person may open it:

1. Takes payments and cannot edit orders: **Payments**.
2. Can edit orders: **Orders**.
3. Can see stock and change it or manage purchases: **Stock**.
4. Anyone else: the first page of their menu, which is the production list, **Deliveries**, or a customer's own orders.

A role with nothing it may open lands on the no-access page. The one exception to permissions is the template's Admin role, which holds the same permissions as the CEO and starts on **Access** instead. That follows the role's id, so renaming it changes nothing, and a role someone creates lands by permissions. If Admin can no longer open Access, it lands on the next page. Changing a role's permissions can move its people to a different first page.

- A link to a page outside the person's permissions opens the no-access page.
- A button someone cannot use is not shown.
- Stock is loaded with the Gift City sample. A database with no stock records starts empty, and materials are added on the Stock page.

## Access

`/office/access` has three sections. Each shows only for the permissions below, and the server checks the same permissions on every route behind it, so a hidden part is also refused.

| Section | Needs | What you can do |
|---|---|---|
| People → Users | `users.manage` | Search and filter by status, role, and staff or customer logins. Add a user. **Manage** opens one drawer per person: name, job title, role, WhatsApp number and agreement (unless the employee turned messages off), then Reset password and Disable or Enable, each with its own confirmation. The list shows only each person's WhatsApp state (Agreed, Not agreed, Turned off, No number), never the number |
| People → Roles | `roles.manage` | Pick a role from the list, which shows Staff or Customer and how many permissions are on. Rename, create, and tick permissions, with a search, a Show only what's on switch, and groups that fold away |
| Activity log | `users.manage` or `roles.manage` | The latest 500 changes to users, roles and permissions, and Excel imports and exports, with a search and a Who filter |
| WhatsApp | `whatsapp.manage` | Link the company's number, choose who hears about each stage, see recent notices, set limits. See [WhatsApp stage notices](#whatsapp-stage-notices) |

- Someone with one section sees no section tabs, and someone with only Users or only Roles sees no sub-tabs. Old `?tab=users`, `roles`, `activity` and `whatsapp` links still open the same place.
- While a role has unsaved changes, picking another role, another tab or section, another page, or pressing Back asks **Discard changes?** in the page first. Reloading or closing the browser tab does not ask.
- On a phone, the role list becomes a dropdown and tables become one card per row.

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
| See, add, edit, or switch off a customer | CEO, admin, sales (executive: own) |
| See, write, move, or convert a quotation | CEO, admin, sales (executive: own) |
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
| Link WhatsApp and manage notices | CEO, admin |
| Export orders or payments to Excel | CEO, admin, sales manager, accountant |
| Export or import customers | CEO, admin, sales manager |
| Export stock | CEO, admin, accountant, store manager |
| Import stock items | CEO, admin, store manager |

- Designers, production staff, and delivery staff start with no sight of prices, totals, discounts, or payments.
- Customers see their prices, totals, payments, and delivery. They never see cost, profit, the activity log, or internal blocker messages.
- Cost and profit start visible to the CEO, admin, sales, accountant, store manager, and production manager.

The server applies these rules, so a hidden value is never sent to the browser. The permission list and the starting roles are in `src/shared/permissions.ts`.

## Your profile

Everyone signed in, staff or customer, can open **Your profile** by clicking their name in the top bar. It needs no permission and is not in the side menu. The page and its API (`/api/profile`) only ever show and change the person the session belongs to. No route there takes a user id.

| What | Staff | Customer logins |
|---|---|---|
| Display name | Change | Change |
| Password | Change, with the current password | Change, with the current password |
| WhatsApp number | Read only. An admin sets it | Not shown |
| WhatsApp messages | A switch, **I agree to receive WhatsApp messages about my work** | Not shown |
| Stage notices | Read only: the stages the company's rules would tell them about | Not shown |
| Role and permissions | Read only, in plain words, with "(only your own)" where a permission is limited | Not shown |

- `PATCH /api/profile` accepts `name` and `whatsappConsent` only. Anything else, including `phone`, `role`, `title`, `email`, and `active`, refuses the whole request.
- A new password follows the same rules as everywhere else: at least 8 characters, and no more than 72 bytes. A wrong current password answers 403 and keeps the person signed in. A change signs the account out everywhere else and keeps the current session.
- Name changes (old and new name), password changes, and WhatsApp agreement changes go to the audit log (**Access**, **Activity**) with the person as the one who made them. Passwords are never logged, and numbers are masked.
- The profile says only whether the company has linked WhatsApp. The company's number is never sent.

### Upgrading

On start, an older database gains `users.whatsapp_withdrawn_at`, empty for everyone, which records an employee turning messages off. Nothing else changes.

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

## The Customers module

`/office/customers` lists the companies you sell to, and `/office/customers/:id` is one customer's page. There is one Customers entry in the menu, for the CEO, admin, sales manager, and sales executive at the start. Nobody else's menu changes, and the accountant keeps seeing customer names on orders and payments without the page.

- **List.** Search by name, contact, email, phone, or sector, filter by owner (for people who manage all customers) and by status (active, switched off, or all). Filters are kept in the address.
- **Customer page.** The details, the owner, what the customer owes, their orders, their payments, and the activity recorded for them. Money appears only for someone who may see prices. Customer names on the orders list, the order page, and payments link here, but only for someone who may open the page.
- **Owner.** Every customer has one salesperson as owner. A sales executive sees, adds, and edits only their own customers. Someone who manages all customers can choose or change the owner, who must be an active member of staff who can see customers. Changing the owner does not move the customer's earlier orders: they stay with the salesperson who opened them, so the previous owner keeps seeing them in Orders.
- **Switching off.** A customer is never deleted, because orders, payments, and portal logins point to it. **Switch off** keeps all of that and still shows the name everywhere, but the customer cannot get a new order or quotation and is not offered in the new order form. **Switch on** puts it back.
- **Every change** is written to the activity log with the customer as its subject and shows on the customer page. It does not appear on the Access activity tab, which records users, roles, and permissions.

### Permissions

| Key | Meaning | At the start |
|---|---|---|
| `customers.view` | See customers (own or all) | CEO, admin, sales manager, sales executive (own) |
| `customers.create` | Add customers (own or all) | the same |
| `customers.edit` | Edit, switch off, and switch on customers (own or all) | the same |

`customers.edit` is new. When a company starts this version, its template roles that were allowed to add customers are given it, with the same scope. **A company with its own custom roles must grant `customers.edit` itself** (Access, Permissions), to every role that should edit or switch off customers. Until it does, those roles can add and see customers but not change them. Moving a customer to another owner and keeping a duplicate need the "all" scope of `customers.edit` (or `customers.create` when adding).

### Duplicates

Adding or editing a customer is refused when another customer has the same company name (capitals and extra spaces do not count) or the same email (capitals do not count). Customers with no email never clash on email. Switched off customers count, so a closed account cannot be added again by accident. The message names the existing customer and its owner. An edit is checked again only when it changes the name or the email.

Someone with the "all" scope can send `allowDuplicate` (the page offers **Save it anyway**) to keep the duplicate. A sales executive can never override: the setting is refused for the "own" scope.

### Portal logins

A customer login belongs to one company. On the customer page, someone who manages users sees the logins on that company, can move one to another company, can link a login from another company here, and can disable one. A new login is still created under Access by choosing its company.

A customer login is never left without a company. "Unlinking" means moving the login to another company in the same request, or disabling it. A disabled login cannot sign in and keeps its company on record, so enabling it again puts it back. A login can be linked only to an active customer, and only customer logins can be linked. Each change is written to the Access activity tab.

## The Quotations module

`/office/quotations` lists the prices offered to customers, and `/office/quotations/:id` is one quotation. There is one Quotations entry in the menu, after Customers, for the CEO, admin, sales manager, and sales executive at the start. Opening a quotation needs `quotations.view` and `prices.view`. There is no printable sheet and no customer portal view yet.

- **List.** Search by number, customer, owner, notes, or product. Filter by status (including expired), customer, and owner (for people who manage all quotations). Filters are kept in the address.
- **Quotation page.** The lines, net, VAT, and total, the order it became, its activity, and a button for each move the server allows. Cost and profit appear only with `cost.view`, and the server does not send them otherwise.
- **Writing one.** Choose a customer, add products from the catalog (the price starts at the catalog price and can be changed, the cost is always the product's), a discount, notes, and a validity date (two weeks from today if left empty). The discount cannot be more than the value of the products. A quotation is numbered per company, like `QT-2026-00091`. A sales executive can quote only customers on their own book. A switched-off customer cannot be quoted.
- **Owner.** A sales executive sees and writes only their own quotations. Someone who manages all quotations (the "all" scope of `quotations.manage`) can also choose or change the salesperson. A quotation outside someone's reach looks like a missing one.
- **Never deleted.** A quotation is rejected, not removed.

### Status moves

| From | Can move to |
|---|---|
| Draft | Sent, Rejected |
| Sent | Approved, Rejected, back to Draft |
| Approved | Rejected |
| Rejected | Draft (reopen) |
| Converted | nothing |

Converted is reached only by turning the quotation into an order. Every move is written to the quotation's activity.

- **What can be edited.** A draft: everything. Once sent or approved: only the validity date, so an expired quotation can be given more time. A rejected or converted quotation: nothing. To change a sent quotation, take it back to draft first.

### Expiry

Expired is worked out, never stored: a draft, sent, or approved quotation whose validity date is before today. An expired quotation cannot be sent, approved, or converted. It can still be rejected or taken back to draft, and extending its validity ends the expiry. A converted or rejected quotation never shows as expired.

### VAT

The company's VAT rate is frozen on the quotation when it is created, and taken again each time a **draft** is edited. It never changes once the quotation is sent or approved, so a later change to the company's rate does not alter a price already offered. One consequence of the moves above: taking a sent quotation back to draft makes it a draft again, so the next edit takes the company's rate of that day. Quotations that already existed took their order's rate if they became an order, and the company's rate otherwise.

### Turning a quotation into an order

An approved quotation that has not expired becomes an order with **Convert to order** (optional delivery date, two weeks from today if left empty). The order starts at Design with the quotation's customer, salesperson, lines, discount, notes, and VAT rate, so the order total equals the quotation total. It holds the materials its products need, as any new order does. The quotation becomes Converted and links to the order, and the order links back. Both get an activity line.

A quotation becomes an order once. The server refuses a second conversion, and the database refuses a second order on the same quotation. The person converting must be able to convert on that quotation (`quotations.convert`, own or all) and the customer must be active.

### Permissions

| Key | Meaning | At the start |
|---|---|---|
| `quotations.view` | See quotations (own or all) | CEO, admin, sales manager, sales executive (own) |
| `quotations.manage` | Write, edit, and move quotations (own or all) | the same as before |
| `quotations.convert` | Turn an approved quotation into an order (own or all) | the same as before |

`quotations.view` is new. When a company starts this version, its template roles that sell are given it with the same scope. **A company with its own custom roles must grant `quotations.view` itself** (Access, Permissions), to every role that should open quotations, and those roles also need `prices.view`. Until it does, those roles lose the page and the quotation API routes, including converting through `POST /api/orders/from-quotation/:quoteId`.

### Upgrading

On start, a database made before this module is upgraded once. The upgrade stops first, with no change, if any quotation already has more than one order, and lists them. Otherwise it saves a backup of the database file (`giftcity-before-quotations-<time>.sqlite` in the backups folder), rebuilds the quotation tables in one transaction so that Rejected is allowed and each quotation carries its VAT rate, checks that every row came across, and adds the rule that one quotation has at most one order. Nothing is changed if any check fails.

### Quotations API

| Route | Notes |
|---|---|
| `GET /api/quotations` | Filters: `q`, `status` (`draft`, `sent`, `approved`, `rejected`, `converted`, `expired`, `all`), `customer`, `owner` |
| `GET /api/quotations/options` | Today's date, the VAT rate, customers, salespeople, and the catalog for the form |
| `GET /api/quotations/:id` | Lines, money, linked order, activity, and the moves this person can make |
| `POST /api/quotations` | `customerId`, `items[]` (`productId`, `qty`, `unitPrice`), optional `charges[]` (`description`, `qty`, `rate`), `validUntil`, `discount`, `notes`, `salespersonId` |
| `PATCH /api/quotations/:id` | Any of the same fields. Once sent, only `validUntil` |
| `POST /api/quotations/:id/status` | `status`: `draft`, `sent`, `approved`, or `rejected` |
| `POST /api/quotations/:id/convert` | Optional `deliveryDate` |

## The printed invoice

"Print invoice" on an order (and "Download invoice" in the customer portal) prints the client's invoice format on A4: the logo and company block on the left, "INVOICE" with its Arabic word on the right, the customer under "Billed to", a ruled table of lines, the total in words, Total Qty, Sub Total and a boxed Total, a signature line, and a footer with phone, email and registration number, between a burgundy bar at the top and at the bottom. Staff and customers get the same sheet, from the same server answer, so the figures are the same for both.

- **The invoice number.** An order has no invoice number until its invoice is first opened. Then it is given the company's next number for that prefix and year, such as `INV-26-00001`, and the date of that day. Both are stored on the order and never change, and opening the invoice again, or by two people at the same moment, gives the same number. Two orders never share a number, and a number is not reused. If the order is cancelled afterwards, its number stays with it and is not given to another order, but a cancelled order can no longer open its invoice. An order that was cancelled before it ever had one never gets one. Orders from before this version are not renumbered: they get a number the first time their invoice is opened. The prefix is the company's `invoicePrefix`, and the count is separate for each company and year.
- **The year in a number.** With `shortYear` set to `true` in the settings, the invoice number and the Ref line show the year as two digits: `INV-26-00001`, `QT-26-00091`. With it off they show four. The setting applies to the invoice only, so the screens still show `GC-2026-00125`. A number that was already given does not change when the setting does.
- **Ref.** The quotation's number when the order came from a quotation, otherwise the order's own number.
- **Where the details come from.** The company block, signature line, and footer use the company settings: `legalName` (the name line and "For ..."), `address` (a new line prints as a new line), `phone`, `email`, `registrationNo` (printed as written, so enter it as `CR 128469`), `currency`, and `branding.logo` (a PNG, JPEG, or WebP of 200 KB or less). `legalName` is shown nowhere else in the app. Under the customer's name the invoice shows their address, if their record has one, and nothing else.
- **Colours.** The bars, title and totals use `branding.invoiceColor` and the labels and rules use `branding.invoiceAccent`. Either can be left empty, and then the company's main colour and accent are used, so every company gets the same layout in its own colours. The two invoice colours only have to be written like `#5A1420`: they are not checked for contrast, because they are used on paper.
- **Table.** The table is ruled to eight rows. A longer invoice runs onto more pages: the column headings repeat on each page, the bars and the footer print on every page, and the last two lines always go onto the last page with the totals. Rate and Amount show two decimals with no currency; the currency is on the total.
- **Totals.** Total Qty, Sub Total, and the Total in words are always shown. A Discount row and a VAT row appear only when they are above zero. The figures are worked out by the server from the order, the same way as the order's own total, so the invoice total always equals the order total.
- **Amount in words.** In English, with the currency's name: "Qatari Riyals Eight Hundred Forty Only", and with fils, "... and Fifty Dirhams Only". Named for QAR, AED, SAR, USD, EUR, GBP, INR and EGP; another currency writes its hundredths as `50/100`.
- **Not printed.** Paid and pending amounts, the order's instructions, the invoice note setting, and the technique of each line.
- **Fonts.** The sheet is set in Caladea (serif) and DejaVu Sans (the Arabic word), the same fonts as the client's invoice. They are kept in `public/fonts` with their licences and sources (see `public/fonts/README.md`), so the page looks the same on every computer. Printing waits for them to load. Names written in other scripts use the computer's own fonts.
- **Who can open it.** `POST /api/orders/:id/invoice`, for anyone who may see prices on that order: staff with `prices.view`, and a customer for their own orders only. Anyone else is refused, an order outside the person's reach is "not found", and a cancelled order returns an error.

### Setting up Gift City's invoice on the hosted demo

There is no settings screen, and the hosted demo has no seed data, so its company details, logo and colours are sent once with `PATCH /api/settings`. The file `deploy/gift-city-settings.json` holds Gift City's values and logo and no password. Do these steps in a terminal in the project folder (Git Bash on Windows), replacing `YOUR-HOST` with the demo's address. **You type the password yourself**: it is asked for without showing it, and it is not saved in any file.

```sh
read -p "Owner email: " EMAIL
read -s -p "Password: " PW; echo
curl -sS -c cookies.txt -H "Content-Type: application/json" -d "{\"email\":\"$EMAIL\",\"password\":\"$PW\"}" https://YOUR-HOST/api/auth/login
curl -sS -b cookies.txt -X PATCH -H "Content-Type: application/json" --data-binary @deploy/gift-city-settings.json https://YOUR-HOST/api/settings
rm cookies.txt; unset PW
```

1. The first command signs in as the company's owner or admin and keeps the session in `cookies.txt`. It answers with the person's name and the company.
2. The second command sends the settings. It answers with the saved settings, or with a plain message if something was refused (for example "The logo must be 200 KB or smaller.").
3. The last line deletes the session file and forgets the password.
4. Open an order, press **Print invoice**, and check the preview.

To use a different logo, put it at `reference/giftcity-logo.png` and run this once from the project folder before step 2:

```sh
node -e "const fs=require('fs');const f='deploy/gift-city-settings.json';const j=JSON.parse(fs.readFileSync(f,'utf8'));j.branding.logo='data:image/png;base64,'+fs.readFileSync('reference/giftcity-logo.png').toString('base64');fs.writeFileSync(f,JSON.stringify(j,null,2)+'\n')"
```

### Upgrading

On start, an existing database gets two new columns on orders, `invoice_no` and `invoice_date`, and a unique index on the number per company. A copy of the database is saved in `data/backups` first (`giftcity-before-invoice-numbers-<time>.sqlite`). No order is rewritten, and running it again does nothing. This covers the hosted demo, which upgrades the same way when the server starts.

## Charges on orders and quotations

A charge is an extra line on an order or a quotation, such as "Printing charges". It has a description, a quantity and a rate, and its amount is the quantity times the rate. It is not a product: it has no stage, reserves no materials, and has nothing to do with stock, Required materials, production steps, the quality check or packing.

- **Adding one.** The New order form and the quotation form have an **Add charge** button under the products. The first charge is suggested as "Printing charges"; any description can be typed. A form can have up to twenty. A quotation's charges can be changed while it is a draft, like its other lines.
- **In the totals.** The server adds every charge to the Sub Total, so it is in the discount limit, the VAT, the Total, the balance on Payments, the dashboard and the customer's page. A charge has no cost, so it adds to the profit.
- **From a quotation.** The charges are copied into the order when it is made, so the order total equals the quotation total.
- **Where they show.** As a list under the products on the order page and the customer's order page, as rows on the quotation page, and as rows on the printed invoice after the products. On the invoice they count in the Sub Total but not in Total Qty, which counts goods.
- **History.** Each charge adds a line such as "Added charge Printing charges, 100 at 2.50" to the order's history, and on a quotation's conversion to the new order's.
- **Who sees the rate and the amount.** Anyone who may see prices. Someone who may not is shown no charges at all, and the history line is hidden from them too. No new permission: whoever may open orders or write quotations may add charges.
- **Not included yet.** Adding or changing a charge on an order that already exists (there is no edit-order screen, and a changed total after payments or an invoice needs its own rules), and the Excel exports.
- **Upgrading.** Two new tables, `order_charges` and `quotation_charges`, are added when the server starts. No existing column or table changes, so no backup is needed, every existing order and quotation has no charges, and they look and print exactly as before.

### Charges: try it

1. Sign in as the CEO. **Orders**, **New order**: pick a customer and a product, then **Add charge**. The description is filled in as "Printing charges". Type a quantity of 100 and a rate of 2.50. The amount shows 250.00 and the order value goes up by that much. Confirm the order.
2. Open the order: the charge is listed under the items, the total includes it, and the history has "Added charge Printing charges, 100 at 2.50". **Required materials** has not changed.
3. **Print invoice**: the charge is a row after the products. Sub Total and Total include it, and Total Qty is only the products.
4. **Quotations**, **New quotation**: add a product and a charge, save. Send it, approve it, and **Convert to order**: the order has the same charge and the same total.
5. Sign in as someone who may not see prices (the designer): the order shows no charge.

## WhatsApp stage notices



When an order reaches a new stage, the right staff get a WhatsApp message from the company's own number, such as:



> Gift City: Order GC-2026-00125 for ABC Trading Company is now at Design.



Outgoing only. The app never reads, stores, or answers incoming WhatsApp messages. It sends nothing else: no prices, no links, no marketing, no messages to customers. The one other message is the fixed **test message** an admin can send to check a person's setup (see below).



> [!WARNING]

> **Baileys is unofficial.** It links the app to WhatsApp the way WhatsApp Web does. It is not made or supported by WhatsApp, and WhatsApp can block a number it believes is automated. **Use a dedicated number** kept only for these notices: never a personal number or the company's main business number. The provider can later be swapped for the official WhatsApp Cloud API without changing the rest of the app.



### Set it up



| Setting | What it does |

|---|---|

| `WHATSAPP_PROVIDER` | `mock` (the default in development) sends nothing. `baileys` uses a real number. `off` (the default when `NODE_ENV=production`) runs no WhatsApp at all |

| `WHATSAPP_AUTH_KEY` | 32 random bytes in base64. Encrypts each company's WhatsApp session in the database. Needed for `baileys` |



Create the key. This works on Windows, macOS, and Linux:



```bash

node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"

```



Put both settings in a `.env` file in the project folder. `npm run dev` and `npm run start:api` read it, and git ignores it:



```

WHATSAPP_PROVIDER=baileys

WHATSAPP_AUTH_KEY=<the key you created>

```



**Back the key up separately from the database.** Keep it in a password manager or your host's secret store, never next to the database or its backups, and never in git. Someone who has both could take over the linked number. If the key is lost or changed, nothing else is lost: the number shows as logged out, and an admin links it again.



### Run it as one process on an always-on host



Each linked company keeps one long-lived connection to WhatsApp inside the API process. So:



- **Run exactly one API process.** Two processes would open the same session, and WhatsApp would log the number out. Do not run several copies behind a load balancer, and do not use serverless functions (such as Vercel Functions or AWS Lambda), which stop between requests.

- **Use an always-on host**, such as a small virtual machine or a container that restarts itself if it stops. It must be allowed to make outgoing connections to WhatsApp on port 443.

- **Restarts are safe.** On a stop signal, connections close without unlinking. On start, each linked company reconnects a few seconds apart, without a new QR code, and queued notices are sent then.

- In development, `node --watch` restarts the API on every save. That is why the mock is the default there. With `baileys` in development, each save reconnects, but no new scan is needed.



### Host it on your own server (VPS)

For real use on an Ubuntu server, such as a Hostinger VPS, follow [deploy/vps/README.md](deploy/vps/README.md): the service, HTTPS, backups, updates, and a launch checklist.

### Host it on Render

One Render web service runs the API and serves the web app. `render.yaml` describes it. Vercel is not suitable: it has no disk that persists and cannot keep the WhatsApp connection open.

1. Merge to `main`, then in Render choose **New**, **Blueprint**, and pick this repository. A disk needs a paid instance (Starter or above), and a service with a disk runs one instance only, which is what WhatsApp needs.
2. When asked for `WHATSAPP_AUTH_KEY`, paste a key made with the command above. Keep a copy in your password manager.
3. After the first deploy, open the service's **Shell** and create a platform administrator: `npm run platform:admin -- you@example.com "Your Name"`. The password is shown once. Do not run `npm run db:seed` on a live service, which loads the sample companies.
4. There is no platform screen yet, so create the company through the API from your own computer. Replace the address, the platform password and the company details:

   ```bash
   curl -c jar -H "Content-Type: application/json" -d '{"email":"you@example.com","password":"<platform password>"}' https://<your-service>.onrender.com/api/platform/login
   curl -b jar -H "Content-Type: application/json" -d '{"name":"Gift City","slug":"giftcity","owner":{"name":"Owner Name","email":"owner@example.com","password":"<a strong password>"}}' https://<your-service>.onrender.com/api/platform/tenants
   ```
5. Sign in as the company's CEO, open **Access**, then **WhatsApp**, and link the number.

The database and the WhatsApp login live on the disk at `/var/data` (`GIFTCITY_DATA_DIR`). That disk is the only copy: use Render's disk snapshots, and download a copy of the data before big changes. Setting `HOST=0.0.0.0` lets Render reach the server. Locally it stays on `127.0.0.1`.

### A free demo on Render (no disk)

For showing the app to someone, not for real work. Render's free plan has no disk, so the database is lost whenever the service restarts or wakes from sleep. **Demo mode** makes that harmless: when the server starts with `DEMO_MODE=1` and the database has no company, it loads the two sample companies (the same as `npm run db:seed`) and gives Gift City its own invoice details and logo from `deploy/gift-city-settings.json`. A database that already has any company is left exactly as it is, so demo mode cannot replace real data.

1. In Render choose **New**, **Web Service**, pick this repository, and the **Free** instance.
2. Build command: `npm ci --include=dev && npm run build`. Start command: `npm run start:api`.
3. Environment variables: `NODE_ENV=production`, `NODE_VERSION=22.18.0`, `HOST=0.0.0.0`, `DEMO_MODE=1`, and `VITE_DEMO_MODE=1`. The last one is read when the web app is built, and shows the sample accounts on the sign-in page. Add no disk, and do not set `GIFTCITY_DATA_DIR`. Leave `WHATSAPP_PROVIDER` unset, which keeps WhatsApp off in production.
4. Open the address Render gives. The sign-in page lists the sample accounts, one click each, with the password shown.

What to expect:

- **Anyone with the address can sign in** with a sample account, because the password is shown. Put nothing real in it.
- **It forgets.** A free service sleeps after about 15 minutes without a visit. The next visit takes about a minute while it wakes, and everything typed in goes back to the sample data. People are signed out too.
- **No Shell and no real companies.** The platform administrator steps above need the Shell, which the free plan does not have, and a real company needs a disk. For that, use the paid plan in the section above.

Demo mode and `VITE_DEMO_MODE` are off unless you set them, so a normal install behaves as before.

### Link the company's number



1. Sign in as the CEO or admin, and open **Access**, then **WhatsApp**.

2. Click **Link a number**. A QR code appears and changes every 20 seconds or so until it is scanned.

3. On the phone with the dedicated number, open WhatsApp, then **Settings**, **Linked devices**, **Link a device**, and scan the code.

4. The status turns to **Connected**, with the number shown as `•••• 1234`.



| Status | Meaning |

|---|---|

| Not linked | No number. Nothing is queued or sent |

| Connecting | Linking, or reconnecting after a drop. Notices wait in the queue |

| Connected | Notices are sent |

| Logged out | WhatsApp ended the session, or it could not be read. The session is deleted. Link the number again |



After a drop, the app reconnects on its own, waiting longer each time, up to five minutes. **Unlink** logs the number out and deletes the session.



### Who gets a notice



Each staff member needs two things, both set by someone who manages users, in **Access**, **Users**, **Edit**:



- a WhatsApp number with its country code, such as `+974 5551 2345`, and

- agreement to receive WhatsApp messages. An admin can record it with the tick **Employee has agreed to receive WhatsApp messages**, or the employee can turn it on themselves on their [profile](#your-profile). The app records who turned it on and when. A new number clears it, so it is given again for that number.

An employee can turn messages off on their profile at any time. That stops them at once: a notice already queued fails at the moment of sending, and nothing new is queued. Once an employee has turned messages off, **only they can turn them back on**. The admin tick is refused, and the Users form shows **Employee turned off WhatsApp messages** instead of the tick. An admin can still change the number.



The **Who hears about each stage** rules then choose who is told. A company starts with:



| Stage | Who |

|---|---|

| Design | Designers |

| In production | Production staff |

| Ready for delivery | Delivery staff |

| Out for delivery | Delivery staff |

| Delivered | The order's salesperson |



Rules name a role, one person, or the order's salesperson. They can be switched on or off, added, or removed. They follow role ids, so renaming a role changes nothing. Each rule shows how many of the people it names can receive a notice now.



Whatever the rules say, a notice goes only to active staff with a number and agreement who may see that order. A sales executive who sees only their own sales hears only about those. Converting a quotation counts as reaching Design. The same stage is not announced to the same person twice within an hour.



### Checking one person: Can receive now, and a test message

In **Access**, **People**, **Users**, the **Manage** drawer of a staff member shows **Can receive now**, or **Cannot receive now** with the reason in plain words: customer login, account disabled, no number, the person turned messages off, the person has not agreed, WhatsApp not running on this server, or the company's number not linked (or reconnecting). The list's own column is unchanged.

Someone with `whatsapp.manage` (CEO and admin; no new permission) also gets **Send test message**. It sends one fixed line, `Gift City: This is a test message from Order Desk. No action needed.`, with the company's own name and nothing else: no order, price, link, or customer. The result shows right there: **Waiting to be sent**, **Sent**, or **Failed** with the reason. With the mock, the drawer says nothing really leaves the server.

A test is a notice of its own kind in the same queue, so it goes through the same sender as a real notice: the pause between messages, the hourly and daily limits (a sent test counts toward them), the retries, and the checks made again at the moment of sending. It is never sent to someone who has not agreed, has turned messages off, has no number, is disabled, or is a customer login, even if that changed after it was queued. It goes ahead of waiting stage notices, because someone is waiting for it, and is dropped if it cannot go within 10 minutes.

To prevent misuse: one test to the same person every 5 minutes (a failed one counts too), and 10 tests an hour for the whole company. Each test is written to the audit log with who sent it and to whom, the number masked. It appears in **Recent notices** marked **Test message**, and a failed test is not counted in the week's failures.

The first start after this change rebuilds the notices table so a notice can belong to no order. A copy of the database is saved in `data/backups` first, and every existing notice is kept as it was.

### Keeping the number safe



- Messages leave one at a time, with a random pause of 8 to 15 seconds between them.

- Each company has an hourly and a daily limit: 30 and 150 at the start, and at most 60 and 300. Messages over a limit wait.

- Before the first message to a number, the app checks that the number is on WhatsApp.

- Agreement, the number, the account, and sight of the order are checked again at the moment of sending.

- A failed send is tried again after 1 minute, then 5 minutes, then 30 minutes, and then marked failed.

- Anything not sent within 12 hours is dropped and marked failed, because a late stage notice is no use and a burst of old ones looks like spam.



### A stage change is never held up



Notices are added to a queue in the same save as the stage change, and sent afterwards in the background. A missing number, a disconnected session, or a failed send never blocks or slows the stage change. Nothing is queued while the company has no linked number.



To notice a failure, the **WhatsApp** tab's name shows the failures from the last week, such as **WhatsApp (3 failed)**, and **Recent notices** has a **Failed** filter with the reason for each. Finished notices are kept for 30 days.



### Privacy and the logs



- Staff numbers are sent only to people who manage users, in the users list, and to each employee on their own profile. They are not part of anyone's session, order pages, or the activity on orders.

- The WhatsApp tab and the audit log show numbers masked, such as `•••• 2345`.

- The session is encrypted in the database (AES-256-GCM, with a key for each company derived from `WHATSAPP_AUTH_KEY`), never written to files, never sent to a browser, and never logged. The QR code is held in memory only.

- Linking, unlinking, a logout by WhatsApp, rule and limit changes, and number and agreement changes go to the audit log (**Access**, **Activity**). Each message's result is kept with the notice, not in the order's activity.

- Restoring a sample company keeps the WhatsApp link, and resets the rules and the queue. Sample staff start with no numbers.



### Try it



**With the mock** (no phone, nothing is sent): run `npm run dev`, then link a number in **Access**, **WhatsApp**. The mock shows a QR code and counts it as scanned after three seconds. Give a staff member a number and agreement, move an order into a stage they are told about, and the notice appears as **Sent** in **Recent notices**.



**With a real phone:** use a spare SIM with WhatsApp installed, not your own number.



1. Create the key and put `WHATSAPP_PROVIDER=baileys` and `WHATSAPP_AUTH_KEY` in `.env`.

2. Run `npm run dev` and link the spare phone.

3. Give a sample staff member, such as Aisha Khan (Designer), your own number, and tick the agreement.

4. Move an order into Design. The message arrives on your phone within a few seconds.



### WhatsApp API



All need `whatsapp.manage`, except the user change, which needs `users.manage`.



| Route | Notes |

|---|---|

| `GET /api/access/whatsapp` | Status, masked number, QR code while linking, limits, rules, the latest 50 notices, and failures this week |

| `POST /api/access/whatsapp/link`, `unlink` | Links or unlinks the company's number |

| `POST /api/access/whatsapp/test/:userId` | Queues one test message to that person. 409 with the reason when they cannot receive now, 429 during the wait between tests |

| `PATCH /api/access/whatsapp/limits` | `hourly` (1 to 60), `daily` (1 to 300) |

| `PUT /api/access/whatsapp/rules` | `rules[]` (`stage`, `kind`: `role`, `user`, or `sales_owner`, `targetId`, `enabled`). Replaces all rules. At least one |

| `PATCH /api/access/users/:id` | Also `phone` (international form, or `""`) and `whatsappConsent` (true or false), for staff only |



`whatsapp.manage` is new. When a company starts this version, its CEO and admin template roles are given it.



## The Stock and Purchases module

`/office/stock` has four tabs.

| Tab | What it shows | Who can change it |
|---|---|---|
| Materials | On hand (with an **Estimate** mark when it is a guess), reserved, available, damaged, reorder level, buying price, selling price, margin, and the latest movements | `stock.edit`: add and edit materials, count, set an estimate, record damage |
| Bills of materials | What one unit of each product takes | `stock.edit` |
| Bills of materials, Products section | The catalog offered on a new order | `settings.manage`: add and edit products. Read only to others |
| Purchases | Each purchase and how much has arrived | `purchases.manage`: receive and cancel. Raising one also needs `cost.view` |
| Suppliers | Contact details | `purchases.manage` |

The tabs need `stock.view`. Someone with `settings.manage` alone sees the products only. Costs and buying prices are sent only to people with `cost.view`. At the start the CEO, admin, and store manager can change stock and purchases, and the accountant can look.

### Selling price and margin

Each material can have a **Selling price**, shown beside its buying price. It is a **reference price only**: orders and quotations take their price from the product's **Order price** (the Products section), never from the material. A material's edit form lists the products that use it, with their order prices, so the two can be compared. An empty selling price means none is set.

- The selling price is sent and changed only for someone with `prices.view` (and `stock.edit` to change it). The buying price stays behind `cost.view`. No new permission exists. Someone who cannot see prices leaves the selling price as it was when they save.
- **Margin** is the selling price minus the buying price, with its percent of the selling price. It is worked out on the server and sent only to someone with both `cost.view` and `prices.view`. It is empty while there is no selling price, and a negative margin is marked **Below cost**. It is not in the Excel export.
- Both prices are stored in whole hundredths, like all money.

### Estimated stock

A company that does not know its stock yet can enter a guess. It is the same one **On hand** number, marked **Estimate** on the Stock page and in the export, until a count confirms it.

- **Who:** anyone with `stock.edit`. A new material can be added with "This quantity is an estimate" ticked, and any material has an **Estimate** button next to Count.
- **While it is an estimate,** reservations and shortages work as for any quantity: open orders still hold material, and a shortage note on the order adds "(estimated stock)". Receipts, damage, and deliveries change the number and leave the mark on.
- **A count** takes the mark off, even when the count agrees with the record.
- **History:** the movement and the activity log say it in plain words: "Set estimated quantity to 200", "Counted 180, estimate cleared", and for a new item "Opening estimate of 400". They use the same `count` movement kind as other counts, so nothing treats an estimate as a real count: "Count needed" depends only on a negative quantity.
- Import never sets a quantity or the Estimate mark.

### How orders use stock

- Opening an order, or turning a quotation into one, **reserves** the materials its products take.
- Delivering it, by any route, **uses** them: the reservation ends, on hand goes down, and a movement is recorded. Moving the order back out of Delivered puts them back.
- Cancelling it **releases** them without touching the shelf.
- An order is accepted even when stock is short. Short lines are marked on the order and on the Stock page. Goods already made (quality check onwards) keep their material first, then the order due soonest.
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

Gift City starts with one shortage: its mugs are 150 short on order `GC-<year>-00125`. Receiving the open purchase `PO-<year>-00014` clears it. Four of its five materials have a selling price (the gift box board has none), and the polo shirt blanks are an estimate. Pearl Prints starts with no stock.

## Required materials

The **Required materials** page (`/production/materials`) tells the production manager and the store manager what the open orders need of each material. The list itself is read only, and a production manager can ask the store to buy a short material from it (see [Material requests](#material-requests)). Open orders are those not delivered and not cancelled.

- **Permission.** `production.materials`. At the start it goes to the CEO, admin, production manager, and store manager. The page also needs `orders.view`, and it never shows a price, a cost, or a margin, whatever else the person may see. The server refuses the route without the permission, and the menu entry is hidden.
- **Existing companies** are given the permission once, for those template roles they still have, when the server starts. A role the company created itself does not get it; grant it on the Access screen. A choice a company makes afterwards is not undone.
- **Each material** shows Required (the orders shown), On hand, Reserved and Available (all open orders, as on the Stock page), and Short by (all open orders). An estimated item shows the Estimate mark, and its shortage says "(estimated stock)", as in the shortage notes. "Orders" opens the orders and lines that need it, and how much each needs.
- **Required** is worked out from each line's quantity and its product's bill of materials, so it counts orders that have not reserved anything yet. **Short by (all open orders)** is what every open order together needs beyond what is on hand. It is the true shortage and does not change with the filters, which only choose which orders and materials are listed. Short only keeps the materials with a true shortage.
- **Lines with no materials counted** are listed in a warning. They are lines typed over a product, or whose product has no bill of materials. They reserve nothing and are not in the numbers.
- **Filters:** search by order number, stage, delivery date range, and Short only. Short materials come first. They live in the address, so a filtered page can be shared.
- Not included yet: Excel export.

API: `GET /api/required-materials?q=&stage=&from=&to=&short=1`.

## Material requests

A production manager who sees a material is short can ask the store to buy it, and the store manager can order it or decline it. Nothing is bought without the store's answer, and a request never carries a price or a cost.

- **Asking.** On **Required materials**, each material has a **Request** button. The quantity starts at what is short and the date at the earliest delivery that needs the material. A note is optional. Only one request can be open for a material, so once it is asked for the row shows its status instead of the button. The **Request materials** button at the top of the page asks for any material, including one no open order needs yet, and lists only materials not already asked for. Needs the new `materials.request` permission, which goes at the start to the CEO, admin, and production manager. Existing companies are given it once for those template roles they still have, when the server starts, like any new permission.
- **Answering.** **Stock**, **Requests** (needs `purchases.manage`, so the store manager, CEO, and admin) lists every request with a count of those still waiting. **Raise purchase** opens the usual purchase form with the supplier, material, quantity, unit cost, expected date, and a note already filled in, and all of it can be changed. It needs `cost.view`, as any purchase does. **Decline** needs a short reason.
- **Statuses.** Requested, Ordered (a purchase was raised for it), Received, Declined, Cancelled. **Received** is not saved: it is read from the purchase, so it appears when everything on that purchase has arrived. If the purchase is cancelled, the request goes back to Requested so the store can order it again. The person who asked can cancel a request while it is still Requested.
- **Safe together.** The purchase and the link to its request are saved in one step or not at all. Two people asking for the same material, or raising the purchase for the same request, at the same moment make one request or one purchase, and the other is told it is already taken.
- **History.** Each step is written to the activity log under the request's number, such as `MR-2026-00001`. Numbers are per company and year.
- **Upgrading.** The request table is new, so no record is rewritten. Starting the app adds it and nothing else.
- Not included yet: WhatsApp notices for requests, an Excel export of them, one request over several purchases, and a count of waiting requests in the menu (the Requests tab shows it).

API: `GET /api/material-requests` (needs `production.materials` or `purchases.manage`), `POST /api/material-requests` (`stockId`, `qty`, optional `neededBy`, `note`), `POST /api/material-requests/:id/cancel`, `POST /api/material-requests/:id/decline` (`reason`), and `POST /api/material-requests/:id/order` (the same body as `POST /api/stock/purchases`, and the purchase must include the requested material).

## Attendance

Staff check in and out in the **Attendance app**, on their own phone at `/attendance`. The office sees it on **Attendance** (`/office/attendance`). Customers can never use either.

The Attendance app is a separate app from the office one: its own page, sign-in, look, bundle (`src/attendance-app/`) and home screen icon (**Add to Home screen** in the phone's browser). Neither links to the other, and signing in or out of one leaves the other alone. It uses the same accounts and passwords, and the same server and database, so it is down when the server is down. A role that only has `attendance.mark` sees no screens in the office app.

A check in is: sign in, the phone's thumb check (a passkey), **Do you want to check in now?**, then the phone's location. The server decides with its own clock whether the location is inside an office. A refused try saves no attendance, and is listed under **Failed tries**.

### Set it up

1. **Attendance**, **Settings**: check the company time zone, set the start time, grace, weekly days off (Friday only at the start) and holidays, then **Add office**. **Use my current location**, pressed while standing in the office, fills in the coordinates. Add one office for each place, such as the office and the factory. The radius starts at 150 m, and readings less accurate than 100 m are refused.
2. **Attendance**, **Phones**: press **Allow phone setup** for a person. Within 24 hours they open `https://YOUR-HOST/attendance` on their own phone, sign in, and press **Set up this phone**. Each person needs their own account with an email and password.
3. A lost or new phone: **Reset phone**, then they set up again.

### Rules

- One open check in at a time. A second check in on a day is allowed after a check out. Only the first can be late.
- A check out is accepted up to 16 hours after the check in, so night shifts work. After that the day shows **Missed check out** for an administrator to correct.
- **Absent** is shown for working days from the day a person's phone was first set up. Untick **Counted in absences** for someone who should not be listed, such as the owner. Leave requests are not included.
- Corrections need a reason, show on the record, and go to the activity log with the old and new times. Nobody can correct their own attendance, and nothing can be in the future.
- Corrections, phone changes, and setting changes are in **Access**, **Activity log**. Daily check ins and failed tries are not, or they would push everything else out of it.
- Only the office name, the distance, and the accuracy are kept, not the coordinates.

### What it cannot prove

- The thumb check is the phone's own unlock. It may be a fingerprint, a face, or the screen PIN, and the server cannot tell which, or whose finger it was.
- Passkeys can sync through an Apple or Google account to a person's other devices.
- A phone can be made to report a false location. This stops casual cheating, not a determined person.

### Permissions

| Key | Meaning | At the start |
|---|---|---|
| `attendance.mark` | Check in and out | all staff |
| `attendance.view` | See attendance (own or all) | CEO, admin |
| `attendance.manage` | Correct records and allow phones | CEO, admin |
| `attendance.settings` | Offices, hours, days off | CEO, admin |
| `attendance.export` | Export to Excel | CEO, admin |

There is no HR role at the start. Make one under **Access**, **Roles** and tick the keys.

### Settings for the server

Passkeys belong to one web address. The server takes it from `APP_URL`, or from `RENDER_EXTERNAL_URL`, which Render sets itself, so **Render needs no new setting**. On another host, or with your own domain, set `APP_URL=https://your-domain`. **Changing the address means everyone sets up their phone again.** Attendance answers over HTTPS only (or on `localhost`).

### API

| Route | Needs | Notes |
|---|---|---|
| `POST /api/check-in/login`, `logout` | staff with `attendance.mark` | The app's own session, in a cookie sent only to `/api/check-in`. The office cookie opens nothing here, nor the reverse |
| `GET /api/check-in/me` | `attendance.mark` | Your own phone state and last days. No route here takes a user id |
| `POST /api/check-in/phone/options`, `POST /api/check-in/phone` | `attendance.mark` | Set up your phone, while an administrator has allowed it |
| `POST /api/check-in/check/options`, `check/verify` | `attendance.mark` | The thumb check. `action`: `in` or `out`. Answers with a one-time ticket |
| `POST /api/check-in/check` | `attendance.mark` | `ticket`, `latitude`, `longitude`, `accuracy`. A time cannot be sent |
| `POST /api/check-in/check/no-location` | `attendance.mark` | `ticket`, `reason`: `blocked` or `unavailable` |
| `GET /api/attendance/day`, `month` | `attendance.view` | `date`, or `month` and `user` |
| `GET /api/attendance/export.xlsx` | `attendance.export` | The day view's `date`, `q`, `status`, or `month` and `user` |
| `POST /api/attendance/records`, `PATCH .../:id` | `attendance.manage` | Times as `HH:MM`, and a `reason` |
| `GET /api/attendance/refused`, `people`; `POST people/:id/allow-phone`, `reset-phone`; `PATCH people/:id` | `attendance.manage` | |
| `GET`, `PATCH /api/attendance/settings`; `POST`, `PATCH`, `DELETE .../offices` | `attendance.settings` | The time zone also needs `settings.manage` |

### Sign-in limit

After 5 tries that did not succeed for one email from one device, further tries wait 30 seconds. It never locks an account, and a sign-in that works is never counted.

### Upgrading

On first start a copy of the database is saved (`data/backups/giftcity-before-attendance-<time>.sqlite`), and new tables are added. Nothing is rewritten. Each company's template roles are given the new permissions once, and staff roles a company made itself are given `attendance.mark`.

### The demo

In [demo mode](#a-free-demo-on-render-no-disk) each sample company has its time zone, one office named **Sample office (change me)**, and phone setup open for all staff for 24 hours. **The sample office is at made-up coordinates in Doha (25.2854, 51.5310). Change it to the real office** under **Attendance**, **Settings**, or every check in will say you are outside. A free host forgets offices, records, and phones when it sleeps, and the sample logins are public, so anyone can set up or reset a sample person's phone.

### Testing by hand

**1. A virtual phone, in Chrome on your computer.**

1. Run `npm run dev` (run `npm run db:seed` first if the database is empty) and sign in as `yousef@giftcity.qa`.
2. **Attendance**, **Settings**: set the time zone to `Asia/Qatar` if it is empty, and add an office at `25.2854`, `51.531`, radius 150.
3. **Attendance**, **Phones**: **Allow phone setup** for Ravi Menon.
4. Open a second tab at `http://localhost:5173/attendance`. The two sign-ins are separate, so you stay signed in to the office in the first. Open DevTools (F12), then the three dots, **More tools**, **WebAuthn**. Tick **Enable virtual authenticator environment** and add one: protocol `ctap2`, transport `internal`, with **Supports resident keys** and **Supports user verification** ticked. Keep DevTools open.
5. Sign in as `ravi@giftcity.qa` and press **Set up this phone**.

If Vite prints a port other than 5173, set `APP_URL` to that address and restart, or every passkey check fails.

**2. A location on localhost.**

1. In DevTools, three dots, **More tools**, **Sensors**. Under **Location** choose **Other**, and enter latitude `25.2854`, longitude `51.531`, and accuracy `10`. Chrome fills in 150, which the app refuses as too weak.
2. **Check in**, **Yes**, and allow the location. It saves. **Check out** the same way.
3. Latitude `25.3000`: the page says you are outside the office. See it under **Failed tries**.
4. In the site settings (the icon left of the address) block **Location**: the page says location is blocked.
5. In the WebAuthn panel, remove the virtual authenticator and press **Check in**. Close the passkey window the browser opens: the page says the passkey was cancelled.

6. Set **Accuracy** to `400` and check in: the page says the location signal is weak.

**3. A real phone, on the hosted site.** Passkeys need HTTPS and a real address, so a phone cannot use your computer's `localhost`.

1. Deploy, sign in as the admin, and under **Settings** stand in the office and use **Use my current location** (or edit the sample office).
2. **Phones**: allow setup for yourself or a test person. On the phone, open `/attendance`, sign in, and set up.
3. Check in and out inside. Walk well outside and try again. Turn location off and try again. Press Cancel at the thumb check.
4. **Reset phone** and set up again.

## The dashboard

The **Dashboard** (`/dashboard`) is a page of key numbers and charts from the live records. It is first in the menu for those who may open it, and it is never where anyone lands: the CEO still lands on Orders, and the admin on Access.

- **Permission.** `dashboard.view`, held at the start by the CEO and admin. Existing companies are given it once, for those template roles they still have, when the server starts. A role the company created itself must be granted it by an owner.
- **What a role is given.** Each part also needs its own permissions, and a part that is not allowed is left out of the server's answer, so no figure for it ever reaches the browser:
  - orders (open, late, delivered this month, open orders by stage, orders created per month, on time delivery, late orders): `orders.view`;
  - money collected, payments by method, total owed, who owes most, ageing of dues: `orders.view`, `prices.view`, and `payments.view`;
  - top customers and sales by salesperson: `orders.view` and `prices.view`;
  - quotations waiting and the quotation chart: `quotations.view`;
  - short materials and stock below its reorder level: `stock.view`.
  - Costs, profit, and margins are never on this page.
  - Someone limited to their own orders or quotations sees figures for those only.
- **Definitions.**
  - "Today" and "this month" follow the company's time zone.
  - Owed is the unpaid balance of orders that are not cancelled. Ageing counts the days since the order was made.
  - Top customers, sales by salesperson, and orders created use the last 12 months, and leave out cancelled orders.
  - On time delivery compares the date an order was delivered with the date promised, for orders delivered in the last 12 months. Delivered orders with no delivery date recorded cannot be judged, so the page says how many were left out.
  - The quotation chart is a snapshot of today, not a trend, because quotations do not keep a history of their status. The conversion rate is the share of quotations that left draft that became orders. A sent quotation past its date counts as expired.
  - Short materials use the same rule as Required materials: every open order against what is on hand.
- **Live.** The page asks again every 30 seconds. It stops while the browser tab is hidden and refreshes once when the tab is shown again, and has a Pause switch. It shows when the server worked the numbers out, in the company's time zone. If a refresh fails it keeps the last numbers and says so.
- **Kept briefly.** The server keeps each answer for 10 seconds, for one company and one set of permissions, so several people do not make it add everything up each time. Any change to that company's records throws the kept answer away. Answers are never shared between companies or between different sets of permissions.
- **Charts** are drawn as SVG, with the values written next to what they measure and a table of the same numbers for screen readers. They need no library.
- API: `GET /api/dashboard`.
- Not included yet: a date range picker, Excel or PDF export, alerts, targets, per-salesperson views, and dashboards for other roles.

## Excel import and export

### Export

Orders, Payments, Customers, and Stock each have an **Export to Excel** button. The file holds what the person sees on that screen: the same scope (an own-scope person gets only their own records) and the filters the screen has set. Columns with prices or costs are left out for someone who may not see them: the stock export has Buying price for `cost.view` and Selling price for `prices.view`, and an **Estimate** column (Yes or No) for everyone who may export. Margin is not exported. Money is a real number in the company's currency, and dates are real dates. Text that Excel would run as a formula (starting with `=`, `+`, `-`, `@`, a tab, or a line break) is written with a leading apostrophe; a phone number such as `+974 5551 2345` is left as it is.

Each export writes one entry in Access → Activity log: which list, how many rows, and who. It never holds names, filters, or cell values.

### Import

Customers and Stock have an import drawer: download the template, fill it, choose the file, read the preview, then confirm.

- **Nothing is saved before confirm.** The preview counts new, updated, unchanged, and problem rows, lists what each update changes, and gives each problem in plain words. **Download rows with problems** gives an Excel file of only those rows, with the reason.
- **Confirm saves every good row or none.** It checks the same file again in one transaction. If the records changed since the preview, nothing is saved and the drawer shows the new preview.
- **The screen's rules apply to every row**, with the same scope and checks as adding or editing by hand.
- **A blank cell leaves that detail as it is.**
- **One audit entry per import**, with the counts only, takes the place of one activity line per record.
- **Customers** match an existing customer by company name (capitals and spacing aside) or email, never by phone. A row that matches two customers is a problem, and so are two rows that name the same customer. Owner email is read only for someone who manages all customers.
- **Stock items** match by code, capitals aside. Quantities are never read: On hand, Estimate, Reserved, and Damaged are ignored, and a new item starts with nothing on hand and is not an estimate. Buying price is read only for someone who may see costs, and Selling price only for someone who may see prices. A blank cell leaves a price as it is, so import cannot clear one.
- **Numbers Excel stored for phones and codes** are read as their digits. If Excel already dropped a leading zero or rounded digits away, that row is a problem that says so.
- **A customers or stock export imports back unchanged**, with no new rows, updates, or problems.

### Files that are refused

Only `.xlsx` files up to 2 MB, at most 2,000 rows and 30 columns. Files with formulas, macros, ActiveX, embedded objects, or links to other workbooks are refused, and so is a file that unpacks to more than 20 MB. The first sheet is read, and its first row must be the headers.

### Upgrading

The six new permissions are offered once to companies that already exist, with the starting roles above. Nothing else in the database changes.

### Excel API

| Route | Notes |
|---|---|
| `GET /api/orders/export.xlsx` | The Orders screen's filters: `q`, `stage`, `pay`, `late`, `cancelled` |
| `GET /api/payments/export.xlsx` | `q`, `from`, `to`, `method`, `customer` |
| `GET /api/customers/export.xlsx` | `q`, `owner`, `status` |
| `GET /api/stock/export.xlsx` | Materials |
| `GET /api/{customers,stock}/import/template.xlsx` | The template, with a sheet that explains each column |
| `POST /api/{customers,stock}/import/preview` | The `.xlsx` file as the body. Saves nothing |
| `POST /api/{customers,stock}/import/errors.xlsx` | The same file. Answers with the rows that have problems |
| `POST /api/{customers,stock}/import/confirm?new=&update=&error=` | The same file, with the preview's counts. `409` if they no longer match |

## API

Sign in first. Passwords are stored as bcrypt hashes, and the session is an httpOnly cookie. Every route below works inside the signed-in person's company.

| Route | Notes |
|---|---|
| `POST /api/auth/login` | `email`, `password` |
| `POST /api/auth/logout` | Ends the session |
| `GET /api/auth/me` | The signed-in user, their permissions, and their company's settings |
| `GET /api/orders` | Filters: `search`, `stage`, `payment` (`unpaid`, `partial`, `paid`), `from`, `to` (order date, `YYYY-MM-DD`) |
| `GET /api/orders/options` | Customers, salespeople, and the products for a new order |
| `GET /api/orders/:id` | Items, money, payments, delivery, activity, and what blocks the next stage |
| `POST /api/orders` | `customerId`, `deliveryDate`, `items[]` (`name`, `qty`, `unitPrice`, `unitCost`), optional `charges[]` (`description`, `qty`, `rate`), `salespersonId`, `discount`, `vatRate`, `instructions`, `address`, `productionTeam`, and per item `productId`, `category`, `technique` |
| `PATCH /api/orders/:id` | `deliveryDate`, `discount`, `vatRate`, `instructions`, `address`, `productionTeam`, `artworkStatus`, `artworkNote`, `items[]` (`id`, `stage`), `qc`, `delivery` |
| `POST /api/orders/:id/payments` | `amount`, `method`, optional `date`, `note` |
| `POST /api/orders/:id/advance` | Moves one stage. Optional `from`, the stage you expect the order to be at |
| `POST /api/orders/:id/deliver` | Driver and proof, then closes the order |
| `POST /api/orders/:id/override-stage` | `stage` |
| `POST /api/orders/from-quotation/:quoteId` | The quotation must be approved |
| `POST /api/orders/:id/cancel` | `reason` |
| `POST /api/orders/:id/invoice` | Gives the order its invoice number and date the first time, and returns the invoice: number, date, reference, customer, lines, money |
| `GET /api/payments` | Totals, orders with a balance, and every payment |
| `POST /api/orders/:id/payments/:paymentId/void` | `reason` |
| `GET /api/stock` | Products, and for those who may see stock: materials, movements, purchases, and suppliers. Every change below answers with the same |
| `POST /api/stock/materials`, `PATCH .../:id` | `sku`, `name`, `unit`, optional `reorderLevel`, `supplierId`, `purchasePrice`, `sellingPrice` (a number, or `null` to clear it), and for a new one `openingCount` and `openingEstimate` |
| `POST /api/stock/materials/:id/count` | `counted`, `from` (the quantity on record when counting), optional `note` |
| `POST /api/stock/materials/:id/estimate` | `qty`, `from` (the quantity on record), optional `note`. Marks the quantity as an estimate |
| `POST /api/stock/materials/:id/damage` | `qty`, optional `note` |
| `POST /api/stock/products`, `PATCH .../:id` | `name`, `qty`, optional `category`, `technique`, `unitPrice`, `unitCost` |
| `PUT /api/stock/products/:id/materials` | `materials[]` (`stockId`, `qty`) |
| `POST /api/stock/suppliers`, `PATCH .../:id` | `name`, optional `contact`, `phone`, `email`, `category` |
| `POST /api/stock/purchases` | `supplierId`, `lines[]` (`stockId`, `qty`, `unitCost`), optional `expectedOn`, `note` |
| `POST /api/material-requests/:id/order` | The same body, for a purchase raised from a request. The purchase must include the requested material |
| `POST /api/stock/purchases/:id/receive` | `lines[]` (`lineId`, `qty`, `from`: how much had already arrived) |
| `POST /api/stock/purchases/:id/cancel` | Stops waiting for the rest |
| `GET /api/customers` | Optional `q`, `owner`, `status` (`active`, `inactive`, `all`; active by default). Customers this person may see |
| `GET /api/customers/:id` | One customer with their orders, payments, what they owe, and activity |
| `POST /api/customers` | `company`, `contact`, `phone`, optional `email`, `address`, `sector`, `salespersonId`, `allowDuplicate` |
| `PATCH /api/customers/:id` | Any of the fields above, and `active` |
| `PUT /api/access/users/:id/customer` | `customerId`. Links a customer login to a company, or moves it |
| `POST /api/access/users/:id/unlink-customer` | Either `customerId` (move it) or `disable: true`, never both and never neither |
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
| `server/whatsapp/` | WhatsApp stage notices: the provider interface, the Baileys and mock providers, the connections, the queue, and the sender |
| `src/pages/`, `src/components/` | Screens |
| `src/domain.ts`, `src/mutations.ts` | Business rules, used by the server |
| `src/shared/` | Permissions, settings, and API types, used by both sides |
| `server/excel.ts`, `server/importer.ts` | Reading and writing Excel files safely, and the import flow shared by Customers and Stock |
| `tests/` | Vitest and Supertest tests for separation between companies, access, upgrades, totals, payments, stock, blockers, sign-in, and Excel |

### Moving to Postgres later

Routes call an asynchronous repository, and only `server/data/sqlite.ts` is specific to SQLite. A Postgres move needs a new adapter with the same `Driver` shape (rewriting `?` placeholders), a schema run, and a data copy. `migrate.ts`, `stock-upgrade.ts`, `upgrade.ts`, and `report.ts` are SQLite tools and would not be carried over. Postgres row-level security can be added as a second guard.

## Not built yet

- Billing, public sign-up, and custom domains. Companies already have a plan, status, and short name, and creating a company is one function a sign-up page can call.
- Screens for company settings and platform administration. The time zone alone can also be set under **Attendance**, **Settings**.
- Home pages for each role, and screens for expenses, tasks, reports, and alerts. There is one **Dashboard** of figures. Some data for the missing screens is seeded. Supplier expenses are recorded when goods are received, and nothing lists them yet.
- Undoing a receipt, deleting materials, products, or suppliers, and fractional quantities.
- A screen to change an order's discount, VAT rate, delivery date, instructions, address, or production team after it is made. The API can.
- Deleting roles, users, or companies. Users are disabled and companies suspended instead.
- Password reset by email. Someone who manages users sets a new one.
- The official WhatsApp Cloud API as a provider, and running WhatsApp across more than one process.
- There are no refunds, and a voided payment cannot be restored.
- A cancelled order cannot be reopened.
- The session cookies are marked `Secure` only when `NODE_ENV=production`, so a real server must set it.
