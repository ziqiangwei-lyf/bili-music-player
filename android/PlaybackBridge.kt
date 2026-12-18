package com.robin.bilimusic.sync

import android.app.Activity
import android.content.ComponentName
import androidx.core.content.ContextCompat
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionToken
import app.tauri.plugin.JSObject
import app.tauri.plugin.Invoke
import com.google.common.util.concurrent.ListenableFuture
import org.json.JSONObject

class PlaybackBridge(private val activity: Activity) {
    private var connection: ListenableFuture<MediaController>? = null

    fun dispatch(invoke: Invoke, payload: String) = activity.runOnUiThread {
        val future = try {
            connection ?: MediaController.Builder(
                activity, SessionToken(activity, ComponentName(activity, PlaybackService::class.java))
            ).buildAsync().also { connection = it }
        } catch (error: Exception) {
            invoke.reject(error.message ?: "无法连接安卓播放服务")
            return@runOnUiThread
        }
        future.addListener({
            try {
                val controller = future.get()
                val request = JSONObject(payload)
                val action = request.getString("action")
                when (action) {
                    "queue" -> {
                        val tracks = request.getJSONArray("tracks")
                        val items = (0 until tracks.length()).map { i ->
                            val track = tracks.getJSONObject(i)
                            MediaItem.Builder()
                                .setMediaId(track.getString("id"))
                                .setUri(track.getString("url"))
                                .setMimeType(MimeTypes.AUDIO_MP4)
                                .setMediaMetadata(MediaMetadata.Builder()
                                    .setTitle(track.optString("title"))
                                    .setArtist(track.optString("artist")).build())
                                .build()
                        }
                        mode(controller, request.getInt("mode"))
                        controller.volume = request.getDouble("volume").toFloat().coerceIn(0f, 1f)
                        controller.setMediaItems(items, request.getInt("index"), C.TIME_UNSET)
                        controller.prepare()
                        controller.play()
                    }
                    "play" -> {
                        if (request.has("index")) controller.seekToDefaultPosition(request.getInt("index"))
                        if (controller.playbackState == Player.STATE_IDLE) controller.prepare()
                        controller.play()
                    }
                    "pause" -> controller.pause()
                    "stop" -> { controller.stop(); controller.clearMediaItems() }
                    "next", "prev" -> {
                        if (action == "next") controller.seekToNextMediaItem() else controller.seekToPreviousMediaItem()
                        if (controller.playbackState == Player.STATE_IDLE) controller.prepare()
                        controller.play()
                    }
                    "seek" -> controller.seekTo(request.getLong("position").coerceAtLeast(0))
                    "mode" -> mode(controller, request.getInt("mode"))
                    "volume" -> controller.volume = request.getDouble("volume").toFloat().coerceIn(0f, 1f)
                    "status" -> Unit
                    else -> error("未知的播放操作")
                }
                invoke.resolve(JSObject().apply {
                    put("id", controller.currentMediaItem?.mediaId.orEmpty())
                    put("index", controller.currentMediaItemIndex)
                    put("playing", controller.isPlaying)
                    put("ready", controller.playbackState == Player.STATE_READY)
                    put("duration", controller.duration.coerceAtLeast(0))
                    put("position", controller.currentPosition.coerceAtLeast(0))
                    put("error", controller.playerError?.errorCodeName.orEmpty())
                })
            } catch (e: Exception) {
                if (connection === future && (future.isCancelled || runCatching { future.get() }.isFailure)) connection = null
                invoke.reject(e.message ?: "安卓播放服务暂不可用")
            }
        }, ContextCompat.getMainExecutor(activity))
    }

    private fun mode(controller: MediaController, mode: Int) {
        controller.shuffleModeEnabled = mode == 2
        controller.repeatMode = if (mode == 1) Player.REPEAT_MODE_ONE else Player.REPEAT_MODE_ALL
    }

    fun release() {
        connection?.let { MediaController.releaseFuture(it) }
        connection = null
    }
}
