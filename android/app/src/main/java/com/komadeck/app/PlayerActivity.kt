package com.komadeck.app

import android.app.AlertDialog
import android.content.pm.ActivityInfo
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.PlayerView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

class PlayerActivity : AppCompatActivity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private lateinit var store: KomaStore
    private lateinit var playerView: PlayerView
    private var player: ExoPlayer? = null
    private var currentStream: StreamInfo = StreamInfo()
    private var isFullscreen = true
    private var currentSubLabel = "English"
    private var audioType = "sub"
    private var audioPickedOnce = false
    private var didSeekResume = false
    private var retriedNoSubs = false
    private var statusText: TextView? = null
    private var skipIntroBtn: TextView? = null
    private var qualityBtn: TextView? = null
    private var audioBtn: TextView? = null
    private var ccBtn: TextView? = null
    private var speedBtn: TextView? = null
    private var fullBtn: TextView? = null
    private val handler = Handler(Looper.getMainLooper())

    private var kind = "jw"
    private var itemId = ""
    private var type = "MOVIE"
    private var title = ""
    private var poster = ""
    private var tmdbId = ""
    private var seasonNum = 1
    private var epNum = 1
    private var epTitle = ""
    private var epId = ""
    private var startMs = 0L

    private val tickRunnable = object : Runnable {
        override fun run() {
            val p = player
            if (p != null) {
                val sec = p.currentPosition / 1000.0
                if (currentStream.introEnd > currentStream.introStart &&
                    sec >= currentStream.introStart && sec <= currentStream.introEnd
                ) {
                    skipIntroBtn?.visibility = View.VISIBLE
                } else {
                    skipIntroBtn?.visibility = View.GONE
                }
                if (p.isPlaying && p.currentPosition > 2000L) saveCurrentProgress()
            }
            handler.postDelayed(this, 1000L)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val prevHandler = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thr, ex ->
            try {
                getSharedPreferences("komadeck_crash", MODE_PRIVATE).edit()
                    .putString("last_crash", ex.stackTraceToString().take(3500))
                    .commit()
            } catch (_: Exception) {}
            prevHandler?.uncaughtException(thr, ex)
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        store = KomaStore(this)

        kind = intent.getStringExtra("kind") ?: "jw"
        itemId = intent.getStringExtra("id") ?: ""
        type = intent.getStringExtra("type") ?: "MOVIE"
        title = intent.getStringExtra("title") ?: ""
        poster = intent.getStringExtra("poster") ?: ""
        tmdbId = intent.getStringExtra("tmdbId") ?: ""
        seasonNum = intent.getIntExtra("season", 1)
        epNum = intent.getIntExtra("episode", 1)
        epTitle = intent.getStringExtra("epTitle") ?: ""
        epId = intent.getStringExtra("epId") ?: ""
        audioType = intent.getStringExtra("audioType") ?: (if (kind == "jw") "eng" else "sub")
        startMs = intent.getLongExtra("startMs", 0L)

        // Build UI FIRST before touching WindowInsetsController (prevents API 35/36 NPE!)
        buildUi()
        runCatching { requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE }
        window.decorView.post { runCatching { applySystemBars(true) } }
        loadAndPlay()
    }

    private fun dp(v: Int): Int = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics
    ).toInt()

    private fun pill(text: String, primary: Boolean = false, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            this.text = text
            setTextColor(if (primary) Color.BLACK else Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.DEFAULT_BOLD
            setPadding(dp(12), dp(6), dp(12), dp(6))
            background = GradientDrawable().apply {
                cornerRadius = dp(6).toFloat()
                setColor(if (primary) Color.WHITE else Color.parseColor("#CC16161E"))
                if (!primary) setStroke(dp(1), Color.parseColor("#55FFFFFF"))
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { rightMargin = dp(8) }
            setOnClickListener { onClick() }
        }
    }

    private fun buildUi() {
        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }

        playerView = PlayerView(this).apply {
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            useController = true
            controllerAutoShow = true
            controllerShowTimeoutMs = 4000
            setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING)
            runCatching {
                subtitleView?.setStyle(
                    CaptionStyleCompat(
                        Color.WHITE,
                        Color.parseColor("#99000000"),
                        Color.TRANSPARENT,
                        CaptionStyleCompat.EDGE_TYPE_DROP_SHADOW,
                        Color.BLACK,
                        Typeface.DEFAULT_BOLD
                    )
                )
                applyCaptionSize()
            }
        }
        root.addView(playerView)

        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(24), dp(14), dp(24), dp(10))
            background = GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                intArrayOf(Color.parseColor("#CC000000"), Color.TRANSPARENT)
            )
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP)
        }
        topBar.addView(pill("← Back") { finish() })
        val hdr = TextView(this).apply {
            text = if (kind == "jw" && type == "SHOW") "$title · S$seasonNum E$epNum"
            else if (kind == "anime") "$title · EP $epNum" else title
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Typeface.DEFAULT_BOLD
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = dp(8) }
        }
        topBar.addView(hdr)
        skipIntroBtn = pill("Skip Intro", primary = true) {
            if (currentStream.introEnd > 0) player?.seekTo((currentStream.introEnd * 1000).toLong())
        }.apply { visibility = View.GONE }
        topBar.addView(skipIntroBtn)

        val toolsScroll = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = false
        }
        val tools = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        qualityBtn = pill(if (store.qualityPref == "auto") "Auto ▾" else "${store.qualityPref} ▾") { showQualityDialog() }
        audioBtn = pill(if (kind == "anime") (if (audioType == "dub") "DUB ▾" else "SUB ▾") else "Audio ▾") { showAudioDialog() }
        ccBtn = pill(if (store.subsEnabled) "CC:On ▾" else "CC:Off ▾") { showSubtitleDialog() }
        speedBtn = pill("${store.speedPref}x ▾") { showSpeedDialog() }
        fullBtn = pill(if (isFullscreen) "Exit Full" else "Full") { toggleFullscreen() }
        tools.addView(qualityBtn)
        tools.addView(audioBtn)
        tools.addView(ccBtn)
        tools.addView(speedBtn)
        tools.addView(fullBtn)
        toolsScroll.addView(tools)
        topBar.addView(toolsScroll)
        root.addView(topBar)

        statusText = TextView(this).apply {
            text = "Resolving stream..."
            setTextColor(Color.parseColor("#E0E0E8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            gravity = Gravity.CENTER
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER)
        }
        root.addView(statusText)

        setContentView(root)
    }

    private fun applyCaptionSize() {
        playerView.subtitleView?.setFixedTextSize(TypedValue.COMPLEX_UNIT_SP, store.subSizeSp)
    }

    private fun applySystemBars(hide: Boolean) {
        WindowCompat.setDecorFitsSystemWindows(window, !hide)
        val ctrl = WindowInsetsControllerCompat(window, window.decorView)
        if (hide) {
            ctrl.hide(WindowInsetsCompat.Type.systemBars())
            ctrl.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        } else {
            ctrl.show(WindowInsetsCompat.Type.systemBars())
        }
    }

    private fun toggleFullscreen() {
        isFullscreen = !isFullscreen
        requestedOrientation = if (isFullscreen) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
        applySystemBars(isFullscreen)
        fullBtn?.text = if (isFullscreen) "Exit Full" else "Full"
    }

    private fun loadAndPlay() {
        statusText?.visibility = View.VISIBLE
        statusText?.text = "Resolving stream & subtitles..."
        scope.launch {
            val st = if (kind == "jw") KomaApi.resolveCinemaStream(type, tmdbId, seasonNum, epNum)
            else KomaApi.resolveAnimeStream(epId, audioType)
            if (!st.ok) {
                statusText?.text = st.error.ifBlank { "Stream unavailable." }
                return@launch
            }
            currentStream = st
            statusText?.visibility = View.GONE
            mountExoPlayer(st)
        }
    }

    private fun mountExoPlayer(st: StreamInfo) {
        if (isFinishing || isDestroyed) return
        player?.release()
        audioPickedOnce = false
        didSeekResume = false
        retriedNoSubs = false

        // Pure Media3 DefaultHttpDataSource (avoids OkHttp 4 vs 5 binary mismatch crash!)
        val dsFactory = DefaultHttpDataSource.Factory()
            .setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(25_000)
            .setDefaultRequestProperties(
                buildMap {
                    if (st.referer.isNotBlank()) put("Referer", st.referer)
                    if (st.origin.isNotBlank()) put("Origin", st.origin)
                }
            )

        // Larger pre-buffer + fast start tuned specifically for VixSrc movie streaming
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(20_000, 90_000, 1_500, 3_000)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build()

        val exo = try {
            ExoPlayer.Builder(this)
                .setMediaSourceFactory(DefaultMediaSourceFactory(dsFactory))
                .setLoadControl(loadControl)
                .build()
        } catch (e: Exception) {
            statusText?.visibility = View.VISIBLE
            statusText?.text = "Player init error: ${e.message}"
            return
        }

        // Prefer English audio + configured quality ceiling
        val tsp = exo.trackSelectionParameters.buildUpon()
            .setPreferredAudioLanguage("en")
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, !store.subsEnabled)
        when (store.qualityPref) {
            "480p" -> tsp.setMaxVideoSize(854, 480)
            "720p" -> tsp.setMaxVideoSize(1280, 720)
            "1080p" -> tsp.setMaxVideoSize(1920, 1080)
            else -> tsp.clearVideoSizeConstraints()
        }
        exo.trackSelectionParameters = tsp.build()

        val subConfigs = st.subtitles.mapNotNull { s ->
            try {
                if (s.url.isBlank()) return@mapNotNull null
                val isEng = s.label.lowercase().startsWith("english")
                MediaItem.SubtitleConfiguration.Builder(Uri.parse(s.url))
                    .setMimeType(if (s.url.contains(".srt", ignoreCase = true)) MimeTypes.APPLICATION_SUBRIP else MimeTypes.TEXT_VTT)
                    .setLanguage(if (isEng) "en" else s.label.take(3).lowercase())
                    .setLabel(s.label)
                    .setSelectionFlags(if (isEng) C.SELECTION_FLAG_DEFAULT else 0)
                    .build()
            } catch (_: Exception) {
                null
            }
        }

        val item = MediaItem.Builder()
            .setUri(st.hlsUrl)
            .setMimeType(MimeTypes.APPLICATION_M3U8)
            .setSubtitleConfigurations(subConfigs)
            .build()

        exo.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_READY && !didSeekResume && startMs > 2000L) {
                    didSeekResume = true
                    exo.seekTo(startMs)
                }
                if (state == Player.STATE_READY) {
                    statusText?.visibility = View.GONE
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                // Retry once without external subtitles if a subtitle track triggered a parse/HTTP error
                if (!retriedNoSubs && st.subtitles.isNotEmpty()) {
                    retriedNoSubs = true
                    statusText?.visibility = View.VISIBLE
                    statusText?.text = "Retrying without external subtitles..."
                    val fallback = MediaItem.Builder().setUri(st.hlsUrl).setMimeType(MimeTypes.APPLICATION_M3U8).build()
                    exo.setMediaSource(HlsMediaSource.Factory(dsFactory).createMediaSource(fallback))
                    exo.prepare()
                    exo.playWhenReady = true
                } else {
                    statusText?.visibility = View.VISIBLE
                    statusText?.text = "Stream error: ${error.localizedMessage ?: error.errorCodeName}"
                }
            }

            override fun onTracksChanged(tracks: Tracks) {
                if (audioPickedOnce || kind != "jw") return
                for (g in tracks.groups) {
                    if (g.type == C.TRACK_TYPE_AUDIO) {
                        for (i in 0 until g.length) {
                            if (!g.isTrackSupported(i)) continue
                            val fmt = g.getTrackFormat(i)
                            if (fmt.language?.startsWith("en", ignoreCase = true) == true) {
                                audioPickedOnce = true
                                exo.trackSelectionParameters = exo.trackSelectionParameters.buildUpon()
                                    .setOverrideForType(TrackSelectionOverride(g.mediaTrackGroup, i))
                                    .build()
                                return
                            }
                        }
                    }
                }
            }
        })
        try {
            val source = DefaultMediaSourceFactory(dsFactory).createMediaSource(item)
            exo.setMediaSource(source)
            exo.playbackParameters = PlaybackParameters(store.speedPref)
            exo.playWhenReady = true
            exo.prepare()
            player = exo
            playerView.player = exo
            handler.removeCallbacks(tickRunnable)
            handler.post(tickRunnable)
        } catch (e: Exception) {
            exo.release()
            statusText?.visibility = View.VISIBLE
            statusText?.text = "Failed to start playback: ${e.message}"
        }
    }

    private fun showQualityDialog() {
        val opts = arrayOf("Auto", "1080p", "720p", "480p")
        val vals = arrayOf("auto", "1080p", "720p", "480p")
        AlertDialog.Builder(this)
            .setTitle("Video Quality")
            .setItems(opts) { _, which ->
                store.qualityPref = vals[which]
                qualityBtn?.text = "${opts[which]} ▾"
                player?.let { exo ->
                    val b = exo.trackSelectionParameters.buildUpon()
                    when (vals[which]) {
                        "480p" -> b.setMaxVideoSize(854, 480)
                        "720p" -> b.setMaxVideoSize(1280, 720)
                        "1080p" -> b.setMaxVideoSize(1920, 1080)
                        else -> b.clearVideoSizeConstraints()
                    }
                    exo.trackSelectionParameters = b.build()
                }
            }.show()
    }

    private fun showAudioDialog() {
        if (kind == "anime") {
            val opts = arrayOf("Japanese (SUB)", "English (DUB)")
            AlertDialog.Builder(this)
                .setTitle("Audio")
                .setItems(opts) { _, which ->
                    val next = if (which == 1) "dub" else "sub"
                    if (next != audioType) {
                        startMs = player?.currentPosition ?: 0L
                        audioType = next
                        audioBtn?.text = if (next == "dub") "DUB ▾" else "SUB ▾"
                        loadAndPlay()
                    }
                }.show()
            return
        }
        val exo = player ?: return
        val audioTracks = mutableListOf<Pair<String, Pair<Tracks.Group, Int>>>()
        for (g in exo.currentTracks.groups) {
            if (g.type == C.TRACK_TYPE_AUDIO) {
                for (i in 0 until g.length) {
                    val fmt = g.getTrackFormat(i)
                    val lbl = fmt.label ?: fmt.language?.uppercase() ?: "Track ${i + 1}"
                    audioTracks.add(lbl to (g to i))
                }
            }
        }
        if (audioTracks.isEmpty()) {
            Toast.makeText(this, "No alternate audio tracks reported yet.", Toast.LENGTH_SHORT).show()
            return
        }
        AlertDialog.Builder(this)
            .setTitle("Audio Track")
            .setItems(audioTracks.map { it.first }.toTypedArray()) { _, which ->
                val (lbl, pair) = audioTracks[which]
                exo.trackSelectionParameters = exo.trackSelectionParameters.buildUpon()
                    .setOverrideForType(TrackSelectionOverride(pair.first.mediaTrackGroup, pair.second))
                    .build()
                audioBtn?.text = "${lbl.take(3).uppercase()} ▾"
            }.show()
    }

    private fun showSubtitleDialog() {
        val items = mutableListOf("Off", "Size: Small (14sp)", "Size: Medium (18sp)", "Size: Large (24sp)")
        val textTracks = mutableListOf<Pair<String, Pair<Tracks.Group, Int>>>()
        player?.currentTracks?.groups?.forEach { g ->
            if (g.type == C.TRACK_TYPE_TEXT) {
                for (i in 0 until g.length) {
                    val fmt = g.getTrackFormat(i)
                    val lbl = fmt.label ?: fmt.language?.uppercase() ?: "Sub ${i + 1}"
                    textTracks.add(lbl to (g to i))
                    items.add("Track: $lbl")
                }
            }
        }
        AlertDialog.Builder(this)
            .setTitle("Subtitles & Caption Size")
            .setItems(items.toTypedArray()) { _, which ->
                when (which) {
                    0 -> {
                        store.subsEnabled = false
                        ccBtn?.text = "CC:Off ▾"
                        player?.let { it.trackSelectionParameters = it.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build() }
                    }
                    1 -> { store.subSizeSp = 14f; applyCaptionSize() }
                    2 -> { store.subSizeSp = 18f; applyCaptionSize() }
                    3 -> { store.subSizeSp = 24f; applyCaptionSize() }
                    else -> {
                        val (lbl, pair) = textTracks[which - 4]
                        store.subsEnabled = true
                        currentSubLabel = lbl
                        ccBtn?.text = "CC:On ▾"
                        player?.let {
                            it.trackSelectionParameters = it.trackSelectionParameters.buildUpon()
                                .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                                .setOverrideForType(TrackSelectionOverride(pair.first.mediaTrackGroup, pair.second))
                                .build()
                        }
                    }
                }
            }.show()
    }

    private fun showSpeedDialog() {
        val vals = floatArrayOf(0.75f, 1.0f, 1.25f, 1.5f, 2.0f)
        val labels = arrayOf("0.75×", "1.0×", "1.25×", "1.5×", "2.0×")
        AlertDialog.Builder(this)
            .setTitle("Playback Speed")
            .setItems(labels) { _, which ->
                store.speedPref = vals[which]
                speedBtn?.text = "${vals[which]}x ▾"
                player?.playbackParameters = PlaybackParameters(vals[which])
            }.show()
    }

    private fun saveCurrentProgress() {
        val p = player ?: return
        val key = if (kind == "jw") "jw:$itemId" else itemId
        store.saveProgress(
            ProgressEntry(
                key = key,
                kind = kind,
                id = itemId,
                type = type,
                title = title,
                poster = poster,
                season = seasonNum,
                episode = epNum,
                episodeTitle = epTitle,
                episodeId = epId,
                audioType = audioType,
                positionMs = p.currentPosition.coerceAtLeast(0L),
                durationMs = p.duration.coerceAtLeast(0L),
                updatedAt = System.currentTimeMillis()
            )
        )
    }

    override fun onPause() {
        super.onPause()
        saveCurrentProgress()
        player?.pause()
    }

    override fun onDestroy() {
        handler.removeCallbacks(tickRunnable)
        saveCurrentProgress()
        player?.release()
        player = null
        scope.cancel()
        super.onDestroy()
    }
}
