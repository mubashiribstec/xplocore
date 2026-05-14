
# SmartStock HR Enterprise - Comprehensive User & Technical Guide

SmartStock HR Enterprise is a high-performance, AI-driven Human Resources Management System (HRMS) designed to automate personnel tracking, payroll calculations, and access control. It leverages a modern full-stack architecture with real-time analytics and Google Gemini AI intelligence.

---

## 🚀 1. Quick Start (The 60-Second Setup)

The fastest way to deploy the entire stack (Database + API + Frontend) is using Docker.

### Prerequisites
- **Docker Desktop** installed and running.
- A **Google Gemini API Key** (Get one at [ai.google.dev](https://aistudio.google.com/)).

### Steps
1. **Prepare Environment**: Create a `.env` file in the root directory:
   ```bash
   API_KEY=your_gemini_api_key_here
   JWT_SECRET=change_me_in_production
   LICENSE_SECRET=change_me_in_production
   DB_HOST=db
   DB_USER=inventory_user
   DB_PASSWORD=inventory_password
   DB_NAME=smartstock
   ```
2. **Launch Stack**:
   ```bash
   docker compose up --build
   ```
3. **Access**: Open [http://localhost:3000](http://localhost:3000) in your browser.
   phpMyAdmin is available at [http://localhost:8080](http://localhost:8080).
4. **First login**: `admin / admin` — change the password immediately.

---

## 🛠 2. Architecture & Tech Stack

SmartStock HR uses a **3-Tier Enterprise Architecture**:

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend** | React 19, Vite 8, Tailwind CSS | High-fidelity UI, real-time HR workflows. |
| **Middleware** | Node 22 LTS, Express 5 | API gateway, authentication, business logic. |
| **Mail** | nodemailer 8 | Password resets, leave-approval notifications. |
| **Storage (Primary)** | MariaDB 11 LTS (Docker) | Relational persistence for personnel data. |
| **Storage (Edge)** | IndexedDB (Browser) | Offline capabilities and local caching. |

---

## 📂 3. Feature Modules

### 📊 Dashboard
- **Real-time Metrics**: Tracks total staff, active sessions, and upcoming leaves.
- **Smart Audit**: Powered by **Gemini 3 Flash**, it analyzes personnel distributions.

### 👥 Staff Directory
- **Personnel Records**: Manage employee profiles, designations, and joining milestones.
- **Hierarchy Mapping**: Define reporting lines (Team Leads and Managers).

### 🕒 Attendance & Leaves
- **Shift Tracking**: Digital check-in/out with automated status (Present/Late).
- **Leave Workflow**: Employee application and manager approval/rejection cycle.

### 💰 Payroll Module
- **Auto-Increments**: Automatic 10% yearly salary increases applied post-probation.
- **Deductions**: Standardized Provident Fund (PF) management.

### 🔐 Access Control
- **User Accounts**: Granular login management.
- **Role Matrix**: Define module-level permissions for different access tiers.

---

## 🛡 4. Troubleshooting

- **"Live Database Inactive"**: Ensure the Docker container `smartstock-db` is healthy.
- **Email not sending**: SMTP host / port / credentials are blank, or the
  remote server rejected auth. The *Send test email* button on the Settings
  page surfaces the real error.
- **License keeps rejecting**: `LICENSE_SECRET` must be the *same value* in
  the server environment and when running `generate_license.js`. The default
  is `smartstock_enterprise_master_key_2025` — change it in production.
- **Server refuses to start in production**: it requires `JWT_SECRET`,
  `LICENSE_SECRET`, and `DB_PASSWORD` to be set to non-default values when
  `NODE_ENV=production`.
- **Sync Errors**: The system is standalone; ensure your local network or firewall
  is not blocking requests to the Node.js API on port 3000.
- **Local dev (no Docker)**: Vite serves the UI on `:5173` and proxies `/api`
  to `:3000` where `node server.js` runs. Production single-port mode
  (`:3000`) requires `npm run build` first so the bundle exists in `dist/`.

---
*SmartStock HR Enterprise v1.1.0 — Node 22 LTS · React 19 · Express 5 · MariaDB 11 LTS.*
