# Put Order Desk on a Hostinger VPS

> **Change the address first:** this guide uses `erp.example.com`. Wherever you see it, type your own address instead. On the server it goes in two files: `/etc/order-desk/env` (`APP_URL`) and `/etc/caddy/Caddyfile`.

This guide is for one company (Gift City, QAR) on one Ubuntu server, for real use. Do the steps in order. It assumes you have never used a server.

## Three rules for the server

> **Never set `DEMO_MODE` or `VITE_DEMO_MODE` on the server.** `DEMO_MODE` loads the sample companies. `VITE_DEMO_MODE` puts the sample accounts and their password on the sign-in page.
>
> **Never run `npm run db:seed` on the server.** It loads sample companies whose password is public. The app's log says "No companies yet. Run: npm run db:seed" before your company exists. Ignore that line and follow this guide.
>
> **Run one copy of the app only.** Two copies would share the WhatsApp login.

## Words used here

- **Your PC**: your own computer. Commands marked "on your PC" go in PowerShell.
- **The server**: the Hostinger VPS. All other commands go in its terminal.
- `sudo` runs a command with full rights. It asks for your password.
- `nano file` edits a file. Save with `Ctrl+O` then `Enter`, leave with `Ctrl+X`.
- `YOUR_SERVER_IP` is the number Hostinger shows for your server. Do not write it, or any password or key, into this repository. The repository is public.

## What you need

- A Hostinger VPS with **Ubuntu 24.04** (the plain system, without a control panel). 2 GB of memory or more is comfortable.
- A domain or subdomain that you control.
- A password manager, to keep the passwords and the WhatsApp key.
- A spare phone number for WhatsApp. Never your own or the company's main number: WhatsApp can block a number it thinks is automated.

## 1. First login

In Hostinger's panel (hPanel), open your VPS. Note its IP address and set the root password. Then, on your PC:

```powershell
ssh root@YOUR_SERVER_IP
```

Answer `yes` to the question about the fingerprint, and type the password. Nothing shows while you type it.

## 2. Update the server and make your own user

`root` can break anything, so you will not use it for daily work.

```bash
apt update && apt upgrade -y
adduser deploy
usermod -aG sudo deploy
```

`adduser` asks for a password. Make a long one and save it in your password manager.

## 3. SSH keys

A key is a file on your PC that replaces the password. On your PC, in a **new** PowerShell window:

```powershell
ssh-keygen -t ed25519
type $env:USERPROFILE\.ssh\id_ed25519.pub | ssh deploy@YOUR_SERVER_IP "mkdir -p .ssh && chmod 700 .ssh && cat >> .ssh/authorized_keys && chmod 600 .ssh/authorized_keys"
ssh deploy@YOUR_SERVER_IP
```

Press `Enter` to accept the file name, and give the key a passphrase. The last command must log you in without asking for the server password.

**Only after that works**, turn off password login and root login. Keep this window open.

```bash
printf 'PasswordAuthentication no\nPermitRootLogin no\n' | sudo tee /etc/ssh/sshd_config.d/00-order-desk.conf
sudo systemctl restart ssh
sudo sshd -T | grep -E '^(passwordauthentication|permitrootlogin)'
```

Both lines must end in `no`. Now open another new window on your PC and check that `ssh deploy@YOUR_SERVER_IP` still works. If it does not, delete the file `00-order-desk.conf` in the window you kept open and restart `ssh` again. (Hostinger's panel also has a browser terminal if you are locked out.)

From here on, log in as `deploy`.

## 4. Firewall

Only three ports are open: 22 (your login), 80 and 443 (the website). Allow 22 **before** turning the firewall on.

```bash
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
sudo ufw status
```

If you also use the firewall in Hostinger's panel, allow the same three ports there.

## 5. Install Node 22 and the tools

On a server with 2 GB of memory or less, add swap space first, so the build does not run out of memory:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

Then install. The app needs Node **22.18 or later**.

```bash
sudo apt install -y git curl cron openssl tmux build-essential python3
curl -fsSL https://deb.nodesource.com/setup_22.x -o nodesource_setup.sh
sudo -E bash nodesource_setup.sh
sudo apt install -y nodejs
node -v
```

## 6. Put the code on the server

The app runs as its own user, `orderdesk`, which cannot log in and has no `sudo`.

```bash
sudo useradd --system --create-home --home-dir /home/orderdesk --shell /usr/sbin/nologin orderdesk
sudo install -d -o orderdesk -g orderdesk -m 755 /opt/order-desk
sudo install -d -o orderdesk -g orderdesk -m 700 /var/lib/order-desk /var/backups/order-desk
sudo -u orderdesk -H git clone https://github.com/Mahammadansar/giftcityerp /opt/order-desk
```

| Folder | What it holds |
|---|---|
| `/opt/order-desk` | The code. It comes from GitHub, so never edit it on the server |
| `/var/lib/order-desk` | **The database**, `giftcity.sqlite`: every record, the logo, and the WhatsApp login (encrypted). Also the copies the app makes before it upgrades the database |
| `/var/backups/order-desk` | The daily backups |
| `/etc/order-desk/env` | The settings and the WhatsApp key |

There are no separate WhatsApp login files. The login is inside the database.

## 7. Build

```bash
cd /opt/order-desk
sudo -u orderdesk -H npm ci --include=dev
sudo -u orderdesk -H npm run build
```

`--include=dev` is needed: the tools that build the web pages are in that group.

## 8. The settings file

```bash
sudo install -d -m 755 /etc/order-desk
sudo install -m 640 -o root -g orderdesk /opt/order-desk/deploy/vps/order-desk.env.example /etc/order-desk/env
openssl rand -base64 32
sudo nano /etc/order-desk/env
```

In the file:

- Change `APP_URL` to `https://erp.example.com` (your address).
- Paste the line that `openssl` printed after `WHATSAPP_AUTH_KEY=`.
- **Save that same key in your password manager now.** The launch checklist asks you to write down where it is.

Choose the address with care. Phone check in is tied to it, so changing it later means every phone is set up again.

## 9. Start the service

```bash
sudo install -m 644 /opt/order-desk/deploy/vps/order-desk.service /etc/systemd/system/order-desk.service
sudo systemctl daemon-reload
sudo systemctl enable --now order-desk
systemctl status order-desk
curl -i http://127.0.0.1:3001/api/auth/me
```

The status must say `active (running)`, and `curl` must answer `401` ("Sign in to continue"). That is correct: the app is up and nobody is signed in. Press `q` to leave the status screen.

The service starts again by itself after a failure or a reboot. Its messages are in `sudo journalctl -u order-desk -n 50`.

## 10. Point the domain

Where your domain's DNS is managed (for Hostinger: **Domains**, your domain, **DNS**), add an **A record**:

- Name: `erp` (for `erp.example.com`)
- Value: `YOUR_SERVER_IP`

If there is an `AAAA` record for the same name that does not point to this server, delete it, or HTTPS will fail. Wait until this prints your server's IP (minutes, sometimes hours):

```bash
getent ahostsv4 erp.example.com
```

## 11. HTTPS with Caddy

Install Caddy:

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
sudo apt update
sudo apt install -y caddy
```

Give it the app's file, put your address in it, and restart:

```bash
sudo cp /opt/order-desk/deploy/vps/Caddyfile /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl restart caddy
```

Check it, from your PC:

- Open `https://erp.example.com`. The sign-in page shows with a padlock. It lists **no** sample accounts.
- Open `http://erp.example.com`. It moves to `https` by itself.
- Open `https://erp.example.com/api/platform/me`. It must show **"404" / an empty page**, not a message about signing in.

If there is no padlock, read `sudo journalctl -u caddy -n 50`. The usual causes are DNS not ready yet, or ports 80 and 443 closed.

## 12. Platform administrator

This account creates companies. It has no screen, and it can only be used from inside the server. On the server:

```bash
cd /opt/order-desk
sudo -u orderdesk node --env-file=/etc/order-desk/env server/platform-cli.ts you@example.com "Your Name"
```

Use your own email. It prints a password **once**: save it in your password manager.

Always run it exactly like this. `npm run platform:admin` does not read the settings file, and would make the account in the wrong database.

## 13. Create the company (currency and time zone first)

Do this **before** anyone enters an order, a payment, or a check in. The currency cannot change once money is recorded, a new company starts with **no time zone**, and nobody can check in without one.

```bash
bash /opt/order-desk/deploy/vps/create-company.sh /opt/order-desk/deploy/gift-city-settings.json
```

It asks for:

- the platform administrator's email and password (step 12),
- the company name: `Gift City`, and a short name: `gift-city`,
- the currency: press `Enter` for `QAR`,
- the owner's name, email, and a password.

Then it sends Gift City's details from `deploy/gift-city-settings.json`: legal name, address, phone, email, registration number, `QAR`, time zone `Asia/Qatar`, invoice numbering, and the logo and colours. **The last lines must say `Currency: QAR. Time zone: Asia/Qatar.`** Check that before going on.

### Other company settings

There is no settings screen. The settings file above does not set VAT (it starts at 0), production teams (only "Unassigned"), delivery areas, or manufacturing techniques, and the order numbers start with `ORD`. To change any of them, run this **on your PC** in Git Bash, with only what you want to change:

```bash
read -r -p "Owner email: " EMAIL; read -r -s -p "Password: " PW; echo
curl -sS -c cookies.txt -H "Content-Type: application/json" -d "{\"email\":\"$EMAIL\",\"password\":\"$PW\"}" https://erp.example.com/api/auth/login
curl -sS -b cookies.txt -X PATCH -H "Content-Type: application/json" -d '{"teams":["Unassigned","Printing"],"quoteTeam":"Unassigned","areas":["Doha","Al Wakrah"],"vatRate":0,"orderPrefix":"GC"}' https://erp.example.com/api/settings
rm cookies.txt; unset PW
```

The [main README](../../README.md#settings) lists every setting. (A password with `"` or `\` in it breaks the first command.)

## 14. People

Sign in at `https://erp.example.com` with the owner account.

1. **Create two admin accounts.** There is **no email password reset**. If someone forgets their password, another person who manages users must set a new one. Under **Access**, **Users**, add a second person with the **Admin** role, so that the owner and the admin can each reset the other. Use two real people's emails. If both lose their passwords, nothing in the app brings the company back.
2. Add each staff member with their own email, a role, and a temporary password.
3. Ask each person to sign in, click their name at the top, and change the password.

Customers and stock items can be brought in from Excel on the **Customers** and **Stock** pages.

## 15. Attendance

1. **Attendance**, **Settings**: check the time zone says `Asia/Qatar`. Set the start time, weekly day off and holidays.
2. Add the office with its real latitude and longitude, and a radius in metres. Nobody can check in without an office.
3. **Access**, **Roles**: check that each staff role has the permission to check in.
4. **Attendance**, **Phones**: press **Allow phone setup** for a person. Within 24 hours they open `https://erp.example.com/attendance` on their own phone, sign in, and press **Set up this phone**.

## 16. WhatsApp

1. Put WhatsApp on the spare phone, with the spare number.
2. In the app: **Access**, **WhatsApp**, link the number, and scan the code from that phone (**Linked devices**).
3. In **Access**, **Users**, give each person who should get messages a WhatsApp number and record their agreement (or they agree on their profile page).
4. Choose who hears about each stage, then send a test message.

This uses an unofficial connection (Baileys). WhatsApp can block the number.

## 17. Backups

### Daily backup

```bash
sudo install -m 644 /opt/order-desk/deploy/vps/order-desk-backup.cron /etc/cron.d/order-desk-backup
sudo -u orderdesk bash /opt/order-desk/deploy/vps/backup.sh
sudo bash /opt/order-desk/deploy/vps/restore-test.sh
```

The second line makes a backup now. The third starts a throwaway copy of the app on that backup and must end with **PASSED**. Run it once a month.

Backups are made with `VACUUM INTO`, the method the app itself uses, which is safe while the app is running. **Never copy the live `giftcity.sqlite` by hand.** The server runs the backup every night at 22:00 server time and keeps 14 days. Run `timedatectl`: if the time zone is `UTC`, that is 01:00 in Qatar. If it is something else, change the hour (the `22`) in `/etc/cron.d/order-desk-backup`. Check it with `sudo journalctl -t order-desk-backup`.

### A second copy on Google Drive (recommended)

A backup on the same server is lost with the server. `rclone` copies each one to Google Drive.

1. Make your own Google **client ID** first, following <https://rclone.org/drive/#making-your-own-client-id>. rclone's shared one is being retired during 2026. In Google's console, press **Publish app** under **Audience**: while the app is left in "Testing", the sign-in stops working after a week and backups stop reaching Drive.
2. Install rclone on the server **and** on your PC, from <https://rclone.org/install/>. On the server: `sudo apt install -y unzip && curl https://rclone.org/install.sh | sudo bash`
3. On the server: `sudo -u orderdesk -H rclone config`
   - `n` for a new remote, name it `gdrive`, storage type `drive`.
   - Paste your client ID and secret.
   - Scope: `drive.file` (rclone then sees only the files it made).
   - "Use auto config?" (or "Use web browser"): **n**. It prints an `rclone authorize ...` command. Run that on your PC, sign in to Google in the browser, and paste the result back into the server.
4. Put this in `/etc/order-desk/env`: `BACKUP_RCLONE_TARGET=gdrive:order-desk-backups`
5. Run `sudo -u orderdesk bash /opt/order-desk/deploy/vps/backup.sh`. It must end with `Copied to gdrive:order-desk-backups`, and the file must be in your Drive.

**Look in the Drive folder once a week** and check that there is a file from last night. A failed copy is only reported in `sudo journalctl -t order-desk-backup`; nobody is told.

A backup holds the company's records and password hashes, so keep that Drive folder private. For more protection, make an rclone [`crypt`](https://rclone.org/crypt/) remote over the Drive folder and use it as the target. Keep its passwords in your password manager, or the backups cannot be read.

The WhatsApp key is **not** in the backups. It is in `/etc/order-desk/env` and your password manager.

### Restoring

```bash
sudo ls /var/backups/order-desk/
sudo bash /opt/order-desk/deploy/vps/restore.sh /var/backups/order-desk/order-desk-YYYYMMDD-HHMMSS.sqlite
```

Everything entered after that backup is lost. The database that was there is moved into a `replaced-...` folder inside `/var/lib/order-desk`; delete that folder once you are sure.

On a **new** server: do steps 1 to 11, put the **same** `WHATSAPP_AUTH_KEY` in the settings file, download the backup, and restore it. Skip steps 12 and 13.

## 18. Test before the client uses it

Use a test company (step 13 with made-up details is fine). Companies cannot be deleted, which is why the launch checklist wipes the data afterwards.

- [ ] HTTPS works, and `https://erp.example.com/api/platform/me` shows 404.
- [ ] Sign in, add a customer, make an order, take a payment, move the order to Delivered, and print the invoice.
- [ ] Link WhatsApp and send a test message.
- [ ] Set up a real phone and check in and out at the office.
- [ ] `sudo reboot`. After two minutes the app answers again and WhatsApp is still connected.
- [ ] Run a backup and `restore-test.sh`.
- [ ] Rehearse going back from a failed update: `sudo bash /opt/order-desk/deploy/vps/update.sh --test-rollback`. It ends with "The update was undone. The old version is running."

## 19. Updating

```bash
tmux new -s update
sudo bash /opt/order-desk/deploy/vps/update.sh
```

Do not press `Ctrl+C` while it runs. `tmux` keeps the update running if your connection drops. To get back to it, log in again and type `tmux attach -t update`. Type `exit` when you are done.

It takes the latest `main` from GitHub, installs, builds, restarts, and checks. The app is **down for a few minutes**, so run it outside office hours. It backs up the database first. If anything fails, it puts the old code and that database back. Everything it prints is also kept in `/var/log/order-desk-update.log`.

**If an update was cut off** (the server restarted, or it was stopped by hand), build again and restart:

```bash
cd /opt/order-desk
sudo -u orderdesk -H npm ci --include=dev
sudo -u orderdesk -H npm run build
sudo systemctl restart order-desk
```

If the app still does not start, restore the newest `before-update-...` backup (step 17) and read `sudo journalctl -u order-desk -n 50`.

`update.sh` does not copy the service file, the Caddyfile, or the cron file. If an update changes one of them, repeat that step (9, 11, or 17).

Also update Ubuntu now and then: `sudo apt update && sudo apt upgrade`, then `sudo reboot` if it asks.

## Moving your demo data (optional)

**Start clean unless you have a real reason not to.** The sample companies use the password `giftcity`, which anyone can read in the public repository. A sample company has a **Restore sample books** button that replaces its orders with made-up ones. Made-up companies and records cannot be deleted.

If you still want your local data:

1. On your PC, unlink WhatsApp if it is linked (**Access**, **WhatsApp**), then stop the app. In the project folder: `node deploy/vps/backup-db.mjs data/giftcity.sqlite data/demo-copy.sqlite` (the `data` folder is never committed).
2. Copy it up: `scp data/demo-copy.sqlite deploy@YOUR_SERVER_IP:demo-copy.sqlite`
3. On the server: `sudo bash /opt/order-desk/deploy/vps/restore.sh ~/demo-copy.sqlite && rm ~/demo-copy.sqlite`
4. Change **every** password, disable accounts that are not real people, and link WhatsApp again.

This replaces everything on the server, including the platform administrator.

## Security list

- **No secrets in the repository.** Passwords, keys, your server's IP and the real settings file stay on the server and in your password manager. `deploy/gift-city-settings.json` holds business details and no password.
- **Session cookies.** With `NODE_ENV=production` the sign-in cookies are sent over HTTPS only (`Secure`), and scripts in the page cannot read them (`HttpOnly`). Office and attendance sessions last 7 days; a platform session lasts 12 hours.
- **Sign-in limit.** After 5 failed tries for one email from one address, each further try waits 30 seconds. It slows guessing and never locks an account. The count is forgotten on restart. Use long passwords.
- **Platform administrator.** Its sign-in has **no limit**, so Caddy answers 404 to it from the internet. Keep the `@platform` lines in the Caddyfile. Use one account with the long password the command made. To change the password, run the command in step 12 again: it also ends that account's sessions.
- **The server.** Key login only, no root login, ports 22, 80 and 443 only, and updates applied.
- **The app's user.** The service runs as `orderdesk` and can write only to its data folder.

## What you must do by hand

No screen exists for these:

| Task | How |
|---|---|
| Create a company | Step 13 |
| Rename or suspend a company | The [platform API](../../README.md#platform-administrators), from inside the server |
| Company settings: name, address, logo, colours, currency, VAT, number prefixes, teams, areas, payment methods, techniques, stage wording | `PATCH /api/settings` (step 13). The time zone can also be set under **Attendance**, **Settings** |
| Change an order's discount, VAT rate, delivery date, instructions, address, or production team after it is made | `PATCH /api/orders/:id` |
| Reset a forgotten password | Another admin, under **Access**, **Users** |
| Platform administrator password | Step 12 again |

Not possible at all yet:

- Screens for expenses, tasks, reports, or alerts. Expenses are recorded when goods are received, but nothing lists them.
- Refunds, restoring a voided payment, or reopening a cancelled order.
- Undoing a goods receipt, deleting materials, products, suppliers, roles, users or companies, and fractional quantities.
- Password reset by email, and the official WhatsApp Cloud API.

## Launch checklist

Do this when testing is finished, in this order.

- [ ] **Wipe the test data.** This deletes every company, record and test backup on the server, for good. Run it only now, before there is real data:
  ```bash
  sudo systemctl stop order-desk
  sudo find /var/lib/order-desk /var/backups/order-desk -mindepth 1 -delete
  sudo systemctl start order-desk
  ```
  Delete the test files in the Google Drive folder too. On the spare phone, remove the old linked device.
- [ ] **Make the platform administrator again** (step 12). The wipe removed it.
- [ ] **Create the real company** (step 13). Check `Currency: QAR. Time zone: Asia/Qatar.`
- [ ] **Two admin accounts** exist (step 14).
- [ ] **Change all passwords**: every person replaces the temporary password with their own.
- [ ] **Link WhatsApp** and send a test message (step 16).
- [ ] **Set up phones** for attendance, after adding the office (step 15).
- [ ] **Run a backup and a restore test** (step 17), and see the copy in Google Drive.
- [ ] **Write down where the `WHATSAPP_AUTH_KEY` is stored** (which password manager, which entry), and who else can open it. Do not write the key itself anywhere else.
