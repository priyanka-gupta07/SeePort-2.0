"use strict";
/* Search, library, discover, notifications, crew.
   Loaded after app.js and uses its helpers. */

const panel = document.getElementById("panel");
const panelTitle = document.getElementById("panelTitle");
const panelTabs = document.getElementById("panelTabs");
const panelBody = document.getElementById("panelBody");
let panelRequest = 0;

function openPanel(title) {
  panelRequest++;
  panelTitle.textContent = title;
  panelTabs.replaceChildren();
  panelBody.replaceChildren();
  if (!panel.open) panel.showModal();
  return panelRequest;
}

function showTitles(items, emptyMessage, defaultType = "movie") {
  panelBody.replaceChildren();
  if (!items.length) return appendEmptyMessage(panelBody, emptyMessage);

  items.forEach(item => {
    const label = item.title || item.name || "Untitled";
    const card = document.createElement("article");
    card.className = "details-recommendation-card";
    card.tabIndex = 0;
    card.setAttribute("role", "link");

    const image = document.createElement("img");
    image.src = item.poster_path ? `${TMDB_POSTER_SMALL}${item.poster_path}` : NO_POSTER;
    image.alt = "";
    const name = document.createElement("h3");
    name.textContent = label;
    card.append(image, name);

    const open = () => {
      panel.close();
      openTitleDetails(item.id, item.media_type || defaultType, { title: label });
    };
    card.addEventListener("click", open);
    card.addEventListener("keydown", event => {
      if (event.key === "Enter") open();
    });
    panelBody.appendChild(card);
  });
}

async function loadIntoPanel(title, getItems, emptyMessage) {
  const request = openPanel(title);
  appendEmptyMessage(panelBody, "Loading…");
  try {
    const items = await getItems();
    if (request === panelRequest) showTitles(items, emptyMessage);
  } catch (error) {
    console.warn(error);
    if (request === panelRequest) {
      showTitles([], "Couldn't load this. Check the backend and try again.");
    }
  }
}

function openLibrary(start = "watched") {
  openPanel("Your library");
  const tabs = { watched: "Watched", watchlist: "Watchlist", favourites: "Favourites" };
  const select = name => {
    [...panelTabs.children].forEach(button =>
      button.setAttribute("aria-pressed", String(button.dataset.tab === name)));
    showTitles(getSavedTitles(STORAGE_KEYS[name]), "Nothing saved here yet.");
  };
  Object.entries(tabs).forEach(([name, text]) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.tab = name;
    button.textContent = text;
    button.addEventListener("click", () => select(name));
    panelTabs.appendChild(button);
  });
  select(start);
}

// Most recently saved title: favourites first, then watched, then watchlist.
function latestSaved() {
  return ["favourites", "watched", "watchlist"]
    .map(name => getSavedTitles(STORAGE_KEYS[name])[0])
    .find(Boolean);
}

const results = async path => (await fetchJSON(path)).results || [];

const discover = [
  async () => {
  const data = await fetchJSON("/api/recommendations/personalized", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      watched: getSavedTitles(STORAGE_KEYS.watched),
      watchlist: getSavedTitles(STORAGE_KEYS.watchlist),
      favourites: getSavedTitles(STORAGE_KEYS.favourites)
    }),
    timeout: 60000
  });

  return data.results || [];
},
  () => results("/api/movies/trending"),
  async () => {
    const seed = latestSaved();
    let without = "";
    if (seed) {
      const data = await fetchJSON(`/api/title/${seed.media_type || "movie"}/${seed.id}`);
      without = (data.genres || []).map(genre => genre.id).join(",");
    }
    return results(`/api/discover/outside?without=${without}`);
  }
];

document.querySelectorAll(".discover-card").forEach((card, i) => {
  card.addEventListener("click", event => {
    event.preventDefault();
    loadIntoPanel(card.querySelector("b").textContent, discover[i],
      "No titles found right now.");
  });
});

function onClick(selector, handler) {
  document.querySelector(selector)?.addEventListener("click", event => {
    event.preventDefault();
    handler();
  });
}

onClick('.main-nav a[href="#recently-watched"]', () => openLibrary());
onClick('.main-nav a[href="#discover"]', () =>
  document.getElementById("discover").scrollIntoView({ behavior: "smooth" }));
onClick(".main-nav a.active", () => window.scrollTo({ top: 0, behavior: "smooth" }));
onClick(".brand", () => window.scrollTo({ top: 0, behavior: "smooth" }));
onClick(".section-heading a", () => openLibrary("watched"));
onClick(".profile", () => openLibrary("watchlist"));
onClick(".notification", () => {
  openPanel("Notifications");
  appendEmptyMessage(panelBody, "You have no notifications.");
});
onClick("#panelClose", () => panel.close());

document.getElementById("searchInput")?.addEventListener("keydown", event => {
  const query = event.currentTarget.value.trim();
  if (event.key !== "Enter" || !query) return;
  event.preventDefault();
  loadIntoPanel(`Results for “${query}”`,
    () => results(`/api/search?q=${encodeURIComponent(query)}`),
    "No matches. Try another title.");
});

function renderDetailsExtras(data) {
  const crewBox = document.getElementById("detailsCrew");
  const jobs = ["Director", "Screenplay", "Writer", "Producer",
    "Director of Photography", "Original Music Composer", "Editor"];

  const crew = (data.credits?.crew || [])
    .filter(person => jobs.includes(person.job))
    .sort((a, b) => jobs.indexOf(a.job) - jobs.indexOf(b.job))
    .slice(0, 8);

  crewBox.replaceChildren(...crew.map(person => {
    const item = document.createElement("div");
    item.className = "details-crew-item";
    const name = document.createElement("h3");
    name.textContent = person.name;
    const job = document.createElement("p");
    job.textContent = person.job;
    item.append(name, job);
    return item;
  }));

  document.getElementById("detailsCrewSection").hidden = !crew.length;
}
