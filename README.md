# Couch Game Night Hub

A unified TV + Phones multiplayer party game hub powered by Node.js, Express, and Socket.io.

## Included Games
- **Jingle Jeopardy** (`/jeopardy/`) — Classic trivia board with private Host view, shared TV Board, and instant phone buzzers.
- **Blank Slate** (`/blank-slate/`) — Mind-meld word matching party game (2–10 players, no host needed).
- **Quick Draw** (`/pictionary/`) — Live Pictionary sketching on phones beamed to the TV screen.

## Run Locally
```bash
npm install
npm start
```
Then open `http://localhost:3000`.

## Free Web Hosting on Render (No Credit Card Required)
This repository includes a `render.yaml` Blueprint configured for Render's **Free** tier:

1. Push this repo to GitHub (public or private).
2. Sign in to [Render](https://render.com) with GitHub.
3. Click **New + → Blueprint**, select this repository, and click **Apply** (or create a **Web Service** with Build Command `npm install`, Start Command `npm start`, Health Check Path `/healthz`, and Plan `Free`).
4. Wait ~1–2 minutes for the first deploy — Render gives you a permanent `https://<your-app>.onrender.com` URL with free HTTPS and WebSockets!

> **Free-tier note:** Render puts free services to sleep after 15 minutes with no active tabs open (~30–50s cold start on the first visit). While any game tab is open, the app automatically sends a lightweight `/healthz` keepalive so it stays awake throughout your game night.
