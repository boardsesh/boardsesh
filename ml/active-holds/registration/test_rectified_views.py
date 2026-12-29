"""Regression tests for the board and image transforms during correction."""

import unittest
from unittest.mock import Mock

import numpy as np
from rectified_views import photo_mask, rectified_views


class RectifiedViewTests(unittest.TestCase):
    def test_perfect_fit_matches_the_phone_border(self):
        rng = Mock()
        rng.uniform.return_value = np.ones((1, 1, 1))
        rng.normal.side_effect = lambda size: np.zeros(size)
        planes = np.eye(3)[None]
        _, board = rectified_views(planes, 192, rng)
        corners = np.array([[24, 96, 168], [24, 96, 168], [1, 1, 1]])
        np.testing.assert_allclose(
            board[0] @ corners, [[0, 0.5, 1], [0, 0.5, 1], [1, 1, 1]], atol=1e-12
        )

    def test_perturbations_keep_photo_and_board_in_sync(self):
        planes = np.array(
            [
                [[147, 19, 29], [4, 166, 32], [0.1, 0.6, 1]],
                [[190, -2, 12], [-18, 212, 17], [0.2, 0.4, 1]],
            ]
        )
        transform, board = rectified_views(planes, 192, np.random.default_rng(18))
        self.assertFalse(np.allclose(board[0], board[1]))
        points = np.array([[4.5, 80.5, 174.5], [22.5, 18.5, 166.5], [1, 1, 1]])
        np.testing.assert_allclose(
            np.linalg.inv(planes) @ transform @ points, board @ points
        )

    def test_only_visible_source_pixels_can_vote(self):
        sizes = np.array([[126, 224], [224, 125], [224, 224]])
        transforms = np.tile(np.eye(3), (3, 1, 1))
        transforms[2, 2, 2] = -1
        points = np.array([[48, 49, 175, 50], [49, 50, 173, 174], [1, 1, 1, 1]])
        np.testing.assert_array_equal(
            photo_mask(transforms, points, sizes, 224),
            [[False, True, False, True], [True, True, True, False], [False] * 4],
        )


if __name__ == "__main__":
    unittest.main()
