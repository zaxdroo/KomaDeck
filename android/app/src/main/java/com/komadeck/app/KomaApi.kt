package com.komadeck.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.ConnectionPool
import okhttp3.Dispatcher
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import kotlin.math.exp
import kotlin.math.max
import kotlin.math.min

data class MediaItem(
    val id: String,
    val kind: String, // "jw" | "anime"
    val type: String, // "MOVIE" | "SHOW" | "TV"
    val title: String,
    val synopsis: String = "",
    val poster: String = "",
    val backdrop: String = "",
    val imdbId: String = "",
    val tmdbId: String = "",
    val certification: String = "",
    val year: Int = 0,
    val runtime: Int = 0,
    val imdbScore: Double = 0.0,
    val tomatometer: Int = 0,
    val genres: List<String> = emptyList(),
    var matchPct: Int = 0,
    var reason: String = "",
    var algoScore: Double = 0.0
)

data class EpisodeItem(
    val id: String,
    val season: Int,
    val number: Int,
    val runtime: Int,
    val title: String
)

data class SeasonItem(
    val id: String,
    val number: Int,
    val title: String,
    val episodes: List<EpisodeItem>
)

data class CastMember(
    val name: String,
    val character: String,
    val role: String,
    var imageUrl: String = ""
)

data class RichMeta(
    val awards: String = "",
    val directors: List<String> = emptyList(),
    val writers: List<String> = emptyList(),
    val network: String = "",
    val status: String = "",
    val cast: List<CastMember> = emptyList(),
    val synopsis: String = "",
    val coverUrl: String = "",
    val bannerUrl: String = "",
    val score: Double = 0.0,
    val year: Int = 0,
    val genres: List<String> = emptyList(),
    val episodeCount: Int = 0
)

data class SubtitleOption(val label: String, val url: String, val mime: String = "", val lang: String = "")

data class StreamInfo(
    val hlsUrl: String = "",
    val referer: String = "",
    val origin: String = "",
    val masterM3u8: String = "",
    val subtitles: List<SubtitleOption> = emptyList(),
    val introStart: Double = 0.0,
    val introEnd: Double = 0.0,
    val error: String = ""
) {
    val ok: Boolean get() = hlsUrl.isNotEmpty() && error.isEmpty()
}

data class UpdateInfo(
    val ok: Boolean = false,
    val updateAvailable: Boolean = false,
    val tagName: String = "",
    val latestVersion: String = "",
    val title: String = "",
    val publishedAt: String = "",
    val body: String = "",
    val htmlUrl: String = "",
    val assetName: String = "",
    val assetUrl: String = "",
    val assetSize: Long = 0L,
    val downloads: Int = 0,
    val error: String = ""
)

object KomaApi {
    private const val UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

    val httpClient: OkHttpClient = OkHttpClient.Builder()
        .dispatcher(Dispatcher().apply {
            maxRequests = 64
            maxRequestsPerHost = 16
        })
        .connectionPool(ConnectionPool(16, 3, TimeUnit.MINUTES))
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(12, TimeUnit.SECONDS)
        .writeTimeout(10, TimeUnit.SECONDS)
        .callTimeout(18, TimeUnit.SECONDS)
        .followRedirects(true)
        .retryOnConnectionFailure(true)
        .build()

    private val downloadClient: OkHttpClient by lazy {
        httpClient.newBuilder()
            .callTimeout(180, TimeUnit.SECONDS)
            .readTimeout(45, TimeUnit.SECONDS)
            .build()
    }

    @Volatile private var zanixToken: String = ""
    @Volatile private var zanixCookie: String = ""
    @Volatile private var zanixExpires: Long = 0L

    private data class CachedStream(val info: StreamInfo, val expiresAt: Long)
    private val streamCache = java.util.concurrent.ConcurrentHashMap<String, CachedStream>()
    val detailsCache = java.util.concurrent.ConcurrentHashMap<String, Pair<MediaItem, List<SeasonItem>>>()
    val richMetaCache = java.util.concurrent.ConcurrentHashMap<String, RichMeta>()
    val seasonsCache = java.util.concurrent.ConcurrentHashMap<String, List<SeasonItem>>()
    val animeEpsCache = java.util.concurrent.ConcurrentHashMap<String, List<EpisodeItem>>()

    private fun JSONObject.str(key: String, fallback: String = ""): String {
        if (isNull(key)) return fallback
        val v = optString(key, fallback)
        return if (v.isBlank() || v == "null") fallback else v
    }

    private fun enc(s: String): String = URLEncoder.encode(s, "UTF-8")

    private fun httpGet(url: String, headers: Map<String, String> = emptyMap()): Pair<Int, String> {
        return try {
            val rb = Request.Builder().url(url).header("User-Agent", UA)
            headers.forEach { (k, v) -> rb.header(k, v) }
            httpClient.newCall(rb.build()).execute().use { resp ->
                resp.code to (resp.body?.string() ?: "")
            }
        } catch (_: Exception) {
            0 to ""
        }
    }

    private fun httpPostJson(url: String, body: String): Pair<Int, String> {
        return try {
            val req = Request.Builder()
                .url(url)
                .header("User-Agent", UA)
                .post(body.toRequestBody("application/json".toMediaType()))
                .build()
            httpClient.newCall(req).execute().use { resp ->
                resp.code to (resp.body?.string() ?: "")
            }
        } catch (_: Exception) {
            0 to ""
        }
    }

    private fun stripHtml(input: String): String {
        return input.replace(Regex("<[^>]+>"), "")
            .replace("&amp;", "&")
            .replace("&quot;", "\"")
            .replace("&#039;", "'")
            .replace("&#39;", "'")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&nbsp;", " ")
            .replace(Regex("\\s+"), " ")
            .trim()
    }

    private fun jwImg(raw: String?, profile: String): String {
        if (raw.isNullOrBlank() || raw == "null") return ""
        val u = if (raw.startsWith("http")) raw else "https://images.justwatch.com$raw"
        return u.replace("{profile}", profile).replace("{format}", "jpg")
    }

    private fun parseJwNode(node: JSONObject): MediaItem {
        val c = node.optJSONObject("content") ?: JSONObject()
        val sc = c.optJSONObject("scoring") ?: JSONObject()
        val ext = c.optJSONObject("externalIds") ?: JSONObject()
        val bds = c.optJSONArray("backdrops")
        val bdUrl = if (bds != null && bds.length() > 0) bds.optJSONObject(0)?.str("backdropUrl") ?: "" else ""
        val gs = mutableListOf<String>()
        val garr = c.optJSONArray("genres")
        if (garr != null) {
            for (i in 0 until garr.length()) {
                val g = garr.optJSONObject(i) ?: continue
                val n = g.str("translation").ifBlank { g.str("shortName") }
                if (n.isNotBlank()) gs.add(n)
            }
        }
        val imdb = sc.optDouble("imdbScore", 0.0).let { if (it > 0) it else sc.optDouble("tmdbScore", 0.0) }
        return MediaItem(
            id = node.str("id"),
            kind = "jw",
            type = node.str("objectType", "MOVIE"),
            title = c.str("title", "Untitled"),
            synopsis = c.str("shortDescription"),
            poster = jwImg(c.str("posterUrl"), "s332"),
            backdrop = jwImg(bdUrl, "s1440"),
            imdbId = ext.str("imdbId"),
            tmdbId = ext.str("tmdbId"),
            certification = c.str("ageCertification"),
            year = c.optInt("originalReleaseYear", 0),
            runtime = c.optInt("runtime", 0),
            imdbScore = if (imdb.isNaN()) 0.0 else imdb,
            tomatometer = sc.optInt("tomatoMeter", 0),
            genres = gs
        )
    }

    suspend fun fetchJwPopular(typeFilter: String = "ALL", count: Int = 24): List<MediaItem> =
        withContext(Dispatchers.IO) {
            val types = when (typeFilter) {
                "MOVIE" -> "[MOVIE]"
                "SHOW" -> "[SHOW]"
                else -> "[MOVIE, SHOW]"
            }
            val payload = JSONObject().put(
                "query",
                """query(${"$"}c: Country!, ${"$"}l: Language!, ${"$"}n: Int!) {
                    popularTitles(country: ${"$"}c, filter: { objectTypes: $types }, first: ${"$"}n) {
                      edges { node { id objectType content(country: ${"$"}c, language: ${"$"}l) {
                        title originalReleaseYear runtime shortDescription ageCertification posterUrl
                        backdrops { backdropUrl } genres { shortName translation(language: ${"$"}l) }
                        scoring { imdbScore tmdbScore tomatoMeter } externalIds { imdbId tmdbId }
                      } } }
                    } }"""
            ).put("variables", JSONObject().put("c", "US").put("l", "en").put("n", count))
            val (code, body) = httpPostJson("https://apis.justwatch.com/graphql", payload.toString())
            if (code !in 200..299 || body.isBlank()) return@withContext emptyList()
            val out = mutableListOf<MediaItem>()
            try {
                val edges = JSONObject(body).optJSONObject("data")?.optJSONObject("popularTitles")?.optJSONArray("edges") ?: return@withContext emptyList()
                for (i in 0 until edges.length()) {
                    val node = edges.optJSONObject(i)?.optJSONObject("node") ?: continue
                    val m = parseJwNode(node)
                    if (m.id.isNotBlank()) out.add(m)
                }
            } catch (_: Exception) {}
            out
        }

    suspend fun fetchJwSearch(q: String, count: Int = 18): List<MediaItem> =
        withContext(Dispatchers.IO) {
            val payload = JSONObject().put(
                "query",
                """query(${"$"}c: Country!, ${"$"}l: Language!, ${"$"}n: Int!, ${"$"}q: String!) {
                    popularTitles(country: ${"$"}c, filter: { searchQuery: ${"$"}q }, first: ${"$"}n) {
                      edges { node { id objectType content(country: ${"$"}c, language: ${"$"}l) {
                        title originalReleaseYear runtime shortDescription ageCertification posterUrl
                        backdrops { backdropUrl } genres { shortName translation(language: ${"$"}l) }
                        scoring { imdbScore tmdbScore tomatoMeter } externalIds { imdbId tmdbId }
                      } } }
                    } }"""
            ).put("variables", JSONObject().put("c", "US").put("l", "en").put("n", count).put("q", q))
            val (code, body) = httpPostJson("https://apis.justwatch.com/graphql", payload.toString())
            if (code !in 200..299 || body.isBlank()) return@withContext emptyList()
            val out = mutableListOf<MediaItem>()
            try {
                val edges = JSONObject(body).optJSONObject("data")?.optJSONObject("popularTitles")?.optJSONArray("edges") ?: return@withContext emptyList()
                for (i in 0 until edges.length()) {
                    val node = edges.optJSONObject(i)?.optJSONObject("node") ?: continue
                    val m = parseJwNode(node)
                    if (m.id.isNotBlank()) out.add(m)
                }
            } catch (_: Exception) {}
            out
        }

    suspend fun fetchJwDetailsAndSeasons(id: String): Pair<MediaItem?, List<SeasonItem>> =
        withContext(Dispatchers.IO) {
            detailsCache[id]?.let { return@withContext it }
            val payload = JSONObject().put(
                "query",
                """query(${"$"}id: ID!, ${"$"}c: Country!, ${"$"}l: Language!) {
                    node(id: ${"$"}id) {
                      ... on MovieOrShow {
                        id objectType content(country: ${"$"}c, language: ${"$"}l) {
                          title originalReleaseYear runtime shortDescription ageCertification posterUrl
                          backdrops { backdropUrl } genres { shortName translation(language: ${"$"}l) }
                          scoring { imdbScore tmdbScore tomatoMeter } externalIds { imdbId tmdbId }
                        }
                      }
                      ... on Show {
                        seasons {
                          id content(country: ${"$"}c, language: ${"$"}l) { title seasonNumber }
                          episodes { id content(country: ${"$"}c, language: ${"$"}l) { title episodeNumber seasonNumber runtime } }
                        }
                      }
                    } }"""
            ).put("variables", JSONObject().put("id", id).put("c", "US").put("l", "en"))
            val (code, body) = httpPostJson("https://apis.justwatch.com/graphql", payload.toString())
            if (code !in 200..299 || body.isBlank()) return@withContext null to emptyList()
            try {
                val node = JSONObject(body).optJSONObject("data")?.optJSONObject("node") ?: return@withContext null to emptyList()
                val m = parseJwNode(node)
                val seasons = mutableListOf<SeasonItem>()
                val sarr = node.optJSONArray("seasons")
                if (sarr != null) {
                    for (i in 0 until sarr.length()) {
                        val s = sarr.optJSONObject(i) ?: continue
                        val sc = s.optJSONObject("content") ?: continue
                        val sn = sc.optInt("seasonNumber", 0)
                        if (sn <= 0) continue
                        val eps = mutableListOf<EpisodeItem>()
                        val earr = s.optJSONArray("episodes")
                        if (earr != null) {
                            for (j in 0 until earr.length()) {
                                val ep = earr.optJSONObject(j) ?: continue
                                val ec = ep.optJSONObject("content") ?: continue
                                val en = ec.optInt("episodeNumber", j + 1)
                                eps.add(
                                    EpisodeItem(
                                        id = ep.optString("id"),
                                        season = sn,
                                        number = en,
                                        runtime = ec.optInt("runtime", 0),
                                        title = ec.optString("title", "Episode $en")
                                    )
                                )
                            }
                        }
                        eps.sortBy { it.number }
                        if (eps.isNotEmpty()) {
                            seasons.add(SeasonItem(s.optString("id"), sn, sc.optString("title", "Season $sn"), eps))
                        }
                    }
                }
                seasons.sortBy { it.number }
                if (seasons.isNotEmpty()) seasonsCache[id] = seasons
                detailsCache[id] = m to seasons
                m to seasons
            } catch (_: Exception) {
                null to emptyList()
            }
        }

    suspend fun fetchRichMeta(m: MediaItem): RichMeta = withContext(Dispatchers.IO) {
        val cacheKey = "jw:${m.id}"
        richMetaCache[cacheKey]?.let { return@withContext it }

        val castMap = linkedMapOf<String, CastMember>()
        var awards = ""
        val directors = mutableListOf<String>()
        val writers = mutableListOf<String>()
        var network = ""
        var status = ""

        fun upsert(name: String, ch: String, role: String, img: String) {
            if (name.isBlank()) return
            val k = name.lowercase()
            val ex = castMap[k]
            if (ex != null) {
                if (ex.imageUrl.isBlank() && img.isNotBlank()) ex.imageUrl = img
            } else {
                castMap[k] = CastMember(name, ch, role, img)
            }
        }

        // Run TVMaze, JustWatch credits, and Cinemeta IN PARALLEL with tight timeouts!
        coroutineScope {
            val tvMazeD = async {
                withTimeoutOrNull(5500L) {
                    if (m.type != "SHOW" || m.imdbId.isBlank()) return@withTimeoutOrNull null
                    val (c1, b1) = httpGet("https://api.tvmaze.com/lookup/shows?imdb=${enc(m.imdbId)}")
                    if (c1 !in 200..299 || b1.isBlank()) return@withTimeoutOrNull null
                    val tvId = try { JSONObject(b1).optInt("id", 0) } catch (_: Exception) { 0 }
                    if (tvId <= 0) return@withTimeoutOrNull null
                    val (c2, b2) = httpGet("https://api.tvmaze.com/shows/$tvId?embed[]=cast")
                    if (c2 !in 200..299 || b2.isBlank()) return@withTimeoutOrNull null
                    try {
                        val d = JSONObject(b2)
                        val st = d.str("status")
                        val nw = d.optJSONObject("network")?.str("name")
                            ?.ifBlank { d.optJSONObject("webChannel")?.str("name") ?: "" }
                            ?: d.optJSONObject("webChannel")?.str("name") ?: ""
                        val list = mutableListOf<CastMember>()
                        val ca = d.optJSONObject("_embedded")?.optJSONArray("cast")
                        if (ca != null) {
                            for (i in 0 until ca.length()) {
                                val ce = ca.optJSONObject(i) ?: continue
                                val person = ce.optJSONObject("person") ?: continue
                                var img = person.optJSONObject("image")?.str("medium") ?: ""
                                if (img.startsWith("http://")) img = "https://" + img.substring(7)
                                val nm = person.str("name")
                                if (nm.isNotBlank()) {
                                    list.add(CastMember(nm, ce.optJSONObject("character")?.str("name") ?: "", "ACTOR", img))
                                }
                            }
                        }
                        Triple(st, nw, list)
                    } catch (_: Exception) { null }
                }
            }

            val jwCredsD = async {
                withTimeoutOrNull(5500L) {
                    if (m.kind != "jw" || m.id.isBlank()) return@withTimeoutOrNull null
                    val payload = JSONObject().put(
                        "query",
                        """query(${"$"}id: ID!, ${"$"}c: Country!, ${"$"}l: Language!) {
                            node(id: ${"$"}id) { ... on MovieOrShow { content(country: ${"$"}c, language: ${"$"}l) {
                              credits { role name characterName } } } } }"""
                    ).put("variables", JSONObject().put("id", m.id).put("c", "US").put("l", "en"))
                    val (code, body) = httpPostJson("https://apis.justwatch.com/graphql", payload.toString())
                    if (code !in 200..299 || body.isBlank()) return@withTimeoutOrNull null
                    val dirs = mutableListOf<String>()
                    val wrs = mutableListOf<String>()
                    val cs = mutableListOf<CastMember>()
                    try {
                        val cr = JSONObject(body).optJSONObject("data")?.optJSONObject("node")
                            ?.optJSONObject("content")?.optJSONArray("credits")
                        if (cr != null) {
                            for (i in 0 until cr.length()) {
                                val o = cr.optJSONObject(i) ?: continue
                                val role = o.str("role")
                                val name = o.str("name")
                                when (role) {
                                    "DIRECTOR" -> if (name.isNotBlank() && !dirs.contains(name)) dirs.add(name)
                                    "WRITER" -> if (name.isNotBlank() && !wrs.contains(name)) wrs.add(name)
                                    else -> if (name.isNotBlank() && cs.size < 24) cs.add(CastMember(name, o.str("characterName"), role, ""))
                                }
                            }
                        }
                    } catch (_: Exception) {}
                    Triple(dirs, wrs, cs)
                }
            }

            val cinemetaD = async {
                withTimeoutOrNull(5000L) {
                    if (m.imdbId.isBlank()) return@withTimeoutOrNull null
                    val kind = if (m.type == "SHOW") "series" else "movie"
                    val (code, body) = httpGet("https://v3-cinemeta.strem.io/meta/$kind/${enc(m.imdbId)}.json")
                    if (code !in 200..299 || body.isBlank()) return@withTimeoutOrNull null
                    var aw = ""
                    val dirs = mutableListOf<String>()
                    val wrs = mutableListOf<String>()
                    try {
                        val meta = JSONObject(body).optJSONObject("meta")
                        if (meta != null) {
                            aw = meta.str("awards")
                            val da = meta.optJSONArray("director")
                            if (da != null) for (i in 0 until da.length()) {
                                val d = da.optString(i)
                                if (d.isNotBlank() && d != "null" && !dirs.contains(d)) dirs.add(d)
                            }
                            val wa = meta.optJSONArray("writer")
                            if (wa != null) for (i in 0 until wa.length()) {
                                val w = wa.optString(i)
                                if (w.isNotBlank() && w != "null" && !wrs.contains(w)) wrs.add(w)
                            }
                        }
                    } catch (_: Exception) {}
                    Triple(aw, dirs, wrs)
                }
            }

            tvMazeD.await()?.let { (st, nw, list) ->
                if (st.isNotBlank()) status = st
                if (nw.isNotBlank()) network = nw
                list.forEach { upsert(it.name, it.character, it.role, it.imageUrl) }
            }
            jwCredsD.await()?.let { (dirs, wrs, cs) ->
                dirs.forEach { if (!directors.contains(it)) directors.add(it) }
                wrs.forEach { if (!writers.contains(it)) writers.add(it) }
                cs.forEach { if (castMap.size < 24) upsert(it.name, it.character, it.role, it.imageUrl) }
            }
            cinemetaD.await()?.let { (aw, dirs, wrs) ->
                if (aw.isNotBlank()) awards = aw
                dirs.forEach { if (!directors.contains(it)) directors.add(it) }
                wrs.forEach { if (!writers.contains(it)) writers.add(it) }
            }
        }

        // Batch Wikipedia portraits for top cast lacking images (hard 3.5s budget)
        val missing = castMap.values.filter { it.imageUrl.isBlank() }.take(16).map { it.name }
        if (missing.isNotEmpty()) {
            withTimeoutOrNull(3500L) {
                val wu = "https://en.wikipedia.org/w/api.php?action=query&titles=${enc(missing.joinToString("|"))}&prop=pageimages&pithumbsize=240&redirects=1&format=json"
                val (wc, wb) = httpGet(wu, mapOf("User-Agent" to "KomaDeck/${BuildConfig.VERSION_NAME} (Android)"))
                if (wc in 200..299 && wb.isNotBlank()) {
                    try {
                        val pages = JSONObject(wb).optJSONObject("query")?.optJSONObject("pages")
                        if (pages != null) {
                            val keys = pages.keys()
                            while (keys.hasNext()) {
                                val pg = pages.optJSONObject(keys.next()) ?: continue
                                val pt = pg.optString("title", "").lowercase()
                                val src = pg.optJSONObject("thumbnail")?.optString("source", "") ?: ""
                                if (pt.isNotBlank() && src.isNotBlank()) castMap[pt]?.let { if (it.imageUrl.isBlank()) it.imageUrl = src }
                            }
                        }
                    } catch (_: Exception) {}
                }
            }
        }
        val res = RichMeta(awards, directors, writers, network, status, castMap.values.take(24))
        if (res.cast.isNotEmpty() || res.awards.isNotBlank() || res.directors.isNotEmpty()) {
            richMetaCache[cacheKey] = res
        }
        res
    }

    suspend fun fetchPersonBio(name: String): Pair<String, String> = withContext(Dispatchers.IO) {
        val slug = name.replace(' ', '_')
        val (c, b) = httpGet(
            "https://en.wikipedia.org/api/rest_v1/page/summary/${enc(slug)}",
            mapOf("User-Agent" to "KomaDeck/${BuildConfig.VERSION_NAME} (Android)")
        )
        if (c in 200..299 && b.isNotBlank()) {
            try {
                val j = JSONObject(b)
                return@withContext j.optString("description", "") to j.optString("extract", "No biography available.")
            } catch (_: Exception) {}
        }
        "" to "No biography summary found."
    }

    private fun langLabel(code: String): String = when (code.lowercase()) {
        "eng", "en" -> "English"
        "spa", "es" -> "Spanish"
        "fra", "fre", "fr" -> "French"
        "deu", "ger", "de" -> "German"
        "ita", "it" -> "Italian"
        "por", "pt" -> "Portuguese"
        "pob" -> "Portuguese (BR)"
        "jpn", "ja" -> "Japanese"
        "kor", "ko" -> "Korean"
        "zho", "chi", "zh" -> "Chinese"
        "rus", "ru" -> "Russian"
        "ara", "ar" -> "Arabic"
        "hin", "hi" -> "Hindi"
        "tur", "tr" -> "Turkish"
        "pol", "pl" -> "Polish"
        "nld", "dut", "nl" -> "Dutch"
        "swe", "sv" -> "Swedish"
        "fin", "fi" -> "Finnish"
        "dan", "da" -> "Danish"
        "nor", "no" -> "Norwegian"
        "bul", "bg" -> "Bulgarian"
        "ell", "gre", "el" -> "Greek"
        "srp", "sr" -> "Serbian"
        "hrv", "hr" -> "Croatian"
        "ces", "cze", "cs" -> "Czech"
        "hun", "hu" -> "Hungarian"
        "ron", "rum", "ro" -> "Romanian"
        "ukr", "uk" -> "Ukrainian"
        "vie", "vi" -> "Vietnamese"
        "tha", "th" -> "Thai"
        "ind", "id" -> "Indonesian"
        "heb", "he" -> "Hebrew"
        "est", "et" -> "Estonian"
        "fas", "per", "fa" -> "Persian"
        else -> code.uppercase()
    }

    suspend fun resolveCinemaStream(type: String, tmdbId: String, season: Int, ep: Int, imdbId: String = ""): StreamInfo =
        withContext(Dispatchers.IO) {
            if (tmdbId.isBlank()) return@withContext StreamInfo(error = "No TMDB ID available.")
            val cacheKey = "jw:$type:$tmdbId:$season:$ep:$imdbId"
            val now = System.currentTimeMillis()
            streamCache[cacheKey]?.let { if (it.expiresAt > now) return@withContext it.info }

            coroutineScope {
                // Run sub.vdrk.site & OpenSubtitles v3 in parallel — tight 1200ms budget so subtitles NEVER stall video!
                val subDeferred = async {
                    withTimeoutOrNull(1200L) {
                        val list = mutableListOf<SubtitleOption>()
                        val seenLang = mutableSetOf<String>()
                        val vdrkD = async {
                            val out = mutableListOf<SubtitleOption>()
                            val subApi = if (type == "SHOW") "https://sub.vdrk.site/v2/tv/$tmdbId/$season/$ep"
                            else "https://sub.vdrk.site/v2/movie/$tmdbId"
                            val (sc, sb) = httpGet(subApi, mapOf("Referer" to "https://vidrock.net/"))
                            if (sc in 200..299 && sb.isNotBlank()) {
                                try {
                                    val arr = JSONArray(sb)
                                    for (i in 0 until arr.length()) {
                                        val o = arr.optJSONObject(i) ?: continue
                                        val f = o.str("file")
                                        val lbl = o.str("label", "Subtitles")
                                        if (f.isNotBlank()) {
                                            val mime = if (f.contains(".srt", true)) "application/x-subrip" else "text/vtt"
                                            out.add(SubtitleOption(lbl, f, mime, if (lbl.lowercase().startsWith("english")) "en" else lbl.take(3).lowercase()))
                                        }
                                    }
                                } catch (_: Exception) {}
                            }
                            out
                        }
                        val osD = async {
                            val out = mutableListOf<SubtitleOption>()
                            if (imdbId.isNotBlank()) {
                                val osUrl = if (type == "SHOW") "https://opensubtitles-v3.strem.io/subtitles/series/${enc(imdbId)}:$season:$ep.json"
                                else "https://opensubtitles-v3.strem.io/subtitles/movie/${enc(imdbId)}.json"
                                val (oc, ob) = httpGet(osUrl)
                                if (oc in 200..299 && ob.isNotBlank()) {
                                    try {
                                        val arr = JSONObject(ob).optJSONArray("subtitles")
                                        if (arr != null) {
                                            val osSeen = mutableSetOf<String>()
                                            for (i in 0 until arr.length()) {
                                                val o = arr.optJSONObject(i) ?: continue
                                                val code = o.str("lang")
                                                val u = o.str("url")
                                                if (code.isBlank() || u.isBlank() || !osSeen.add(code)) continue
                                                val lbl = langLabel(code)
                                                out.add(SubtitleOption(lbl, u, "application/x-subrip", if (code == "eng") "en" else code))
                                            }
                                        }
                                    } catch (_: Exception) {}
                                }
                            }
                            out
                        }
                        for (s in vdrkD.await()) {
                            if (seenLang.add(s.label.lowercase())) list.add(s)
                        }
                        for (s in osD.await()) {
                            if (seenLang.add(s.label.lowercase())) list.add(s)
                        }
                        // Sort English first, then alphabetical
                        list.sortWith(compareByDescending<SubtitleOption> { it.label.lowercase().startsWith("english") }.thenBy { it.label })
                        list
                    } ?: emptyList()
                }

                val apiUrl = if (type == "SHOW") "https://vixsrc.to/api/tv/$tmdbId/$season/$ep"
                else "https://vixsrc.to/api/movie/$tmdbId"
                val (c1, b1) = httpGet(apiUrl, mapOf("Referer" to "https://vixsrc.to/", "Origin" to "https://vixsrc.to"))
                if (c1 !in 200..299) { subDeferred.cancel(); return@coroutineScope StreamInfo(error = "VixSrc lookup HTTP $c1") }
                val srcPath = try { JSONObject(b1).str("src") } catch (_: Exception) { "" }
                if (srcPath.isBlank()) { subDeferred.cancel(); return@coroutineScope StreamInfo(error = "Title unavailable on VixSrc.") }

                val pageUrl = if (srcPath.startsWith("http")) srcPath else "https://vixsrc.to$srcPath"
                val (c2, html) = httpGet(pageUrl, mapOf("Referer" to "https://vixsrc.to/"))
                if (c2 !in 200..299) { subDeferred.cancel(); return@coroutineScope StreamInfo(error = "VixSrc embed HTTP $c2") }

                val tok = Regex("""token["']\s*:\s*["']([^"']+)""").find(html)?.groupValues?.get(1) ?: ""
                val exp = Regex("""expires["']\s*:\s*["']([^"']+)""").find(html)?.groupValues?.get(1) ?: ""
                val pl = Regex("""url\s*:\s*["'](https://vixsrc\.to/playlist/[^"']+)""").find(html)?.groupValues?.get(1) ?: ""
                val asn = Regex("""asn["']\s*:\s*["']([^"']*)""").find(html)?.groupValues?.get(1) ?: ""
                if (tok.isBlank() || exp.isBlank() || pl.isBlank()) {
                    subDeferred.cancel()
                    return@coroutineScope StreamInfo(error = "VixSrc token unavailable.")
                }
                val sep = if (pl.contains('?')) "&" else "?"
                var hls = "${pl}${sep}token=$tok&expires=$exp&asn=$asn"
                if (html.contains("window.canPlayFHD = true") || html.contains("canPlayFHD=true")) {
                    hls += "&h=1"
                }

                // Fetch master M3U8 now so LocalHlsProxy can strip 10+ subtitle renditions and prefetch 4x parallel!
                val (mc, mBody) = httpGet(hls, mapOf("Referer" to pageUrl, "Origin" to "https://vixsrc.to"))
                val master = if (mc in 200..299 && mBody.startsWith("#EXTM3U")) mBody else ""
                val subs = subDeferred.await()

                val result = StreamInfo(
                    hlsUrl = hls,
                    referer = pageUrl,
                    origin = "https://vixsrc.to",
                    masterM3u8 = master,
                    subtitles = subs
                )
                streamCache[cacheKey] = CachedStream(result, System.currentTimeMillis() + 4 * 60 * 1000L)
                result
            }
        }

    private fun ensureZanixSession(force: Boolean = false): Boolean {
        if (!force && zanixToken.isNotBlank() && System.currentTimeMillis() < zanixExpires) return true
        return try {
            val req = Request.Builder().url("https://zanix.tr/home")
                .header("User-Agent", UA).header("Referer", "https://zanix.tr/home").build()
            httpClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return false
                val html = resp.body?.string() ?: return false
                val tok = Regex("""window\.AJAX_TOKEN\s*=\s*"([^"]+)"""").find(html)?.groupValues?.get(1) ?: return false
                zanixToken = tok
                zanixCookie = resp.headers("Set-Cookie").joinToString("; ") { it.substringBefore(";") }
                zanixExpires = System.currentTimeMillis() + 7 * 60 * 1000L
                true
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun zanixAjax(path: String): String {
        for (attempt in 0..1) {
            if (!ensureZanixSession(attempt > 0)) return ""
            val hdrs = mutableMapOf(
                "Accept" to "application/json",
                "Referer" to "https://zanix.tr/home",
                "X-Requested-With" to "XMLHttpRequest",
                "X-Page-Token" to zanixToken
            )
            if (zanixCookie.isNotBlank()) hdrs["Cookie"] = zanixCookie
            val (code, body) = httpGet("https://zanix.tr$path", hdrs)
            if (code in 200..299) return body
            if (code != 401 && code != 403) break
        }
        return ""
    }

    private fun upgradeZanixImg(raw: String): String {
        var img = stripHtml(raw)
        if (img.startsWith("//")) img = "https:$img"
        else if (img.startsWith("/")) img = "https://zanix.tr$img"
        // Replace crushed w=400&rq=q3 thumbnails with crisp high-res posters
        img = img.replace(Regex("([?&])rq=q\\d+"), "")
            .replace("w=400", "w=800")
            .replace("?&", "?")
            .trimEnd('?', '&')
        return img
    }

    private fun parseZanixCards(html: String, limit: Int): List<MediaItem> {
        val out = mutableListOf<MediaItem>()
        val seen = mutableSetOf<String>()
        val re = Regex("""<div class="flw-item"[\s\S]*?<img[^>]+data-src="([^"]+)"[\s\S]*?<a[^>]+href="/([^"?#]+)"[^>]*title="([^"]+)"""")
        for (m in re.findAll(html)) {
            if (out.size >= limit) break
            val img = upgradeZanixImg(m.groupValues[1])
            var href = m.groupValues[2]
            val title = stripHtml(m.groupValues[3])
            if (href.startsWith("watch/")) href = href.substring(6)
            href = href.substringBefore('?')
            if (href.isBlank() || title.isBlank() || !seen.add(href)) continue
            out.add(MediaItem(id = href, kind = "anime", type = "TV", title = title, poster = img, genres = listOf("Anime")))
        }
        return out
    }

    suspend fun fetchAnimeTrending(limit: Int = 18): List<MediaItem> = withContext(Dispatchers.IO) {
        val (c, html) = httpGet("https://zanix.tr/home", mapOf("Referer" to "https://zanix.tr/"))
        if (c !in 200..299) return@withContext emptyList()
        val out = mutableListOf<MediaItem>()
        val seen = mutableSetOf<String>()
        val ti = html.indexOf("Top 10")
        if (ti >= 0) {
            val sub = html.substring(ti, min(html.length, ti + 18000))
            val re = Regex("""<li[^>]*>[\s\S]*?<img[^>]+data-src="([^"]+)"[\s\S]*?<a[^>]+href="/([^"?#]+)"[^>]*title="([^"]+)"""")
            for (m in re.findAll(sub)) {
                if (out.size >= limit) break
                val img = upgradeZanixImg(m.groupValues[1])
                var href = m.groupValues[2]
                val title = stripHtml(m.groupValues[3])
                if (href.startsWith("watch/")) href = href.substring(6)
                href = href.substringBefore('?')
                if (href.isBlank() || !img.contains("poster") || !seen.add(href)) continue
                out.add(MediaItem(id = href, kind = "anime", type = "TV", title = title, poster = img, genres = listOf("Anime")))
            }
        }
        for (m in parseZanixCards(html, limit + 10)) {
            if (out.size >= limit) break
            if (seen.add(m.id)) out.add(m)
        }
        out
    }

    suspend fun fetchAnimeRichMeta(title: String): RichMeta = withContext(Dispatchers.IO) {
        val cacheKey = "anime:${title.lowercase()}"
        richMetaCache[cacheKey]?.let { return@withContext it }
        val q = """query(${"$"}s: String) {
            Media(search: ${"$"}s, type: ANIME) {
              title { romaji english }
              description(asHtml: false)
              meanScore seasonYear episodes status genres
              coverImage { extraLarge large }
              bannerImage
              studios(isMain: true) { nodes { name } }
              characters(perPage: 14, sort: [ROLE, FAVOURITES_DESC]) {
                edges { role node { name { full } image { large medium } } }
              }
            }
        }"""
        val payload = JSONObject().put("query", q).put("variables", JSONObject().put("s", title))
        val (code, body) = withTimeoutOrNull(6500L) { httpPostJson("https://graphql.anilist.co", payload.toString()) } ?: (0 to "")
        if (code !in 200..299 || body.isBlank()) return@withContext RichMeta()
        return@withContext try {
            val m = JSONObject(body).optJSONObject("data")?.optJSONObject("Media") ?: return@withContext RichMeta()
            val desc = stripHtml(m.str("description").replace("<br>", "\n").replace("<br/>", "\n"))
            val cover = m.optJSONObject("coverImage")?.let { it.str("extraLarge").ifBlank { it.str("large") } } ?: ""
            val banner = m.str("bannerImage")
            val score = m.optInt("meanScore", 0) / 10.0
            val year = m.optInt("seasonYear", 0)
            val eps = m.optInt("episodes", 0)
            val status = m.str("status").lowercase().replaceFirstChar { it.uppercase() }
            val studio = m.optJSONObject("studios")?.optJSONArray("nodes")?.optJSONObject(0)?.str("name") ?: ""
            val genres = mutableListOf<String>()
            val ga = m.optJSONArray("genres")
            if (ga != null) for (i in 0 until ga.length()) {
                val gn = ga.optString(i, "")
                if (gn.isNotBlank() && gn != "null") genres.add(gn)
            }
            val chars = mutableListOf<CastMember>()
            val ca = m.optJSONObject("characters")?.optJSONArray("edges")
            if (ca != null) {
                for (i in 0 until ca.length()) {
                    val ed = ca.optJSONObject(i) ?: continue
                    val node = ed.optJSONObject("node") ?: continue
                    val nm = node.optJSONObject("name")?.str("full") ?: ""
                    val im = node.optJSONObject("image")?.let { it.str("large").ifBlank { it.str("medium") } } ?: ""
                    if (nm.isNotBlank()) chars.add(CastMember(nm, ed.str("role"), "CHARACTER", im))
                }
            }
            val res = RichMeta(
                network = studio,
                status = status,
                cast = chars,
                synopsis = desc,
                coverUrl = cover,
                bannerUrl = banner,
                score = score,
                year = year,
                genres = genres,
                episodeCount = eps
            )
            richMetaCache[cacheKey] = res
            res
        } catch (_: Exception) {
            RichMeta()
        }
    }

    suspend fun fetchAnimeSearch(q: String, limit: Int = 16): List<MediaItem> = withContext(Dispatchers.IO) {
        val (c, html) = httpGet("https://zanix.tr/search?keyword=${enc(q)}", mapOf("Referer" to "https://zanix.tr/home"))
        if (c !in 200..299) return@withContext emptyList()
        parseZanixCards(html, limit)
    }

    suspend fun fetchAnimeEpisodes(slug: String): List<EpisodeItem> = withContext(Dispatchers.IO) {
        animeEpsCache[slug]?.takeIf { it.isNotEmpty() }?.let { return@withContext it }
        val numId = slug.substringAfterLast('-').takeIf { it.all(Char::isDigit) } ?: slug
        val body = zanixAjax("/ajax/episodes?id=${enc(numId)}")
        if (body.isBlank()) return@withContext emptyList()
        val out = mutableListOf<EpisodeItem>()
        try {
            val j = JSONObject(body)
            val arr = j.optJSONArray("episodes")
            if (arr != null && arr.length() > 0) {
                for (i in 0 until arr.length()) {
                    val e = arr.optJSONObject(i) ?: continue
                    val id = e.optString("id").ifBlank { e.optString("episodeId") }
                    val num = e.optInt("number", e.optInt("episodeNumber", i + 1))
                    if (id.isNotBlank()) out.add(EpisodeItem(id, 1, num, 24, e.optString("title", "Episode $num")))
                }
                return@withContext out
            }
            val html = j.optString("result", "")
            // Match each <a ...> episode element regardless of attribute ordering!
            val aRe = Regex("""<a\b[^>]*class="[^"]*ep-item[^"]*"[^>]*>""")
            val idRe = Regex("""data-id="([^"]+)"""")
            val numRe = Regex("""data-number="([^"]+)"""")
            val titleRe = Regex("""title="([^"]*)"""")
            for (am in aRe.findAll(html)) {
                val tag = am.value
                val id = idRe.find(tag)?.groupValues?.get(1) ?: continue
                val n = numRe.find(tag)?.groupValues?.get(1)?.toIntOrNull() ?: (out.size + 1)
                val t = stripHtml(titleRe.find(tag)?.groupValues?.get(1) ?: "").ifBlank { "Episode $n" }
                out.add(EpisodeItem(id, 1, n, 24, t))
            }
        } catch (_: Exception) {}
        if (out.isNotEmpty()) animeEpsCache[slug] = out
        out
    }

    suspend fun resolveAnimeStream(epId: String, audioType: String = "sub"): StreamInfo =
        withContext(Dispatchers.IO) {
            val body = zanixAjax("/ajax/server?ep=${enc(epId)}")
            if (body.isBlank()) return@withContext StreamInfo(error = "Failed to load anime servers.")
            var embedUrl = ""
            var fallback = ""
            try {
                val j = JSONObject(body)
                val html = j.optString("result", "")
                // Decode base64 data-embed buttons (real zanix.tr format!)
                val btnRe = Regex("""data-server-type="([^"]+)"[^>]*data-server-name="([^"]+)"[^>]*data-embed="([^"]+)"""")
                for (bm in btnRe.findAll(html)) {
                    val st = bm.groupValues[1].lowercase()
                    val b64 = bm.groupValues[3]
                    val dec = try {
                        String(android.util.Base64.decode(b64, android.util.Base64.DEFAULT), Charsets.UTF_8).trim()
                    } catch (_: Exception) { "" }
                    if (dec.contains("novuscloud.buzz")) {
                        if (st == audioType && embedUrl.isBlank()) embedUrl = dec
                        if (fallback.isBlank()) fallback = dec
                    }
                }
                if (embedUrl.isBlank()) embedUrl = fallback
            } catch (_: Exception) {}
            if (embedUrl.isBlank()) return@withContext StreamInfo(error = "No direct anime stream available for this episode.")

            val orig = Regex("""^(https?://[^/]+)""").find(embedUrl)?.groupValues?.get(1) ?: "https://novuscloud.buzz"
            val (ec, eHtml) = httpGet(embedUrl, mapOf("Referer" to "https://zanix.tr/"))
            if (ec !in 200..299) return@withContext StreamInfo(error = "Embed HTTP $ec")
            var srcUrl = Regex("""var\s+sourcesUrl\s*=\s*['"]([^'"]+)['"]""").find(eHtml)?.groupValues?.get(1)
                ?: Regex("""sourcesUrl\s*=\s*['"]([^'"]+)['"]""").find(eHtml)?.groupValues?.get(1) ?: ""
            if (srcUrl.isBlank()) return@withContext StreamInfo(error = "sourcesUrl not found.")
            if (!srcUrl.startsWith("http")) srcUrl = orig + (if (srcUrl.startsWith("/")) "" else "/") + srcUrl

            val (sc, sb) = httpGet(srcUrl, mapOf("Accept" to "application/json", "Referer" to embedUrl))
            if (sc !in 200..299) return@withContext StreamInfo(error = "sourcesUrl HTTP $sc")
            try {
                val sj = JSONObject(sb)
                var hls = sj.optJSONArray("sources")?.optJSONObject(0)?.optString("file", "")
                    ?: sj.optJSONObject("link")?.optString("file", "") ?: ""
                if (hls.isNotBlank() && !hls.startsWith("http")) {
                    hls = orig + (if (hls.startsWith("/")) "" else "/") + hls
                }
                val intro = sj.optJSONObject("intro")
                val subs = mutableListOf<SubtitleOption>()
                val tracks = sj.optJSONArray("tracks")
                if (tracks != null) {
                    for (i in 0 until tracks.length()) {
                        val t = tracks.optJSONObject(i) ?: continue
                        val k = t.optString("kind", "")
                        var f = t.optString("file", "")
                        if ((k == "captions" || k == "subtitles") && f.isNotBlank()) {
                            if (!f.startsWith("http")) f = orig + (if (f.startsWith("/")) "" else "/") + f
                            subs.add(SubtitleOption(t.optString("label", "English"), f))
                        }
                    }
                }
                if (hls.isBlank()) StreamInfo(error = "Empty HLS stream.")
                else StreamInfo(
                    hlsUrl = hls,
                    referer = embedUrl,
                    origin = orig,
                    subtitles = subs,
                    introStart = intro?.optDouble("start", 0.0) ?: 0.0,
                    introEnd = intro?.optDouble("end", 0.0) ?: 0.0
                )
            } catch (_: Exception) {
                StreamInfo(error = "Invalid stream response.")
            }
        }

    suspend fun resolveAnimeStreamByTitle(title: String, epNum: Int, audioType: String = "sub"): StreamInfo =
        withContext(Dispatchers.IO) {
            val matches = fetchAnimeSearch(title, 6)
            if (matches.isEmpty()) return@withContext StreamInfo(error = "Not found on VixSrc or Anime servers.")
            val best = matches.firstOrNull { it.title.equals(title, ignoreCase = true) } ?: matches.first()
            val eps = fetchAnimeEpisodes(best.id)
            if (eps.isEmpty()) return@withContext StreamInfo(error = "No episodes found for ${best.title}.")
            val ep = eps.firstOrNull { it.number == epNum } ?: eps.first()
            resolveAnimeStream(ep.id, if (audioType == "dub") "dub" else "sub")
        }

    fun rankForYou(jwPool: List<MediaItem>, animePool: List<MediaItem>, favIds: Set<String>, progressIds: Set<String>, mode: String): List<MediaItem> {
        val genreW = mutableMapOf<String, Double>()
        val seen = favIds + progressIds
        val pool = jwPool + animePool
        for (m in pool) {
            val k = if (m.kind == "jw") "jw:${m.id}" else m.id
            val w = if (favIds.contains(k)) 3.0 else if (progressIds.contains(k)) 2.2 else 0.0
            if (w > 0) m.genres.forEach { g -> genreW[g.lowercase()] = (genreW[g.lowercase()] ?: 0.0) + w }
        }
        val topG = genreW.values.maxOrNull() ?: 1.0
        return pool.mapIndexed { idx, src ->
            val m = src.copy()
            val q = ((if (m.imdbScore > 0) m.imdbScore else 7.4) / 10.0).coerceIn(0.2, 1.0)
            val fresh = if (m.year > 0) (1.0 - (2026.0 - m.year) / 14.0).coerceIn(0.0, 1.0) else 0.5
            val pop = (1.0 - (idx % 28) / 28.0).coerceIn(0.0, 1.0)
            var gs = 0.0
            var matched = ""
            for (g in m.genres) {
                val gw = genreW[g.lowercase()] ?: 0.0
                if (gw > 0) {
                    gs += gw
                    matched = if (matched.isEmpty()) g else if (!matched.contains(" · ")) "$matched · $g" else matched
                }
            }
            val gn = if (genreW.isEmpty()) 0.55 else (gs / max(1.0, topG * 1.4)).coerceAtMost(1.0)
            val total = when (mode) {
                "rated" -> q * 0.65 + gn * 0.25 + fresh * 0.10
                "discovery" -> gn * 0.40 + q * 0.30 + (1.0 - pop) * 0.30
                "fresh" -> fresh * 0.55 + gn * 0.25 + q * 0.20
                else -> gn * 0.44 + q * 0.28 + fresh * 0.14 + pop * 0.14
            }
            val key = if (m.kind == "jw") "jw:${m.id}" else m.id
            m.algoScore = max(0.05, total - if (seen.contains(key)) 0.28 else 0.0)
            m.matchPct = (56.0 + min(1.0, total) * 43.0).toInt().coerceIn(60, 99)
            m.reason = when {
                matched.isNotBlank() -> matched
                mode == "fresh" && m.year >= 2025 -> "New ${m.year}"
                mode == "discovery" && pop < 0.65 -> "Hidden gem"
                m.imdbScore >= 7.8 -> "IMDb ${"%.1f".format(m.imdbScore)}"
                m.kind == "anime" -> "Anime pick"
                m.year > 0 -> m.year.toString()
                else -> "Top pick"
            }
            m
        }.sortedByDescending { it.algoScore }.take(14)
    }

    private fun semver(v: String): List<Int> {
        val parts = v.removePrefix("v").removePrefix("V").split('.').mapNotNull {
            Regex("^\\d+").find(it)?.value?.toIntOrNull()
        }.toMutableList()
        while (parts.size < 3) parts.add(0)
        return parts.take(3)
    }

    private fun isNewer(latest: String, current: String): Boolean {
        val a = semver(latest); val b = semver(current)
        for (i in 0..2) if (a[i] != b[i]) return a[i] > b[i]
        return false
    }

    suspend fun checkGitHubUpdate(): UpdateInfo = withContext(Dispatchers.IO) {
        val url = "https://api.github.com/repos/${BuildConfig.GH_REPO}/releases/latest"
        val (code, body) = httpGet(url, mapOf("Accept" to "application/vnd.github+json", "User-Agent" to "KomaDeck/${BuildConfig.VERSION_NAME}"))
        if (code == 404) return@withContext UpdateInfo(error = "No releases published on GitHub yet.")
        if (code !in 200..299 || body.isBlank()) return@withContext UpdateInfo(error = "GitHub HTTP $code")
        return@withContext try {
            val j = JSONObject(body)
            val tag = j.optString("tag_name", "")
            var assetName = ""; var assetUrl = ""; var assetSize = 0L; var downloads = 0
            val assets = j.optJSONArray("assets")
            if (assets != null) {
                for (i in 0 until assets.length()) {
                    val a = assets.optJSONObject(i) ?: continue
                    val nm = a.optString("name", "")
                    if (nm.endsWith(".apk", ignoreCase = true)) {
                        assetName = nm
                        assetUrl = a.optString("browser_download_url", "")
                        assetSize = a.optLong("size", 0L)
                        downloads = a.optInt("download_count", 0)
                        break
                    }
                }
            }
            UpdateInfo(
                ok = true,
                updateAvailable = tag.isNotBlank() && isNewer(tag, BuildConfig.VERSION_NAME),
                tagName = tag,
                latestVersion = tag.removePrefix("v").removePrefix("V"),
                title = j.optString("name", tag),
                publishedAt = j.optString("published_at", "").take(10),
                body = j.optString("body", "No release notes provided."),
                htmlUrl = j.optString("html_url", "https://github.com/${BuildConfig.GH_REPO}/releases"),
                assetName = assetName,
                assetUrl = assetUrl,
                assetSize = assetSize,
                downloads = downloads
            )
        } catch (e: Exception) {
            UpdateInfo(error = e.message ?: "Parse error")
        }
    }

    suspend fun downloadAndInstallApk(
        ctx: Context,
        url: String,
        expectedSize: Long,
        onProgress: (Long, Long) -> Unit
    ): String? = withContext(Dispatchers.IO) {
        try {
            val dir = File(ctx.cacheDir, "updates").apply { mkdirs() }
            val dest = File(dir, "KomaDeck-update.apk")
            val req = Request.Builder().url(url).header("User-Agent", "KomaDeck/${BuildConfig.VERSION_NAME}").build()
            downloadClient.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) return@withContext "Download HTTP ${resp.code}"
                val total = resp.body?.contentLength()?.takeIf { it > 0 } ?: expectedSize
                val input = resp.body?.byteStream() ?: return@withContext "Empty response"
                FileOutputStream(dest).use { out ->
                    val buf = ByteArray(32768)
                    var done = 0L
                    var last = 0L
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        out.write(buf, 0, n)
                        done += n
                        val now = System.currentTimeMillis()
                        if (now - last > 100 || (total > 0 && done >= total)) {
                            last = now
                            withContext(Dispatchers.Main) { onProgress(done, total) }
                        }
                    }
                }
            }
            if (dest.length() < 100 * 1024) return@withContext "Downloaded APK is invalid."
            val uri: Uri = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                FileProvider.getUriForFile(ctx, "${ctx.packageName}.fileprovider", dest)
            } else {
                Uri.fromFile(dest)
            }
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            withContext(Dispatchers.Main) { ctx.startActivity(intent) }
            null
        } catch (e: Exception) {
            e.message ?: "Update install failed."
        }
    }
}
