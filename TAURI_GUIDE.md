# Running ClearView Eye Clinic (Tauri 2 + SQLite + Local Facility Networking)

ClearView Eye Clinic is a lightweight **Tauri 2 (Rust + SQLite)** desktop application with **React + TypeScript + Tailwind CSS**—no Electron required.

## How Multi-PC Networking Works Inside One Clinic

Do **not** place `clinic.db` on a shared Windows network folder (SMB). Concurrent writes over SMB can lock or corrupt SQLite databases.

Instead, this app uses the **Host PC + Client Workstations over LAN** pattern:

1. **Host Server PC (1 machine — e.g., Reception or Admin PC):**
   - Owns the single `clinic.db` SQLite database (`WAL` mode).
   - Starts the embedded Rust HTTP API (`src-tauri/src/lan_server.rs` using `axum`) on port `4180` inside the same desktop app.
   - Displays its local address (e.g., `http://192.168.1.42:4180`) and facility pairing key under **Settings → Staff & Network**.
2. **Client PCs (Doctor room, secondary front desk, optical bench):**
   - Install the exact same Tauri 2 desktop app.
   - Switch to **Client Workstation** mode in **Settings → Staff & Network**, enter the Host PC's LAN URL and pairing key, and sign in with their personal staff account (`Admin`, `Doctor`, or `Front Desk`).
   - All PCs share the same live patients, eye exams, prescriptions, invoices, and inventory—while keeping native local printing (A4 / 80mm / 58mm thermal) and USB barcode scanners on each workstation.

> **Firewall note (Windows / macOS):** Allow inbound TCP on port `4180` on the Host PC for your **Private / Local network only** (never expose this port to the public internet).

## Windows 10/11 Desktop Build Checklist

1. Install **Node.js 22+**, **Rust** (`rustup.rs`), and **Visual Studio Build Tools** with the **Desktop development with C++** workload (WebView2 is built into Windows 11).
2. Inside the downloaded project folder, install packages:

```bash
npm install
npm install -D @tauri-apps/cli
npm install @tauri-apps/api @tauri-apps/plugin-sql @tauri-apps/plugin-dialog @tauri-apps/plugin-fs
```

3. Generate required app icons **before** building (otherwise `tauri build` stops on missing `icons/icon.ico`):

```bash
make tauri-icon
# or directly:
npx tauri icon ./src/public/logo.png --fit contain
```

4. Run dev or build the Windows `.msi` / `.exe` installer:

```bash
npx tauri dev
npx tauri build
```

For a **clean production installer** (zero demo patients, invoices, stock, or demo PINs; opens First-Run Clinic & Admin Setup on first launch):

```powershell
# Windows PowerShell
$env:VITE_START_CLEAN="true"; npx tauri build
```

5. **Windows Firewall (Host PC only):** Allow inbound **TCP port `4180`** (LAN API) and **UDP port `4181`** (Single-Host discovery guard) on your **Private** network profile.

## Optional Bulk Email & WhatsApp Sending (Host PC Only)

Configure provider credentials strictly as **server-side environment variables** on the single Host PC (never stored in client PCs or browser storage):

- **Bulk Email (SMTP):** `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` (works with Gmail App Passwords, Resend, Zoho, Brevo, Mailgun, or clinic domain mail).
- **Bulk WhatsApp (Meta Cloud API):** `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_API_VERSION` (optional, defaults to `v21.0`). Business-initiated bulk WhatsApp messages should specify a Meta-approved template name in the campaign composer.

> **Important for standalone Windows `.exe` builds:** The Express backend (`server.ts`) powers the `/api/outreach/*` bulk dispatch routes when running via Node (`npm run dev` or `npx tsx server.ts`). A standalone `tauri build` serves static `dist/` files without starting Node automatically, so keep the Node server running on the Host PC if you want 1-click bulk SMTP/WhatsApp from the `.exe`. Single-patient **Send WA** (`wa.me`), **Send Email** (`mailto:`), **Bulk BCC** drafts, and **CSV exports** work directly inside the desktop app with no extra service.

