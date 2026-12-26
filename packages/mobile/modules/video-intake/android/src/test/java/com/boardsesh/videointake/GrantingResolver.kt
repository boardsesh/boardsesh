package com.boardsesh.videointake

import android.net.Uri
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowContentResolver

/** The plain one gives a permission for everything that is asked. */
@Implements(android.content.ContentResolver::class)
class GrantingResolver : ShadowContentResolver() {
    companion object {
        /** Whoever shows these offers nothing that lasts. */
        val withoutOffer = mutableSetOf<String>()
    }

    @Implementation
    override fun takePersistableUriPermission(uri: Uri, modeFlags: Int) {
        if (uri.toString() in withoutOffer) throw SecurityException("no grant for $uri")
        super.takePersistableUriPermission(uri, modeFlags)
    }
}
