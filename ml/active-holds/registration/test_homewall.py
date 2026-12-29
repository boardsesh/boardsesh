"""Exercise the training split and contrast gate without any photographs."""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
from homewall import learn
from prepare import read_manifest


class HomewallTraining(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.manifest = Path(folder.name) / "poses.json"
        self.frame = {
            "layout": "kilter-8",
            "confidence": 1,
            "plane": np.eye(3).tolist(),
            "split": "train",
            "path": "one.jpg",
        }
        self.tuning = dict(self.frame, split="tune", path="tune.jpg")
        self.primary = np.ones((144, 144))

    def write(self, samples):
        self.manifest.write_text(json.dumps([*samples, self.tuning]))

    def test_rejects_mixed_paths_invalid_poses_and_unknown_splits(self):
        for invalid in [
            {"path": "./tune.jpg"},
            {"plane": np.zeros((3, 3)).tolist()},
            {"plane": np.eye(2).tolist()},
            {"confidence": -1},
            {"split": "test"},
        ]:
            with self.subTest(invalid):
                self.write([self.frame, {**self.frame, **invalid}])
                with self.assertRaises(ValueError):
                    read_manifest(self.manifest)

    @patch("homewall.aligned_contrast")
    def test_only_distinct_eligible_training_frames_contribute(self, contrast):
        training = [dict(self.frame, path=f"{i}.jpg") for i in range(100)]
        self.write(
            [
                *training,
                training[0],
                dict(self.frame, layout="kilter-1"),
                dict(self.frame, confidence=0.69),
            ]
        )
        contrast.return_value = -self.primary * 0.5
        weights = learn(self.manifest, self.primary)
        self.assertEqual(contrast.call_count, 100)
        self.assertEqual(weights.shape, (72, 72))
        self.assertEqual(weights.dtype, np.int8)
        self.assertEqual(weights[32, 32], -85)
        self.assertEqual(weights[32, 0], 0)

    @patch("homewall.aligned_contrast")
    def test_blank_or_standard_frames_cannot_fill_the_quota(self, contrast):
        self.write([dict(self.frame, path=f"{i}.jpg") for i in range(101)])
        contrast.side_effect = [-self.primary] * 99 + [self.primary, self.primary * 0]
        with self.assertRaisesRegex(ValueError, "Too few"):
            learn(self.manifest, self.primary)
