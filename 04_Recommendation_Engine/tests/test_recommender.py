import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "engine"))
from recommender import recommend, build_profile

class RecommendationTests(unittest.TestCase):
    def test_feedback_signal_is_recorded(self):
        history = [
            {"id": 1, "media_type": "movie", "liked": True, "feedback": "eerie atmosphere", "overview": "A quiet eerie mystery"},
            {"id": 2, "media_type": "movie", "watchlist": True, "overview": "A cheerful romantic comedy"},
        ]
        profile = build_profile(history, now_ms=2_000_000_000_000)
        self.assertGreater(profile["feedback"]["eerie"], 0)
        self.assertEqual(profile["evidence_count"], 2)

    def test_recommendations_exclude_watched_and_rank_matching_metadata(self):
        history = [{
            "id": 1, "media_type": "movie", "liked": True,
            "overview": "A lonely astronaut faces an eerie mystery in deep space",
            "genres": ["Science Fiction", "Mystery"],
            "feedback": "eerie atmosphere and uncertainty",
        }]
        candidates = [
            {"id": 1, "media_type": "movie", "overview": "same title"},
            {"id": 2, "media_type": "movie", "overview": "An astronaut faces an eerie mystery in deep space", "genres": ["Science Fiction", "Mystery"]},
            {"id": 3, "media_type": "movie", "overview": "A cheerful romantic wedding", "genres": ["Romance"]},
        ]
        results = recommend(history, candidates, limit=5)
        self.assertTrue(all(item["id"] != 1 for item in results))
        self.assertEqual(results[0]["id"], 2)

if __name__ == "__main__":
    unittest.main()
