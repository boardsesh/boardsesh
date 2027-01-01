package com.boardsesh.attemptstorage

import android.graphics.Bitmap
import kotlin.math.abs

/** A missing body alone is not evidence of an empty wall. Compare against the very first frame only. */
internal class OpeningMotion {
    private var reference: IntArray? = null
    private var finished = false
    var firstChange: Double? = null
        private set

    fun observe(image: Bitmap, pose: PoseFrame) {
        if (finished) return
        val first = reference
        if (first == null) {
            if (pose.t < 0.25) reference = grid(image) else finished = true
        } else if (moved(first, grid(image))) {
            firstChange = pose.t
            finished = true
        }
        if (pose.people != 0) finished = true
    }

    companion object {
        fun grid(image: Bitmap): IntArray {
            val w = image.width
            val h = image.height
            require(w >= 64 && h >= 64)
            val samples = IntArray(4096)
            val line = IntArray(w)
            for (row in 0 until 64) {
                image.getPixels(line, 0, w, 0, (2 * row + 1) * h / 128, w, 1)
                for (column in 0 until 64) {
                    val color = line[(2 * column + 1) * w / 128]
                    val light = (color and 255) + 2 * ((color shr 8) and 255) + ((color shr 16) and 255)
                    samples[row * 64 + column] = light / 4
                }
            }
            return samples
        }

        fun moved(reference: IntArray, grid: IntArray): Boolean {
            val tiles = IntArray(256)
            var changed = 0
            for (cell in grid.indices) {
                if (abs(grid[cell] - reference[cell]) <= 22) continue
                val tile = (cell / 256) * 16 + (cell % 64) / 4
                if (++changed >= 25 || ++tiles[tile] >= 6) return true
            }
            return false
        }
    }
}
