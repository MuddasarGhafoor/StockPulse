<div align="center">

<img src="src/assets/logo.svg" alt="StockPulse logo" width="96" />

# StockPulse

**Run a laptop shop from one offline app: stock, sales, warranty and profit.**

A Windows app for laptop shops in Pakistan. Every laptop has its own record, sales are made by scanning a barcode, and the app keeps track of invoices, returns, warranty claims, expenses and the cash drawer. The database is encrypted and stays on the shop's computer.

[![Download for Windows](https://img.shields.io/badge/Download-for_Windows-2563EB?style=for-the-badge&logo=github&logoColor=white)](https://github.com/MuddasarGhafoor/StockPulse/releases/latest)

![Tauri](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-2021-000000?logo=rust&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)
![SQLCipher](https://img.shields.io/badge/SQLite-SQLCipher-003B57?logo=sqlite&logoColor=white)
![Windows](https://img.shields.io/badge/Windows-10_and_11-0078D4)
[![License: MIT](https://img.shields.io/badge/License-MIT-2563EB)](LICENSE)

</div>

<p align="center">
  <img src="docs/screenshots/dashboard.png" alt="The dashboard with today's sales, this month's profit, the stock on hand and a sales chart" width="100%" />
</p>

| Point of sale | Inventory |
| :---: | :---: |
| ![Two laptops on a sale, with the customer and the total](docs/screenshots/point-of-sale.png) | ![The list of laptops with serial number, condition, cost and price](docs/screenshots/inventory.png) |
| **Invoices** | **Reports** |
| ![An A4 invoice with specifications and warranty dates](docs/screenshots/invoice.png) | ![The profit and loss report](docs/screenshots/reports.png) |

## Table of contents

- [About](#about)
- [Install](#install)
- [Features](#features)
- [More screenshots](#more-screenshots)
- [Shortcuts](#shortcuts)
- [Security and privacy](#security-and-privacy)
- [Tech stack](#tech-stack)
- [Project structure](#project-structure)
- [Getting started](#getting-started)
- [Testing](#testing)
- [License](#license)

## About

No two used laptops are the same, so a normal shop program that counts "10 pieces" does not fit. In **StockPulse** every laptop has its own serial number, specification, condition, cost, price and warranty. That makes it clear what each one earned, how long it has been on the shelf and whether it is still under warranty when a customer brings it back.

It works without internet and without an account. Prices are in rupees, with lakh and crore in the short numbers.

## Install

1. Open the [latest release](https://github.com/MuddasarGhafoor/StockPulse/releases/latest) and download the file that ends in `setup.exe`.
2. Run it and follow the steps. It asks for administrator rights, because it installs for everyone who uses the computer.
3. Start StockPulse, enter the shop's details and create the owner account.
4. Write down the recovery code it shows. It is the way back in if you forget the owner password.

> [!NOTE]
> The installer is not signed, so Windows may show "Windows protected your PC". Choose **More info**, then **Run anyway**.

To look around first, load the sample data in **Settings > Data & backup**. Before you add your own stock, clear it in the same place. That removes all stock and transactions.

## Features

### Sell

| | |
| --- | --- |
| **Point of sale** | Scan a serial number or SKU, or search by brand and model. Only the exact laptop is added. |
| **Payments** | Cash, bank transfer, JazzCash and Easypaisa, with the change worked out for you. |
| **Invoices** | A4 or 80 mm thermal, with the full specification, serial number, warranty dates and your logo. |
| **Returns** | Take back one laptop or the whole invoice. Each one goes back on sale or into damaged stock. |
| **Warranty claims** | Scan a sold laptop to see if it is covered, then follow it from received to repaired. The repair cost goes into your expenses. |

### Stock

| | |
| --- | --- |
| **One record per laptop** | Specification, condition, battery health, cost, price, lowest price and warranty. |
| **Add many at once** | Fill in what they share, then change only what is different in a grid. |
| **Import** | Bring your stock list over from Excel or CSV. You check every row before it is added. |
| **Barcode labels** | Print labels for a label printer (50 x 25 or 40 x 30 mm) or on A4 sheets. |
| **Damages** | Keep damaged laptops off the shelf until they are repaired or written off. |
| **Price history** | Every price change is kept, with who made it and why. |

### Money

| | |
| --- | --- |
| **Reports** | Sales, profit, stock value, expenses, and profit and loss for any period. Export to CSV. |
| **Cash closing** | Count the drawer at the end of the day and see if anything is missing. |
| **Expenses and bills** | Rent, electricity and other bills with reminders. Paying a bill adds the expense. |
| **Alerts** | Slow stock, low stock, unpaid bills, damaged laptops and overdue maintenance. |

### Run the shop

| | |
| --- | --- |
| **Employees** | Optional. Give staff their own sign-in as Manager or Salesman and choose what each person can do. Salesmen do not see costs or profit unless you allow it. |
| **Screen lock** | Locks after the minutes you choose, or with <kbd>Ctrl</kbd> + <kbd>L</kbd>. The open sale is still there when you unlock. |
| **Automatic backup** | One password-protected file per day in a folder you choose, such as a USB drive. |
| **Activity log** | Sign-ins, sales, price changes and other important actions, with the person and the time. |
| **Themes** | Light and dark, with six accent colours. |

> [!IMPORTANT]
> Turn on the automatic backup and keep the files somewhere other than the shop's computer. Without a backup, the data is lost if that computer breaks.

## More screenshots

<table>
  <tr>
    <td width="50%" valign="top" align="center">
      <img src="docs/screenshots/import.png" alt="An Excel file matched to the fields of the app" width="100%" />
      <p align="center"><b>Import</b><br /><sub>The columns of your file are matched for you</sub></p>
    </td>
    <td width="50%" valign="top" align="center">
      <img src="docs/screenshots/labels.png" alt="Barcode labels with the laptop, SKU and price" width="100%" />
      <p align="center"><b>Barcode labels</b><br /><sub>Ready for the scanner at the counter</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top" align="center">
      <img src="docs/screenshots/warranty.png" alt="A sold laptop with its warranty and the open claims" width="100%" />
      <p align="center"><b>Warranty</b><br /><sub>Covered or not, at a glance</sub></p>
    </td>
    <td width="50%" valign="top" align="center">
      <img src="docs/screenshots/cash-closing.png" alt="The cash closing with the expected and the counted amount" width="100%" />
      <p align="center"><b>Cash closing</b><br /><sub>What should be in the drawer, and what is</sub></p>
    </td>
  </tr>
  <tr>
    <td colspan="2" valign="top">
      <img src="docs/screenshots/light-theme.png" alt="StockPulse in the light theme" width="100%" />
      <p align="center"><b>Light theme</b></p>
    </td>
  </tr>
</table>

## Shortcuts

| Keys | Action |
| --- | --- |
| <kbd>F1</kbd> | New sale |
| <kbd>F2</kbd> | Inventory |
| <kbd>F3</kbd> or <kbd>Ctrl</kbd> + <kbd>K</kbd> | Search laptops, invoices and screens |
| <kbd>Ctrl</kbd> + <kbd>L</kbd> | Lock the screen |

## Security and privacy

| | |
| --- | --- |
| **Database** | The whole file is encrypted with SQLCipher (AES-256). The key is kept in the Windows Credential Manager, so a copied file cannot be opened on another computer. |
| **Passwords** | Saved only as Argon2id hashes, and so is the recovery code. |
| **Backups** | Encrypted with a password you choose, so you can restore them on a new computer. Without that password they cannot be opened. |
| **Internet** | Not used. There is no online account, analytics or tracking. |
| **Storage** | `%APPDATA%\com.stockpulse.pos` |

## Tech stack

| Part | Technology |
| --- | --- |
| **App** | [Tauri 2](https://tauri.app), using the WebView2 that comes with Windows |
| **Backend** | Rust: prices, permissions, stock, reports and every database query |
| **Database** | SQLite with SQLCipher, linked to OpenSSL |
| **Interface** | React 19, TypeScript, Tailwind CSS 4, Radix UI, TanStack Query and Recharts |
| **Build** | Vite 6 and pnpm |

Money is stored in whole paisa, never as decimals, so discounts and tax always add up.

## Project structure

```text
stockpulse/
├── src/                  Interface
│   ├── app/              Window, menu, screen lock, themes and search
│   ├── components/       Buttons, tables and dialogs
│   ├── lib/              Calls to the backend, money, barcodes and import
│   └── pages/            One file per screen
├── src-tauri/            Rust backend
│   ├── src/commands/     Everything the interface can ask for
│   ├── src/db/           Tables, upgrades and sample data
│   ├── tests/            Tests with a real encrypted database
│   ├── icons/            App icons, made from src/assets/logo.svg
│   └── tauri.conf.json   Window and installer settings
├── scripts/              Prepares OpenSSL for the build
└── docs/screenshots/
```

## Getting started

You need [Node.js](https://nodejs.org), [pnpm](https://pnpm.io), [Rust with the C++ build tools](https://tauri.app/start/prerequisites/) and OpenSSL:

```powershell
winget install ShiningLight.OpenSSL.Dev
```

Then get the code and start the app:

```powershell
git clone https://github.com/MuddasarGhafoor/StockPulse.git
cd StockPulse
pnpm install
pnpm app:dev
```

If OpenSSL is not in `C:\Program Files\OpenSSL-Win64`, change the path in `.cargo/config.toml`.

To make the installer, run the command below. It is saved in `src-tauri/target/release/bundle/nsis`.

```powershell
pnpm app:build
```

## Testing

The backend has 61 tests. They cover sales, refunds, prices, permissions, backups, the cash closing, warranty claims, the import and upgrades from older versions:

```powershell
cargo test --manifest-path src-tauri/Cargo.toml
```

## License

Released under the [MIT License](LICENSE). © 2026 Muddasar Ali Ghafoor.

---

<div align="center">

Built by [MuddasarGhafoor](https://github.com/MuddasarGhafoor) · [Download](https://github.com/MuddasarGhafoor/StockPulse/releases/latest)

</div>
