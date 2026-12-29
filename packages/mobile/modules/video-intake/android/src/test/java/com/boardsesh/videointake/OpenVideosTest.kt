package com.boardsesh.videointake

import android.net.Uri
import android.os.CancellationSignal
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [30])
class OpenVideosTest {
    @Test
    fun onlyTheLiveOpeningAllowsAReadEvenWhenThePlayerHasTheSameMovie() {
        val openings = LibraryOpenings()
        val uri = Uri.parse("content://media/external_primary/video/media/7")
        val player = requireNotNull(openings.begin("watch"))
        val first = requireNotNull(openings.ready("watch", player, uri, 12000))
        val scan = requireNotNull(openings.begin("review"))
        val second = requireNotNull(openings.ready("review", scan, uri, 12033))
        openings.release("watch")
        assertThrows(IllegalArgumentException::class.java) { OpenVideos.opening(uri.toString()) }
        assertThrows(IllegalArgumentException::class.java) { OpenVideos.opening(first) }
        assertEquals(12033L, OpenVideos.opening(second).durationMs)
        assertFalse(scan.isCanceled)
        assertNull(openings.ready("watch", player, uri, 12000))
        openings.close()
        assertTrue(scan.isCanceled)
        assertThrows(IllegalArgumentException::class.java) { OpenVideos.opening(second) }
    }

    @Test
    fun localFilesAndCloudProvidersCannotSupplyLibraryHandles() {
        for (address in listOf("file:///private.mp4", "content://media/picker/0/example.cloud/media/7")) {
            assertThrows(IllegalArgumentException::class.java) {
                OpenVideos.remember(CancellationSignal(), Uri.parse(address), 12000)
            }
        }
    }
}
