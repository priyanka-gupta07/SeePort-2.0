"use strict";

/* ==========================================================================
   SEEPORT V2 — app.js (stabilised)
   --------------------------------------------------------------------------
   Sections
     1. Config & small helpers
     2. YouTube IFrame API loader
     3. Home hero (Choice of the Day + trailer + controls)
     4. Recently watched
     5. Title details page (data, rendering, history, navigation)
     6. Cinematic page-opening transition   (separate from scroll reveal)
     7. Details-page scroll reveal          (details page ONLY)
     8. Start-up
   ========================================================================== */


/* ==========================================================================
   1. CONFIG & SMALL HELPERS
   ========================================================================== */

const API_BASE = "http://localhost:5000";
const TMDB_IMAGE = "https://image.tmdb.org/t/p/original";
const TMDB_POSTER_SMALL = "https://image.tmdb.org/t/p/w342";

const REQUEST_TIMEOUT_MS = 15000;

// How long we wait for the details data before starting the opening
// transition anyway. If the data is back in time, its cinematic identity is
// used; otherwise the neutral "atmospheric" effect plays immediately.
const TRANSITION_START_DELAY_MS = 300;

let trailerPlayer = null;
let currentMovie = null;
let heroPausedByUser = false;

// Resolves once Choice of the Day has been chosen (or has failed).
let choiceOfDayReady = Promise.resolve();

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// fetch + timeout + status check + JSON parse.
async function fetchJSON(path, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    options.timeout || REQUEST_TIMEOUT_MS
  );

  try {
    const response = await fetch(`${API_BASE}${path}`, {
      ...options,
      signal: controller.signal
    });

    if (!response.ok) {
      throw new Error(`Request failed (${response.status}): ${path}`);
    }

    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

// YouTube video keys are short alphanumeric ids.
function isValidYouTubeKey(key) {
  return typeof key === "string" && /^[\w-]{6,20}$/.test(key);
}


/* ==========================================================================
   2. YOUTUBE IFRAME API LOADER
   ========================================================================== */

let youTubeApiState = "idle"; // idle | loading | ready
const youTubeApiQueue = [];

// callback(error) — error is undefined when the API is ready.
function loadYouTubeAPI(callback) {
  if (window.YT && window.YT.Player) {
    callback();
    return;
  }

  youTubeApiQueue.push(callback);

  if (youTubeApiState === "loading") return;
  youTubeApiState = "loading";

  const previousHandler = window.onYouTubeIframeAPIReady;

  window.onYouTubeIframeAPIReady = () => {
    if (typeof previousHandler === "function") previousHandler();

    youTubeApiState = "ready";
    youTubeApiQueue.splice(0).forEach(queued => queued());
  };

  if (!document.getElementById("youtube-api")) {
    const script = document.createElement("script");
    script.id = "youtube-api";
    script.src = "https://www.youtube.com/iframe_api";

    script.onerror = () => {
      youTubeApiState = "idle";
      script.remove();
      youTubeApiQueue
        .splice(0)
        .forEach(queued => queued(new Error("YouTube API failed to load")));
    };

    document.head.appendChild(script);
  }
}


/* ==========================================================================
   3. HOME HERO — CHOICE OF THE DAY
   ========================================================================== */

const heroVideo = document.getElementById("heroVideo");
const heroTitle = document.getElementById("heroTitle");
const heroDescription = document.getElementById("heroDescription");
const heroMetadata = document.getElementById("heroMetadata");

const muteButton = document.getElementById("muteVideo");
const pauseButton = document.getElementById("pauseVideo");
const saveButton = document.getElementById("savePick");
const exploreButton = document.getElementById("exploreTitle");

const genres = {
  28: "Action",
  12: "Adventure",
  16: "Animation",
  18: "Drama",
  27: "Horror",
  35: "Comedy",
  53: "Thriller",
  878: "Sci-Fi",
  9648: "Mystery",
  10749: "Romance",
  14: "Fantasy",
  80: "Crime",
  99: "Documentary",
  36: "History",
  10402: "Music",
  10751: "Family",
  10752: "War",
  37: "Western"
};

const CHOICE_KEY = "seeportChoiceOfDay";

function getTodayKey() {
  const now = new Date();

  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function readSavedChoice() {
  try {
    return JSON.parse(localStorage.getItem(CHOICE_KEY) || "null");
  } catch {
    return null;
  }
}

function saveChoice(today, movie) {
  try {
    localStorage.setItem(
      CHOICE_KEY,
      JSON.stringify({ date: today, id: movie.id, movie })
    );
  } catch {
    // Storage unavailable — the pick simply won't persist across refreshes.
  }
}

function renderHero(movie) {
  if (heroTitle) heroTitle.textContent = movie.title || movie.name || "SeePort";

  if (heroDescription) {
    heroDescription.textContent =
      movie.overview || "Discover this title on SeePort.";
  }

  if (heroMetadata) {
    heroMetadata.replaceChildren();

    movie.genre_ids?.slice(0, 3).forEach(id => {
      if (genres[id]) {
        const tag = document.createElement("span");
        tag.textContent = genres[id];
        heroMetadata.appendChild(tag);
      }
    });
  }
}

// ----- Hero trailer ---------------------------------------------------------

function hideHeroVideo() {
  if (!heroVideo) return;

  heroVideo.pause();
  heroVideo.style.display = "none";
}

function destroyHeroTrailer() {
  if (trailerPlayer && typeof trailerPlayer.destroy === "function") {
    try {
      trailerPlayer.destroy();
    } catch {
      // Player already gone — nothing to clean up.
    }
  }

  trailerPlayer = null;
  document.getElementById("heroTrailer")?.remove();
}

// No trailer / trailer failed: fall back to the original hero video and use
// the title's backdrop as its poster when one exists.
function showHeroFallback(movie) {
  destroyHeroTrailer();

  if (!heroVideo) return;

  heroVideo.style.display = "";

  if (movie?.backdrop_path) {
    heroVideo.poster = `${TMDB_IMAGE}${movie.backdrop_path}`;
  }

  heroVideo.muted = true;

  const playing = heroVideo.play?.();
  if (playing && typeof playing.catch === "function") {
    playing.catch(() => { });
  }
}

function mountHeroTrailer(key, movie) {
  const hero = document.querySelector(".hero");
  if (!hero) return;

  destroyHeroTrailer();

  // The YouTube API swaps this <div> for its own <iframe> and keeps the id,
  // so the #heroTrailer rules in style.css still apply.
  const mount = document.createElement("div");
  mount.id = "heroTrailer";
  hero.prepend(mount);

  loadYouTubeAPI(apiError => {
    if (movie !== currentMovie) return;

    if (apiError || !document.getElementById("heroTrailer")) {
      showHeroFallback(movie);
      return;
    }

    try {
      trailerPlayer = new YT.Player("heroTrailer", {
        videoId: key,
        playerVars: {
          autoplay: 1,
          mute: 1,
          loop: 1,
          playlist: key,
          controls: 0,
          playsinline: 1,
          rel: 0,
          modestbranding: 1,
          disablekb: 1,
          iv_load_policy: 3
        },
        events: {
          onReady: event => {
            event.target.mute();

            if (!heroPausedByUser) event.target.playVideo();
          },
          onStateChange: event => {
            // Only hide the fallback video once the trailer is really playing.
            if (event.data === YT.PlayerState.PLAYING) hideHeroVideo();
          },
          onError: () => {
            // Embedding disabled, video removed, etc.
            showHeroFallback(movie);
          }
        }
      });
    } catch (error) {
      console.warn("Hero trailer could not start:", error);
      showHeroFallback(movie);
    }
  });
}

// A missing trailer or a failing /videos request must never break the hero.
async function loadHeroTrailer(movie) {
  if (!heroVideo) return;

  try {
    const payload = await fetchJSON(`/api/movies/${movie.id}/videos`);

    if (movie !== currentMovie) return;

    const key = payload?.trailer?.key;

    if (!isValidYouTubeKey(key)) {
      showHeroFallback(movie);
      return;
    }

    mountHeroTrailer(key, movie);
  } catch (error) {
    console.warn("Hero trailer unavailable:", error);

    if (movie === currentMovie) showHeroFallback(movie);
  }
}

async function loadChoiceOfDay() {
  const today = getTodayKey();
  const saved = readSavedChoice();

  // Today's pick stays unchanged across refreshes.
  let movie = saved?.date === today && saved.movie ? saved.movie : null;

  try {
    if (!movie) {
      const data = await fetchJSON("/api/movies/trending");

      const movies = (data.results || []).filter(
        item => item && item.id && (item.title || item.name)
      );

      // Avoid repeating yesterday's choice.
      const fresh = movies.filter(item => item.id !== saved?.id);
      const pool = fresh.length ? fresh : movies;

      movie = pool[Math.floor(Math.random() * pool.length)];

      if (!movie) throw new Error("No movies returned by TMDB");

      saveChoice(today, movie);
    }
  } catch (error) {
    console.error("Choice of the Day error:", error);

    if (heroTitle) heroTitle.textContent = "SeePort";
    if (heroDescription) {
      heroDescription.textContent =
        "We couldn't load today's pick. Please try again.";
    }
    heroMetadata?.replaceChildren();

    return;
  }

  featuredDate = today;
  showFeatured(movie);
}

let featuredPool = [];
let featuredDate = "";

function syncHeroButtons() {
  if (!currentMovie) return;
  const title = { ...currentMovie, media_type: currentMovie.media_type || "movie" };
  const saved = isTitleSaved(STORAGE_KEYS.watchlist, title);
  saveButton?.setAttribute("aria-pressed", String(saved));
  saveButton?.setAttribute("aria-label",
    saved ? "Remove today's pick from watchlist" : "Save today's pick");
  const watched = document.getElementById("markWatched");
  if (watched) watched.textContent = isTitleSaved(STORAGE_KEYS.watched, title)
    ? "✓ Watched" : "✓ Mark as watched";
}

function showFeatured(movie) {
  currentMovie = movie;
  heroPausedByUser = false;
  if (pauseButton) pauseButton.textContent = "Ⅱ";
  if (muteButton) muteButton.innerHTML = "⌁<small>×</small>";
  showHeroFallback(movie); // clears the previous trailer
  renderHero(movie);
  syncHeroButtons();
  loadHeroTrailer(movie);
}

async function showNextFeatured() {
  if (!currentMovie) return;
  try {
    if (!featuredPool.length) {
      const data = await fetchJSON("/api/movies/trending");
      featuredPool = (data.results || []).filter(m => m && m.id && (m.title || m.name));
    }
    if (!featuredPool.length) return;
    const i = featuredPool.findIndex(m => m.id === currentMovie.id);
    showFeatured(featuredPool[(i + 1) % featuredPool.length]);
  } catch (error) {
    console.warn("Next title unavailable:", error);
  }
}

document.getElementById("nextPick")?.addEventListener("click", showNextFeatured);

// Pick a new title if the page stays open past midnight.
setInterval(() => {
  if (featuredDate && featuredDate !== getTodayKey() && detailsPage?.hidden) {
    featuredPool = [];
    choiceOfDayReady = loadChoiceOfDay();
  }
}, 60000);

// ----- Hero controls --------------------------------------------------------

if (heroVideo) heroVideo.muted = true;

muteButton?.addEventListener("click", () => {
  if (trailerPlayer && typeof trailerPlayer.isMuted === "function") {
    if (trailerPlayer.isMuted()) {
      trailerPlayer.unMute();
      muteButton.innerHTML = "⌁";
    } else {
      trailerPlayer.mute();
      muteButton.innerHTML = "⌁<small>×</small>";
    }
    return;
  }

  // Fallback video is showing instead of the trailer.
  if (heroVideo && heroVideo.style.display !== "none") {
    heroVideo.muted = !heroVideo.muted;
    muteButton.innerHTML = heroVideo.muted ? "⌁<small>×</small>" : "⌁";
  }
});

pauseButton?.addEventListener("click", () => {
  if (trailerPlayer && typeof trailerPlayer.getPlayerState === "function" && window.YT) {
    if (trailerPlayer.getPlayerState() === YT.PlayerState.PLAYING) {
      trailerPlayer.pauseVideo();
      heroPausedByUser = true;
      pauseButton.textContent = "▶";
    } else {
      trailerPlayer.playVideo();
      heroPausedByUser = false;
      pauseButton.textContent = "Ⅱ";
    }
    return;
  }

  if (heroVideo && heroVideo.style.display !== "none") {
    if (heroVideo.paused) {
      const playing = heroVideo.play();
      if (playing && typeof playing.catch === "function") {
        playing.catch(() => { });
      }
      heroPausedByUser = false;
      pauseButton.textContent = "Ⅱ";
    } else {
      heroVideo.pause();
      heroPausedByUser = true;
      pauseButton.textContent = "▶";
    }
  }
});

// Pause the hero while the details page is open; resume on the way back
// (unless the person paused it themselves).
function pauseHeroMedia() {
  try {
    if (trailerPlayer && typeof trailerPlayer.pauseVideo === "function") {
      trailerPlayer.pauseVideo();
    }
    heroVideo?.pause();
  } catch {
    // Player not ready — nothing to pause.
  }
}

function resumeHeroMedia() {
  if (heroPausedByUser) return;

  try {
    if (trailerPlayer && typeof trailerPlayer.playVideo === "function") {
      trailerPlayer.playVideo();
    } else if (heroVideo && heroVideo.style.display !== "none") {
      const playing = heroVideo.play();
      if (playing && typeof playing.catch === "function") {
        playing.catch(() => { });
      }
    }
  } catch {
    // Player not ready — nothing to resume.
  }
}

// Mark featured movie as watched. The state is stored in the same history
// collection used by the details page and Recently Watched.
document.getElementById("markWatched")?.addEventListener("click", () => {
  if (!currentMovie) return;

  markAsWatched(currentMovie);

  const button = document.getElementById("markWatched");
  if (button) button.textContent = "✓ Watched";
});

// Save today's pick to / remove it from the watchlist.
saveButton?.addEventListener("click", () => {
  if (!currentMovie) return;

  const featuredTitle = {
    ...currentMovie,
    media_type: currentMovie.media_type || "movie"
  };
  const saved = updateTitleCollection(STORAGE_KEYS.watchlist, featuredTitle);
  saveButton.setAttribute("aria-pressed", String(saved));
  saveButton.setAttribute(
    "aria-label",
    saved ? "Remove today's pick from watchlist" : "Save today's pick"
  );
});

// Open featured title details.
// If the pick is still loading, wait for it instead of silently doing
// nothing — this is what made the first click appear to be ignored.
exploreButton?.addEventListener("click", async () => {
  if (!currentMovie) await choiceOfDayReady;
  if (!currentMovie) return;

  openTitleDetails(
    currentMovie.id,
    currentMovie.media_type === "tv" ? "tv" : "movie",
    { title: currentMovie.title || currentMovie.name }
  );
});

/* ==========================================================================
   4. RECENTLY WATCHED
   ========================================================================== */

const recentRow = document.getElementById("recentRow");

const WATCH_HISTORY_KEY = "seeportWatchHistory";

function getWatchHistory() {
  try {
    return JSON.parse(localStorage.getItem(WATCH_HISTORY_KEY) || "[]");
  } catch {
    return [];
  }
}

function renderRecentlyWatched() {
  if (!recentRow) return;

  recentRow.querySelectorAll(".recent-card").forEach(card => {
    card.remove();
  });

  const nextButton = recentRow.querySelector(".row-next");

  getWatchHistory().forEach(movie => {
    if (!movie.poster_path) return;

    const card = document.createElement("article");
    card.className = "recent-card";
    card.tabIndex = 0;
    card.setAttribute("role", "link");
    card.setAttribute("aria-label", `Open ${movie.title || "recently watched title"}`);

    const image = document.createElement("img");
    image.src = `${TMDB_POSTER_SMALL}${movie.poster_path}`;
    image.alt = movie.title || "";
    image.loading = "lazy";

    card.appendChild(image);

    const open = () => openTitleDetails(
      movie.id,
      movie.media_type || "movie",
      { title: movie.title || "" }
    );

    card.addEventListener("click", open);
    card.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        open();
      }
    });

    recentRow.insertBefore(card, nextButton);
  });
}

function markAsWatched(movie) {
  const mediaType = movie.media_type || "movie";
  const history = getWatchHistory().filter(item =>
    !(item.id === movie.id && (item.media_type || "movie") === mediaType)
  );

  history.unshift({
    id: movie.id,
    title: movie.title || movie.name,
    poster_path: movie.poster_path,
    media_type: mediaType,
    watchedAt: Date.now()
  });

  try {
    localStorage.setItem(
      WATCH_HISTORY_KEY,
      JSON.stringify(history)
    );
  } catch {
    // Storage full or unavailable.
  }

  renderRecentlyWatched();
}

// Recently watched scrolling
document.querySelector(".row-next")?.addEventListener("click", () => {
  document.querySelector(".recent-row")?.scrollBy({
    left: 340,
    behavior: "smooth"
  });
});


/* ==========================================================================
   5. TITLE DETAILS EXPERIENCE
   ========================================================================== */

const detailsPage = document.getElementById("detailsPage");
const homePage = document.querySelector(".app-shell");
const detailsBackdrop = document.getElementById("detailsBackdrop");

const detailsPoster = document.getElementById("detailsPoster");
const detailsTitle = document.getElementById("detailsTitle");
const detailsType = document.getElementById("detailsType");
const detailsMetadata = document.getElementById("detailsMetadata");
const detailsGenres = document.getElementById("detailsGenres");
const detailsOverview = document.getElementById("detailsOverview");

const detailsTrailer = document.getElementById("detailsTrailer");
const detailsTrailerSection = document.getElementById("detailsTrailerSection");
const detailsCast = document.getElementById("detailsCast");
const detailsRecommendations = document.getElementById("detailsRecommendations");
const detailsDirector = document.getElementById("detailsDirector");

const detailsWatched = document.getElementById("detailsWatched");
const detailsWatchlist = document.getElementById("detailsWatchlist");
const detailsFavourite = document.getElementById("detailsFavourite");

const STORAGE_KEYS = {
  watched: "seeportWatchHistory",
  watchlist: "seeportWatchlist",
  favourites: "seeportFavourites"
};

const NO_POSTER = "https://placehold.co/500x750/182234/c1c9d5?text=No+Poster";

let activeTitle = null;

// Incremented for every open / cancel so slow, outdated responses can never
// overwrite a newer one.
let detailsRequestId = 0;

// ----- Saved collections (watched / watchlist / favourites) -----------------

function getSavedTitles(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || "[]");
  } catch {
    return [];
  }
}

function isTitleSaved(key, title) {
  return getSavedTitles(key).some(item =>
    item.id === title.id &&
    item.media_type === title.media_type
  );
}

function updateTitleCollection(key, title) {
  const saved = getSavedTitles(key);

  const exists = saved.some(item =>
    item.id === title.id &&
    item.media_type === title.media_type
  );

  const updated = exists
    ? saved.filter(item =>
      !(item.id === title.id &&
        item.media_type === title.media_type)
    )
    : [{
      id: title.id,
      title: title.title || title.name,
      poster_path: title.poster_path,
      media_type: title.media_type || "movie",
      addedAt: Date.now()
    }, ...saved];

  try {
    localStorage.setItem(key, JSON.stringify(updated));
  } catch {
    // Storage full or unavailable.
  }

  renderRecentlyWatched();
  updateDetailActionButtons();

  return !exists;
}

function updateDetailActionButtons() {
  if (!activeTitle) return;

  const watched = isTitleSaved(STORAGE_KEYS.watched, activeTitle);
  const watchlisted = isTitleSaved(STORAGE_KEYS.watchlist, activeTitle);
  const favourite = isTitleSaved(STORAGE_KEYS.favourites, activeTitle);

  if (detailsWatched) {
    detailsWatched.textContent = watched ? "✓ Watched" : "✓ Mark as Watched";
    detailsWatched.classList.toggle("is-active", watched);
  }

  if (detailsWatchlist) {
    detailsWatchlist.textContent = watchlisted ? "✓ In Watchlist" : "+ Watchlist";
    detailsWatchlist.classList.toggle("is-active", watchlisted);
  }

  if (detailsFavourite) {
    detailsFavourite.textContent = favourite ? "♥ Favourited" : "♡ Favourite";
    detailsFavourite.classList.toggle("is-active", favourite);
  }
}

// ----- Show / hide pages ----------------------------------------------------

function setHomeHidden(hidden) {
  if (!homePage) return;

  ["hero", "recent-section", "discover-section"].forEach(className => {
    const section = homePage.querySelector(`.${className}`);
    if (section) section.hidden = hidden;
  });
}

// Remove the details trailer iframe so it stops playing (audio included)
// when the details page is hidden or its content is replaced.
function clearDetailsTrailer() {
  detailsTrailer?.replaceChildren();
}

function showDetailsPage() {
  if (!detailsPage) return;

  pauseHeroMedia();
  setHomeHidden(true);

  detailsPage.hidden = false;

  window.scrollTo({ top: 0, behavior: "instant" });

  // Scroll reveal starts only now, after the opening transition has finished.
  armScrollReveal();
}

function returnHome() {
  detailsRequestId++;

  if (detailsPage) detailsPage.hidden = true;

  clearDetailsTrailer();
  setHomeHidden(false);
  syncHeroButtons();

  window.scrollTo({ top: 0, behavior: "instant" });

  resumeHeroMedia();
}

// ----- History --------------------------------------------------------------

// Home -> Details pushes one entry. Details -> Details (recommendations)
// replaces it, so a single Back always returns Home.
function writeDetailsHistory(id, mediaType, mode) {
  if (mode === "none") return;

  const state = { page: "details", id, mediaType };
  const alreadyOnDetails = history.state?.page === "details";

  if (mode === "replace" || (mode === "auto" && alreadyOnDetails)) {
    history.replaceState(state, "", "#details");
  } else {
    history.pushState(state, "", "#details");
  }
}

window.addEventListener("popstate", event => {
  // Cancel any title that is still opening.
  detailsRequestId++;
  activeTransitionFinish?.();

  const state = event.state;

  if (state?.page === "details") {
    if (
      activeTitle &&
      activeTitle.id === state.id &&
      activeTitle.media_type === state.mediaType
    ) {
      showDetailsPage();
    } else {
      openTitleDetails(state.id, state.mediaType, { historyMode: "none" });
    }
  } else {
    returnHome();
  }
});

// ----- Rendering ------------------------------------------------------------

function addMetadata(text) {
  if (!text || !detailsMetadata) return;

  const span = document.createElement("span");
  span.textContent = text;
  detailsMetadata.appendChild(span);
}

function appendEmptyMessage(container, message) {
  const note = document.createElement("p");
  note.className = "details-empty";
  note.textContent = message;
  container.appendChild(note);
}

function renderDetailsCast(cast) {
  if (!detailsCast) return;

  detailsCast.replaceChildren();

  if (!cast.length) {
    appendEmptyMessage(detailsCast, "Cast information isn't available.");
    return;
  }

  cast.slice(0, 15).forEach(person => {
    const card = document.createElement("article");
    card.className = "details-cast-card";

    const image = document.createElement("img");

    image.src = person.profile_path
      ? `https://image.tmdb.org/t/p/w185${person.profile_path}`
      : "https://placehold.co/145x185/182234/c1c9d5?text=No+Photo";

    image.alt = person.name || "";
    image.loading = "lazy";

    const name = document.createElement("h3");
    name.textContent = person.name || "";

    const character = document.createElement("p");
    character.textContent = person.character || "Cast";

    card.append(image, name, character);
    detailsCast.appendChild(card);
  });
}

function renderDetailsRecommendations(titles) {
  if (!detailsRecommendations) return;

  detailsRecommendations.replaceChildren();

  const usable = titles.filter(title => title.poster_path).slice(0, 12);

  if (!usable.length) {
    appendEmptyMessage(
      detailsRecommendations,
      "No recommendations available right now."
    );
    return;
  }

  usable.forEach(title => {
    const label = title.title || title.name || "";
    const targetType = title.media_type || activeTitle?.media_type || "movie";

    const card = document.createElement("article");
    card.className = "details-recommendation-card";
    card.tabIndex = 0;
    card.setAttribute("role", "link");
    card.setAttribute("aria-label", `Open ${label}`);

    const image = document.createElement("img");
    image.src = `${TMDB_POSTER_SMALL}${title.poster_path}`;
    image.alt = label;
    image.loading = "lazy";

    const name = document.createElement("h3");
    name.textContent = label;

    const year = document.createElement("p");
    year.textContent =
      (title.release_date || title.first_air_date || "").slice(0, 4);

    card.append(image, name, year);

    const open = () => openTitleDetails(title.id, targetType, { title: label });

    card.addEventListener("click", open);
    card.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        open();
      }
    });

    detailsRecommendations.appendChild(card);
  });
}

function renderDetails(data, mediaType) {
  const displayTitle = data.title || data.name || "Untitled";

  activeTitle = {
    ...data,
    media_type: mediaType,
    title: displayTitle
  };

  if (detailsTitle) detailsTitle.textContent = displayTitle;
  if (detailsType) {
    detailsType.textContent = mediaType === "tv" ? "TV SERIES" : "MOVIE";
  }
  if (detailsOverview) {
    detailsOverview.textContent = data.overview || "No synopsis available.";
  }

  if (detailsPoster) {
    detailsPoster.src = data.poster_path
      ? `https://image.tmdb.org/t/p/w500${data.poster_path}`
      : NO_POSTER;
    detailsPoster.alt = displayTitle;
  }

  if (detailsBackdrop) {
    detailsBackdrop.style.backgroundImage = data.backdrop_path
      ? `url("https://image.tmdb.org/t/p/original${data.backdrop_path}")`
      : "none";
  }

  // Metadata
  detailsMetadata?.replaceChildren();

  const releaseDate = data.release_date || data.first_air_date;

  addMetadata(releaseDate?.slice(0, 4));
  addMetadata(
    data.runtime
      ? `${data.runtime} min`
      : data.episode_run_time?.[0]
        ? `${data.episode_run_time[0]} min / episode`
        : null
  );
  addMetadata(
    typeof data.vote_average === "number" && data.vote_average > 0
      ? `★ ${data.vote_average.toFixed(1)} / 10`
      : null
  );
  addMetadata(data.adult ? "18+" : null);

  // Genres
  detailsGenres?.replaceChildren();

  data.genres?.forEach(genre => {
    const tag = document.createElement("span");
    tag.textContent = genre.name;
    detailsGenres?.appendChild(tag);
  });

  // Trailer — replaced every time, hidden when the title has none.
  clearDetailsTrailer();

  if (detailsTrailer && isValidYouTubeKey(data.trailer?.key)) {
    const iframe = document.createElement("iframe");

    iframe.src = `https://www.youtube.com/embed/${data.trailer.key}?rel=0`;
    iframe.title = `${displayTitle} trailer`;
    iframe.allow =
      "accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share";
    iframe.allowFullscreen = true;

    detailsTrailer.appendChild(iframe);
    if (detailsTrailerSection) detailsTrailerSection.hidden = false;
  } else if (detailsTrailerSection) {
    detailsTrailerSection.hidden = true;
  }

  // Cast and crew
  renderDetailsCast(data.credits?.cast || []);

  const director = data.credits?.crew?.find(
    person => person.job === "Director"
  );

  const creatorNames = data.created_by
    ?.map(person => person.name)
    .join(", ");

  if (detailsDirector) {
    detailsDirector.textContent = director
      ? `Directed by ${director.name}`
      : creatorNames
        ? `Created by ${creatorNames}`
        : "";
  }

  // Recommendations
  const recommendations =
    data.recommendations?.results?.length
      ? data.recommendations.results
      : data.similar?.results || [];

  renderDetailsRecommendations(recommendations);

  safeRenderExtras(data);
  updateDetailActionButtons();
}

// Crew lives in features.js; a problem there must not block the title page.
function safeRenderExtras(data) {
  try {
    renderDetailsExtras(data);
  } catch (error) {
    console.error("features.js is missing or out of date:", error);
  }
}

// Shown on the details page (so Back still works) when the API fails.
function renderDetailsError() {
  activeTitle = null;

  clearDetailsTrailer();

  if (detailsTitle) detailsTitle.textContent = "Unable to load this title";
  if (detailsOverview) {
    detailsOverview.textContent =
      "Please check your backend connection and try again.";
  }
  if (detailsType) detailsType.textContent = "";
  if (detailsPoster) {
    detailsPoster.src = NO_POSTER;
    detailsPoster.alt = "";
  }
  if (detailsBackdrop) detailsBackdrop.style.backgroundImage = "none";

  detailsMetadata?.replaceChildren();
  detailsGenres?.replaceChildren();
  detailsCast?.replaceChildren();
  safeRenderExtras({});
  detailsRecommendations?.replaceChildren();

  if (detailsDirector) detailsDirector.textContent = "";
  if (detailsTrailerSection) detailsTrailerSection.hidden = true;
}

// ----- Opening a title ------------------------------------------------------

/*
  options.title       text shown on the transition if the data is slow
  options.historyMode "auto" (default) | "replace" | "none"
*/
async function openTitleDetails(id, mediaType = "movie", options = {}) {
  if (!detailsPage || id === undefined || id === null) return;

  const requestId = ++detailsRequestId;

  writeDetailsHistory(id, mediaType, options.historyMode || "auto");

  // Start loading straight away; never rejects.
  const dataPromise = fetchJSON(`/api/title/${mediaType}/${id}`).then(
    data => ({ data }),
    error => ({ error })
  );

  // Give fast responses a moment so their cinematic identity can be used,
  // but never delay the visible response to the click for long.
  const early = await Promise.race([
    dataPromise,
    wait(TRANSITION_START_DELAY_MS)
  ]);

  if (requestId !== detailsRequestId) return;

  const earlyData = early?.data;

  const transitionDone = playTitleTransition(
    earlyData?.title || earlyData?.name || options.title || "",
    earlyData?.cinematicIdentity?.identity || "atmospheric"
  );

  const result = await dataPromise;

  if (requestId !== detailsRequestId) return;

  if (result.error) {
    console.error("Details page error:", result.error);
    renderDetailsError();
  } else {
    if (transitionTitle && !transitionTitle.textContent) {
      transitionTitle.textContent =
        result.data.title || result.data.name || "";
    }

    try {
      renderDetails(result.data, mediaType);
    } catch (error) {
      console.error("Details render error:", error);
      renderDetailsError();
    }
  }

  await transitionDone;

  if (requestId !== detailsRequestId) return;

  showDetailsPage();
}

// ----- Details page controls ------------------------------------------------

document.getElementById("backToHome")?.addEventListener("click", () => {
  if (history.state?.page === "details") {
    history.back(); // popstate -> returnHome()
  } else {
    returnHome();
  }
});

detailsWatched?.addEventListener("click", () => {
  if (activeTitle) updateTitleCollection(STORAGE_KEYS.watched, activeTitle);
});

detailsWatchlist?.addEventListener("click", () => {
  if (activeTitle) updateTitleCollection(STORAGE_KEYS.watchlist, activeTitle);
});

detailsFavourite?.addEventListener("click", () => {
  if (activeTitle) updateTitleCollection(STORAGE_KEYS.favourites, activeTitle);
});


/* ==========================================================================
   6. CINEMATIC PAGE-OPENING TRANSITION
   (independent from scroll reveal — see section 7)
   ========================================================================== */

const cinematicTransition = document.getElementById("cinematicTransition");
const transitionTitle = document.getElementById("transitionTitle");
const transitionEyebrow = document.getElementById("transitionEyebrow");
const skipTransition = document.getElementById("skipTransition");

let transitionTimer = null;
let activeTransitionFinish = null;

const TRANSITION_CONFIG = {
  thriller: { effect: "scan", duration: 2200 },
  action: { effect: "impact", duration: 1700 },
  fantasy: { effect: "particles", duration: 2400 },
  scienceFiction: { effect: "hologram", duration: 1500 },
  horror: { effect: "flicker", duration: 2300 },
  romance: { effect: "bloom", duration: 2200 },
  revenge: { effect: "embers", duration: 2200 },
  adventure: { effect: "sweep", duration: 2000 },
  comedy: { effect: "playful", duration: 1700 },
  historical: { effect: "archive", duration: 2300 },
  atmospheric: { effect: "cinematic", duration: 2000 }
};

// Returns a promise that resolves when the transition ends (timer, Skip,
// or being superseded / cancelled).
function playTitleTransition(title, identity) {
  return new Promise(resolve => {
    // If the transition markup is missing, never block navigation.
    if (!cinematicTransition || !transitionTitle || !transitionEyebrow) {
      resolve();
      return;
    }

    // End any transition that is still running.
    if (activeTransitionFinish) activeTransitionFinish();
    clearTimeout(transitionTimer);

    const config =
      TRANSITION_CONFIG[identity] || TRANSITION_CONFIG.atmospheric;

    transitionTitle.textContent = title || "";
    transitionEyebrow.textContent = "OPENING";

    // Reset previous effect + restart the CSS animations.
    cinematicTransition.classList.remove("active");
    [...cinematicTransition.classList]
      .filter(name => name.startsWith("effect-"))
      .forEach(name => cinematicTransition.classList.remove(name));

    void cinematicTransition.offsetWidth;

    cinematicTransition.classList.add("active", `effect-${config.effect}`);

    // style.css disables pointer events while aria-hidden="true"; keep it in
    // sync so the Skip button works and clicks can't reach the page beneath.
    cinematicTransition.setAttribute("aria-hidden", "false");

    let completed = false;

    function finish() {
      if (completed) return;
      completed = true;

      clearTimeout(transitionTimer);
      cinematicTransition.classList.remove("active");
      cinematicTransition.setAttribute("aria-hidden", "true");

      if (activeTransitionFinish === finish) activeTransitionFinish = null;

      resolve();
    }

    activeTransitionFinish = finish;

    if (skipTransition) skipTransition.onclick = finish;

    transitionTimer = setTimeout(finish, config.duration);
  });
}


/* ==========================================================================
   7. DETAILS-PAGE SCROLL REVEAL  (details page ONLY)
   --------------------------------------------------------------------------
   Only elements inside #detailsPage are ever given .scroll-reveal.
   The home page is never touched. Each element reveals once per visit.
   ========================================================================== */

const revealElements = detailsPage
  ? Array.from(
    detailsPage.querySelectorAll(".details-hero, .details-section")
  )
  : [];

const revealObserver = "IntersectionObserver" in window
  ? new IntersectionObserver(
    entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;

        entry.target.classList.add("is-visible");
        revealObserver.unobserve(entry.target);
      });
    },
    {
      threshold: 0.08,
      rootMargin: "0px 0px -50px 0px"
    }
  )
  : null;

revealElements.forEach(element => element.classList.add("scroll-reveal"));

// Called each time the details page is shown, after the opening transition.
function armScrollReveal() {
  revealElements.forEach(element => {
    if (!revealObserver) {
      element.classList.add("is-visible");
      return;
    }

    element.classList.remove("is-visible");
    revealObserver.unobserve(element);
    revealObserver.observe(element);
  });
}


/* ==========================================================================
   8. START-UP
   ========================================================================== */

// A refresh on "#details" would otherwise leave a stale URL on the home page.
if (window.location.hash === "#details") {
  history.replaceState(
    null,
    "",
    window.location.pathname + window.location.search
  );
}

renderRecentlyWatched();
choiceOfDayReady = loadChoiceOfDay();