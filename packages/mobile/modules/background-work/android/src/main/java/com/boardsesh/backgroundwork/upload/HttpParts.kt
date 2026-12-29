package com.boardsesh.backgroundwork.upload

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import java.io.EOFException
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

private const val CONNECT_TIMEOUT_MS = 30_000
/** The server answers once it has stored the part. */
private const val ANSWER_TIMEOUT_MS = 90_000
private const val CHUNK_BYTES = 64 * 1024

/** What a request needs of the file: the bytes of one part, straight out of the video. */
internal fun copyPart(file: File, offset: Long, length: Long, onChunk: (ByteArray, Int) -> Unit) {
    RandomAccessFile(file, "r").use { video ->
        video.seek(offset)
        val chunk = ByteArray(CHUNK_BYTES)
        var left = length
        while (left > 0) {
            val count = video.read(chunk, 0, minOf(left, chunk.size.toLong()).toInt())
            if (count <= 0) throw EOFException()
            onChunk(chunk, count)
            left -= count
        }
    }
}

/** Sends parts with the phone's own HTTP client, over the network the climber agreed to and no other. */
internal class HttpParts(private val context: Context, private val jobNetwork: (UploadNetwork) -> Network?) : PartTransport {
    lateinit var uploads: PartUploads

    private class Call {
        @Volatile var isCancelled = false
        @Volatile var connection: HttpURLConnection? = null
    }

    private val threads = Executors.newCachedThreadPool { work -> Thread(work, "part-upload").apply { isDaemon = true } }
    private val calls = ConcurrentHashMap<Int, Call>()

    override fun hasNetwork(network: UploadNetwork): Boolean = networkFor(network) != null

    override fun start(task: Int, request: PartRequest) {
        val call = Call()
        calls[task] = call
        threads.execute {
            val answer = send(task, request, call)
            calls.remove(task)
            uploads.ended(request.postId, request.number, task, if (call.isCancelled) PartAnswer.Stopped else answer)
        }
    }

    override fun cancel(task: Int) {
        val call = calls[task] ?: return
        call.isCancelled = true
        // Closing a socket is network work, which Android doesn't take on the main thread.
        threads.execute { call.connection?.disconnect() }
    }

    private fun send(task: Int, request: PartRequest, call: Call): PartAnswer {
        val file = File(context.filesDir, request.file)
        if (file.length() < request.offset + request.length) return PartAnswer.FileGone
        val network = networkFor(request.network) ?: return PartAnswer.NoNetwork
        // The connection stays on this network: leaving Wi-Fi breaks it off, it never moves to mobile data.
        val connection = try {
            network.openConnection(URL(request.url)) as HttpURLConnection
        } catch (error: IOException) {
            return broken(error)
        }
        call.connection = connection
        return try {
            connection.requestMethod = "PUT"
            connection.doOutput = true
            connection.useCaches = false
            connection.instanceFollowRedirects = false
            connection.connectTimeout = CONNECT_TIMEOUT_MS
            connection.readTimeout = ANSWER_TIMEOUT_MS
            connection.setFixedLengthStreamingMode(request.length)
            connection.setRequestProperty("Content-Type", "application/octet-stream")
            if (call.isCancelled) return PartAnswer.Stopped
            connection.outputStream.use { stream ->
                var sent = 0L
                copyPart(file, request.offset, request.length) { bytes, count ->
                    if (call.isCancelled) throw IOException("stopped")
                    stream.write(bytes, 0, count)
                    sent += count
                    uploads.sent(request.postId, task, sent)
                }
            }
            PartAnswer.Status(connection.responseCode, connection.getHeaderField("ETag"))
        } catch (error: IOException) {
            broken(error)
        } catch (error: RuntimeException) {
            // Some phones' HTTP clients throw these for a connection that went away.
            broken(error)
        } finally {
            connection.disconnect()
        }
    }

    /** Its kind only: the text can hold the link. */
    private fun broken(error: Exception) = PartAnswer.Broken(error.javaClass.simpleName)

    private fun networkFor(wanted: UploadNetwork): Network? {
        val connectivity = context.getSystemService(ConnectivityManager::class.java) ?: return null
        // The job's own network first: the system lets the app use it where the default one may be blocked. It can be
        // gone by now, and another there.
        return listOfNotNull(jobNetwork(wanted), connectivity.activeNetwork).firstOrNull { network ->
            val can = connectivity.getNetworkCapabilities(network)
            can?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true &&
                (wanted == UploadNetwork.ANY || can.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED))
        }
    }
}
