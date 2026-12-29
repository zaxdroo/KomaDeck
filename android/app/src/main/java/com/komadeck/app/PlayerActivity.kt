package com.komadeck.app

import android.app.Dialog
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.Icon
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.TextUtils
import android.util.Rational
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.Window
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ScrollView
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
import androidx.media3.common.VideoSize
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.hls.HlsMediaSource
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.upstream.DefaultBandwidthMeter
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.PlayerView
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

class PlayerActivity : AppCompatActivity() {
    companion object {
        private const val ACTION_PIP_CONTROL = "com.komadeck.app.PIP_CONTROL"
        private const val EXTRA_PIP_CMD = "cmd"
        private const val CMD_TOGGLE = 1
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private lateinit var store: KomaStore
    private lateinit var playerView: PlayerView
    private lateinit var controlsLayer: FrameLayout
    private lateinit var topOverlay: LinearLayout
    private lateinit var bottomOverlay: LinearLayout
    private lateinit var titleText: TextView
    private lateinit var subtitleText: TextView
    private lateinit var seekBar: SeekBar
    private lateinit var posText: TextView
    private lateinit var durText: TextView
    private lateinit var playPauseIcon: ImageView

    private var seasonBtn: TextView? = null
    private var episodeBtn: TextView? = null
    private var prevEpBtn: View? = null
    private var nextEpBtn: View? = null
    private var epGroup: LinearLayout? = null
    private var statusText: TextView? = null
    private var skipIntroBtn: TextView? = null
    private var qualityBtn: TextView? = null
    private var audioBtn: TextView? = null
    private var ccBtn: TextView? = null
    private var speedBtn: TextView? = null
    private var pipBtn: View? = null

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
    private var prewarmedNextEp = false
    private var loadJob: Job? = null
    private var videoAspect = Rational(16, 9)
    private var activePickerDialog: Dialog? = null
    private val handler = Handler(Looper.getMainLooper())

    private var kind = "jw"
    private var itemId = ""
    private var type = "MOVIE"
    private var title = ""
    private var poster = ""
    private var tmdbId = ""
    private var imdbId = ""
    private var seasonNum = 1
    private var epNum = 1
    private var epTitle = ""
    private var epId = ""
    private var startMs = 0L

    private val pipReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action != ACTION_PIP_CONTROL) return
            if (intent.getIntExtra(EXTRA_PIP_CMD, 0) == CMD_TOGGLE) {
                player?.let { if (it.isPlaying) it.pause() else it.play() }
                updatePipParams()
            }
        }
    }

    private val autoHideRunnable = Runnable {
        if (player?.isPlaying == true && !userSeeking && activePickerDialog?.isShowing != true) {
            setControlsVisible(false)
        }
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
                playPauseIcon.setImageResource(if (p.isPlaying) R.drawable.ic_vp_pause else R.drawable.ic_vp_play)
                if (currentStream.introEnd > currentStream.introStart &&
                    sec >= currentStream.introStart && sec <= currentStream.introEnd
                ) {
                    skipIntroBtn?.visibility = View.VISIBLE
                } else {
                    skipIntroBtn?.visibility = View.GONE
                }
                if (p.isPlaying && pos > 2000L) saveCurrentProgress()
                // Pre-warm next episode in the background once 60s into playback so Next Episode is instant!
                if (!prewarmedNextEp && kind == "jw" && type == "SHOW" && pos > 60_000L && seasons.isNotEmpty()) {
                    prewarmedNextEp = true
                    val eps = seasons.find { it.number == seasonNum }?.episodes
                    val nextEp = eps?.firstOrNull { it.number == epNum + 1 }
                    if (nextEp != null && tmdbId.isNotBlank()) {
                        scope.launch { KomaApi.resolveCinemaStream(type, tmdbId, seasonNum, nextEp.number, imdbId) }
                    }
                }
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
        imdbId = intent.getStringExtra("imdbId") ?: ""
        seasonNum = intent.getIntExtra("season", 1)
        epNum = intent.getIntExtra("episode", 1)
        epTitle = intent.getStringExtra("epTitle") ?: ""
        epId = intent.getStringExtra("epId") ?: ""
        audioType = intent.getStringExtra("audioType") ?: (if (kind == "jw") "eng" else "sub")
        startMs = intent.getLongExtra("startMs", 0L)

        if (kind == "jw" && type == "SHOW") seasons = KomaApi.seasonsCache[itemId] ?: emptyList()
        if (kind == "anime") animeEpisodes = KomaApi.animeEpsCache[itemId] ?: emptyList()

        registerPipReceiver()
        buildUi()
        updateEpisodePickers()
        runCatching { requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE }
        window.decorView.post {
            runCatching {
                applySystemBars(true)
                updatePipParams()
            }
        }
        ensureCatalogForPickers()
        loadAndPlay()
    }

    private fun registerPipReceiver() {
        val filter = IntentFilter(ACTION_PIP_CONTROL)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(pipReceiver, filter, RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(pipReceiver, filter)
        }
    }

    private fun supportsPip(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
            packageManager.hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE)

    private fun buildPipParams(): PictureInPictureParams? {
        if (!supportsPip()) return null
        val b = PictureInPictureParams.Builder().setAspectRatio(videoAspect)
        val playing = player?.isPlaying == true
        val iconRes = if (playing) R.drawable.ic_vp_pause else R.drawable.ic_vp_play
        val label = if (playing) "Pause" else "Play"
        val pi = PendingIntent.getBroadcast(
            this,
            CMD_TOGGLE,
            Intent(ACTION_PIP_CONTROL).setPackage(packageName).putExtra(EXTRA_PIP_CMD, CMD_TOGGLE),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        b.setActions(listOf(RemoteAction(Icon.createWithResource(this, iconRes), label, label, pi)))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            b.setAutoEnterEnabled(playing)
            b.setSeamlessResizeEnabled(true)
        }
        return b.build()
    }

    private fun updatePipParams() {
        if (!supportsPip()) return
        runCatching { buildPipParams()?.let { setPictureInPictureParams(it) } }
    }

    private fun enterPip() {
        if (!supportsPip()) return
        activePickerDialog?.dismiss()
        controlsLayer.visibility = View.GONE
        statusText?.visibility = View.GONE
        runCatching { buildPipParams()?.let { enterPictureInPictureMode(it) } }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (player?.isPlaying == true && Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
            enterPip()
        } else if (player?.isPlaying == true && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            updatePipParams()
        }
    }

    override fun onPictureInPictureModeChanged(isInPictureInPictureMode: Boolean, newConfig: Configuration) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        if (isInPictureInPictureMode) {
            activePickerDialog?.dismiss()
            controlsLayer.visibility = View.GONE
            statusText?.visibility = View.GONE
            handler.removeCallbacks(autoHideRunnable)
        } else {
            runCatching { applySystemBars(isFullscreen) }
            updatePipParams()
        }
    }

    private fun fmtMs(ms: Long): String {
        val s = (ms / 1000L).coerceAtLeast(0L)
        val h = s / 3600L; val m = (s % 3600L) / 60L; val r = s % 60L
        return if (h > 0) "$h:${"%02d".format(m)}:${"%02d".format(r)}" else "$m:${"%02d".format(r)}"
    }

    private fun dp(v: Int): Int = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics
    ).toInt()

    private fun pill(text: String, primary: Boolean = false, border: Boolean = true, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            this.text = text
            setTextColor(if (primary) Color.parseColor("#08080C") else Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(dp(11), dp(6), dp(11), dp(6))
            background = GradientDrawable().apply {
                cornerRadius = dp(999).toFloat()
                setColor(if (primary) Color.WHITE else Color.parseColor("#8812121A"))
                if (!primary && border) setStroke(dp(1), Color.parseColor("#2AFFFFFF"))
            }
            layoutParams = LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                dp(32)
            ).apply { leftMargin = dp(6) }
            setOnClickListener {
                scheduleAutoHide()
                onClick()
            }
        }
    }

    private fun iconBtn(iconRes: Int, sizeDp: Int = 34, iconDp: Int = 18, bgHex: String? = "#8812121A", ringHex: String? = "#2AFFFFFF", onClick: () -> Unit): FrameLayout {
        return FrameLayout(this).apply {
            background = if (bgHex != null) {
                GradientDrawable().apply {
                    shape = GradientDrawable.OVAL
                    setColor(Color.parseColor(bgHex))
                    if (ringHex != null) setStroke(dp(1), Color.parseColor(ringHex))
                }
            } else null
            val iv = ImageView(this@PlayerActivity).apply {
                setImageResource(iconRes)
                scaleType = ImageView.ScaleType.FIT_CENTER
                layoutParams = FrameLayout.LayoutParams(dp(iconDp), dp(iconDp), Gravity.CENTER)
            }
            addView(iv)
            layoutParams = LinearLayout.LayoutParams(dp(sizeDp), dp(sizeDp))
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

    private fun epSubtitleString(): String {
        return when {
            kind == "jw" && type == "SHOW" -> "S$seasonNum · E$epNum" + if (epTitle.isNotBlank()) "  —  $epTitle" else ""
            kind == "anime" -> "Episode $epNum" + if (epTitle.isNotBlank() && epTitle != "Episode $epNum") "  —  $epTitle" else ""
            else -> ""
        }
    }

    private fun buildUi() {
        val root = FrameLayout(this).apply { setBackgroundColor(Color.BLACK) }

        playerView = PlayerView(this).apply {
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            useController = false
            setShowBuffering(PlayerView.SHOW_BUFFERING_WHEN_PLAYING)
            runCatching {
                subtitleView?.apply {
                    setApplyEmbeddedStyles(false)
                    setApplyEmbeddedFontSizes(false)
                    setBottomPaddingFraction(0.14f)
                    setStyle(
                        CaptionStyleCompat(
                            Color.WHITE,
                            Color.TRANSPARENT,
                            Color.TRANSPARENT,
                            CaptionStyleCompat.EDGE_TYPE_OUTLINE,
                            Color.parseColor("#E6000000"),
                            Typeface.DEFAULT_BOLD
                        )
                    )
                }
                applyCaptionSize()
            }
            setOnClickListener { setControlsVisible(!controlsVisible) }
        }
        root.addView(playerView)

        statusText = TextView(this).apply {
            text = "Loading stream..."
            setTextColor(Color.parseColor("#E0E0E8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            gravity = Gravity.CENTER
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER)
        }
        root.addView(statusText)

        // Tap-to-toggle overlay (100% hidden while watching!)
        controlsLayer = FrameLayout(this).apply {
            visibility = View.GONE
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setOnClickListener { setControlsVisible(false) }
        }

        // TOP BAR: Clean back chevron + Title/Subtitle (left) + glass Season/Episode pill cluster (right)
        topOverlay = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(18), dp(14), dp(18), dp(26))
            background = GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                intArrayOf(Color.parseColor("#D8000000"), Color.parseColor("#70000000"), Color.TRANSPARENT)
            )
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP)
            setOnClickListener { scheduleAutoHide() }
        }
        val backIcon = iconBtn(R.drawable.ic_vp_back, 36, 20, "#660E0E14", "#22FFFFFF") { finish() }.apply {
            (layoutParams as LinearLayout.LayoutParams).rightMargin = dp(12)
        }
        val titleCol = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = dp(12) }
        }
        titleText = TextView(this).apply {
            text = title
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.DEFAULT_BOLD
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
        }
        subtitleText = TextView(this).apply {
            text = epSubtitleString()
            setTextColor(Color.parseColor("#B8B8C8"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            visibility = if (epSubtitleString().isNotBlank()) View.VISIBLE else View.GONE
        }
        titleCol.addView(titleText)
        titleCol.addView(subtitleText)
        topOverlay.addView(backIcon)
        topOverlay.addView(titleCol)

        // Sleek grouped Season / Episode glass bar on top-right
        epGroup = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(4), dp(3), dp(4), dp(3))
            background = GradientDrawable().apply {
                cornerRadius = dp(999).toFloat()
                setColor(Color.parseColor("#990F0F17"))
                setStroke(dp(1), Color.parseColor("#2AFFFFFF"))
            }
            visibility = View.GONE
        }
        prevEpBtn = iconBtn(R.drawable.ic_vp_prev, 30, 17, null, null) { switchEpisodeRelative(-1) }
        seasonBtn = pill("S$seasonNum ▾", border = false) { showSeasonPicker() }.apply {
            (layoutParams as LinearLayout.LayoutParams).apply { leftMargin = 0; height = dp(28) }
            background = null
            setPadding(dp(8), dp(2), dp(8), dp(2))
        }
        episodeBtn = pill(if (kind == "anime") "EP $epNum ▾" else "E$epNum ▾", border = false) { showEpisodePicker() }.apply {
            (layoutParams as LinearLayout.LayoutParams).apply { leftMargin = 0; height = dp(28) }
            background = null
            setPadding(dp(8), dp(2), dp(8), dp(2))
        }
        nextEpBtn = iconBtn(R.drawable.ic_vp_next, 30, 17, null, null) { switchEpisodeRelative(+1) }
        epGroup?.addView(prevEpBtn)
        epGroup?.addView(seasonBtn)
        epGroup?.addView(View(this).apply {
            setBackgroundColor(Color.parseColor("#28FFFFFF"))
            layoutParams = LinearLayout.LayoutParams(dp(1), dp(14))
        })
        epGroup?.addView(episodeBtn)
        epGroup?.addView(nextEpBtn)
        topOverlay.addView(epGroup)
        controlsLayer.addView(topOverlay)

        // CENTER: Refined translucent glass vector buttons (won't glare over video!)
        val centerRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.CENTER)
        }
        centerRow.addView(iconBtn(R.drawable.ic_vp_replay10, 48, 25, "#7708080E", "#33FFFFFF") {
            player?.let { it.seekTo((it.currentPosition - 10_000L).coerceAtLeast(0L)) }
        })
        val ppWrap = FrameLayout(this).apply {
            background = GradientDrawable().apply {
                shape = GradientDrawable.OVAL
                setColor(Color.parseColor("#B80A0A12"))
                setStroke(dp(1), Color.parseColor("#55FFFFFF"))
            }
            layoutParams = LinearLayout.LayoutParams(dp(64), dp(64)).apply { leftMargin = dp(26); rightMargin = dp(26) }
            playPauseIcon = ImageView(this@PlayerActivity).apply {
                setImageResource(R.drawable.ic_vp_pause)
                scaleType = ImageView.ScaleType.FIT_CENTER
                layoutParams = FrameLayout.LayoutParams(dp(28), dp(28), Gravity.CENTER)
            }
            addView(playPauseIcon)
            setOnClickListener {
                player?.let {
                    if (it.isPlaying) {
                        it.pause()
                        playPauseIcon.setImageResource(R.drawable.ic_vp_play)
                        handler.removeCallbacks(autoHideRunnable)
                    } else {
                        it.play()
                        playPauseIcon.setImageResource(R.drawable.ic_vp_pause)
                        scheduleAutoHide()
                    }
                    updatePipParams()
                }
            }
        }
        centerRow.addView(ppWrap)
        centerRow.addView(iconBtn(R.drawable.ic_vp_fwd10, 48, 25, "#7708080E", "#33FFFFFF") {
            player?.let { it.seekTo(it.currentPosition + 10_000L) }
        })
        controlsLayer.addView(centerRow)

        // BOTTOM: Sleek scrubber + compact control pills + PiP + Fullscreen
        bottomOverlay = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(28), dp(18), dp(14))
            background = GradientDrawable(
                GradientDrawable.Orientation.BOTTOM_TOP,
                intArrayOf(Color.parseColor("#E6000000"), Color.parseColor("#88000000"), Color.TRANSPARENT)
            )
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM)
            setOnClickListener { scheduleAutoHide() }
        }

        val scrubRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(2), 0, dp(2), dp(8))
        }
        posText = TextView(this).apply {
            text = "0:00"
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            typeface = Typeface.MONOSPACE
        }
        durText = TextView(this).apply {
            text = "--:--"
            setTextColor(Color.parseColor("#B0B0C0"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11.5f)
            typeface = Typeface.MONOSPACE
        }
        seekBar = SeekBar(this).apply {
            progressTintList = ColorStateList.valueOf(Color.WHITE)
            thumbTintList = ColorStateList.valueOf(Color.WHITE)
            progressBackgroundTintList = ColorStateList.valueOf(Color.parseColor("#44FFFFFF"))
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
        qualityBtn = pill(if (store.qualityPref == "auto") "Auto" else store.qualityPref) { showQualityDialog() }
        audioBtn = pill(if (kind == "anime") (if (audioType == "dub") "DUB" else "SUB") else "ENG") { showAudioDialog() }
        ccBtn = pill(if (store.subsEnabled) "CC" else "CC Off") { showSubtitleDialog() }
        speedBtn = pill("${store.speedPref}x") { showSpeedDialog() }
        tools.addView(qualityBtn)
        tools.addView(audioBtn)
        tools.addView(ccBtn)
        tools.addView(speedBtn)

        if (supportsPip()) {
            pipBtn = iconBtn(R.drawable.ic_vp_pip, 32, 16, "#8812121A", "#2AFFFFFF") { enterPip() }.apply {
                (layoutParams as LinearLayout.LayoutParams).leftMargin = dp(8)
            }
            tools.addView(pipBtn)
        }
        tools.addView(iconBtn(R.drawable.ic_vp_full, 32, 16, "#8812121A", "#2AFFFFFF") { toggleFullscreen() }.apply {
            (layoutParams as LinearLayout.LayoutParams).leftMargin = dp(8)
        })
        toolsScroll.addView(tools)
        settingsRow.addView(toolsScroll)
        bottomOverlay.addView(settingsRow)

        controlsLayer.addView(bottomOverlay)
        ViewCompat.setOnApplyWindowInsetsListener(controlsLayer) { _, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.systemBars())
            topOverlay.setPadding(dp(18) + bars.left, dp(14) + bars.top, dp(18) + bars.right, dp(26))
            bottomOverlay.setPadding(dp(18) + bars.left, dp(28), dp(18) + bars.right, dp(14) + bars.bottom)
            insets
        }

        root.addView(controlsLayer)
        setContentView(root)
    }

    /** Sleek dark glass floating picker dialog (replaces ugly flat grey Material AlertDialog!) */
    private fun showDarkPicker(heading: String, rows: List<Pair<String, Boolean>>, onPick: (Int) -> Unit) {
        activePickerDialog?.dismiss()
        handler.removeCallbacks(autoHideRunnable)

        val dlg = Dialog(this)
        dlg.requestWindowFeature(Window.FEATURE_NO_TITLE)
        dlg.window?.apply {
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            setDimAmount(0.45f)
            setGravity(Gravity.END or Gravity.CENTER_VERTICAL)
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                cornerRadius = dp(16).toFloat()
                setColor(Color.parseColor("#F00E0E15"))
                setStroke(dp(1), Color.parseColor("#2BFFFFFF"))
            }
            setPadding(dp(14), dp(14), dp(14), dp(14))
        }

        val hdrRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(4), 0, 0, dp(10))
        }
        hdrRow.addView(TextView(this).apply {
            text = heading
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
            typeface = Typeface.DEFAULT_BOLD
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        hdrRow.addView(TextView(this).apply {
            text = "×"
            setTextColor(Color.parseColor("#B0B0C0"))
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
            setPadding(dp(10), 0, dp(6), 0)
            setOnClickListener { dlg.dismiss() }
        })
        card.addView(hdrRow)

        val listBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        rows.forEachIndexed { idx, (label, active) ->
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(dp(12), dp(10), dp(12), dp(10))
                background = GradientDrawable().apply {
                    cornerRadius = dp(10).toFloat()
                    setColor(if (active) Color.parseColor("#22FFFFFF") else Color.TRANSPARENT)
                    if (active) setStroke(dp(1), Color.parseColor("#35FFFFFF"))
                }
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                    bottomMargin = dp(4)
                }
                setOnClickListener {
                    dlg.dismiss()
                    onPick(idx)
                    scheduleAutoHide()
                }
            }
            if (active) {
                row.addView(View(this).apply {
                    background = GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(Color.parseColor("#7CE89B")) }
                    layoutParams = LinearLayout.LayoutParams(dp(7), dp(7)).apply { rightMargin = dp(10) }
                })
            }
            row.addView(TextView(this).apply {
                text = label
                setTextColor(if (active) Color.WHITE else Color.parseColor("#CFCFE0"))
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
                typeface = if (active) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
                maxLines = 1
                ellipsize = TextUtils.TruncateAt.END
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            })
            listBox.addView(row)
        }

        val maxH = (resources.displayMetrics.heightPixels * 0.72f).toInt()
        val sv = ScrollView(this).apply {
            isVerticalScrollBarEnabled = false
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            addView(listBox)
        }
        card.addView(sv)

        val outer = FrameLayout(this).apply {
            setPadding(dp(16), dp(16), dp(22), dp(16))
            addView(card, FrameLayout.LayoutParams(dp(340), ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        dlg.setContentView(outer)
        dlg.setOnDismissListener {
            activePickerDialog = null
            scheduleAutoHide()
        }
        dlg.show()
        dlg.window?.setLayout(ViewGroup.LayoutParams.WRAP_CONTENT, minOf(maxH, ViewGroup.LayoutParams.WRAP_CONTENT))
        activePickerDialog = dlg
    }

    private fun ensureCatalogForPickers() {
        if (kind == "jw" && (imdbId.isBlank() || (type == "SHOW" && seasons.isEmpty())) && itemId.isNotBlank()) {
            scope.launch {
                val (full, seas) = KomaApi.fetchJwDetailsAndSeasons(itemId)
                if (imdbId.isBlank() && full != null && full.imdbId.isNotBlank()) imdbId = full.imdbId
                if (seas.isNotEmpty()) { seasons = seas; updateEpisodePickers() }
            }
        } else if (kind == "anime" && animeEpisodes.isEmpty() && itemId.isNotBlank()) {
            scope.launch {
                val eps = KomaApi.fetchAnimeEpisodes(itemId)
                if (eps.isNotEmpty()) { animeEpisodes = eps; updateEpisodePickers() }
            }
        }
    }

    private fun updateEpisodePickers() {
        titleText.text = title
        val sub = epSubtitleString()
        subtitleText.text = sub
        subtitleText.visibility = if (sub.isNotBlank()) View.VISIBLE else View.GONE

        if (kind == "jw" && type == "SHOW" && seasons.isNotEmpty()) {
            epGroup?.visibility = View.VISIBLE
            seasonBtn?.text = "S$seasonNum ▾"
            seasonBtn?.visibility = if (seasons.size > 1) View.VISIBLE else View.GONE
            episodeBtn?.text = "E$epNum ▾"
            episodeBtn?.visibility = View.VISIBLE
        } else if (kind == "anime" && animeEpisodes.isNotEmpty()) {
            epGroup?.visibility = View.VISIBLE
            seasonBtn?.visibility = View.GONE
            episodeBtn?.text = "EP $epNum ▾"
            episodeBtn?.visibility = View.VISIBLE
        } else {
            epGroup?.visibility = View.GONE
        }
    }

    private fun showSeasonPicker() {
        if (seasons.isEmpty()) return
        val rows = seasons.map { s -> "Season ${s.number}  (${s.episodes.size} eps)" to (s.number == seasonNum) }
        showDarkPicker("Select Season", rows) { which ->
            val s = seasons[which]
            if (s.number != seasonNum && s.episodes.isNotEmpty()) {
                val first = s.episodes.first()
                switchToEpisode(s.number, first.number, first.title, first.id)
            }
        }
    }

    private fun showEpisodePicker() {
        val list = if (kind == "jw" && type == "SHOW") {
            seasons.find { it.number == seasonNum }?.episodes ?: seasons.firstOrNull()?.episodes ?: emptyList()
        } else animeEpisodes
        if (list.isEmpty()) return
        val rows = list.map { e -> "E${e.number}  ·  ${e.title}" to (e.number == epNum) }
        showDarkPicker(if (kind == "jw") "Season $seasonNum" else "Episodes", rows) { which ->
            val e = list[which]
            if (e.number != epNum || e.id != epId) {
                switchToEpisode(if (kind == "jw") seasonNum else 1, e.number, e.title, e.id)
            }
        }
    }

    private fun switchEpisodeRelative(delta: Int) {
        if (kind == "jw" && type == "SHOW") {
            val sIdx = seasons.indexOfFirst { it.number == seasonNum }.takeIf { it >= 0 } ?: return
            val eps = seasons[sIdx].episodes
            val eIdx = eps.indexOfFirst { it.number == epNum }.takeIf { it >= 0 } ?: 0
            val nextIdx = eIdx + delta
            if (nextIdx in eps.indices) {
                val e = eps[nextIdx]; switchToEpisode(seasonNum, e.number, e.title, e.id)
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
                val e = animeEpisodes[nextIdx]; switchToEpisode(1, e.number, e.title, e.id)
            }
        }
    }

    private fun switchToEpisode(newSeason: Int, newEp: Int, newTitle: String, newEpId: String) {
        saveCurrentProgress()
        seasonNum = newSeason; epNum = newEp; epTitle = newTitle; epId = newEpId; startMs = 0L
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
        loadJob?.cancel()
        statusText?.visibility = View.VISIBLE
        statusText?.text = "Loading stream..."
        statusText?.setOnClickListener(null)
        loadJob = scope.launch {
            // If launched quickly before detail finished, resolve missing IDs cleanly (bounded timeout)
            if (kind == "jw" && tmdbId.isBlank() && itemId.isNotBlank()) {
                val (full, seas) = withTimeoutOrNull(10_000L) { KomaApi.fetchJwDetailsAndSeasons(itemId) } ?: (null to emptyList())
                if (full != null) {
                    if (full.tmdbId.isNotBlank()) tmdbId = full.tmdbId
                    if (full.imdbId.isNotBlank()) imdbId = full.imdbId
                }
                if (seas.isNotEmpty() && seasons.isEmpty()) { seasons = seas; updateEpisodePickers() }
            } else if (kind == "anime" && epId.isBlank() && itemId.isNotBlank()) {
                val eps = withTimeoutOrNull(10_000L) { KomaApi.fetchAnimeEpisodes(itemId) } ?: emptyList()
                if (eps.isNotEmpty()) {
                    animeEpisodes = eps
                    val match = eps.find { it.number == epNum } ?: eps.first()
                    epId = match.id; epNum = match.number; epTitle = match.title
                    updateEpisodePickers()
                }
            }

            var st = withTimeoutOrNull(18_000L) {
                if (kind == "jw") KomaApi.resolveCinemaStream(type, tmdbId, seasonNum, epNum, imdbId)
                else KomaApi.resolveAnimeStream(epId, audioType)
            } ?: StreamInfo(error = "Stream request timed out.")

            if (!st.ok && kind == "jw" && title.isNotBlank()) {
                statusText?.text = "Checking backup anime server..."
                val fb = withTimeoutOrNull(12_000L) { KomaApi.resolveAnimeStreamByTitle(title, epNum, "sub") }
                if (fb != null && fb.ok) { st = fb; audioType = "sub"; audioBtn?.text = "SUB" }
            }

            if (!st.ok) {
                statusText?.text = (st.error.ifBlank { "Stream unavailable." }) + "\n\nTap here to retry"
                statusText?.setOnClickListener { loadAndPlay() }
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
        prewarmedNextEp = false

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

        val loadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(15_000, 65_000, 350, 1_200)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build()

        // Start fast on lower bitrate segment in Auto mode, then scale up seamlessly to 720p/1080p!
        val bwMeter = DefaultBandwidthMeter.Builder(this)
            .setInitialBitrateEstimate(1_400_000L)
            .build()

        val exo = try {
            ExoPlayer.Builder(this)
                .setMediaSourceFactory(DefaultMediaSourceFactory(dsFactory))
                .setBandwidthMeter(bwMeter)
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
                val mime = when {
                    s.mime.isNotBlank() -> s.mime
                    s.url.contains(".srt", true) || s.url.contains("strem.io", true) -> MimeTypes.APPLICATION_SUBRIP
                    else -> MimeTypes.TEXT_VTT
                }
                val lang = s.lang.ifBlank { if (isEng) "en" else s.label.take(3).lowercase() }
                MediaItem.SubtitleConfiguration.Builder(Uri.parse(s.url))
                    .setMimeType(mime)
                    .setLanguage(lang)
                    .setLabel(s.label)
                    .setSelectionFlags(if (isEng && store.subsEnabled) C.SELECTION_FLAG_DEFAULT else 0)
                    .build()
            } catch (_: Exception) { null }
        }

        val item = MediaItem.Builder()
            .setUri(playUrl)
            .setMimeType(MimeTypes.APPLICATION_M3U8)
            .setSubtitleConfigurations(subConfigs)
            .build()

        exo.addListener(object : Player.Listener {
            override fun onVideoSizeChanged(videoSize: VideoSize) {
                if (videoSize.width > 0 && videoSize.height > 0) {
                    val ratio = videoSize.width.toFloat() / videoSize.height.toFloat()
                    videoAspect = when {
                        ratio < 0.45f -> Rational(9, 20)
                        ratio > 2.35f -> Rational(235, 100)
                        else -> Rational(videoSize.width, videoSize.height)
                    }
                    updatePipParams()
                }
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                updatePipParams()
            }

            override fun onPlaybackStateChanged(state: Int) {
                if (state == Player.STATE_READY && !didSeekResume && startMs > 2000L) {
                    didSeekResume = true
                    exo.seekTo(startMs)
                }
                if (state == Player.STATE_READY) {
                    statusText?.visibility = View.GONE
                    scheduleAutoHide()
                    updatePipParams()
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
        val opts = listOf("Auto", "1080p", "720p", "480p")
        val vals = listOf("auto", "1080p", "720p", "480p")
        val rows = opts.mapIndexed { i, lbl -> lbl to (store.qualityPref == vals[i]) }
        showDarkPicker("Video Quality", rows) { which ->
            store.qualityPref = vals[which]
            qualityBtn?.text = opts[which]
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
        }
    }

    private fun showAudioDialog() {
        if (kind == "anime" || currentStream.referer.contains("novuscloud")) {
            val rows = listOf(
                "Japanese (SUB)" to (audioType != "dub"),
                "English (DUB)" to (audioType == "dub")
            )
            showDarkPicker("Audio", rows) { which ->
                val next = if (which == 1) "dub" else "sub"
                if (next != audioType) {
                    startMs = player?.currentPosition ?: 0L
                    audioType = next
                    audioBtn?.text = if (next == "dub") "DUB" else "SUB"
                    loadAndPlay()
                }
            }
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
            Toast.makeText(this, "No alternate audio tracks yet.", Toast.LENGTH_SHORT).show()
            return
        }
        val rows = audioTracks.map { (lbl, pair) -> lbl to pair.first.isTrackSelected(pair.second) }
        showDarkPicker("Audio Track", rows) { which ->
            val (lbl, pair) = audioTracks[which]
            exo.trackSelectionParameters = exo.trackSelectionParameters.buildUpon()
                .setOverrideForType(TrackSelectionOverride(pair.first.mediaTrackGroup, pair.second))
                .build()
            audioBtn?.text = lbl.take(3).uppercase()
        }
    }

    private fun showSubtitleDialog() {
        val rows = mutableListOf(
            "Off" to !store.subsEnabled,
            "Caption Size · Small (14sp)" to (store.subSizeSp == 14f),
            "Caption Size · Medium (18sp)" to (store.subSizeSp == 18f),
            "Caption Size · Large (24sp)" to (store.subSizeSp == 24f)
        )
        val textTracks = mutableListOf<Pair<String, Pair<Tracks.Group, Int>>>()
        val seenLabels = mutableSetOf<String>()
        player?.currentTracks?.groups?.forEach { g ->
            if (g.type == C.TRACK_TYPE_TEXT) {
                for (i in 0 until g.length) {
                    val fmt = g.getTrackFormat(i)
                    val lbl = fmt.label?.takeIf { it.isNotBlank() } ?: fmt.language?.uppercase() ?: "Sub ${i + 1}"
                    if (seenLabels.add(lbl.lowercase())) {
                        textTracks.add(lbl to (g to i))
                        rows.add(lbl to (store.subsEnabled && g.isTrackSelected(i)))
                    }
                }
            }
        }
        // Fallback: if ExoPlayer hasn't finished parsing track groups yet, also hint available tracks
        if (textTracks.isEmpty() && currentStream.subtitles.isNotEmpty()) {
            rows.add("(${currentStream.subtitles.size} tracks loading...)" to false)
        }
        showDarkPicker("Subtitles & Size", rows) { which ->
            when (which) {
                0 -> {
                    store.subsEnabled = false
                    ccBtn?.text = "CC Off"
                    player?.let { it.trackSelectionParameters = it.trackSelectionParameters.buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build() }
                }
                1 -> { store.subSizeSp = 14f; applyCaptionSize() }
                2 -> { store.subSizeSp = 18f; applyCaptionSize() }
                3 -> { store.subSizeSp = 24f; applyCaptionSize() }
                else -> {
                    val idx = which - 4
                    if (idx < 0 || idx >= textTracks.size) return@showDarkPicker
                    val (_, pair) = textTracks[idx]
                    store.subsEnabled = true
                    ccBtn?.text = "CC"
                    player?.let {
                        it.trackSelectionParameters = it.trackSelectionParameters.buildUpon()
                            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                            .setOverrideForType(TrackSelectionOverride(pair.first.mediaTrackGroup, pair.second))
                            .build()
                    }
                }
            }
        }
    }

    private fun showSpeedDialog() {
        val vals = listOf(0.75f, 1.0f, 1.25f, 1.5f, 2.0f)
        val labels = listOf("0.75×", "1.0× (Normal)", "1.25×", "1.5×", "2.0×")
        val rows = vals.mapIndexed { i, v -> labels[i] to (kotlin.math.abs(store.speedPref - v) < 0.02f) }
        showDarkPicker("Playback Speed", rows) { which ->
            store.speedPref = vals[which]
            speedBtn?.text = "${vals[which]}x"
            player?.playbackParameters = PlaybackParameters(vals[which])
        }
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
        // Keep playing seamlessly when minimizing into YouTube-style Picture-in-Picture!
        val inPip = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && isInPictureInPictureMode
        if (!inPip) player?.pause()
    }

    override fun onStop() {
        super.onStop()
        val inPip = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && isInPictureInPictureMode
        if (!inPip) player?.pause()
    }

    override fun onDestroy() {
        activePickerDialog?.dismiss()
        runCatching { unregisterReceiver(pipReceiver) }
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
