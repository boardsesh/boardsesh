package com.boardsesh.videointake

import java.util.concurrent.ExecutionException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Future
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.atomic.AtomicInteger

private const val HELPERS = 3

/** In the order of [items]. The calling thread works too, so it also ends when nobody comes to help. */
internal fun <Item, Outcome> ExecutorService.mapSideBySide(items: List<Item>, work: (Item) -> Outcome): List<Outcome> {
    val outcomes = arrayOfNulls<Any?>(items.size)
    val next = AtomicInteger()
    val run = {
        while (true) {
            val index = next.getAndIncrement()
            if (index >= items.size) break
            try {
                outcomes[index] = work(items[index])
            } catch (failure: Throwable) {
                // The others have nothing left to do.
                next.set(items.size)
                throw failure
            }
        }
    }
    val helpers = mutableListOf<Future<*>>()
    try {
        repeat(minOf(HELPERS, items.size - 1)) { helpers += submit(run) }
    } catch (_: RejectedExecutionException) {
        // The app is going away.
    }
    try {
        run()
        helpers.forEach { it.get() }
    } catch (failure: ExecutionException) {
        throw failure.cause ?: failure
    }
    @Suppress("UNCHECKED_CAST")
    return outcomes.toList() as List<Outcome>
}
