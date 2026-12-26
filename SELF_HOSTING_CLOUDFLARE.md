# Self-Hosting New Dawn Studio on a Cloudflare Domain

This project is ready to self-host behind your own Cloudflare domain using **Docker Compose + Cloudflare Tunnel (`cloudflared`)**—no open router ports, automatic HTTPS certificates, and full support for the Express API (`server.ts`), Hugging Face proxy routes, Gemini studio features, Voice Studio audio uploads, and Google Drive OAuth.

---

## 1. Prerequisites

- A domain managed in **Cloudflare** (free plan works).
- A Linux server, home PC, NAS, or VPS with **Docker** and **Docker Compose** installed.
- Your free **Hugging Face** Read token (`HF_TOKEN`) and/or **Gemini API key** (`GEMINI_API_KEY`).

---

## 2. Create Your Cloudflare Tunnel

1. Open the **Cloudflare Zero Trust Dashboard** → **Networks** → **Tunnels**.
2. Click **Create a tunnel** → choose **Cloudflared** → name it `new-dawn-studio`.
3. Copy the tunnel **token** (the long string after `--token`). You will paste this into `.env` as `TUNNEL_TOKEN`.
4. Under the **Public Hostname** tab, add a route:
   - **Subdomain**: `studio` (or whatever you want, e.g. `studio.yourdomain.com`)
   - **Domain**: pick your Cloudflare domain
   - **Service Type**: `HTTP`
   - **URL**: `new-dawn-studio:3000`
   - *(Optional, under Additional application settings → Connection)*: increase **Proxy Read Timeout** to `180` seconds so cold-starting Hugging Face MusicGen/Whisper models don't time out.

> **Important:** In Cloudflare Dashboard → **SSL/TLS**, set mode to **Full (strict)**.

---

## 3. Configure Environment Variables

Copy `.env.example` to `.env` in the project root:

```bash
cp .env.example .env
```

Fill in `.env` (never commit this file):

```env
GEMINI_API_KEY="your_gemini_api_key"
HF_TOKEN="hf_your_free_read_token"
APP_URL="https://studio.yourdomain.com"
TUNNEL_TOKEN="your_cloudflare_tunnel_token"
```

---

## 4. Allow Your Domain in Firebase & Google Drive OAuth

Because **Google Drive** sign-in uses Firebase Auth popup OAuth, you must authorize your new Cloudflare domain before signing in:

1. **Firebase Console** (project `gen-lang-client-0132814653`):
   - Go to **Authentication** → **Settings** → **Authorized domains** → **Add domain**.
   - Add `studio.yourdomain.com` (hostname only, no `https://`).
2. **Google Cloud Console** (project `gen-lang-client-0132814653`):
   - Go to **APIs & Services** → **Credentials** → open your OAuth 2.0 Web Client.
   - Under **Authorized JavaScript origins**, add `https://studio.yourdomain.com`.
   - Save changes (propagation can take a few minutes).

---

## 5. Start the Studio

From the project root:

```bash
docker compose up -d --build
```

Verify everything is healthy:

```bash
docker compose ps
docker compose logs -f new-dawn-studio
```

Open `https://studio.yourdomain.com` in your browser. Your local health endpoint is also reachable on the host at `http://127.0.0.1:3000/api/health` and returns:

```json
{ "ok": true, "model": "gemini-helium", "configured": true, "hfConfigured": true }
```

*(Port 3000 is bound strictly to `127.0.0.1` so all public traffic must pass through Cloudflare.)*

---

## 6. Optional: Lock Down Access to Your Label Only

Because this is a private production studio, you can protect the entire domain with free **Cloudflare Access** before anyone even reaches the app:

1. In **Cloudflare Zero Trust** → **Access** → **Applications** → **Add an application** → **Self-hosted**.
2. Set the domain to `studio.yourdomain.com`.
3. Create an **Allow** policy matching your email (`new.dawn.industries2026@gmail.com`) and any label collaborators.

---

## 7. Updating Later

```bash
git pull
docker compose up -d --build
```

If you prefer running without Docker using Node 20/22+ directly alongside a standalone `cloudflared` daemon (see `cloudflared/config.example.yml`):

```bash
npm ci
npm run build
npm run build:server
npm run start:prod
```

---

## Security Notes

- `GEMINI_API_KEY`, `HF_TOKEN`, and `TUNNEL_TOKEN` are never baked into the client bundle or Docker image (`.dockerignore` and `.gitignore` exclude `.env*`).
- The container runs as the non-root `node` user.
- `server.ts` enables `trust proxy`, disables `x-powered-by`, adds `HSTS`, `X-Content-Type-Options: nosniff`, `Permissions-Policy: microphone=(self)` (for Voice Studio), and `Cross-Origin-Opener-Policy: same-origin-allow-popups` (for Google Drive OAuth popups).
