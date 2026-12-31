// Telegram webhook relay for a sleeping Render Free service.
//
// Telegram POSTs an update here. The relay wakes the Render service with
// GET /health/live, waits until it answers 200, then forwards the original
// POST to the service and returns its answer to Telegram. Idle time sends no
// traffic to Render, so the Free instance stays spun down and uses no hours.

const HEALTH_PATH = "/health/live";
const RETRYABLE_STATUS = new Set([429, 502, 503, 504]);

function intVar(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function jsonResponse(payload, status) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function fetchWithTimeout(url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function wakeUpstream(origin, deadline) {
  while (Date.now() < deadline) {
    const remaining = deadline - Date.now();
    try {
      const response = await fetchWithTimeout(
        origin + HEALTH_PATH,
        { method: "GET" },
        Math.min(remaining, 25000),
      );
      if (response.status === 200) {
        return true;
      }
    } catch (_) {
      // Timeout or network error: retry until the deadline.
    }
    const left = deadline - Date.now();
    if (left <= 0) {
      break;
    }
    await sleep(Math.min(2000, left));
  }
  return false;
}

export default {
  async fetch(request, env) {
    const origin = String(env.UPSTREAM_ORIGIN || "")
      .trim()
      .replace(/\/+$/, "");
    if (!origin) {
      return jsonResponse({ ok: false, error: "UPSTREAM_ORIGIN is not set" }, 500);
    }
    if (request.method !== "POST") {
      return jsonResponse(
        { ok: true, service: "telegram-relay", hint: "Telegram POSTs webhook updates here" },
        405,
      );
    }

    const budgetMs = intVar(env.WAKE_BUDGET_SECONDS, 45) * 1000;
    const forwardTimeoutMs = intVar(env.FORWARD_TIMEOUT_SECONDS, 20) * 1000;
    const deadline = Date.now() + budgetMs;
    const url = new URL(request.url);
    const body = await request.arrayBuffer();

    for (let attempt = 1; attempt <= 2; attempt++) {
      const woke = await wakeUpstream(origin, deadline);
      if (!woke) {
        break;
      }
      const headers = new Headers(request.headers);
      headers.delete("host");
      try {
        const upstream = await fetchWithTimeout(
          origin + url.pathname + url.search,
          { method: "POST", headers, body },
          forwardTimeoutMs,
        );
        if (!RETRYABLE_STATUS.has(upstream.status)) {
          const responseHeaders = new Headers();
          const contentType = upstream.headers.get("content-type");
          if (contentType) {
            responseHeaders.set("content-type", contentType);
          }
          return new Response(await upstream.arrayBuffer(), {
            status: upstream.status,
            headers: responseHeaders,
          });
        }
      } catch (_) {
        // Fall through to the retry or the 503 below.
      }
      const left = deadline - Date.now();
      if (left <= 0) {
        break;
      }
      await sleep(Math.min(1500, left));
    }
    return jsonResponse({ ok: false, error: "upstream did not answer in time" }, 503);
  },
};
