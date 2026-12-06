# KITUI FARM Admin Console

Standalone web application for KITUI FARM administrators, completely separated from the main customer-facing app.

## Run locally

1. Start the main API server in `backend/` (default `http://127.0.0.1:3000`):

```powershell
Set-Location .\backend
npm.cmd start
```

2. In a second terminal, start the standalone Admin Console app (default `http://127.0.0.1:3001`):

```powershell
Set-Location .\admin
npm.cmd start
```

Open `http://127.0.0.1:3001` to sign in (`signin.html`), register an admin account (`register.html`), manage the console (`index.html`), monitor messages (`chat.html`), or update your admin profile (`profile.html`).

## Configuration

| Variable | Default (dev) | Default (production) | Purpose |
| --- | --- | --- | --- |
| `PORT` | `3001` | Render `PORT` | Port the admin app listens on |
| `HOST` | `127.0.0.1` | `0.0.0.0` | Bind address |
| `API_ORIGIN` | `http://127.0.0.1:3000` | `https://kitui-farm.onrender.com` | Backend API base URL |
| `MAIN_APP_URL` | `API_ORIGIN` | `https://kitui-farm.onrender.com` | Main customer app URL |

## Deploy on Render

`render.yaml` in the repository root defines `kitui-farm-admin` as its own web service (`https://kitui-farm-admin.onrender.com`) alongside the main `kitui-farm` service (`https://kitui-farm.onrender.com`). Make sure `ADMIN_ORIGINS` and `ADMIN_APP_URL` on the `kitui-farm` backend service match your deployed admin app URL.
