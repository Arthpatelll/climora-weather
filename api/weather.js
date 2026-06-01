const https = require("node:https");

const WEATHER_API_ENDPOINT = "https://api.weatherapi.com/v1/forecast.json";
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 40;
const WEATHER_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_QUERY_LENGTH = 80;

const rateLimitStore = new Map();
const weatherCache = new Map();

module.exports = async function handler(request, response) {
  setSecurityHeaders(response);

  if (request.method !== "GET" && request.method !== "HEAD") {
    sendJson(response, 405, { error: { message: "Method not allowed." } });
    return;
  }

  const apiKey = process.env.WEATHER_API_KEY;
  const requestUrl = new URL(request.url, `https://${request.headers.host || "localhost"}`);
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

  try {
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
  } catch (error) {
    sendJson(response, 500, { error: { message: "Server error. Please try again." } });
  }
};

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

  return request.socket?.remoteAddress || "unknown";
}

function checkRateLimit(clientIp) {
  cleanStores();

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
