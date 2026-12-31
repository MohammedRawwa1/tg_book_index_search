# Telegram relay (Cloudflare Worker)

This Worker wakes the sleeping Render service and forwards Telegram updates.
Use it when Render answers Telegram's POST with `429 Too Many Requests` while
the Free instance is asleep.

Flow: Telegram -> Worker (POST) -> `GET /health/live` until 200 -> forward the
POST to Render -> return Render's answer to Telegram. No traffic reaches
Render while the bot is idle, so no Free instance hours are used.

## Stages

1. Install or check Node.js (v20+), then log in to a free Cloudflare account:

   ```bash
   npx wrangler login
   ```

2. Check `wrangler.toml` here. `UPSTREAM_ORIGIN` must be the Render URL:

   ```toml
   UPSTREAM_ORIGIN = "https://tg-book-index-search-tkcj.onrender.com"
   ```

3. Deploy the Worker from this folder:

   ```bash
   npx wrangler deploy
   ```

   Copy the printed `https://tg-book-index-telegram-relay.<account>.workers.dev`
   address.

4. In the Render dashboard, add one env var:

   ```
   WEBHOOK_BASE_URL = https://tg-book-index-telegram-relay.<account>.workers.dev
   ```

   The app appends `/webhook/<BOT_TOKEN>` itself. Save it; Render redeploys the
   service and calls `setWebhook` with the relay URL on boot.

5. Verify: open the Worker URL in a browser. A GET answers 405 with a JSON
   hint. Send `/start` to the bot while the Render service is asleep. The
   first reply can take the cold-start time (about 17-30 s), not minutes.

6. Watch live Worker logs if needed:

   ```bash
   npx wrangler tail
   ```

The GitHub Actions waker can stay as a backup. It is not required once the
relay is set up.
