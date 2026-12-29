import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from moon_context import position_bias, positions, read_training


class MoonTraining(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.manifest = Path(folder.name) / "training.json"

    def read(self, ids=(1, 132), **changes):
        entry = {
            "path": "mini.jpg",
            "layout": "moonboard-6",
            "split": "train",
            "plane": np.eye(3).tolist(),
            "active": [1],
            **changes,
        }
        self.manifest.write_text(
            json.dumps({"installed": {"moonboard-6": ids}, "samples": [entry]})
        )
        return read_training(self.manifest)

    def test_masks_the_correct_height(self):
        self.assertEqual(len(self.read()), 1)
        bottom, columns = positions([1, 11, 122, 132, 188, 198])
        np.testing.assert_array_equal(bottom, [18, 18, 7, 7, 1, 1])
        np.testing.assert_array_equal(columns, [4, 14, 4, 14, 4, 14])

    def test_rejects_uninstalled_positions_and_other_splits(self):
        for changes in (
            {"ids": [1, 133]},
            {"active": [2]},
            {"active": [True]},
            {"split": "tune"},
            {"layout": "moonboard-1"},
        ):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                self.read(**changes)

    def test_ignores_masked_labels_and_separates_layouts(self):
        labels = np.array([1, 1, 0], dtype=np.float32)[:, None, None]
        valid = np.array([1, 0, 1], dtype=np.float32)[:, None, None]
        bias = position_bias(["mini", "mini", "full"], labels, valid).flatten()
        np.testing.assert_allclose(bias, np.log([6 / 95, 6 / 95, 5 / 96]), rtol=1e-6)
