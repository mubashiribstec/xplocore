# Linux Fresh Install Guide — SmartStock HR Enterprise

Ubuntu 22.04+ / 24.04 LTS or Debian 12+ recommended. Requires
**Node 22 LTS**, **MariaDB 11 LTS** (via Docker), and Docker Compose v2.

---

## 🛠 1. Prepare the System
Update your package list to ensure you get the latest security versions.
```bash
sudo apt update && sudo apt upgrade -y
```

## 📦 2. Install Prerequisites

### A. Install Docker (Recommended for Database)
```bash
sudo apt install ca-certificates curl git -y
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt update

sudo apt install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin -y
sudo usermod -aG docker $USER
```

### B. Install Node.js 22 (LTS)
```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node --version    # expect v22.x
npm --version     # expect 10.x or 11.x
```

---

## 🚀 3. Deploy the Application

### 1. Configure environment
Create a `.env` file in the root directory:
```bash
# Secrets — the server refuses to start in production with the defaults.
JWT_SECRET=replace_with_long_random_string
LICENSE_SECRET=replace_with_long_random_string

# CORS — leave blank for same-origin in production, "*" only in dev.
CORS_ORIGIN=

# Database
DB_ROOT_PASSWORD=root_password
DB_HOST=db
DB_USER=inventory_user
DB_PASSWORD=inventory_password
DB_NAME=smartstock
```

### 2. Launch using Docker Compose
```bash
docker compose up -d --build
```

---

## 🔍 4. Diagnostic Flow (If Software is Not Loading)

If you see a white screen or the preview is not loading, run the diagnostic tool:

```bash
chmod +x diagnose.sh
./diagnose.sh
```

### Common Fixes
1. **Container Crash**: `docker compose restart app`
2. **Settings Conflict**: If you changed the theme or software name and it broke, you can reset the settings table manually:
   ```bash
   docker exec -it smartstock-db mariadb -u root -proot_password smartstock -e "UPDATE settings SET software_name='SmartStock Pro', primary_color='indigo' WHERE id='GLOBAL';"
   ```
3. **Logs**: View real-time errors with `docker compose logs -f app`.

---
*Generated for SmartStock Pro Enterprise Linux Deployment.*