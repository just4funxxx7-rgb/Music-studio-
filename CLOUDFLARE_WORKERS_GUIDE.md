# Optional Migration Path: Cloudflare Workers + Static Assets

Your primary setup uses **Docker Compose + Cloudflare Tunnel** (`SELF_HOSTING_CLOUDFLARE.md`), which keeps 100% of Express, 16MB vocal uploads, and long Hugging Face warm-up timeouts working out of the box.

If you ever want a **zero-VPS serverless deployment** on Cloudflare's edge later, your architecture already separates the frontend from the server proxies cleanly:

## How Each Layer Maps

| Current (Docker + Express) | Cloudflare Workers Equivalent |
| :--- | :--- |
| `dist/` static SPA + `dist/src/assets` | Workers Static Assets (`"assets": { "directory": "./dist", "not_found_handling": "single-page-application" }`) |
| `GET /api/health` & `GET /api/hf/status` | Worker Fetch handler reading `env.GEMINI_API_KEY` and `env.HF_TOKEN` |
| `POST /api/hf/generate-music`, `generate-vocal`, `transcribe` | Direct `fetch("https://router.huggingface.co/hf-inference/models/...")` with the same fixed model allowlist |
| `POST /api/studio/*` & `POST /api/voice/*` | Gemini REST `interactions` endpoint using `env.GEMINI_API_KEY` |
| Cloud Firestore + Firebase Auth + Google Drive | Unchanged — client-side SDK talks straight to Firebase and Google Drive |
| Cloudflare Access (`Cf-Access-Jwt-Assertion`) | Handled automatically at the Cloudflare edge or verified via Web Crypto `SubtleCrypto` |

## Key Limits to Watch on Workers

- **Request body limits & CPU time**: Standard free Workers cap CPU time per request; cold-starting MusicGen or uploading large 16MB WAV recordings is significantly more reliable on **Docker Compose + Cloudflare Tunnel**.
- **Secrets**: Move `GEMINI_API_KEY` and `HF_TOKEN` via `wrangler secret put GEMINI_API_KEY` and `wrangler secret put HF_TOKEN` (never in `wrangler.jsonc` or client bundles).
- **OAuth authorized domains**: Just like Docker hosting, add your `workers.dev` or custom domain to Firebase Authentication → Authorized domains and Google Cloud OAuth JavaScript origins.
