const form = document.querySelector("#searchForm");
const cityInput = document.querySelector("#cityInput");
const toast = document.querySelector("#toast");
const recentWrap = document.querySelector("#recentWrap");
const recentList = document.querySelector("#recentList");
const forecastGrid = document.querySelector("#forecastGrid");
const forecastSummary = document.querySelector("#forecastSummary");
const hourlyStrip = document.querySelector("#hourlyStrip");
const hourlySummary = document.querySelector("#hourlySummary");
const locationButton = document.querySelector("#locationButton");
const favoriteButton = document.querySelector("#favoriteButton");
const favoritesWrap = document.querySelector("#favoritesWrap");
const favoritesList = document.querySelector("#favoritesList");
const unitButtons = document.querySelectorAll("[data-unit]");

const els = {
  date: document.querySelector("#currentDate"),
  time: document.querySelector("#currentTime"),
  location: document.querySelector("#locationName"),
  condition: document.querySelector("#weatherCondition"),
  conditionPill: document.querySelector("#conditionPill"),
  temperature: document.querySelector("#temperature"),
  icon: document.querySelector("#weatherIcon"),
  feelsLike: document.querySelector("#feelsLike"),
  wind: document.querySelector("#windSpeed"),
  humidity: document.querySelector("#humidity"),
  pressure: document.querySelector("#pressure"),
  visibility: document.querySelector("#visibility"),
  sunrise: document.querySelector("#sunrise"),
  sunset: document.querySelector("#sunset"),
  aqiValue: document.querySelector("#aqiValue"),
  aqiLabel: document.querySelector("#aqiLabel"),
};

let recentSearches = JSON.parse(localStorage.getItem("climoraRecentSearches") || "[]");
let favoriteCities = JSON.parse(localStorage.getItem("climoraFavoriteCities") || "[]");
let unit = localStorage.getItem("climoraUnit") || "metric";
let activeWeatherData = null;
let toastTimer;

function updateClock() {
  const now = new Date();
  els.date.textContent = new Intl.DateTimeFormat("en", {
    weekday: "long",
    month: "short",
    day: "numeric",
  }).format(now);
  els.time.textContent = new Intl.DateTimeFormat("en", {
    hour: "2-digit",
    minute: "2-digit",
  }).format(now);
}

function getWeatherClass(condition = "") {
  const text = condition.toLowerCase();

  if (text.includes("thunder")) return "weather-storm";
  if (text.includes("snow") || text.includes("sleet") || text.includes("ice")) return "weather-snow";
  if (text.includes("rain") || text.includes("drizzle")) return "weather-rain";
  if (text.includes("cloud") || text.includes("overcast") || text.includes("fog") || text.includes("mist")) {
    return "weather-cloud";
  }

  return "weather-clear";
}

function formatTime(value) {
  return value || "--";
}

function formatDay(value) {
  return new Intl.DateTimeFormat("en", {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(new Date(`${value}T12:00:00`));
}

function formatHour(value) {
  return new Intl.DateTimeFormat("en", {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value.replace(" ", "T")));
}

function getTemp(valueC, valueF) {
  return Math.round(unit === "metric" ? valueC : valueF);
}

function getWind(valueKph, valueMph) {
  const speed = Math.round(unit === "metric" ? valueKph : valueMph);
  return `${speed} ${unit === "metric" ? "km/h" : "mph"}`;
}

function getPressure(valueMb, valueIn) {
  return unit === "metric" ? `${Math.round(valueMb)} mb` : `${valueIn.toFixed(2)} in`;
}

function getVisibility(valueKm, valueMiles) {
  const value = unit === "metric" ? valueKm : valueMiles;
  return `${value.toFixed(1)} ${unit === "metric" ? "km" : "mi"}`;
}

function getUnitLabel() {
  return unit === "metric" ? "C" : "F";
}

function getAqiLabel(index) {
  const labels = {
    1: "Good",
    2: "Moderate",
    3: "Unhealthy for sensitive groups",
    4: "Unhealthy",
    5: "Very unhealthy",
    6: "Hazardous",
  };
  return labels[index] || "Unavailable";
}

function setLoading(isLoading) {
  document.body.classList.toggle("is-loading", isLoading);
  form.querySelector("button").disabled = isLoading;
  locationButton.disabled = isLoading;
  favoriteButton.disabled = isLoading || !activeWeatherData;
}

function showToast(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add("show");
  toastTimer = setTimeout(() => toast.classList.remove("show"), 3600);
}

function saveRecentSearch(city) {
  const normalized = city.trim();
  recentSearches = [
    normalized,
    ...recentSearches.filter((item) => item.toLowerCase() !== normalized.toLowerCase()),
  ].slice(0, 6);
  localStorage.setItem("climoraRecentSearches", JSON.stringify(recentSearches));
  renderRecentSearches();
}

function saveFavoriteCity(city) {
  const normalized = city.trim();
  favoriteCities = [
    normalized,
    ...favoriteCities.filter((item) => item.toLowerCase() !== normalized.toLowerCase()),
  ].slice(0, 8);
  localStorage.setItem("climoraFavoriteCities", JSON.stringify(favoriteCities));
  renderFavoriteCities();
}

function renderRecentSearches() {
  recentWrap.hidden = recentSearches.length === 0;
  recentList.replaceChildren(
    ...recentSearches.map((city) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.city = city;
      button.textContent = city;
      return button;
    })
  );
}

function renderFavoriteCities() {
  favoritesWrap.hidden = favoriteCities.length === 0;
  favoritesList.replaceChildren(
    ...favoriteCities.map((city) => {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.city = city;
      button.textContent = city;
      return button;
    })
  );
}

function updateUnitButtons() {
  unitButtons.forEach((button) => {
    button.classList.toggle("active", button.dataset.unit === unit);
  });
}

function animateTemperature(target) {
  const start = Number(els.temperature.textContent) || 0;
  const duration = 780;
  const startedAt = performance.now();

  function tick(now) {
    const progress = Math.min((now - startedAt) / duration, 1);
    const eased = 1 - Math.pow(1 - progress, 3);
    els.temperature.textContent = Math.round(start + (target - start) * eased);

    if (progress < 1) {
      requestAnimationFrame(tick);
    }
  }

  requestAnimationFrame(tick);
}

async function fetchJson(url, errorMessage) {
  const response = await fetch(url);
  const data = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(data?.error?.message || errorMessage);
  }
  return data;
}

async function fetchWeather(city) {
  const url = `/api/weather?q=${encodeURIComponent(city)}`;
  return fetchJson(url, "Weather data is unavailable right now.");
}

function updateBackground(className) {
  document.body.classList.remove("weather-clear", "weather-rain", "weather-cloud", "weather-snow", "weather-storm");
  document.body.classList.add(className);
}

function renderWeather(data) {
  activeWeatherData = data;
  const current = data.current;
  const location = data.location;
  const today = data.forecast.forecastday[0];
  const label = current.condition.text;
  const iconUrl = `https:${current.condition.icon}`;
  const region = location.region ? `${location.region}, ` : "";
  const aqiIndex = current.air_quality?.["us-epa-index"];

  updateBackground(getWeatherClass(label));
  els.location.textContent = `${location.name}, ${region}${location.country}`;
  els.condition.textContent = label;
  els.conditionPill.textContent = label;
  els.icon.innerHTML = `<img src="${iconUrl}" alt="" />`;
  animateTemperature(getTemp(current.temp_c, current.temp_f));
  document.querySelector(".temp-value sup").innerHTML = `&deg;${getUnitLabel()}`;
  els.feelsLike.innerHTML = `${getTemp(current.feelslike_c, current.feelslike_f)}&deg;${getUnitLabel()}`;
  els.wind.textContent = getWind(current.wind_kph, current.wind_mph);
  els.humidity.textContent = `${current.humidity}%`;
  els.pressure.textContent = getPressure(current.pressure_mb, current.pressure_in);
  els.visibility.textContent = getVisibility(current.vis_km, current.vis_miles);
  els.sunrise.textContent = formatTime(today.astro.sunrise);
  els.sunset.textContent = formatTime(today.astro.sunset);
  els.aqiValue.textContent = aqiIndex ? `US EPA ${aqiIndex}` : "--";
  els.aqiLabel.textContent = getAqiLabel(aqiIndex);
  favoriteButton.querySelector("span:last-child").textContent = favoriteCities.includes(location.name)
    ? "Saved"
    : "Save city";
}

function renderForecast(data) {
  const days = data.forecast.forecastday.slice(0, 5);
  forecastGrid.innerHTML = days
    .map((day) => {
      const label = day.day.condition.text;
      const iconUrl = `https:${day.day.condition.icon}`;
      const max = getTemp(day.day.maxtemp_c, day.day.maxtemp_f);
      const min = getTemp(day.day.mintemp_c, day.day.mintemp_f);

      return `
        <article class="forecast-card glass reveal">
          <span>${formatDay(day.date)}</span>
          <img class="forecast-icon" src="${iconUrl}" alt="" />
          <strong>${max}&deg; / ${min}&deg;</strong>
          <small>${label}</small>
        </article>
      `;
    })
    .join("");

  forecastSummary.textContent = `${days.length}-day outlook updated`;
}

function renderHourly(data) {
  const currentTime = new Date(data.location.localtime.replace(" ", "T"));
  const hours = data.forecast.forecastday
    .flatMap((day) => day.hour)
    .filter((hour) => new Date(hour.time.replace(" ", "T")) >= currentTime)
    .slice(0, 12);

  hourlyStrip.innerHTML = hours
    .map((hour) => {
      const temp = getTemp(hour.temp_c, hour.temp_f);
      const rain = hour.chance_of_rain ?? 0;
      const iconUrl = `https:${hour.condition.icon}`;

      return `
        <article class="hour-card">
          <span>${formatHour(hour.time)}</span>
          <img src="${iconUrl}" alt="" />
          <strong>${temp}&deg;</strong>
          <small>${rain}% rain</small>
        </article>
      `;
    })
    .join("");

  hourlySummary.textContent = `${hours.length} upcoming hours`;
}

async function loadCity(city) {
  const query = city.trim();
  if (!query) {
    showToast("Type a city name to begin.");
    return;
  }

  try {
    setLoading(true);
    const data = await fetchWeather(query);
    renderWeather(data);
    renderForecast(data);
    renderHourly(data);
    saveRecentSearch(data.location.name);
  } catch (error) {
    showToast(error.message || "Something went wrong while fetching weather.");
  } finally {
    setLoading(false);
  }
}

function loadCurrentLocation() {
  if (!navigator.geolocation) {
    showToast("Location is not supported in this browser.");
    return;
  }

  setLoading(true);
  navigator.geolocation.getCurrentPosition(
    (position) => {
      const { latitude, longitude } = position.coords;
      loadCity(`${latitude},${longitude}`);
    },
    () => {
      setLoading(false);
      showToast("Location permission was denied or unavailable.");
    },
    {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 300000,
    }
  );
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  loadCity(cityInput.value);
});

cityInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    loadCity(cityInput.value);
  }
});

recentList.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-city]");
  if (!button) return;
  cityInput.value = button.dataset.city;
  loadCity(button.dataset.city);
});

favoritesList.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-city]");
  if (!button) return;
  cityInput.value = button.dataset.city;
  loadCity(button.dataset.city);
});

locationButton.addEventListener("click", loadCurrentLocation);

favoriteButton.addEventListener("click", () => {
  if (!activeWeatherData) return;
  saveFavoriteCity(activeWeatherData.location.name);
  renderWeather(activeWeatherData);
  showToast(`${activeWeatherData.location.name} saved to favorites.`);
});

unitButtons.forEach((button) => {
  button.addEventListener("click", () => {
    unit = button.dataset.unit;
    localStorage.setItem("climoraUnit", unit);
    updateUnitButtons();

    if (activeWeatherData) {
      renderWeather(activeWeatherData);
      renderForecast(activeWeatherData);
      renderHourly(activeWeatherData);
    }
  });
});

updateClock();
setInterval(updateClock, 1000);
renderRecentSearches();
renderFavoriteCities();
updateUnitButtons();
cityInput.focus();
loadCity(recentSearches[0] || "New York");
