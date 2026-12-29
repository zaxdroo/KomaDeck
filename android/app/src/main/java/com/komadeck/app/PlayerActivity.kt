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
    private lateinit var controlsLayer: FrameLayout
    private lateinit var topOverlay: LinearLayout
    private lateinit var bottomOverlay: LinearLayout
    private lateinit var titleText: TextView
    private lateinit var seekBar: SeekBar
    private lateinit var posText: TextView
    private lateinit var durText: TextView
    private lateinit var playPauseBtn: TextView

    private var seasonBtn: TextView? = null
    private var episodeBtn: TextView? = null
    private var prevEpBtn: TextView? = null
    private var nextEpBtn: TextView? = null
    private var statusText: TextView? = null
    private var skipIntroBtn: TextView? = null
    private var qualityBtn: TextView? = null
    private var audioBtn: TextView? = null
    private var ccBtn: TextView? = null
    private var speedBtn: TextView? = null
    private var fullBtn: TextView? = null

    private var player: ExoPlayer? = null
    private val hlsProxy = LocalHlsProxy()
    private var currentStream: StreamInfo = StreamInfo()
    private var seasons: List<SeasonItem> = emptyList()
    private var animeEpisodes: List<EpisodeItem> = emptyList()

    private var isFullscreen = true
    private var controlsVisible = false
    private var userSeeking = false
    private var audioType = "sub"
    private var audioPickedOnce = false
    private var didSeekResume = false
    private var retriedNoSubs = false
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
                posText.text = fmtMs(pos)
                durText.text = if (dur > 0) fmtMs(dur) else "--:--"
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

        // Hydrate cached seasons/episodes immediately so top-right pickers show instantly
        if (kind == "jw" && type == "SHOW") seasons = KomaApi.seasonsCache[itemId] ?: emptyList()
        if (kind == "anime") animeEpisodes = KomaApi.animeEpsCache[itemId] ?: emptyList()

        buildUi()
        updateEpisodePickers()
        runCatching { requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE }
        window.decorView.post { runCatching { applySystemBars(true) } }
        ensureCatalogForPickers()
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
            setPadding(dp(11), dp(6), dp(11), dp(6))
            background = GradientDrawable().apply {
                cornerRadius = dp(8).toFloat()
                setColor(if (primary) Color.WHITE else Color.parseColor("#B814141C"))
                if (!primary) setStroke(dp(1), Color.parseColor("#38FFFFFF"))
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            ).apply { leftMargin = dp(6) }
            setOnClickListener {
                scheduleAutoHide()
                onClick()
            }
        }
    }

    private fun circleBtn(text: String, sizeDp: Int, primary: Boolean, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            this.text = text
            setTextColor(if (primary) Color.parseColor("#050506") else Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, if (primary) 20f else 13.5f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(if (primary) Color.WHITE else Color.parseColor("#990D0D14"))
                if (!primary) setStroke(dp(1), Color.parseColor("#44FFFFFF"))
            }
            layoutParams = LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp)).apply {
                leftMargin = dp(16); rightMargin = dp(16)
            }
            setOnClickListener {
                scheduleAutoHide()
                onClick()
            }
        }
    }

    private fun setControlsVisible(show: Boolean) {
        controlsVisible = show
        controlsLayer.visibility = if (show) View.VISIBLE else View.GONE
        if (show) scheduleAutoHide()
        else handler.removeCallbacks(autoHideRunnable)
    }

    private fun scheduleAutoHide() {
        handler.removeCallbacks(autoHideRunnable)
        handler.postDelayed(autoHideRunnable, 3800L)
    }

    private fun currentTitleString(): String {
        return when {
            kind == "jw" && type == "SHOW" -> "$title · S$seasonNum E$epNum" + if (epTitle.isNotBlank()) " — $epTitle" else ""
            kind == "anime" -> "$title · EP $epNum" + if (epTitle.isNotBlank() && epTitle != "Episode $epNum") " — $epTitle" else ""
            else -> title
        }
    }

    private fun buildUi() {
        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }

        playerView = PlayerView(this).apply {
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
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
            text = "Loading stream..."
            setTextColor(Color.parseColor("#E0E0E8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            gravity = Gravity.CENTER
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER)
        }
        root.addView(statusText)

        // Tap-to-toggle full player overlay (completely hidden while watching!)
        controlsLayer = FrameLayout(this).apply {
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setOnClickListener { setControlsVisible(false) }
        }

        // TOP BAR: Back on top-left + Title, Season & Episode selectors on top-right
        topOverlay = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(20), dp(14), dp(20), dp(22))
            background = GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                intArrayOf(Color.parseColor("#E0000000"), Color.parseColor("#80000000"), Color.TRANSPARENT)
            )
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP)
            setOnClickListener { scheduleAutoHide() }
        }
        val backBtn = pill("← Back") { finish() }.apply {
            (layoutParams as LinearLayout.LayoutParams).apply { leftMargin = 0; rightMargin = dp(10) }
        }
        titleText = TextView(this).apply {
            text = currentTitleString()
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = dp(8) }
        }
        topOverlay.addView(backBtn)
        topOverlay.addView(titleText)

        // Top-right Season / Episode selectors + Prev/Next
        prevEpBtn = pill("‹") { switchEpisodeRelative(-1) }.apply { visibility = View.GONE }
        seasonBtn = pill("S$seasonNum ▾") { showSeasonPicker() }.apply { visibility = View.GONE }
        episodeBtn = pill(if (kind == "anime") "EP $epNum ▾" else "E$epNum ▾") { showEpisodePicker() }.apply { visibility = View.GONE }
        nextEpBtn = pill("›") { switchEpisodeRelative(+1) }.apply { visibility = View.GONE }
        topOverlay.addView(prevEpBtn)
        topOverlay.addView(seasonBtn)
        topOverlay.addView(episodeBtn)
        topOverlay.addView(nextEpBtn)
        controlsLayer.addView(topOverlay)

        // CENTER: Clean iconic −10s · Play/Pause · +10s
        val centerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER)
        }
        centerRow.addView(circleBtn("↺ 10", 52, false) {
            player?.let { it.seekTo((it.currentPosition - 10_000L).coerceAtLeast(0L)) }
        })
        playPauseBtn = circleBtn("❚❚", 64, true) {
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
        centerRow.addView(playPauseBtn)
        centerRow.addView(circleBtn("10 ↻", 52, false) {
            player?.let { it.seekTo(it.currentPosition + 10_000L) }
        })
        controlsLayer.addView(centerRow)

        // BOTTOM BAR: Clean Scrubber + compact settings row
        bottomOverlay = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(22), dp(20), dp(14))
            background = GradientDrawable(
                GradientDrawable.Orientation.BOTTOM_TOP,
                intArrayOf(Color.parseColor("#E6000000"), Color.parseColor("#99000000"), Color.TRANSPARENT)
            )
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM)
            setOnClickListener { scheduleAutoHide() }
        }

        // Row 1: Pos · SeekBar · Dur
        val scrubRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(0, 0, 0, dp(8))
        }
        posText = TextView(this).apply {
            text = "0:00"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.MONOSPACE
        }
        durText = TextView(this).apply {
            text = "--:--"
            setTextColor(Color.parseColor("#B8B8C6"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.MONOSPACE
        }
        seekBar = SeekBar(this).apply {
            progressTintList = ColorStateList.valueOf(Color.WHITE)
            thumbTintList = ColorStateList.valueOf(Color.WHITE)
            progressBackgroundTintList = ColorStateList.valueOf(Color.parseColor("#55FFFFFF"))
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                leftMargin = dp(8); rightMargin = dp(8)
            }
            setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                override fun onProgressChanged(sb: SeekBar?, progress: Int, fromUser: Boolean) {
                    if (fromUser) posText.text = fmtMs(progress * 1000L)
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
        scrubRow.addView(posText)
        scrubRow.addView(seekBar)
        scrubRow.addView(durText)
        bottomOverlay.addView(scrubRow)

        // Row 2: Skip Intro (left when active) + uncluttered settings pills (right)
        val settingsRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        skipIntroBtn = pill("Skip Intro", primary = true) {
            if (currentStream.introEnd > 0) player?.seekTo((currentStream.introEnd * 1000).toLong())
        }.apply {
            visibility = View.GONE
            (layoutParams as LinearLayout.LayoutParams).leftMargin = 0
        }
        settingsRow.addView(skipIntroBtn)
        settingsRow.addView(View(this).apply { layoutParams = LinearLayout.LayoutParams(0, 1, 1f) })

        val toolsScroll = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false }
        val tools = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        qualityBtn = pill(if (store.qualityPref == "auto") "Auto ▾" else "${store.qualityPref} ▾") { showQualityDialog() }
        audioBtn = pill(if (kind == "anime") (if (audioType == "dub") "DUB ▾" else "SUB ▾") else "ENG ▾") { showAudioDialog() }
        ccBtn = pill(if (store.subsEnabled) "CC ▾" else "CC Off ▾") { showSubtitleDialog() }
        speedBtn = pill("${store.speedPref}x ▾") { showSpeedDialog() }
        fullBtn = pill("⛶") { toggleFullscreen() }
        tools.addView(qualityBtn)
        tools.addView(audioBtn)
        tools.addView(ccBtn)
        tools.addView(speedBtn)
        tools.addView(fullBtn)
        toolsScroll.addView(tools)
        settingsRow.addView(toolsScroll)
        bottomOverlay.addView(settingsRow)

        controlsLayer.addView(bottomOverlay)
        ViewCompat.setOnApplyWindowInsetsListener(controlsLayer) { _, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.systemBars())
            topOverlay.setPadding(dp(20) + bars.left, dp(14) + bars.top, dp(20) + bars.right, dp(22))
            bottomOverlay.setPadding(dp(20) + bars.left, dp(22), dp(20) + bars.right, dp(14) + bars.bottom)
            insets
        }

        root.addView(controlsLayer)
        setContentView(root)
    }

    private fun ensureCatalogForPickers() {
        if (kind == "jw" && type == "SHOW" && seasons.isEmpty() && itemId.isNotBlank()) {
            scope.launch {
                val (_, seas) = KomaApi.fetchJwDetailsAndSeasons(itemId)
                if (seas.isNotEmpty()) {
                    seasons = seas
                    updateEpisodePickers()
                }
            }
        } else if (kind == "anime" && animeEpisodes.isEmpty() && itemId.isNotBlank()) {
            scope.launch {
                val eps = KomaApi.fetchAnimeEpisodes(itemId)
                if (eps.isNotEmpty()) {
                    animeEpisodes = eps
                    updateEpisodePickers()
                }
            }
        }
    }

    private fun updateEpisodePickers() {
        titleText.text = currentTitleString()
        if (kind == "jw" && type == "SHOW" && seasons.isNotEmpty()) {
            seasonBtn?.text = "S$seasonNum ▾"
            seasonBtn?.visibility = if (seasons.size > 1) View.VISIBLE else View.GONE
            episodeBtn?.text = "E$epNum ▾"
            episodeBtn?.visibility = View.VISIBLE
            prevEpBtn?.visibility = View.VISIBLE
            nextEpBtn?.visibility = View.VISIBLE
        } else if (kind == "anime" && animeEpisodes.isNotEmpty()) {
            seasonBtn?.visibility = View.GONE
            episodeBtn?.text = "EP $epNum ▾"
            episodeBtn?.visibility = View.VISIBLE
            prevEpBtn?.visibility = View.VISIBLE
            nextEpBtn?.visibility = View.VISIBLE
        } else {
            seasonBtn?.visibility = View.GONE
            episodeBtn?.visibility = View.GONE
            prevEpBtn?.visibility = View.GONE
            nextEpBtn?.visibility = View.GONE
        }
    }

    private fun showSeasonPicker() {
        if (seasons.isEmpty()) return
        val labels = seasons.map { s ->
            val mark = if (s.number == seasonNum) "▶ " else ""
            "${mark}Season ${s.number}  (${s.episodes.size} eps)"
        }.toTypedArray()
        AlertDialog.Builder(this)
            .setTitle("Select Season")
            .setItems(labels) { _, which ->
                val s = seasons[which]
                if (s.number != seasonNum && s.episodes.isNotEmpty()) {
                    val first = s.episodes.first()
                    switchToEpisode(s.number, first.number, first.title, first.id)
                }
            }.show()
    }

    private fun showEpisodePicker() {
        val list = if (kind == "jw" && type == "SHOW") {
            seasons.find { it.number == seasonNum }?.episodes ?: seasons.firstOrNull()?.episodes ?: emptyList()
        } else animeEpisodes
        if (list.isEmpty()) return
        val labels = list.map { e ->
            val mark = if (e.number == epNum) "▶ " else ""
            "${mark}E${e.number} · ${e.title}"
        }.toTypedArray()
        AlertDialog.Builder(this)
            .setTitle(if (kind == "jw") "Season $seasonNum Episodes" else "Select Episode")
            .setItems(labels) { _, which ->
                val e = list[which]
                if (e.number != epNum || e.id != epId) {
                    switchToEpisode(if (kind == "jw") seasonNum else 1, e.number, e.title, e.id)
                }
            }.show()
    }

    private fun switchEpisodeRelative(delta: Int) {
        if (kind == "jw" && type == "SHOW") {
            val sIdx = seasons.indexOfFirst { it.number == seasonNum }.takeIf { it >= 0 } ?: return
            val eps = seasons[sIdx].episodes
            val eIdx = eps.indexOfFirst { it.number == epNum }.takeIf { it >= 0 } ?: 0
            val nextIdx = eIdx + delta
            if (nextIdx in eps.indices) {
                val e = eps[nextIdx]
                switchToEpisode(seasonNum, e.number, e.title, e.id)
            } else if (delta > 0 && sIdx + 1 < seasons.size && seasons[sIdx + 1].episodes.isNotEmpty()) {
                val ns = seasons[sIdx + 1]; val e = ns.episodes.first()
                switchToEpisode(ns.number, e.number, e.title, e.id)
            } else if (delta < 0 && sIdx - 1 >= 0 && seasons[sIdx - 1].episodes.isNotEmpty()) {
                val ps = seasons[sIdx - 1]; val e = ps.episodes.last()
                switchToEpisode(ps.number, e.number, e.title, e.id)
            }
        } else if (kind == "anime" && animeEpisodes.isNotEmpty()) {
            val idx = animeEpisodes.indexOfFirst { it.number == epNum }.takeIf { it >= 0 } ?: 0
            val nextIdx = idx + delta
            if (nextIdx in animeEpisodes.indices) {
                val e = animeEpisodes[nextIdx]
                switchToEpisode(1, e.number, e.title, e.id)
            }
        }
    }

    private fun switchToEpisode(newSeason: Int, newEp: Int, newTitle: String, newEpId: String) {
        saveCurrentProgress()
        seasonNum = newSeason
        epNum = newEp
        epTitle = newTitle
        epId = newEpId
        startMs = 0L
        updateEpisodePickers()
        loadAndPlay()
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
    }

    private fun loadAndPlay() {
        statusText?.visibility = View.VISIBLE
        statusText?.text = "Loading stream..."
        scope.launch {
            var st = if (kind == "jw") KomaApi.resolveCinemaStream(type, tmdbId, seasonNum, epNum)
            else KomaApi.resolveAnimeStream(epId, audioType)

            if (!st.ok && kind == "jw" && title.isNotBlank()) {
                statusText?.text = "Checking backup anime server..."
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
        hlsProxy.stop()
        audioPickedOnce = false
        didSeekResume = false
        retriedNoSubs = false

        // Use our 4-thread parallel prefetching loopback proxy for fast VixSrc movie/TV streaming!
        val playUrl = if (st.masterM3u8.isNotBlank()) {
            hlsProxy.start(st.masterM3u8, st.hlsUrl, st.referer, st.origin) ?: st.hlsUrl
        } else st.hlsUrl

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

        // Fast 600ms startup + deep 60s ahead buffer for smooth movie playback
        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(15_000, 60_000, 600, 1_500)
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
            .setUri(playUrl)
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
                    scheduleAutoHide()
                }
            }

            override fun onPlayerError(error: PlaybackException) {
                if (!retriedNoSubs) {
                    retriedNoSubs = true
                    statusText?.visibility = View.VISIBLE
                    statusText?.text = "Retrying stream..."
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
            setControlsVisible(false)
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
                        ccBtn?.text = "CC Off ▾"
                        player?.let { it.trackSelectionParameters = it.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build() }
                    }
                    1 -> { store.subSizeSp = 14f; applyCaptionSize() }
                    2 -> { store.subSizeSp = 18f; applyCaptionSize() }
                    3 -> { store.subSizeSp = 24f; applyCaptionSize() }
                    else -> {
                        val (_, pair) = textTracks[which - 4]
                        store.subsEnabled = true
                        ccBtn?.text = "CC ▾"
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
        hlsProxy.stop()
        scope.cancel()
        super.onDestroy()
    }
}
