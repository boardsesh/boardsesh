"""Check clipped-board geometry without any training photos."""

import unittest
from unittest.mock import Mock

import numpy as np
from partial_views import partial_views, visible


class PartialViews(unittest.TestCase):
    def test_crop_includes_only_original_photo_pixels(self):
        sizes = np.tile([[126, 224], [224, 155], [224, 224]], (50, 1))
        transforms, bounds = partial_views(sizes, 224, 192, np.random.default_rng(835))
        for source, transform, (left, top, right, bottom) in zip(
            sizes, transforms, bounds
        ):
            self.assertEqual(max(right - left, bottom - top), 192)
            np.testing.assert_array_less([left, top], [right, bottom])
            start = (224 - source) // 2
            first = transform @ [left + 0.5, top + 0.5, 1]
            last = transform @ [right - 0.5, bottom - 0.5, 1]
            self.assertTrue((first[:2] >= start).all())
            self.assertTrue((last[:2] < start + source).all())
            self.assertTrue((last[:2] - first[:2] < source * 0.85).any())

    def test_new_padding_cannot_vote_for_hidden_holds(self):
        rectangles = np.array([[48, 0, 144, 192], [0, 16, 192, 176]])
        y, x = np.mgrid[:192, :192]
        centres = np.array([x + 0.5, y + 0.5]).reshape(2, -1)
        pixels = visible(rectangles, centres).reshape(2, 192, 192)
        expected = np.zeros_like(pixels)
        expected[0, :, 48:144] = True
        expected[1, 16:176, :] = True
        np.testing.assert_array_equal(pixels, expected)
        cells = centres.reshape(2, 192, 192)[:, ::8, ::8].reshape(2, -1)
        np.testing.assert_array_equal(
            visible(rectangles, cells), expected[:, ::8, ::8].reshape(2, -1)
        )

    def test_clipping_preserves_board_coordinates(self):
        rng = Mock()
        rng.uniform.return_value = np.array([[0.6, 0.75]])
        rng.random.return_value = np.array([0.8])
        rng.beta.return_value = np.array([[1, 0.5]])
        # The original 140 × 224 photo starts at x=42. The rightmost
        # 84 × 168 crop starts at (98, 28) and fills 96 × 192 pixels.
        transform, bounds = partial_views(np.array([[140, 224]]), 224, 192, rng)
        np.testing.assert_array_equal(bounds, [[48, 0, 144, 192]])
        np.testing.assert_allclose(transform[0] @ [48, 0, 1], [98, 28, 1])
        np.testing.assert_allclose(transform[0] @ [144, 192, 1], [182, 196, 1])
        np.testing.assert_allclose(transform[0] @ [96, 96, 1], [140, 112, 1])
