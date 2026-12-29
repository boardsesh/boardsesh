"""Learn the two contrast profiles without reading private frames."""

import unittest
from pathlib import Path

import numpy as np
from contrast import group_patterns, learn, training_frames


class ContrastPatterns(unittest.TestCase):
    def test_only_distinct_training_planes_for_this_layout(self):
        root = Path("fixtures/positions.json")
        base = {
            "layout": "kilter-1",
            "split": "train",
            "path": "frame.jpg",
            "confidence": 0.7,
            "plane": 1,
        }
        samples = [
            dict(base, confidence=0.69),
            dict(base, path="validation.jpg", split="tune"),
            dict(base, path="other.jpg", layout="kilter-8"),
            base,
            dict(base, path="./frame.jpg", plane=2),
        ]
        self.assertEqual(
            list(training_frames(root, samples, "kilter-1")),
            [((root.parent / "frame.jpg").resolve(), 1)],
        )

    def test_exports_the_two_groups_least_like_the_primary_filter(self):
        # The first two groups respectively invert the main contrast or
        # move it to a different part of the patch.
        primary = np.array([1.0, 0, 0])
        signals = np.repeat(
            np.array([[-1.5, 0, 0], [0, -1.5, 0], [1.5, 0, 0]], dtype=np.float32),
            100,
            axis=0,
        )
        signals[:10, 2] = 0.5
        low, middle = group_patterns(signals, primary)
        self.assertEqual(low.dtype, np.int8)
        # The rarely seen cell is attenuated by the coverage floor.
        np.testing.assert_array_equal(low, [-127, 0, 17])
        np.testing.assert_array_equal(middle, [0, -127, 0])

    def test_skips_small_clusters_and_rejects_insufficient_nonblank_input(self):
        primary = np.array([1.0, 0])
        common = np.tile(primary, (250, 1)).astype(np.float32) * 2
        rare = -common[:50]
        patterns = list(group_patterns(np.vstack([rare, common]), primary))
        self.assertFalse(any(pattern[0] < 0 for pattern in patterns))
        with self.assertRaisesRegex(ValueError, "300"):
            list(group_patterns(np.vstack([common, np.zeros_like(common)]), primary))
        with self.assertRaisesRegex(ValueError, "primary"):
            list(group_patterns(np.vstack([rare, common]), np.zeros_like(primary)))

    def test_fails_before_reading_images_for_an_absent_layout(self):
        with self.assertRaisesRegex(ValueError, "kilter-1 needs 300"):
            learn(Path("manifest.json"), [], "kilter-1", None, None)


if __name__ == "__main__":
    unittest.main()
