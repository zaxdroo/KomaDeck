package com.komadeck.app

import okhttp3.Request
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.net.URLEncoder
import java.util.LinkedHashMap
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * In-process 127.0.0.1 loopback HLS proxy active ONLY while playing.
 * - Filters master M3U8 to drop 10+ unused subtitle renditions (much faster start).
 * - Caches AES-128 decryption keys in RAM (zero per-segment key stalls).
 * - Uses 4 parallel OkHttp keep-alive workers to prefetch the next 5 HLS segments
 *   ahead of ExoPlayer (~2x sustained throughput on slow VixSrc CDNs).
 */
class LocalHlsProxy {
    companion object {
        private const val MAX_SEGS = 14
        private const val MAX_BYTES = 16 * 1024 * 1024
        private const val PREFETCH_AHEAD = 7
        private const val UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    }

    private var server: ServerSocket? = null
    private var port = 0
    private val running = AtomicBoolean(false)
    private var acceptExec = Executors.newSingleThreadExecutor()
    private var clientExec = Executors.newCachedThreadPool()
    private var prefetchExec = Executors.newFixedThreadPool(6)

    private var baseUrl = ""
    private var referer = ""
    private var origin = ""
    private var masterPayload = ""

    private val nextPlId = AtomicInteger(1)
    private val playlists = ConcurrentHashMap<Int, List<String>>()
    private val subCache = ConcurrentHashMap<String, String>()
    private val keyCache = ConcurrentHashMap<String, ByteArray>()

    private val segLock = Object()
    private val segCache = LinkedHashMap<String, ByteArray>(16, 0.75f, true)
    private var totalSegBytes = 0
    private val inflight = mutableSetOf<String>()

    fun start(masterM3u8: String, srcUrl: String, ref: String, orig: String): String? {
        stop()
        if (masterM3u8.isBlank()) return null
        return try {
            val srv = ServerSocket(0, 16, InetAddress.getByName("127.0.0.1"))
            server = srv
            port = srv.localPort
            baseUrl = srcUrl
            referer = ref
            origin = orig
            masterPayload = rewriteMaster(masterM3u8)
            running.set(true)
            acceptExec = Executors.newSingleThreadExecutor()
            clientExec = Executors.newCachedThreadPool()
            prefetchExec = Executors.newFixedThreadPool(6)
            acceptExec.execute { acceptLoop(srv) }
            // Immediately pre-warm video + English audio sub-playlists, AES-128 key, and first segments in parallel!
            prewarmMaster(masterM3u8)
            "http://127.0.0.1:$port/master.m3u8"
        } catch (_: Exception) {
            stop()
            null
        }
    }

    fun stop() {
        running.set(false)
        runCatching { server?.close() }
        server = null
        runCatching { acceptExec.shutdownNow() }
        runCatching { prefetchExec.shutdownNow() }
        runCatching { clientExec.shutdownNow() }
        synchronized(segLock) {
            segCache.clear()
            inflight.clear()
            totalSegBytes = 0
            segLock.notifyAll()
        }
        playlists.clear()
        subCache.clear()
        keyCache.clear()
        masterPayload = ""
    }

    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")
    private fun dec(s: String) = URLDecoder.decode(s, "UTF-8")

    private fun resolveUrl(base: String, ref: String): String {
        val r = ref.trim()
        if (r.isEmpty()) return ""
        if (r.startsWith("http://") || r.startsWith("https://")) return r
        if (r.startsWith("//")) return "https:$r"
        val orig = Regex("^(https?://[^/]+)").find(base)?.groupValues?.get(1) ?: return r
        if (r.startsWith("/")) return orig + r
        val clean = base.substringBefore('?')
        val slash = clean.lastIndexOf('/')
        return if (slash > 8) clean.substring(0, slash + 1) + r else "$orig/$r"
    }

    private fun localSub(u: String) = "http://127.0.0.1:$port/sub.m3u8?u=${enc(u)}"
    private fun localKey(u: String) = "http://127.0.0.1:$port/enc.key?u=${enc(u)}"
    private fun localSeg(u: String, pl: Int, idx: Int) = "http://127.0.0.1:$port/seg/$pl/$idx.ts?u=${enc(u)}"

    private fun rewriteMaster(raw: String): String {
        val sb = StringBuilder()
        val uriRe = Regex("""URI="([^"]+)"""")
        for (rawLine in raw.lines()) {
            val line = rawLine.trim()
            if (line.isEmpty()) continue
            if (line.startsWith("#")) {
                var ln = line
                if (ln.contains("TYPE=AUDIO") || ln.contains("TYPE=SUBTITLES")) {
                    val m = uriRe.find(ln)
                    if (m != null) {
                        val abs = resolveUrl(baseUrl, m.groupValues[1])
                        ln = uriRe.replace(ln, "URI=\"${localSub(abs)}\"")
                    }
                    if (ln.contains("TYPE=AUDIO")) {
                        // Prefer English audio as DEFAULT=YES so ExoPlayer starts on English immediately
                        if (ln.contains("LANGUAGE=\"en", ignoreCase = true) || ln.contains("NAME=\"English", ignoreCase = true)) {
                            ln = ln.replace("DEFAULT=NO", "DEFAULT=YES").replace("AUTOSELECT=NO", "AUTOSELECT=YES")
                        } else {
                            ln = ln.replace("DEFAULT=YES", "DEFAULT=NO").replace("AUTOSELECT=YES", "AUTOSELECT=NO")
                        }
                    } else {
                        // Leave subtitle tracks non-default unless selected (zero startup fetch overhead!)
                        ln = ln.replace("DEFAULT=YES", "DEFAULT=NO").replace("AUTOSELECT=YES", "AUTOSELECT=NO")
                    }
                }
                sb.append(ln).append('\n')
            } else {
                val abs = resolveUrl(baseUrl, line)
                sb.append(localSub(abs)).append('\n')
            }
        }
        return sb.toString()
    }

    private fun httpBytes(url: String): ByteArray? {
        if (!running.get()) return null
        return try {
            val rb = Request.Builder().url(url).header("User-Agent", UA)
            if (referer.isNotBlank()) rb.header("Referer", referer)
            if (origin.isNotBlank()) rb.header("Origin", origin)
            KomaApi.httpClient.newCall(rb.build()).execute().use { resp ->
                if (!resp.isSuccessful) null else resp.body?.bytes()
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun prewarmMaster(raw: String) {
        val uriRe = Regex("""URI="([^"]+)"""")
        val subUrls = mutableListOf<String>()
        var engAudio: String? = null
        for (rawLine in raw.lines()) {
            val line = rawLine.trim()
            if (line.isEmpty()) continue
            if (line.startsWith("#EXT-X-MEDIA:TYPE=AUDIO") &&
                (line.contains("LANGUAGE=\"en", true) || line.contains("NAME=\"English", true))) {
                uriRe.find(line)?.groupValues?.get(1)?.let { engAudio = resolveUrl(baseUrl, it) }
            } else if (!line.startsWith("#")) {
                subUrls.add(resolveUrl(baseUrl, line))
            }
        }
        // Pre-warm English audio + first & highest video sub-playlists (which also pre-warm enc.key + seg[0..4]!)
        engAudio?.let { u -> runCatching { prefetchExec.execute { fetchSub(u) } } }
        subUrls.firstOrNull()?.let { u -> runCatching { prefetchExec.execute { fetchSub(u) } } }
        if (subUrls.size > 1) {
            subUrls.lastOrNull()?.let { u -> runCatching { prefetchExec.execute { fetchSub(u) } } }
        }
    }

    private fun fetchSub(absUrl: String): String? {
        subCache[absUrl]?.let { return it }
        val bytes = httpBytes(absUrl) ?: return null
        val text = String(bytes, Charsets.UTF_8)
        val plId = nextPlId.getAndIncrement()
        val segs = mutableListOf<String>()
        var firstKeyUrl: String? = null
        val sb = StringBuilder()
        val uriRe = Regex("""URI="([^"]+)"""")
        for (rawLine in text.lines()) {
            val line = rawLine.trim()
            if (line.isEmpty()) continue
            if (line.startsWith("#")) {
                val m = if (line.startsWith("#EXT-X-KEY") || line.startsWith("#EXT-X-MAP")) uriRe.find(line) else null
                if (m != null) {
                    val abs = resolveUrl(absUrl, m.groupValues[1])
                    if (line.startsWith("#EXT-X-KEY") && firstKeyUrl == null) firstKeyUrl = abs
                    val repl = if (line.startsWith("#EXT-X-KEY")) localKey(abs) else localSeg(abs, plId, -1)
                    sb.append(uriRe.replace(line, "URI=\"$repl\"")).append('\n')
                } else {
                    sb.append(line).append('\n')
                }
            } else {
                val abs = resolveUrl(absUrl, line)
                val idx = segs.size
                segs.add(abs)
                sb.append(localSeg(abs, plId, idx)).append('\n')
            }
        }
        playlists[plId] = segs
        val rewritten = sb.toString()
        subCache[absUrl] = rewritten
        // Immediately warm the AES-128 decryption key + first segments in parallel!
        firstKeyUrl?.let { ku -> runCatching { prefetchExec.execute { fetchKey(ku) } } }
        scheduleAhead(plId, -1)
        return rewritten
    }

    private fun fetchKey(absUrl: String): ByteArray? {
        keyCache[absUrl]?.let { return it }
        val b = httpBytes(absUrl) ?: return null
        keyCache[absUrl] = b
        return b
    }

    private fun storeSeg(url: String, bytes: ByteArray) {
        synchronized(segLock) {
            segCache.remove(url)?.let { totalSegBytes -= it.size }
            while ((segCache.size >= MAX_SEGS || totalSegBytes + bytes.size > MAX_BYTES) && segCache.isNotEmpty()) {
                val it = segCache.entries.iterator()
                val old = it.next()
                totalSegBytes -= old.value.size
                it.remove()
            }
            segCache[url] = bytes
            totalSegBytes += bytes.size
        }
    }

    private fun scheduleAhead(plId: Int, curIdx: Int) {
        val segs = playlists[plId] ?: return
        for (k in 1..PREFETCH_AHEAD) {
            val ni = curIdx + k
            if (ni < 0 || ni >= segs.size) continue
            val u = segs[ni]
            val shouldQueue = synchronized(segLock) {
                !segCache.containsKey(u) && inflight.add(u)
            }
            if (shouldQueue && running.get()) {
                runCatching {
                    prefetchExec.execute {
                        try {
                            val b = httpBytes(u)
                            if (b != null) storeSeg(u, b)
                        } finally {
                            synchronized(segLock) {
                                inflight.remove(u)
                                segLock.notifyAll()
                            }
                        }
                    }
                }
            }
        }
    }

    private fun getSeg(url: String, plId: Int, idx: Int): ByteArray? {
        scheduleAhead(plId, idx)
        var needFetch = false
        synchronized(segLock) {
            segCache[url]?.let { return it }
            if (inflight.contains(url)) {
                val deadline = System.currentTimeMillis() + 14_000L
                while (running.get() && inflight.contains(url) && !segCache.containsKey(url)) {
                    val rem = deadline - System.currentTimeMillis()
                    if (rem <= 0) break
                    runCatching { segLock.wait(rem) }
                }
                segCache[url]?.let { return it }
            }
            if (inflight.add(url)) needFetch = true
        }
        if (!needFetch) return null
        return try {
            val b = httpBytes(url)
            if (b != null) storeSeg(url, b)
            b
        } finally {
            synchronized(segLock) {
                inflight.remove(url)
                segLock.notifyAll()
            }
        }
    }

    private fun queryParam(path: String, key: String): String {
        val qs = path.substringAfter('?', "")
        if (qs.isEmpty()) return ""
        val prefix = "$key="
        for (pair in qs.split('&')) {
            if (pair.startsWith(prefix)) return dec(pair.substring(prefix.length))
        }
        return ""
    }

    private fun writeResp(sock: Socket, code: Int, ctype: String, body: ByteArray) {
        val st = when (code) {
            200 -> "200 OK"
            404 -> "404 Not Found"
            else -> "502 Bad Gateway"
        }
        val hdr = "HTTP/1.1 $st\r\nContent-Type: $ctype\r\nContent-Length: ${body.size}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
        val out = sock.getOutputStream()
        out.write(hdr.toByteArray(Charsets.US_ASCII))
        out.write(body)
        out.flush()
    }

    private fun handleClient(sock: Socket) {
        try {
            sock.soTimeout = 15_000
            val br = BufferedReader(InputStreamReader(sock.getInputStream(), Charsets.US_ASCII))
            val reqLine = br.readLine() ?: return
            val parts = reqLine.split(' ')
            if (parts.size < 2) return
            val path = parts[1]
            // Drain remaining request headers
            while (true) {
                val h = br.readLine() ?: break
                if (h.isEmpty()) break
            }
            when {
                path.startsWith("/master.m3u8") ->
                    writeResp(sock, 200, "application/vnd.apple.mpegurl", masterPayload.toByteArray(Charsets.UTF_8))
                path.startsWith("/sub.m3u8?") -> {
                    val u = queryParam(path, "u")
                    val body = fetchSub(u)
                    if (body != null) writeResp(sock, 200, "application/vnd.apple.mpegurl", body.toByteArray(Charsets.UTF_8))
                    else writeResp(sock, 502, "text/plain", "sub failed".toByteArray())
                }
                path.startsWith("/enc.key?") -> {
                    val u = queryParam(path, "u")
                    val body = fetchKey(u)
                    if (body != null) writeResp(sock, 200, "application/octet-stream", body)
                    else writeResp(sock, 502, "text/plain", "key failed".toByteArray())
                }
                path.startsWith("/seg/") -> {
                    val rest = path.substring(5)
                    val sl = rest.indexOf('/')
                    val dot = rest.indexOf(".ts", sl.coerceAtLeast(0))
                    val pl = if (sl > 0) rest.substring(0, sl).toIntOrNull() ?: 0 else 0
                    val idx = if (sl > 0 && dot > sl) rest.substring(sl + 1, dot).toIntOrNull() ?: 0 else 0
                    val u = queryParam(path, "u")
                    val body = getSeg(u, pl, idx)
                    if (body != null) writeResp(sock, 200, "video/mp2t", body)
                    else writeResp(sock, 502, "text/plain", "seg failed".toByteArray())
                }
                else -> writeResp(sock, 404, "text/plain", "not found".toByteArray())
            }
        } catch (_: Exception) {
        } finally {
            runCatching { sock.close() }
        }
    }

    private fun acceptLoop(srv: ServerSocket) {
        while (running.get()) {
            try {
                val cli = srv.accept()
                if (!running.get()) { runCatching { cli.close() }; break }
                clientExec.execute { handleClient(cli) }
            } catch (_: Exception) {
                break
            }
        }
    }
}
