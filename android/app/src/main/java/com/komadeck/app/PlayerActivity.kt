package com.komadeck.app

import android.app.AlertDialog
import android.content.pm.ActivityInfo
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.SeekBar
import android.widget.TextView
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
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
    private lateinit var controlsOverlay: LinearLayout
    private lateinit var seekBar: SeekBar
    private lateinit var timeText: TextView
    private lateinit var playPauseBtn: TextView
    private var player: ExoPlayer? = null
    private var currentStream: StreamInfo = StreamInfo()
    private var isFullscreen = true
    private var controlsVisible = false
    private var userSeeking = false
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

    private val autoHideRunnable = Runnable {
        if (player?.isPlaying == true && !userSeeking) setControlsVisible(false)
    }

    private val tickRunnable = object : Runnable {
        override fun run() {
            val p = player
            if (p != null) {
                val pos = p.currentPosition.coerceAtLeast(0L)
                val dur = p.duration.takeIf { it > 0 } ?: 0L
                val sec = pos / 1000.0
                if (!userSeeking && dur > 0) {
                    seekBar.max = (dur / 1000L).toInt().coerceAtLeast(1)
                    seekBar.progress = (pos / 1000L).toInt().coerceIn(0, seekBar.max)
                }
                timeText.text = if (dur > 0) "${fmtMs(pos)} / ${fmtMs(dur)}" else fmtMs(pos)
                playPauseBtn.text = if (p.isPlaying) "❚❚" else "▶"
                if (currentStream.introEnd > currentStream.introStart &&
                    sec >= currentStream.introStart && sec <= currentStream.introEnd
                ) {
                    skipIntroBtn?.visibility = View.VISIBLE
                } else {
                    skipIntroBtn?.visibility = View.GONE
                }
                if (p.isPlaying && pos > 2000L) saveCurrentProgress()
            }
            handler.postDelayed(this, 500L)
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

        buildUi()
        runCatching { requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE }
        window.decorView.post { runCatching { applySystemBars(true) } }
        loadAndPlay()
    }

    private fun fmtMs(ms: Long): String {
        val s = (ms / 1000L).coerceAtLeast(0L)
        val h = s / 3600L; val m = (s % 3600L) / 60L; val r = s % 60L
        return if (h > 0) "$h:${"%02d".format(m)}:${"%02d".format(r)}" else "$m:${"%02d".format(r)}"
    }

    private fun dp(v: Int): Int = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics
    ).toInt()

    private fun pill(text: String, primary: Boolean = false, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            this.text = text
            setTextColor(if (primary) Color.parseColor("#050506") else Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(dp(12), dp(7), dp(12), dp(7))
            background = GradientDrawable().apply {
                cornerRadius = dp(7).toFloat()
                setColor(if (primary) Color.WHITE else Color.parseColor("#D9181822"))
                if (!primary) setStroke(dp(1), Color.parseColor("#44FFFFFF"))
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { rightMargin = dp(8) }
            setOnClickListener {
                scheduleAutoHide()
                onClick()
            }
        }
    }

    private fun setControlsVisible(show: Boolean) {
        controlsVisible = show
        controlsOverlay.visibility = if (show) View.VISIBLE else View.GONE
        if (show) scheduleAutoHide()
        else handler.removeCallbacks(autoHideRunnable)
    }

    private fun scheduleAutoHide() {
        handler.removeCallbacks(autoHideRunnable)
        handler.postDelayed(autoHideRunnable, 3600L)
    }

    private fun buildUi() {
        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }

        playerView = PlayerView(this).apply {
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            // Use ONLY our sleek unified bottom overlay — no permanent top bar!
            useController = false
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
            setOnClickListener { setControlsVisible(!controlsVisible) }
        }
        root.addView(playerView)

        statusText = TextView(this).apply {
            text = "Resolving stream..."
            setTextColor(Color.parseColor("#E0E0E8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            gravity = Gravity.CENTER
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER)
        }
        root.addView(statusText)

        // Single tap-to-toggle BOTTOM control overlay (hidden automatically during playback!)
        controlsOverlay = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            visibility = View.GONE
            setPadding(dp(20), dp(26), dp(20), dp(14))
            background = GradientDrawable(
                GradientDrawable.Orientation.BOTTOM_TOP,
                intArrayOf(Color.parseColor("#EE000000"), Color.parseColor("#B8000000"), Color.TRANSPARENT)
            )
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM)
            setOnClickListener { scheduleAutoHide() }
        }
        ViewCompat.setOnApplyWindowInsetsListener(controlsOverlay) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.systemBars())
            v.setPadding(dp(20) + bars.left, dp(24), dp(20) + bars.right, dp(12) + bars.bottom)
            insets
        }

        // Row 1: Title + Episode · Skip Intro · Time
        val row1 = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(2), 0, dp(2), dp(4))
        }
        val hdr = TextView(this).apply {
            text = if (kind == "jw" && type == "SHOW") "$title · S$seasonNum E$epNum"
            else if (kind == "anime") "$title · EP $epNum" else title
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = dp(8) }
        }
        skipIntroBtn = pill("Skip Intro", primary = true) {
            if (currentStream.introEnd > 0) player?.seekTo((currentStream.introEnd * 1000).toLong())
        }.apply { visibility = View.GONE }
        timeText = TextView(this).apply {
            text = "0:00"
            setTextColor(Color.parseColor("#DCDCE6"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.MONOSPACE
        }
        row1.addView(hdr)
        row1.addView(skipIntroBtn)
        row1.addView(timeText)
        controlsOverlay.addView(row1)

        // Row 2: Full-width SeekBar
        seekBar = SeekBar(this).apply {
            progressTintList = ColorStateList.valueOf(Color.WHITE)
            thumbTintList = ColorStateList.valueOf(Color.WHITE)
            progressBackgroundTintList = ColorStateList.valueOf(Color.parseColor("#55FFFFFF"))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                bottomMargin = dp(6)
            }
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                    if (fromUser) {
                        val dur = player?.duration?.takeIf { it > 0 } ?: 0L
                        timeText.text = "${fmtMs(progress * 1000L)} / ${fmtMs(dur)}"
                    }
                }
                override fun onStartTrackingTouch(sb: SeekBar?) {
                    userSeeking = true
                    handler.removeCallbacks(autoHideRunnable)
                }
                override fun onStopTrackingTouch(sb: SeekBar?) {
                    userSeeking = false
                    player?.seekTo((sb?.progress ?: 0) * 1000L)
                    scheduleAutoHide()
                }
            })
        }
        controlsOverlay.addView(seekBar)

        // Row 3: Back, −10s, Play/Pause, +10s, Quality, Audio, CC, Speed, Full
        val row3Scroll = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
        val row3 = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        row3.addView(pill("← Back") { finish() })
        row3.addView(pill("−10s") {
            player?.let { it.seekTo((it.currentPosition - 10_000L).coerceAtLeast(0L)) }
        })
        playPauseBtn = pill("❚❚", primary = true) {
            player?.let {
                if (it.isPlaying) {
                    it.pause()
                    playPauseBtn.text = "▶"
                    handler.removeCallbacks(autoHideRunnable)
                } else {
                    it.play()
                    playPauseBtn.text = "❚❚"
                    scheduleAutoHide()
                }
            }
        }
        row3.addView(playPauseBtn)
        row3.addView(pill("+10s") {
            player?.let { it.seekTo(it.currentPosition + 10_000L) }
        })
        qualityBtn = pill(if (store.qualityPref == "auto") "Auto ▾" else "${store.qualityPref} ▾") { showQualityDialog() }
        audioBtn = pill(if (kind == "anime") (if (audioType == "dub") "DUB ▾" else "SUB ▾") else "Audio ▾") { showAudioDialog() }
        ccBtn = pill(if (store.subsEnabled) "CC:On ▾" else "CC:Off ▾") { showSubtitleDialog() }
        speedBtn = pill("${store.speedPref}x ▾") { showSpeedDialog() }
        fullBtn = pill(if (isFullscreen) "Exit Full" else "Full") { toggleFullscreen() }
        row3.addView(qualityBtn)
        row3.addView(audioBtn)
        row3.addView(ccBtn)
        row3.addView(speedBtn)
        row3.addView(fullBtn)
        row3Scroll.addView(row3)
        controlsOverlay.addView(row3Scroll)

        root.addView(controlsOverlay)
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
        runCatching {
            requestedOrientation = if (isFullscreen) ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
            applySystemBars(isFullscreen)
        }
        fullBtn?.text = if (isFullscreen) "Exit Full" else "Full"
    }

    private fun loadAndPlay() {
        statusText?.visibility = View.VISIBLE
        statusText?.text = "Resolving stream & subtitles..."
        scope.launch {
            var st = if (kind == "jw") KomaApi.resolveCinemaStream(type, tmdbId, seasonNum, epNum)
            else KomaApi.resolveAnimeStream(epId, audioType)

            // Automatic fallback: if VixSrc returns 404/error (e.g. One Piece / anime on JustWatch), try zanix.tr!
            if (!st.ok && kind == "jw" && title.isNotBlank()) {
                statusText?.text = "Trying anime backup server..."
                val fb = KomaApi.resolveAnimeStreamByTitle(title, epNum, "sub")
                if (fb.ok) {
                    st = fb
                    audioType = "sub"
                    audioBtn?.text = "SUB ▾"
                }
            }

            if (!st.ok) {
                statusText?.text = st.error.ifBlank { "Stream unavailable." }
                setControlsVisible(true)
                handler.removeCallbacks(autoHideRunnable)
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
            setControlsVisible(true)
            return
        }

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
                    // Auto-hide controls smoothly once video starts playing!
                    scheduleAutoHide()
                }
            }

            override fun onPlayerError(error: PlaybackException) {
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
                    setControlsVisible(true)
                    handler.removeCallbacks(autoHideRunnable)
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
            setControlsVisible(false) // Start clean — tap anywhere to show bottom controls!
            handler.removeCallbacks(tickRunnable)
            handler.post(tickRunnable)
        } catch (e: Exception) {
            exo.release()
            statusText?.visibility = View.VISIBLE
            statusText?.text = "Failed to start playback: ${e.message}"
            setControlsVisible(true)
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
        if (kind == "anime" || currentStream.referer.contains("novuscloud")) {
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
        handler.removeCallbacks(autoHideRunnable)
        saveCurrentProgress()
        player?.release()
        player = null
        scope.cancel()
        super.onDestroy()
    }
}
