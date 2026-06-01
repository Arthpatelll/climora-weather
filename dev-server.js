const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const path = require("node:path");

const PORT = Number(process.env.PORT) || 8001;
const HOST = process.env.HOST || (process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1");
const ROOT = __dirname;
const WEATHER_API_ENDPOINT = "https://api.weatherapi.com/v1/forecast.json";
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 40;
const WEATHER_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_QUERY_LENGTH = 80;

const rateLimitStore = new Map();
const weatherCache = new Map();

loadEnv();

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

const server = http.createServer(async (request, response) => {
  try {
    setSecurityHeaders(response);

    if (request.method !== "GET" && request.method !== "HEAD") {
      sendJson(response, 405, { error: { message: "Method not allowed." } });
      return;
    }

    const requestUrl = new URL(request.url, `http://${request.headers.host}`);

    if (requestUrl.pathname === "/api/weather") {
      await handleWeatherRequest(request, requestUrl, response);
      return;
    }

    serveStaticFile(requestUrl.pathname, response);
  } catch (error) {
    sendJson(response, 500, { error: { message: "Server error. Please try again." } });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Climora Weather is running at http://${HOST}:${PORT}`);
});

setInterval(cleanStores, 60 * 1000).unref();

function loadEnv() {
  const envPath = path.join(ROOT, ".env");
  if (!fs.existsSync(envPath)) return;

  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const separator = trimmed.indexOf("=");
    if (separator === -1) continue;

    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key]) process.env[key] = value;
  }
}

async function handleWeatherRequest(request, requestUrl, response) {
  const apiKey = process.env.WEATHER_API_KEY;
  const city = normalizeWeatherQuery(requestUrl.searchParams.get("q"));
  const rateLimit = checkRateLimit(getClientIp(request));

  if (!apiKey) {
    sendJson(response, 500, { error: { message: "Weather service is not configured." } });
    return;
  }

  if (!rateLimit.allowed) {
    response.setHeader("Retry-After", String(Math.ceil(rateLimit.retryAfterMs / 1000)));
    sendJson(response, 429, { error: { message: "Too many weather requests. Please try again soon." } });
    return;
  }

  if (!city.isValid) {
    sendJson(response, 400, { error: { message: city.message } });
    return;
  }

  const cacheKey = city.value.toLowerCase();
  const cached = weatherCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    response.setHeader("X-Cache", "HIT");
    sendJson(response, 200, cached.data, "public, max-age=120");
    return;
  }

  const upstreamUrl = new URL(WEATHER_API_ENDPOINT);
  upstreamUrl.search = new URLSearchParams({
    key: apiKey,
    q: city.value,
    days: "5",
    aqi: "yes",
    alerts: "no",
  });

  const { statusCode, data } = await requestJson(upstreamUrl);

  if (statusCode >= 200 && statusCode < 300) {
    weatherCache.set(cacheKey, {
      data,
      expiresAt: Date.now() + WEATHER_CACHE_TTL_MS,
    });
    response.setHeader("X-Cache", "MISS");
    sendJson(response, statusCode, data, "public, max-age=120");
    return;
  }

  sendJson(response, statusCode, {
    error: {
      message: data?.error?.message || "Weather data is unavailable right now.",
    },
  });
}

function requestJson(url) {
  return new Promise((resolve, reject) => {
    https
      .get(url, (upstreamResponse) => {
        let body = "";

        upstreamResponse.setEncoding("utf8");
        upstreamResponse.on("data", (chunk) => {
          body += chunk;
        });
        upstreamResponse.on("end", () => {
          let data;
          try {
            data = JSON.parse(body);
          } catch (error) {
            data = { error: { message: "Invalid weather service response." } };
          }

          resolve({
            statusCode: upstreamResponse.statusCode || 502,
            data,
          });
        });
      })
      .on("error", reject);
  });
}

function normalizeWeatherQuery(value) {
  const query = value?.trim().replace(/\s+/g, " ");

  if (!query) {
    return { isValid: false, message: "Type a city name to begin." };
  }

  if (query.length > MAX_QUERY_LENGTH) {
    return { isValid: false, message: "Search is too long. Try a city or coordinates." };
  }

  const coordinatePattern = /^-?\d{1,2}(?:\.\d+)?,-?\d{1,3}(?:\.\d+)?$/;
  const cityPattern = /^[a-zA-Z0-9\s,.'-]+$/;

  if (!coordinatePattern.test(query) && !cityPattern.test(query)) {
    return { isValid: false, message: "Use a city name or latitude,longitude coordinates." };
  }

  return { isValid: true, value: query };
}

function getClientIp(request) {
  const forwardedFor = request.headers["x-forwarded-for"];
  if (typeof forwardedFor === "string" && forwardedFor.trim()) {
    return forwardedFor.split(",")[0].trim();
  }
  return request.socket.remoteAddress || "unknown";
}

function checkRateLimit(clientIp) {
  const now = Date.now();
  const current = rateLimitStore.get(clientIp);

  if (!current || current.resetAt <= now) {
    rateLimitStore.set(clientIp, {
      count: 1,
      resetAt: now + RATE_LIMIT_WINDOW_MS,
    });
    return { allowed: true, retryAfterMs: 0 };
  }

  if (current.count >= RATE_LIMIT_MAX_REQUESTS) {
    return { allowed: false, retryAfterMs: current.resetAt - now };
  }

  current.count += 1;
  return { allowed: true, retryAfterMs: 0 };
}

function cleanStores() {
  const now = Date.now();

  for (const [key, value] of rateLimitStore.entries()) {
    if (value.resetAt <= now) rateLimitStore.delete(key);
  }

  for (const [key, value] of weatherCache.entries()) {
    if (value.expiresAt <= now) weatherCache.delete(key);
  }
}

function serveStaticFile(urlPath, response) {
  const safePath = path.normalize(decodeURIComponent(urlPath)).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(ROOT, safePath === "/" ? "index.html" : safePath);

  if (!filePath.startsWith(ROOT)) {
    sendText(response, 403, "Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      sendText(response, 404, "Not found");
      return;
    }

    const extension = path.extname(filePath).toLowerCase();
    response.writeHead(200, {
      "Content-Type": mimeTypes[extension] || "application/octet-stream",
      "Cache-Control": extension === ".html" ? "no-store" : "public, max-age=86400",
    });
    response.end(content);
  });
}

function setSecurityHeaders(response) {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Permissions-Policy", "camera=(), microphone=(), payment=()");
  response.setHeader(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' https://cdn.weatherapi.com data:",
      "connect-src 'self'",
      "font-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "frame-ancestors 'none'",
    ].join("; ")
  );
}

function sendJson(response, statusCode, data, cacheControl = "no-store") {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": cacheControl,
  });
  response.end(JSON.stringify(data));
}

function sendText(response, statusCode, message) {
  response.writeHead(statusCode, { "Content-Type": "text/plain; charset=utf-8" });
  response.end(message);
}
