# UniMerch 🎓
**Online Campus Merchandise Management System**
Sorsogon State University — Bulan Campus

![Tech Stack](https://img.shields.io/badge/React.js-18-blue?logo=react)
![Node.js](https://img.shields.io/badge/Node.js-20-green?logo=node.js)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-15-blue?logo=postgresql)
![Supabase](https://img.shields.io/badge/Supabase-Free_Tier-3ECF8E?logo=supabase)

---

## Table of Contents
1. [Project Overview](#project-overview)
2. [Tech Stack](#tech-stack)
3. [Prerequisites](#prerequisites)
4. [Local Setup — Step by Step](#local-setup)
5. [Environment Variables](#environment-variables)
6. [Database Setup](#database-setup)
7. [Running the App](#running-the-app)
8. [GitHub Setup](#github-setup)
9. [Deployment](#deployment)
10. [Project Structure](#project-structure)

---

## Project Overview

UniMerch is a **responsive web application** accessible via any browser on desktop, laptop, tablet, and smartphone. It connects Buyers (Students, Class Presidents, Faculty, Guests), Sellers (Instructor/Master Holders, Finance Handlers), and University Administration (BAO, Cashier, Registrar) on a single digital platform for campus merchandise management.

---

## Tech Stack

| Layer       | Technology                          | Hosting        |
|-------------|-------------------------------------|----------------|
| Frontend    | React.js v18 + Vite + MUI v5        | Vercel (free)  |
| Backend API | Node.js v20 + Express.js            | Render (free)  |
| Database    | PostgreSQL 15 (Supabase managed)    | Supabase (free)|
| Storage     | Supabase Storage                    | Supabase (free)|
| Auth        | JWT + Supabase Auth                 | Supabase (free)|
| CI/CD       | GitHub Actions                      | GitHub (free)  |

---

## Prerequisites

Install these on your machine before starting:

| Tool | Version | Download |
|------|---------|----------|
| Node.js | v20 LTS | https://nodejs.org |
| Git | Latest | https://git-scm.com |
| VS Code | Latest | https://code.visualstudio.com |

Verify installations:
```bash
node -v     # should show v20.x.x
npm -v      # should show 10.x.x
git --version
```

---

## Local Setup

### Step 1 — Clone the repository

```bash
git clone https://github.com/YOUR_USERNAME/unimerch.git
cd unimerch
```

Open VS Code:
```bash
code .
```

Install the recommended extensions when VS Code prompts you
(or open Command Palette → "Show Recommended Extensions").

---

### Step 2 — Create a Supabase project

1. Go to https://supabase.com and sign in (free account).
2. Click **New Project** → name it `unimerch` → choose a strong DB password → select the **Southeast Asia** region → click **Create**.
3. Wait ~2 minutes for the project to spin up.
4. Go to **Project Settings → Database** and copy:
   - **Connection string (Transaction pooler)** — use port `6543`
5. Go to **Project Settings → API** and copy:
   - `Project URL`
   - `anon public` key
   - `service_role secret` key (click the eye icon to reveal)

---

### Step 3 — Set up the database

1. In Supabase dashboard, click **SQL Editor → New Query**.
2. Open `database/migrations/001_create_users.sql` from this repo.
3. Paste the entire file contents into the editor and click **Run**.
4. You should see: `Success. No rows returned.`

---

### Step 4 — Create a Supabase Storage bucket

1. In Supabase, go to **Storage → New Bucket**.
2. Name: `student-documents`
3. Keep it **Private** (do NOT make it public).
4. Click **Create bucket**.

---

### Step 5 — Backend setup

```bash
cd backend
cp .env.example .env
```

Open `backend/.env` in VS Code and fill in your values:

```env
PORT=5000
NODE_ENV=development

# From Supabase → Settings → Database → Transaction pooler (port 6543)
DATABASE_URL=postgresql://postgres:[YOUR_DB_PASSWORD]@db.[YOUR_PROJECT_REF].supabase.co:6543/postgres

# From Supabase → Settings → API
SUPABASE_URL=https://[YOUR_PROJECT_REF].supabase.co
SUPABASE_SERVICE_ROLE_KEY=your_service_role_key_here
SUPABASE_ANON_KEY=your_anon_key_here

# Generate a long random string — e.g. open terminal and run:
# node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
JWT_SECRET=your_very_long_random_secret_here
JWT_EXPIRES_IN=1h
JWT_REFRESH_EXPIRES_IN=7d

CLIENT_URL=http://localhost:5173
```

Install dependencies and start:

```bash
npm install
npm run dev
```

You should see:
```
✅ UniMerch API running on http://localhost:5000
   Environment : development
   Client URL  : http://localhost:5173
```

Test the health check:
```
GET http://localhost:5000/api/health
```

---

### Step 6 — Frontend setup

Open a **new terminal** (keep the backend running):

```bash
cd frontend
cp .env.example .env
```

Open `frontend/.env` and fill in:

```env
VITE_API_URL=http://localhost:5000/api/v1
VITE_SUPABASE_URL=https://[YOUR_PROJECT_REF].supabase.co
VITE_SUPABASE_ANON_KEY=your_anon_key_here
```

Install dependencies and start:

```bash
npm install
npm run dev
```

You should see:
```
  VITE v5.x.x  ready in xxx ms
  ➜  Local:   http://localhost:5173/
```

Open http://localhost:5173 in your browser. You should see the UniMerch login page.

---

## Environment Variables

### Backend (`backend/.env`)

| Variable | Description |
|----------|-------------|
| `PORT` | Port the Express server listens on (default: 5000) |
| `NODE_ENV` | `development` or `production` |
| `DATABASE_URL` | Full PostgreSQL connection string from Supabase |
| `SUPABASE_URL` | Your Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | **Secret** — never expose this on the frontend |
| `SUPABASE_ANON_KEY` | Public-safe Supabase key |
| `JWT_SECRET` | Long random string used to sign JWTs |
| `JWT_EXPIRES_IN` | JWT expiry duration (e.g. `1h`) |
| `CLIENT_URL` | Frontend URL for CORS (e.g. `http://localhost:5173`) |

### Frontend (`frontend/.env`)

| Variable | Description |
|----------|-------------|
| `VITE_API_URL` | Backend API base URL |
| `VITE_SUPABASE_URL` | Your Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Public-safe Supabase key |

> ⚠️ All `VITE_` variables are **bundled into the browser** — never put secrets here.

---

## Running the App

Run backend and frontend in **two separate terminals**:

**Terminal 1 — Backend:**
```bash
cd backend
npm run dev
```

**Terminal 2 — Frontend:**
```bash
cd frontend
npm run dev
```

Then open http://localhost:5173 in your browser.

### Test the Register flow:
1. Go to http://localhost:5173/register
2. Select **Student** as your role
3. Fill in your details and upload a sample PDF as COR
4. Submit — you should see "Pending Registrar Approval"
5. Check your Supabase dashboard → Table Editor → `users` and `student_profiles` to confirm the rows were created

---

## GitHub Setup

### First-time push

```bash
# In the project root
git init
git add .
git commit -m "feat: initial UniMerch project setup"

# Create a new repo on GitHub (https://github.com/new)
# Then connect and push:
git remote add origin https://github.com/YOUR_USERNAME/unimerch.git
git branch -M main
git push -u origin main
```

### Branching workflow

```bash
# Create a new feature branch
git checkout -b feature/product-listing

# Work on your code...
git add .
git commit -m "feat: add product listing page"

# Push to GitHub
git push origin feature/product-listing

# Open a Pull Request on GitHub → merge into develop
# When develop is ready for release → PR into main → auto-deploys
```

### GitHub Secrets (for CI/CD)

Go to your GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**:

| Secret Name | Value |
|-------------|-------|
| `RENDER_DEPLOY_HOOK` | From Render dashboard → your service → Settings → Deploy Hook URL |

---

## Deployment

### Frontend → Vercel

1. Go to https://vercel.com → Sign in with GitHub.
2. Click **Add New Project** → Import your `unimerch` repository.
3. Set:
   - **Framework Preset:** Vite
   - **Root Directory:** `frontend`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
4. Add Environment Variables (same as your `frontend/.env` but with production values).
5. Click **Deploy**.

Every push to `main` will automatically redeploy the frontend.

---

### Backend → Render

1. Go to https://render.com → Sign in with GitHub.
2. Click **New → Web Service** → Connect your `unimerch` repository.
3. Set:
   - **Name:** `unimerch-api`
   - **Root Directory:** `backend`
   - **Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `node src/server.js`
   - **Plan:** Free
4. Add Environment Variables (same as `backend/.env` but with production values; set `NODE_ENV=production` and `CLIENT_URL=https://unimerch.vercel.app`).
5. Click **Create Web Service**.
6. Copy the **Deploy Hook URL** from Settings → paste it as the `RENDER_DEPLOY_HOOK` GitHub secret.

> ⚠️ **Free tier note:** Render free instances spin down after 15 minutes of inactivity and take ~30 seconds to cold-start. This is fine for development and demos.

---

## Project Structure

```
unimerch/
├── backend/
│   ├── src/
│   │   ├── config/          # db.js (pg pool), supabase.js (admin client)
│   │   ├── controllers/     # AuthController.js
│   │   ├── middleware/      # verifyToken.js, multerUpload.js, validate.js
│   │   ├── models/          # User.js (User, StudentUser, SellerUser)
│   │   ├── repositories/    # userRepository.js
│   │   ├── routes/          # authRoutes.js
│   │   ├── services/        # AuthService.js
│   │   ├── utils/           # validators.js
│   │   └── server.js
│   ├── .env.example
│   └── package.json
│
├── frontend/
│   ├── src/
│   │   ├── api/             # axiosClient.js, authApi.js
│   │   ├── components/      # ProtectedRoute.jsx
│   │   ├── pages/
│   │   │   └── auth/        # LoginPage.jsx, RegisterPage.jsx
│   │   ├── store/           # authStore.js (Zustand)
│   │   ├── App.jsx
│   │   ├── main.jsx
│   │   └── theme.js
│   ├── index.html
│   ├── vite.config.js
│   ├── .env.example
│   └── package.json
│
├── database/
│   └── migrations/
│       └── 001_create_users.sql
│
├── .github/
│   └── workflows/
│       ├── ci.yml           # Lint + test on every push
│       └── deploy.yml       # Deploy to Render on push to main
│
├── .vscode/
│   ├── extensions.json      # Recommended VS Code extensions
│   └── settings.json        # Workspace settings
│
├── .gitignore
└── README.md
```

---

## Team

Sorsogon State University — Bulan Campus
Capstone Project — Bachelor of Science in Information Technology
