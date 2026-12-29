
const express = require("express");
const cors = require("cors");
require("dotenv").config();

const app = express();
const PORT = process.env.PORT || 5000;

const TMDB_BASE = "https://api.themoviedb.org/3";
const TMDB_TIMEOUT_MS = 15000;
const TMDB_MAX_ATTEMPTS = 4;

app.use(cors());
app.use(express.json());

function pickTrailer(videos) {
    const youtubeVideos = (videos?.results || [])
        .filter(video => video.site === "YouTube");

    return (
        youtubeVideos.find(video =>
            video.type === "Trailer" && video.official
        ) ||
        youtubeVideos.find(video =>
            video.type === "Trailer"
        ) ||
        youtubeVideos.find(video =>
            video.type === "Teaser"
        ) ||
        null
    );
}

async function tmdbFetch(endpoint) {
    const token = process.env.TMDB_ACCESS_TOKEN;

    if (!token) {
        throw new Error("TMDB_ACCESS_TOKEN is missing from .env");
    }

    let lastError;

    for (let attempt = 1; attempt <= TMDB_MAX_ATTEMPTS; attempt++) {
        const controller = new AbortController();
        const timeout = setTimeout(
            () => controller.abort(),
            TMDB_TIMEOUT_MS
        );

        try {
            const response = await fetch(`${TMDB_BASE}${endpoint}`, {
                method: "GET",
                headers: {
                    accept: "application/json",
                    Authorization: `Bearer ${token}`
                },
                signal: controller.signal
            });

            clearTimeout(timeout);

            if (response.ok) {
                return await response.json();
            }

            const errorText = await response.text();

            const retryable =
                response.status === 408 ||
                response.status === 429 ||
                response.status >= 500;

            if (!retryable || attempt === TMDB_MAX_ATTEMPTS) {
                throw new Error(
                    `TMDB API error ${response.status}: ${errorText}`
                );
            }

            const retryAfter = Number(
                response.headers.get("retry-after")
            );

            const delay = Number.isFinite(retryAfter) && retryAfter > 0
                ? Math.min(retryAfter * 1000, 5000)
                : 500 * Math.pow(2, attempt - 1);

            console.warn(
                `TMDB ${endpoint} returned ${response.status}. ` +
                `Retrying in ${delay}ms (${attempt}/${TMDB_MAX_ATTEMPTS})`
            );

            await new Promise(resolve => setTimeout(resolve, delay));
        } catch (error) {
            clearTimeout(timeout);
            lastError = error;

            const retryable =
                error.name === "AbortError" ||
                error.name === "TypeError" ||
                error.message.includes("fetch failed");

            if (!retryable || attempt === TMDB_MAX_ATTEMPTS) {
                throw error;
            }

            const delay = 500 * Math.pow(2, attempt - 1);

            console.warn(
                `TMDB request failed: ${endpoint}. ` +
                `Retrying in ${delay}ms (${attempt}/${TMDB_MAX_ATTEMPTS})`,
                error.message
            );

            await new Promise(resolve => setTimeout(resolve, delay));
        }
    }

    throw lastError || new Error("TMDB request failed");
}

// HEALTH CHECK
app.get("/api/health", (req, res) => {
    res.json({
        status: "online",
        application: "SeePort"
    });
});

// TRENDING MOVIES
app.get("/api/movies/trending", async (req, res) => {
    try {
        const data = await tmdbFetch("/trending/movie/day");
        res.json(data);
    } catch (error) {
        console.error("Trending movies error:", error.message);
        res.status(502).json({
            error: "Unable to load trending movies"
        });
    }
});

// MOVIE VIDEOS
app.get("/api/movies/:id/videos", async (req, res) => {
    try {
        const data = await tmdbFetch(
            `/movie/${req.params.id}/videos`
        );

        res.json({
            trailer: pickTrailer(data)
        });

    } catch (error) {
        console.error("Movie videos error:", error.message);

        res.status(502).json({
            error: "Unable to load movie trailer"
        });
    }
});

// CINEMATIC IDENTITY CLASSIFIER
function classifyCinematicIdentity(movie) {
    const genres = (movie.genres || []).map(g => g.name.toLowerCase());
    const overview = (movie.overview || "").toLowerCase();

    if (genres.includes("horror")) return "horror";
    if (genres.includes("animation")) return "animation";
    if (genres.includes("science fiction")) return "sci-fi";
    if (genres.includes("romance")) return "romance";
    if (genres.includes("thriller")) return "thriller";
    if (genres.includes("comedy")) return "comedy";
    if (genres.includes("fantasy")) return "fantasy";
    if (genres.includes("drama")) return "drama";

    if (
        overview.includes("space") ||
        overview.includes("future") ||
        overview.includes("alien")
    ) {
        return "sci-fi";
    }

    return "drama";
}


// SEARCH
app.get("/api/search", async (req, res) => {
  const query = String(req.query.q || "").trim().slice(0, 100);

  if (!query) {
    return res.json({ results: [] });
  }

  try {
    const data = await tmdbFetch(
      `/search/multi?include_adult=false&query=${encodeURIComponent(query)}`
    );

    res.json({
      ...data,
      results: (data.results || []).filter(
        item => ["movie", "tv"].includes(item.media_type)
      )
    });
  } catch (error) {
    console.error("Search error:", error.message);
    res.status(502).json({ error: "Unable to search movies" });
  }
});

// DISCOVER OUTSIDE
app.get("/api/discover/outside", async (req, res) => {
    try {
        const data = await tmdbFetch(
            "/discover/movie?sort_by=popularity.desc"
        );
        res.json(data);
    } catch (error) {
        console.error("Discover error:", error.message);
        res.status(502).json({
            error: "Unable to discover movies"
        });
    }
});

// TITLE DETAILS
app.get("/api/title/:type/:id", async (req, res) => {
    const { type, id } = req.params;

    if (!["movie", "tv"].includes(type) || !/^\d+$/.test(id)) {
        return res.status(400).json({
            error: "Invalid title type or ID"
        });
    }

    try {
        const details = await tmdbFetch(`/${type}/${id}`);

        const results = await Promise.allSettled([
            tmdbFetch(`/${type}/${id}/videos`),
            tmdbFetch(`/${type}/${id}/credits`),
            tmdbFetch(`/${type}/${id}/recommendations`),
            tmdbFetch(`/${type}/${id}/similar`)
        ]);

        const getData = (index, fallback, name) => {
            if (results[index].status === "fulfilled") {
                return results[index].value;
            }

            console.error(
                `TMDB ${name} failed for ${type}/${id}:`,
                results[index].reason?.message
            );

            return fallback;
        };

        const videos = getData(
            0, { results: [] }, "videos"
        );

        const credits = getData(
            1, { cast: [], crew: [] }, "credits"
        );

        const recommendations = getData(
            2, { results: [] }, "recommendations"
        );

        const similar = getData(
            3, { results: [] }, "similar"
        );

        res.json({
            ...details,
            media_type: type,
            trailer: pickTrailer(videos),
            credits,
            recommendations,
            similar,
            cinematicIdentity: {
                identity: classifyCinematicIdentity(details),
                confidence: 0,
                scores: {}
            }
        });

    } catch (error) {
        console.error(
            `Title details error for ${type}/${id}:`,
            error.message
        );

        res.status(502).json({
            error: "Unable to load title details"
        });
    }
});


// PERSONALIZED RECOMMENDATIONS

const recommendationMetadataCache = new Map();

async function mapWithConcurrency(items, concurrency, worker) {
    const output = new Array(items.length);
    let cursor = 0;

    await Promise.all(
        Array.from({ length: Math.min(concurrency, items.length) }, async () => {
            while (cursor < items.length) {
                const index = cursor++;
                output[index] = await worker(items[index]);
            }
        })
    );

    return output;
}

async function getRecommendationMetadata(type, id) {
    const key = `${type}:${id}`;

    if (recommendationMetadataCache.has(key)) {
        return recommendationMetadataCache.get(key);
    }

    const details = await tmdbFetch(
        `/${type}/${id}?append_to_response=credits`
    );

    const credits = details.credits || { cast: [], crew: [] };

    const director = type === "movie"
        ? credits.crew?.find(person => person.job === "Director")?.name || ""
        : (details.created_by || []).map(person => person.name).join(", ");

    const item = {
        id: details.id,
        media_type: type,
        title: details.title || details.name || "",
        poster_path: details.poster_path || null,
        overview: details.overview || "",
        genres: (details.genres || []).map(genre => genre.name),
        cast: (credits.cast || []).slice(0, 15).map(person => person.name),
        director
    };

    recommendationMetadataCache.set(key, item);
    return item;
}

app.post("/api/recommendations/personalized", async (req, res) => {
    try {
        const collections = {
            watched: Array.isArray(req.body?.watched) ? req.body.watched : [],
            watchlist: Array.isArray(req.body?.watchlist) ? req.body.watchlist : [],
            favourites: Array.isArray(req.body?.favourites) ? req.body.favourites : []
        };

        const merged = new Map();

        for (const [collection, entries] of Object.entries(collections)) {
            for (const entry of entries) {
                const id = Number(entry?.id);
                const type = entry?.media_type === "tv" ? "tv" : "movie";

                if (!Number.isSafeInteger(id) || id <= 0) continue;

                const key = `${type}:${id}`;
                const current = merged.get(key) || {
                    id,
                    media_type: type,
                    addedAt: Number(entry.addedAt) || 0
                };

                current[collection === "favourites" ? "liked" : collection] = true;
                current.addedAt = Math.max(
                    current.addedAt,
                    Number(entry.addedAt) || 0
                );

                merged.set(key, current);
            }
        }

        const historyEntries = [...merged.values()];

        if (!historyEntries.length) {
            return res.json({
                results: [],
                profile_evidence: 0
            });
        }

        const seeds = [...historyEntries]
            .sort((a, b) =>
                (Number(b.liked) - Number(a.liked)) ||
                (b.addedAt - a.addedAt)
            )
            .slice(0, 8);

        const [popularMovies, popularTV, ...seedResults] =
            await Promise.all([
                tmdbFetch("/movie/popular"),
                tmdbFetch("/tv/popular"),
                ...seeds.map(item =>
                    tmdbFetch(
                        `/${item.media_type}/${item.id}/recommendations`
                    ).catch(error => {
                        console.warn("Seed recommendations failed:", error.message);
                        return { results: [] };
                    })
                )
            ]);

        const candidateMap = new Map();

        function addCandidate(type, item) {
            const id = Number(item?.id);
            if (!Number.isSafeInteger(id) || id <= 0) return;
            candidateMap.set(`${type}:${id}`, {
                id,
                media_type: type
            });
        }

        (popularMovies.results || []).forEach(item =>
            addCandidate("movie", item)
        );

        (popularTV.results || []).forEach(item =>
            addCandidate("tv", item)
        );

        seedResults.forEach((result, index) => {
            const type = seeds[index].media_type;
            (result.results || []).forEach(item =>
                addCandidate(type, item)
            );
        });

        const savedKeys = new Set(
            historyEntries.map(item => `${item.media_type}:${item.id}`)
        );

        const candidateEntries = [...candidateMap.values()]
            .filter(item =>
                !savedKeys.has(`${item.media_type}:${item.id}`)
            )
            .slice(0, 60);

        const [history, candidates] = await Promise.all([
            mapWithConcurrency(historyEntries, 6, async entry => ({
                ...(await getRecommendationMetadata(
                    entry.media_type,
                    entry.id
                )),
                ...entry
            })),

            mapWithConcurrency(candidateEntries, 6, entry =>
                getRecommendationMetadata(entry.media_type, entry.id)
            )
        ]);

        const pythonResponse = await fetch(
            "http://127.0.0.1:8100/recommend",
            {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    history,
                    candidates,
                    limit: 12
                }),
                signal: AbortSignal.timeout(60000)
            }
        );

        if (!pythonResponse.ok) {
            throw new Error(
                `Python engine returned ${pythonResponse.status}`
            );
        }

        res.json(await pythonResponse.json());

    } catch (error) {
        console.error("Personalized recommendations error:", error);

        res.status(502).json({
            error: "Unable to build personalized recommendations",
            detail: error.message
        });
    }
});

// START SERVER
app.listen(PORT, () => {
    console.log(
        `SeePort backend running at http://localhost:${PORT}`
    );
});
