package com.boardsesh.attemptstorage

import android.graphics.Bitmap
import kotlin.math.abs
import kotlin.math.floor

/** A second opinion for an uncertain finish. Keep only three contrast profiles,
 * measured from the same upright frames as the first pose pass. */
internal class FramedFinish(private val start: Double, duration: Double) {
    private val slots = WallTexture.slots(duration)
    private val profiles = mutableListOf<DoubleArray>()

    fun observe(image: Bitmap, time: Double) {
        observe(time) {
            WallTexture.profile(image.width, image.height) { y, line ->
                image.getPixels(line, 0, line.size, 0, y, line.size, 1)
            }
        }
    }

    internal inline fun observe(time: Double, read: () -> DoubleArray?) {
        if (profiles.size >= slots.size || floor((time - start) * 8 + 1e-8) != slots[profiles.size].toDouble()) return
        read()?.let { profiles += it }
    }

    fun supports(
        frames: List<PoseFrame>,
        mirrored: List<PoseFrame>,
        aspect: Double,
        first: SendPreview,
        second: SendPreview,
    ): Boolean {
        val model = projection.ranker(WallTexture.combine(profiles)) ?: return false
        return supports(frames, mirrored, aspect, first, second, model)
    }

    companion object {
        fun supports(
            frames: List<PoseFrame>,
            mirrored: List<PoseFrame>,
            aspect: Double,
            first: SendPreview,
            second: SendPreview,
            model: SendRanker,
        ): Boolean {
            val release = first.anchor ?: return false
            val other = second.anchor ?: return false
            if (!release.isFinite() || !other.isFinite() || abs(release - other) > 0.25 ||
                !aspect.isFinite() || aspect <= 0 || (first.score ?: 0.0) !in 0.5..<0.8 ||
                (second.score ?: -1.0) !in 0.0..<0.8 || !alignedViews(frames, mirrored)
            ) return false
            val direct = first.features ?: return false
            val reverse = second.features ?: return false
            try {
                val left = model.rank(direct)
                val right = model.rank(reverse)
                if (minOf(left, right) < 0.5 || maxOf(left, right) < 0.8) return false
            } catch (_: IllegalArgumentException) {
                return false
            }
            if (direct[0] !in 0.0..1.0 || reverse[0] !in 0.0..1.0) return false
            val high = WideFinish.recentHigh(frames, release, 1 - direct[0]) ?: return false
            val flipped = WideFinish.recentHigh(mirrored, other, 1 - reverse[0]) ?: return false
            return LateReach.highPair(frames, mirrored, aspect, release, other, high, flipped)
        }

        // boardsesh-science/native/framed-finish.json. Two grid endpoints and a
        // height adjustment for the original 2.5 second reach window.
        val projection = WallProjection(
            top = WallProjection.Endpoint(
                weights = doubleArrayOf(
                    0.022009148335433847, 0.022034107513128856, -0.007564402033803836,
                    -0.0225112438289399, -0.035750671682801494, -0.03896309090298331,
                    -0.033961417902833475, -0.02682412393349524, -0.015280894114039637,
                    0.0052990813523155645, 0.007563003673876221, 0.014851344855588247,
                    0.015654065452817282, 0.01502021810574649, 0.0034205917399383954,
                    0.010786388949989244, 0.010485319061067606, 0.0017312488562372234,
                    0.022815486970183717, 0.013631295043134036, 0.008411903105466334,
                    0.010548766584136803, -0.0015172101851956578, -0.007385327756132271,
                ),
                bias = 0.22757904686578076,
            ),
            bottom = WallProjection.Endpoint(
                weights = doubleArrayOf(
                    -0.02366546497505305, -0.02445031214463908, -0.0258558912271613,
                    0.0001459058578656971, 0.017405387355219612, 0.001094310377194959,
                    0.0025912387787168415, 0.004063369995211378, -0.0005556184728752395,
                    0.003353191581144153, 0.0033626690653295456, 0.00983606580895734,
                    0.0020341111097910976, -0.01327711484829107, 0.010116146725042024,
                    0.010686091743358038, 0.009294915085904087, 0.01732580612813763,
                    0.01696163958870226, 0.014476610883379096, -0.011712987216912038,
                    -0.015163888841749337, -0.010254412973171628, -0.007533714906860531,
                ),
                bias = 0.6957238168414723,
            ),
            coefficient = 7.728007732915766,
            base = SendRanker(
                weights = doubleArrayOf(
                    6.885463090198129, 5.4636438380863765, 3.1563987560218507,
                    6.7849259557600075, -12.609032477092992, -10.068707375629716,
                    -5.175407761986859, 3.646160328756301, -5.807143642599394,
                    -4.9826209324372535, -0.3439293997597874, 1.211538597171266,
                    -7.943665730971183, 0.9473243959040566, 0.4863383855893745,
                ),
                bias = -7.965379016176458,
            ),
        )
    }
}

/** Coarse changes in brightness across a wall. Rows run from the top of the upright picture. */
internal object WallTexture {
    const val ROWS = 24
    private const val COLUMNS = 12
    private const val SIDE = 8

    fun slots(duration: Double): List<Int> {
        if (duration !in 2.0..19.001) return emptyList()
        val last = floor((duration - 0.5) * 8).toInt()
        return listOf(0, last / 2, last)
    }

    fun profile(width: Int, height: Int, readLine: (Int, IntArray) -> Unit): DoubleArray? {
        val span = minOf(width * 3 / 4, height * 3 / 4)
        if (span < COLUMNS * SIDE || height < ROWS * SIDE) return null
        val line = IntArray(width)
        val previous = IntArray(COLUMNS * SIDE)
        val sampleX = IntArray(previous.size) { (width - span) / 2 + (2 * it + 1) * span / (2 * COLUMNS * SIDE) }
        val horizontal = IntArray(COLUMNS)
        val vertical = IntArray(COLUMNS)
        return DoubleArray(ROWS) { row ->
            horizontal.fill(0)
            vertical.fill(0)
            for (j in 0 until SIDE) {
                val y = (2 * (row * SIDE + j) + 1) * height / (2 * ROWS * SIDE)
                readLine(y, line)
                for (i in sampleX.indices) {
                    val pixel = line[sampleX[i]]
                    val grey = ((pixel and 255) + 2 * ((pixel ushr 8) and 255) + ((pixel ushr 16) and 255)) / 4
                    val column = i / SIDE
                    if (i % SIDE != 0) horizontal[column] += minOf(48, abs(grey - previous[i - 1]))
                    if (j != 0) vertical[column] += minOf(48, abs(grey - previous[i]))
                    previous[i] = grey
                }
            }
            // Single edges (a mat seam or corner) tend to have contrast in only one direction.
            val contrasts = IntArray(COLUMNS) { minOf(horizontal[it], vertical[it]) }.sortedArray()
            val trimmed = (2 until 10).sumOf { contrasts[it] }
            trimmed.toDouble() / (8 * SIDE * (SIDE - 1) * 48)
        }
    }

    fun combine(profiles: List<DoubleArray>): DoubleArray? {
        if (profiles.size != 3 || profiles.any { it.size != ROWS }) return null
        val pooled = DoubleArray(ROWS) { row -> profiles.map { it[row] }.sorted()[1] }
        val reference = pooled.sortedArray()[ROWS * 3 / 4]
        if (reference < 0.04) return null
        return DoubleArray(ROWS) { minOf(2.0, pooled[it] / reference) }
    }
}

/** Estimate top and bottom grid rows, then fold the height correction into the original feature order. */
internal data class WallProjection(
    val top: Endpoint,
    val bottom: Endpoint,
    val coefficient: Double,
    val base: SendRanker,
) {
    class Endpoint(val weights: DoubleArray, val bias: Double) {
        fun position(profile: DoubleArray): Double? {
            if (profile.size != WallTexture.ROWS || weights.size != profile.size || profile.any { it !in 0.0..2.0 }) {
                return null
            }
            var result = bias
            for (index in weights.indices) result += weights[index] * profile[index]
            return result.takeIf { it.isFinite() }
        }
    }

    fun ranker(profile: DoubleArray?): SendRanker? {
        if (profile == null || base.lookback != ReachWindow.STANDARD ||
            base.weights.size != SendRanker.columns.size
        ) return null
        val first = top.position(profile) ?: return null
        val last = bottom.position(profile) ?: return null
        val span = last - first
        if (span !in 0.2..2.0) return null
        val slopes = base.weights.copyOf()
        slopes[0] += coefficient * (1 / span - 1)
        val offset = base.bias + coefficient * (last - 1) / span
        if (!offset.isFinite() || slopes.any { !it.isFinite() }) return null
        return base.copy(weights = slopes, bias = offset)
    }
}
