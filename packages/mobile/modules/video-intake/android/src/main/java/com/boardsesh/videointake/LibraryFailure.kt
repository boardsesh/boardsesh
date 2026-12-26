package com.boardsesh.videointake

import java.io.FileNotFoundException

/**
 * The codes of `LibraryErrorCode` that Android can have. Not `cloud` or `offline`: a video that only a cloud
 * has is never linked, and one that is left only there later on, after "Free up space", counts as gone.
 */
internal enum class LibraryFailure(val code: String) {
    FULL("full"),
    ACCESS("access"),
    GONE("gone"),
    UNREADABLE("unreadable"),
    CANCELLED("cancelled"),
    UNAVAILABLE("unavailable"),
    ;

    companion object {
        fun of(failure: Throwable, errnoOf: (Throwable) -> Int?): LibraryFailure = when {
            failure is LibraryException -> failure.failure
            IntakeFailure.classify(failure, errnoOf) == IntakeFailure.FULL -> FULL
            failure is SecurityException -> ACCESS
            failure is FileNotFoundException -> GONE
            else -> UNREADABLE
        }

        /** What went wrong is the phone's doing, unless the film itself is missing. */
        fun ofSave(failure: Throwable, isFilmThere: Boolean, errnoOf: (Throwable) -> Int?): LibraryFailure = when {
            of(failure, errnoOf) == FULL -> FULL
            isFilmThere -> UNAVAILABLE
            else -> UNREADABLE
        }
    }
}

internal class LibraryException(val failure: LibraryFailure) : Exception()
