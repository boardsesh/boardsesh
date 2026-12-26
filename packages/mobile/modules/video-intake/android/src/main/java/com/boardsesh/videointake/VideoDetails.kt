package com.boardsesh.videointake

/** What the phone knows before the copy. A provider may lack any column, or fill it with 0. */
internal data class VideoDetails(val bytes: Long? = null, val takenMs: Long? = null, val durationMs: Long? = null) {
    companion object {
        // MediaStore.PickerMediaColumns, which has the same names on every version that has it.
        const val BYTES = "_size"
        const val TAKEN = "datetaken"
        const val DURATION = "duration"
        val COLUMNS = arrayOf(BYTES, TAKEN, DURATION)

        fun read(column: (String) -> Long?): VideoDetails {
            val known = { name: String -> column(name)?.takeIf { it > 0 } }
            return VideoDetails(known(BYTES), known(TAKEN), known(DURATION))
        }
    }

    fun toItem(index: Int): Map<String, Any> = buildMap {
        put("index", index)
        bytes?.let { put("bytes", it) }
        takenMs?.let { put("takenMs", it) }
        durationMs?.let { put("durationMs", it) }
    }
}
