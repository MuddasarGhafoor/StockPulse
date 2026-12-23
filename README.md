# StockPulse

A desktop laptop-store management system for Pakistani retailers - point of sale,
per-unit inventory, reporting and shop accounts, in one offline application.

Built as a **Tauri 2** desktop app: a React/TypeScript interface over a Rust core
that owns all business logic and talks to an **encrypted SQLite** database. It
runs entirely offline on a single shop computer; nothing is sent anywhere.

---

## What it does

**Point of sale.** A counter-ready sale screen. Search or scan a serial number,
press Enter to add it, take cash / bank transfer / JazzCash / Easypaisa, and print.
Change is calculated as you type. Bills must be settled in full - there is no
credit ledger by design.

**Per-unit inventory.** Every physical laptop is its own record with its own
serial, specification, condition, cost, price and warranty - because no two used
laptops are the same. Adding twenty at once is still fast: fill in what they
share, generate the rows, then change only what differs (RAM, storage, serial,
battery health, price) in a spreadsheet-style grid. Any single field of any
single unit can be edited afterwards.

**Returns, damages and price changes.** Take items back against an invoice with
a full or partial refund, choosing per item whether it goes back on sale or into
damaged stock. Damaged units are held out of sale until resolved; repair costs
are added to the unit's cost basis so profit stays honest. Every price and cost
edit is recorded with who changed it and why.

**Money out.** Expenses by category, and recurring shop bills (rent, electricity,
internet) with due-date reminders. Paying a bill posts the expense automatically,
so nothing is counted twice. A shop-maintenance checklist covers the premises
themselves - AC servicing, wiring, repairs - and recurring tasks reschedule
themselves when completed.

**Reports.** Sales by day/month/year, profit by brand / condition / month /
salesperson, inventory valuation with stock-age buckets that expose money sitting
on the shelf, expense breakdowns, and a plain-language profit & loss. Everything
exports to CSV.

**Dashboard and alerts.** Today's and this month's takings, stock on hand and what
it is worth, plus cards for anything needing attention: slow-moving stock, unpaid
bills, damaged units, overdue maintenance.

**Employees - optional.** A shop can run with a single owner account and never see
staff features. Switch the module on and you get staff logins, Manager and
Salesman roles, per-person permission overrides, and "sold by" on every invoice.
A salesman cannot see purchase costs, profit figures or change prices unless you
grant it.

---

## Security

- **Whole-database encryption.** The SQLite file is encrypted with SQLCipher
  (AES-256). Opening `stockpulse.db` in any SQL tool shows ciphertext, so sales
  and profit data cannot be read or tampered with outside the app.
- **Password hashing.** Argon2id (19 MiB, 2 passes) with a per-user salt.
- **Machine-bound key.** The encryption key lives in the Windows Credential
  Manager, falling back to a protected file in the app data directory if the
  vault is unavailable. Copying the `.db` file to another computer yields nothing.
- **Portable backups.** Because the live key is machine-bound, backups are
  re-encrypted with a password *you* choose, so they can be restored onto a
  replacement PC. Keep that password safe - without it, a backup cannot be opened.
- **Audit trail.** Sign-ins, sales, voids, price changes, stock edits, user
  changes and backups are all recorded with the user and timestamp.

Money is stored as integer paisa throughout - never floating point - so discounts
and tax cannot drift by a rupee.

---

## Building

### Prerequisites (one-time, on your development machine)

| Requirement | Install |
|---|---|
| Node.js 20+ and pnpm | `winget install OpenJS.NodeJS` then `npm i -g pnpm` |
| Rust (MSVC toolchain) | https://rustup.rs |
| Visual Studio Build Tools, C++ workload | `winget install Microsoft.VisualStudio.2022.BuildTools` |
| OpenSSL (headers + static libs) | `winget install ShiningLight.OpenSSL.Dev` |
| WebView2 runtime | Preinstalled on Windows 11 |

**Why OpenSSL:** SQLCipher needs a crypto provider. StockPulse compiles the
SQLCipher C sources with MSVC and links them against OpenSSL's **static** crypto
library, so the shipped `.exe` carries OpenSSL inside it and shop computers need
no OpenSSL install. Paths are set in [`.cargo/config.toml`](.cargo/config.toml) -
edit them if your OpenSSL lives elsewhere, or set `OPENSSL_DIR` in your shell,
which takes precedence.

Getting a *static* link needs one piece of glue, handled by
`scripts/setup-openssl.mjs` (which runs automatically after `pnpm install`):
`libsqlite3-sys` emits a plain `libcrypto` link directive and ignores
`OPENSSL_STATIC`, while the ShiningLight distribution uses that exact name
(`libcrypto.lib`) for its *import* library and `libcrypto_static.lib` for the
static one. Left alone the linker picks the import library and the executable
then requires `libcrypto-4-x64.dll` beside it. The script stages the static
library under the expected name into `src-tauri/.openssl-static/`, which
`OPENSSL_LIB_DIR` points at.

If you ever change this, verify the result rather than trusting the flags:

```bash
dumpbin /dependents src-tauri/target/release/stockpulse.exe
```

No `libcrypto-*.dll` in that list means the link is genuinely static.

> Deliberately **not** used: rusqlite's `bundled-sqlcipher-vendored-openssl`
> feature. It builds OpenSSL from source, which needs a Windows Perl install
> plus the `Text::Template` module and NASM, and fails without them. The
> prebuilt route needs no Perl at all.

### Commands

```bash
pnpm install
```

Run in development, with hot reload:

```bash
pnpm app:dev
```

Produce the installers:

```bash
pnpm app:build
```

Output lands in `src-tauri/target/release/bundle/`:

- `nsis/StockPulse_2.0.0_x64-setup.exe` - the installer to put on a USB stick
- `msi/StockPulse_2.0.0_x64_en-US.msi` - for deployment tooling

Other useful commands:

```bash
pnpm typecheck
```

```bash
cargo test --manifest-path src-tauri/Cargo.toml
```

### Tests

The Rust suite covers the parts where a bug costs money:

- **Unit tests** - integer-paisa arithmetic (a percentage of a bill is exact, not
  floating point), Argon2 hashing and verification, and permission resolution
  (an owner can never be locked out; a salesman sees no costs by default).
- **Integration tests** (`src-tauri/tests/shop_flow.rs`) run the real command
  functions against a real encrypted database in a temporary directory: bulk
  stock entry with per-unit overrides, duplicate-serial rejection, a sale's
  totals/change/profit, a laptop refusing to be sold twice, underpayment being
  refused, returns restocking or withholding as chosen, and damaged stock
  dropping out of sale.

Note the commands are split into a `#[tauri::command]` wrapper and a plain
`*_impl(state: &AppState, …)` function. That is deliberate: it lets the tests
drive the real logic without standing up a Tauri runtime, whose test harness
needs a Windows manifest that only the app binary receives.

---

## Installing at a shop

1. Copy the `.exe` installer from `bundle/nsis/` onto a USB stick.
2. Run it on the shop computer and follow the prompts.
3. Launch StockPulse. The setup wizard asks for the shop name, address and phone,
   creates the owner account, and asks whether the shop has employees.
4. In **Settings → Invoices & printing**, turn on A4, thermal, or both, and add
   the shop logo.
5. Add stock in **Inventory → Add laptops**, and start selling.

Each installation is one independent shop with its own encrypted database,
branding and settings - the same build can be sold to any number of shops with no
per-shop code changes.

The installer needs no internet connection. The app itself links OpenSSL
statically, so the only outside pieces it relies on are the Microsoft Visual C++
runtime and the WebView2 runtime - both already present on Windows 11 and on any
up-to-date Windows 10. The Tauri installer pulls WebView2 in automatically if a
machine somehow lacks it.

**Tell every shop owner:** take a backup regularly
(**Settings → Data & backup**) and keep it somewhere other than the shop
computer. If that computer dies and there is no backup, the data is gone - the
encryption is doing its job.

---

## Data location

```
C:\Users\<user>\AppData\Roaming\com.stockpulse.pos\stockpulse.db
```

---

## Project layout

```
src/                    React + TypeScript interface
  app/                  Shell, routing, providers, theming, command palette
  components/           UI kit, tables, dialogs
  lib/                  Typed API client, money maths, permissions, helpers
  pages/                One file per screen
src-tauri/
  src/
    commands/           Tauri commands - the entire API surface
    db/                 Schema migrations, connection, demo data
    security.rs         Argon2 hashing, database key management
    money.rs            Integer-paisa arithmetic
    state.rs            Session, roles, permission resolution
legacy/                 The previous Next.js + MSSQL version, kept for reference
```

The Rust side owns every SQL statement and every business rule - pricing,
permissions, stock transitions, invoice numbering. The frontend never composes
SQL, so nothing security-relevant lives in the shipped JavaScript.

### Adding a database change

Append a new entry to `MIGRATIONS` in `src-tauri/src/db/schema.rs` and bump
`LATEST_VERSION`. Existing shop databases upgrade themselves on next launch.
Never edit a migration that has already shipped.

---

## Keyboard shortcuts

| Key | Action |
|---|---|
| `Ctrl` `K` | Search everything / jump to a screen |
| `F1` | New sale |
| `F2` | Inventory |
| `F3` | Search |
| `Enter` in POS search | Add the first matching laptop |

---

## Deliberate scope decisions

- **No customer database.** A name and phone can be typed on a sale for warranty
  and returns, and past sales are searchable by them, but there are no customer
  records to maintain.
- **No vendor records.** Supplier is free text on a purchase batch.
- **No credit sales.** Bills are settled in full at the counter.
- **Laptops only.** No accessories or repair jobs in the catalogue.
- **English interface**, PKR with lakh/crore-aware short formatting.
