# Connecting the engine to the current SeePort app

The Python engine is a sibling service in `SeePort/04_Recommendation_Engine`.
The existing Express application remains in `SeePort/03_Application/SeePort V2`.

## API contract

Express should call:

```js
const response = await fetch("http://127.0.0.1:8100/recommend", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ history, candidates, limit: 12 })
});
```

The browser should continue calling Express only. Do not expose TMDB credentials
or call the Python service directly from production browser code.

## Data flow

1. Browser reads its existing `seeportWatchHistory` and `seeportWatchlist`.
2. Browser sends the saved title IDs and interaction types to Express.
3. Express enriches titles/candidates using TMDB details (overview, genres,
   credits/cast and director).
4. Express sends the normalized data to Python `/recommend`.
5. Python returns ranked candidates plus score explanations.
6. Express returns those results to the existing “Picked for you” panel.

## Required integration work in SeePort V2

- Add a POST `/api/recommendations` route in `server/server.js`.
- Validate media type and numeric TMDB IDs; cap history and candidate counts.
- Use the existing `tmdbFetch()` helper to enrich saved titles and candidates.
- Call the local Python service with a timeout and return a useful 503 if it is
  offline.
- Replace the current `discover[0]` TMDB-similar-title placeholder in
  `js/features.js` with a call to `/api/recommendations`.
- Add explicit Like and optional feedback capture before mapping those signals
  into the history payload.
- Do not infer a Like from a watched title or from a favourite until product
  semantics are explicitly settled.

The current repository is not modified by this package. Apply and test the
bridge in a feature branch before merging it into `main`.
