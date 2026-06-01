# Climora Weather

A premium weather dashboard with a private WeatherAPI.com proxy.

## Run Locally

Create a `.env` file:

```txt
WEATHER_API_KEY=your_weatherapi_key
```

Start the server:

```bash
npm start
```

## Deploy

On Vercel, deploy the project root with the included `vercel.json` and `api/weather.js`.
Vercel serves the static files from the root and runs `/api/weather` as a serverless function.

Required environment variable:

```txt
WEATHER_API_KEY=your_weatherapi_key
```

Recommended production environment:

```txt
NODE_ENV=production
```

The local server uses `process.env.PORT` when the hosting platform provides it.
