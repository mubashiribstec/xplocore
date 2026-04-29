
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
   ```
2. **Launch Stack**:
   ```bash
   docker compose up --build
   ```
3. **Access**: Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## 🛠 2. Architecture & Tech Stack

SmartStock HR uses a **3-Tier Enterprise Architecture**:

| Layer | Technology | Purpose |
| :--- | :--- | :--- |
| **Frontend** | React 19, Tailwind CSS | High-fidelity UI, real-time HR workflows. |
| **Middleware** | Node.js, Express | API Gateway, authentication, and logic. |
| **Intelligence** | Google Gemini API | Predictive analysis and NLP assistant. |
| **Storage (Primary)** | MariaDB (Docker) | Relational persistence for personnel data. |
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
- **AI Assistant not responding**: Verify your `API_KEY` in the `.env` file.
- **Sync Errors**: The system is now standalone; ensure your local network or firewall is not blocking requests to the Node.js API.

---
*SmartStock HR Enterprise v1.0.0 - Built for Modern Workforce Management.*
