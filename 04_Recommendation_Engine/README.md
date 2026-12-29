# SeePort Recommendation Engine — v1

A transparent, local Python service that ranks TMDB candidate titles using the
user's interaction history and title metadata. It is intentionally a
rule-based baseline, not a trained AI model.

## Run

Requires Python 3.15 or any recent Python 3 version. No third-party packages.

```powershell
cd "$HOME\OneDrive\Desktop\SeePort\04_Recommendation_Engine"
python -m engine.api
```

The service listens only on `127.0.0.1:8100`.

Health check: `GET http://127.0.0.1:8100/health`

`POST /recommend` accepts:
```json
{
  "history": [
    {
      "id": 101,
      "media_type": "movie",
      "watched": true,
      "liked": true,
      "feedback": "I loved the eerie atmosphere and uncertainty.",
      "overview": "A detective investigates a strange disappearance.",
      "genres": ["Mystery", "Thriller"],
      "cast": ["Actor Name"],
      "director": "Director Name",
      "addedAt": 1798000000000
    }
  ],
  "candidates": [
    {
      "id": 202,
      "media_type": "movie",
      "title": "Candidate",
      "overview": "A tense mystery...",
      "genres": ["Mystery"],
      "cast": ["Actor Name"],
      "director": "Director Name"
    }
  ],
  "limit": 12
}
```

## Current v1 behaviour

- Watchlist: 10% signal.
- Watched: 20% signal.
- Liked: 60% signal.
- Liked + written feedback: 100% signal.
- Recent interactions receive a recency boost; older preferences remain.
- Genre is only 12% of the final candidate score. Story text and feedback
  together contribute 65%, with cast/director as supporting clues.
- Dislikes are not used as negative signals.
- Watched/liked titles are excluded from recommendations.

These are prototype weights based on the product decisions so far, not
scientifically validated constants. We will tune them using test profiles.

## Important limitation

The existing SeePort browser storage currently records watched, watchlist and
favourites. It does not yet persist a separate `liked` field or written
feedback. The Node/JS integration must send enriched history records and
candidate metadata to this service. Do not treat favourites as likes without
explicitly deciding that mapping.
