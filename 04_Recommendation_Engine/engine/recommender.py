"""Transparent, metadata-based SeePort recommender (v1).

This is a baseline ranking engine, not a trained ML model. It combines
TMDB metadata overlap with the user's explicit interaction strengths.
"""
from __future__ import annotations

import re
from collections import Counter
from typing import Any

STOP_WORDS = {
    "the", "and", "for", "with", "from", "that", "this", "into", "their",
    "they", "them", "when", "where", "what", "while", "after", "before",
    "about", "over", "under", "through", "have", "has", "had", "will",
    "would", "could", "should", "you", "your", "his", "her", "its",
    "are", "was", "were", "been", "being", "who", "which", "but", "not",
    "only", "all", "one", "two", "new", "young", "must", "can", "may",
}

# Relative evidence strengths agreed for the first prototype.
SIGNAL_WEIGHT = {
    "watchlist": 0.10,
    "watched": 0.20,
    "liked": 0.60,
    "liked_with_feedback": 1.00,
}

def words(text: str) -> list[str]:
    return [
        token for token in re.findall(r"[a-zA-Z]{3,}", (text or "").lower())
        if token not in STOP_WORDS
    ]

def title_key(item: dict[str, Any]) -> tuple[str, str]:
    return (str(item.get("media_type") or "movie"), str(item.get("id") or ""))

def metadata(item: dict[str, Any]) -> dict[str, Any]:
    genres = item.get("genres") or item.get("genre_names") or []
    genre_names = [
        (g.get("name") if isinstance(g, dict) else str(g)).lower()
        for g in genres
    ]
    cast = item.get("cast") or []
    cast_names = [
        (p.get("name") if isinstance(p, dict) else str(p)).lower()
        for p in cast
    ]
    director = item.get("director") or ""
    description = item.get("overview") or ""
    feedback = item.get("feedback") or ""
    return {
        "genres": set(genre_names),
        "cast": set(cast_names),
        "director": str(director).lower(),
        "tokens": Counter(words(description)),
        "feedback_tokens": Counter(words(feedback)),
    }

def weighted_jaccard(left: set[str], right: set[str]) -> float:
    if not left or not right:
        return 0.0
    return len(left & right) / len(left | right)

def cosine_counter(a: Counter, b: Counter) -> float:
    if not a or not b:
        return 0.0
    common = set(a) & set(b)
    dot = sum(a[t] * b[t] for t in common)
    norm_a = sum(v * v for v in a.values()) ** 0.5
    norm_b = sum(v * v for v in b.values()) ** 0.5
    return dot / (norm_a * norm_b) if norm_a and norm_b else 0.0

def age_factor(item: dict[str, Any], now_ms: int) -> float:
    # Recency boosts newer interactions but never erases older taste.
    added = item.get("addedAt")
    if not isinstance(added, (int, float)):
        return 0.75
    age_days = max(0.0, (now_ms - added) / 86_400_000)
    return 0.55 + 0.45 * (2 ** (-age_days / 90.0))

def signal_for(item: dict[str, Any]) -> float:
    if item.get("feedback") and item.get("liked"):
        return SIGNAL_WEIGHT["liked_with_feedback"]
    if item.get("liked"):
        return SIGNAL_WEIGHT["liked"]
    if item.get("watched"):
        return SIGNAL_WEIGHT["watched"]
    if item.get("watchlist"):
        return SIGNAL_WEIGHT["watchlist"]
    return 0.0

def build_profile(history: list[dict[str, Any]], now_ms: int = 0) -> dict[str, Any]:
    if not now_ms:
        import time
        now_ms = int(time.time() * 1000)

    genre_scores: Counter = Counter()
    token_scores: Counter = Counter()
    cast_scores: Counter = Counter()
    director_scores: Counter = Counter()
    feedback_scores: Counter = Counter()
    evidence_count = 0

    for item in history:
        weight = signal_for(item) * age_factor(item, now_ms)
        if weight <= 0:
            continue
        evidence_count += 1
        info = metadata(item)
        for genre in info["genres"]:
            genre_scores[genre] += weight
        for token, count in info["tokens"].items():
            token_scores[token] += weight * min(count, 3)
        for person in info["cast"]:
            cast_scores[person] += weight
        if info["director"]:
            director_scores[info["director"]] += weight
        for token, count in info["feedback_tokens"].items():
            feedback_scores[token] += weight * min(count, 4)

    return {
        "genres": genre_scores,
        "tokens": token_scores,
        "cast": cast_scores,
        "directors": director_scores,
        "feedback": feedback_scores,
        "evidence_count": evidence_count,
    }

def score_candidate(candidate: dict[str, Any], profile: dict[str, Any]) -> dict[str, Any]:
    info = metadata(candidate)
    genre = weighted_jaccard(set(profile["genres"]), info["genres"])
    story = cosine_counter(profile["tokens"], info["tokens"])
    cast = weighted_jaccard(set(profile["cast"]), info["cast"])
    director = 1.0 if info["director"] and info["director"] in profile["directors"] else 0.0
    feedback = cosine_counter(profile["feedback"], info["tokens"])

    # Genre is deliberately not the dominant signal.
    components = {
        "story_and_themes": story,
        "feedback_match": feedback,
        "cast_match": cast,
        "director_match": director,
        "genre_match": genre,
    }
    score = (
        story * 0.38 +
        feedback * 0.27 +
        cast * 0.15 +
        director * 0.08 +
        genre * 0.12
    )
    return {
        "score": round(score, 6),
        "components": {k: round(v, 4) for k, v in components.items()},
    }

def recommend(
    history: list[dict[str, Any]],
    candidates: list[dict[str, Any]],
    limit: int = 12,
) -> list[dict[str, Any]]:
    profile = build_profile(history)
    seen = {title_key(item) for item in history if item.get("watched") or item.get("liked")}
    ranked = []
    for candidate in candidates:
        if title_key(candidate) in seen:
            continue
        result = score_candidate(candidate, profile)
        ranked.append({**candidate, **result})
    ranked.sort(key=lambda item: item["score"], reverse=True)
    return ranked[:max(1, min(int(limit), 50))]
