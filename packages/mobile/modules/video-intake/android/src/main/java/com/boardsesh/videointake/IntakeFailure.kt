package com.boardsesh.videointake

import java.net.ConnectException
import java.net.NoRouteToHostException
import java.net.SocketException
import java.net.SocketTimeoutException
import java.net.UnknownHostException

/** The only things a load says when it fails. A provider's error can hold a file name or an address. */
internal enum class IntakeFailure(val code: String) {
    OFFLINE("offline"),
    FULL("full"),
    UNREADABLE("unreadable"),
    CANCELLED("cancelled"),
    LOST("lost"),
    ;

    companion object {
        // OsConstants, whose numbers are 0 in a unit test. Every Android ABI has these.
        private val NO_ROOM = setOf(28, 122) // ENOSPC, EDQUOT
        private val NO_NETWORK = setOf(100, 101, 102, 103, 104, 107, 110, 111, 112, 113)

        /**
         * CANCELLED never comes out of an exception: only our own cancel is one, and a video that a provider
         * gave up on has to stay visible as a failure. null when the exception doesn't tell: another app's
         * exception arrives without its cause.
         */
        fun classify(failure: Throwable, errnoOf: (Throwable) -> Int?): IntakeFailure? {
            for (cause in generateSequence(failure) { it.cause }.take(8)) {
                val errno = errnoOf(cause)
                when {
                    cause is IntakeException -> return cause.failure
                    errno in NO_ROOM -> return FULL
                    errno in NO_NETWORK -> return OFFLINE
                    cause is UnknownHostException || cause is ConnectException || cause is SocketException ||
                        cause is SocketTimeoutException || cause is NoRouteToHostException -> return OFFLINE
                    // The phone took the permission for this pick back.
                    cause is SecurityException -> return LOST
                }
            }
            return null
        }
    }
}

internal class IntakeException(val failure: IntakeFailure) : Exception()
