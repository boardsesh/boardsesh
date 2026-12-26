package com.boardsesh.videointake

import java.io.FileNotFoundException

/**
 * The codes of `LibraryErrorCode` that Android can have. Not `cloud` or `offline`: a linked video is on the phone,
 * and one that only a cloud has is never linked.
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

        /** A file that is missing here is not a video that left the library. */
        fun ofSave(failure: Throwable, errnoOf: (Throwable) -> Int?): LibraryFailure =
            of(failure, errnoOf).takeIf { it != GONE } ?: UNREADABLE
    }
}

internal class LibraryException(val failure: LibraryFailure) : Exception()
