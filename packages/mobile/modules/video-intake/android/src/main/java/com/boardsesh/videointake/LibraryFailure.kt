package com.boardsesh.videointake

import java.io.FileNotFoundException

/** The codes of `LibraryErrorCode` that Android can have. */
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
    }
}

internal class LibraryException(val failure: LibraryFailure) : Exception()
