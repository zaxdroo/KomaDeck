package com.komadeck.app

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import android.widget.ImageView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject

data class ProgressEntry(
    val key: String, // "jw:ts38796" or anime slug
    val kind: String,
    val id: String,
    val type: String,
    val title: String,
    val poster: String,
    val season: Int,
    val episode: Int,
    val episodeTitle: String,
    val episodeId: String,
    val audioType: String,
    val positionMs: Long,
    val durationMs: Long,
    val updatedAt: Long
)

class KomaStore(ctx: Context) {
    private val sp = ctx.getSharedPreferences("komadeck_store", Context.MODE_PRIVATE)

    var subSizeSp: Float
        get() = sp.getFloat("sub_size_sp", 18f)
        set(v) = sp.edit().putFloat("sub_size_sp", v).apply()

    var qualityPref: String
        get() = sp.getString("quality_pref", "auto") ?: "auto"
        set(v) = sp.edit().putString("quality_pref", v).apply()

    var speedPref: Float
        get() = sp.getFloat("speed_pref", 1.0f)
        set(v) = sp.edit().putFloat("speed_pref", v).apply()

    var subsEnabled: Boolean
        get() = sp.getBoolean("subs_enabled", true)
        set(v) = sp.edit().putBoolean("subs_enabled", v).apply()

    fun getFavorites(): List<MediaItem> {
        val raw = sp.getString("favorites", "[]") ?: "[]"
        val out = mutableListOf<MediaItem>()
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                out.add(
                    MediaItem(
                        id = o.optString("id"),
                        kind = o.optString("kind", "jw"),
                        type = o.optString("type", "MOVIE"),
                        title = o.optString("title"),
                        poster = o.optString("poster"),
                        backdrop = o.optString("backdrop"),
                        tmdbId = o.optString("tmdbId"),
                        imdbId = o.optString("imdbId"),
                        year = o.optInt("year", 0),
                        imdbScore = o.optDouble("imdbScore", 0.0)
                    )
                )
            }
        } catch (_: Exception) {}
        return out
    }

    fun isFavorite(m: MediaItem): Boolean {
        val k = if (m.kind == "jw") "jw:${m.id}" else m.id
        return getFavorites().any { (if (it.kind == "jw") "jw:${it.id}" else it.id) == k }
    }

    fun toggleFavorite(m: MediaItem): Boolean {
        val list = getFavorites().toMutableList()
        val k = if (m.kind == "jw") "jw:${m.id}" else m.id
        val idx = list.indexOfFirst { (if (it.kind == "jw") "jw:${it.id}" else it.id) == k }
        val added = if (idx >= 0) { list.removeAt(idx); false } else { list.add(0, m); true }
        val arr = JSONArray()
        for (it in list) {
            arr.put(
                JSONObject()
                    .put("id", it.id).put("kind", it.kind).put("type", it.type)
                    .put("title", it.title).put("poster", it.poster).put("backdrop", it.backdrop)
                    .put("tmdbId", it.tmdbId).put("imdbId", it.imdbId)
                    .put("year", it.year).put("imdbScore", it.imdbScore)
            )
        }
        sp.edit().putString("favorites", arr.toString()).apply()
        return added
    }

    fun getProgress(): List<ProgressEntry> {
        val raw = sp.getString("progress", "[]") ?: "[]"
        val out = mutableListOf<ProgressEntry>()
        try {
            val arr = JSONArray(raw)
            for (i in 0 until arr.length()) {
                val o = arr.optJSONObject(i) ?: continue
                out.add(
                    ProgressEntry(
                        key = o.optString("key"),
                        kind = o.optString("kind"),
                        id = o.optString("id"),
                        type = o.optString("type"),
                        title = o.optString("title"),
                        poster = o.optString("poster"),
                        season = o.optInt("season", 1),
                        episode = o.optInt("episode", 1),
                        episodeTitle = o.optString("episodeTitle"),
                        episodeId = o.optString("episodeId"),
                        audioType = o.optString("audioType", "sub"),
                        positionMs = o.optLong("positionMs", 0L),
                        durationMs = o.optLong("durationMs", 0L),
                        updatedAt = o.optLong("updatedAt", 0L)
                    )
                )
            }
        } catch (_: Exception) {}
        return out.sortedByDescending { it.updatedAt }
    }

    fun saveProgress(entry: ProgressEntry) {
        val list = getProgress().filter { it.key != entry.key }.toMutableList()
        list.add(0, entry)
        val arr = JSONArray()
        for (p in list.take(24)) {
            arr.put(
                JSONObject()
                    .put("key", p.key).put("kind", p.kind).put("id", p.id).put("type", p.type)
                    .put("title", p.title).put("poster", p.poster)
                    .put("season", p.season).put("episode", p.episode)
                    .put("episodeTitle", p.episodeTitle).put("episodeId", p.episodeId)
                    .put("audioType", p.audioType).put("positionMs", p.positionMs)
                    .put("durationMs", p.durationMs).put("updatedAt", p.updatedAt)
            )
        }
        sp.edit().putString("progress", arr.toString()).apply()
    }
}

object ImgLoader {
    private val cacheSizeKb = ((Runtime.getRuntime().maxMemory() / 1024L) / 6L).toInt().coerceIn(16384, 49152)
    private val cache = object : LruCache<String, Bitmap>(cacheSizeKb) {
        override fun sizeOf(key: String, value: Bitmap): Int = value.byteCount / 1024
    }

    fun load(scope: CoroutineScope, iv: ImageView, url: String) {
        iv.tag = url
        if (url.isBlank()) { iv.setImageBitmap(null); return }
        cache.get(url)?.let { iv.setImageBitmap(it); return }
        iv.setImageBitmap(null)
        scope.launch {
            val bmp = withContext(Dispatchers.IO) {
                try {
                    val rb = Request.Builder().url(url)
                        .header("User-Agent", "KomaDeck/${BuildConfig.VERSION_NAME} (Android)")
                    if (url.contains("justwatch.com")) rb.header("Referer", "https://www.justwatch.com/")
                    if (url.contains("zanix.tr")) rb.header("Referer", "https://zanix.tr/")
                    KomaApi.httpClient.newCall(rb.build()).execute().use { resp ->
                        if (!resp.isSuccessful) return@withContext null
                        val bytes = resp.body?.bytes() ?: return@withContext null
                        val opts = BitmapFactory.Options().apply {
                            inSampleSize = 1
                            inPreferredConfig = Bitmap.Config.ARGB_8888
                        }
                        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
                    }
                } catch (_: Exception) {
                    null
                }
            }
            if (bmp != null) {
                cache.put(url, bmp)
                if (iv.tag == url) iv.setImageBitmap(bmp)
            }
        }
    }
}
