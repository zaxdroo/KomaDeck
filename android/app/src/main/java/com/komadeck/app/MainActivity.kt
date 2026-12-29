package com.komadeck.app

import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.GridLayout
import android.widget.HorizontalScrollView
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

class MainActivity : AppCompatActivity() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private lateinit var store: KomaStore
    private lateinit var contentFrame: FrameLayout
    private lateinit var navBar: LinearLayout
    private lateinit var updateStrip: LinearLayout
    private lateinit var updateDivider: View
    private lateinit var updateLabel: TextView
    private lateinit var updateBtn: TextView

    private var activeTab = "home"
    private var algoMode = "balanced"
    private var jwFilter = "ALL"

    private var jwPopular = listOf<MediaItem>()
    private var jwMovies = listOf<MediaItem>()
    private var jwShows = listOf<MediaItem>()
    private var animeList = listOf<MediaItem>()
    private var searchResults = listOf<MediaItem>()
    private var searchQuery = ""
    private var lastUpdateInfo = UpdateInfo()
    private var catalogLoading = false
    private var inDetailView = false
    private var detailJob: Job? = null
    private var prewarmJob: Job? = null
    private var searchJob: Job? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = KomaStore(this)
        buildRootUi()
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (inDetailView) {
                    renderTab(activeTab)
                } else {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                }
            }
        })
        showLastCrashIfAny()
        loadCatalog()
        checkUpdatesQuietly()
    }

    private fun showLastCrashIfAny() {
        val sp = getSharedPreferences("komadeck_crash", MODE_PRIVATE)
        val trace = sp.getString("last_crash", null) ?: return
        sp.edit().remove("last_crash").apply()
        val tv = txt(trace, 10.5f, Color.parseColor("#FFD2D2")).apply {
            setTextIsSelectable(true)
            setPadding(dp(14), dp(10), dp(14), dp(10))
        }
        AlertDialog.Builder(this)
            .setTitle("Previous Crash Report")
            .setView(ScrollView(this).apply { addView(tv) })
            .setPositiveButton("Close", null)
            .show()
    }

    override fun onResume() {
        super.onResume()
        if (jwPopular.isEmpty() && animeList.isEmpty()) {
            if (!catalogLoading) loadCatalog()
        } else if (!inDetailView && (activeTab == "home" || activeTab == "library")) {
            renderTab(activeTab)
        }
    }

    private fun dp(v: Int): Int = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics
    ).toInt()

    private fun roundedBg(fill: Int, stroke: Int? = null, radiusDp: Int = 8): GradientDrawable {
        return GradientDrawable().apply {
            setColor(fill)
            cornerRadius = dp(radiusDp).toFloat()
            if (stroke != null) setStroke(dp(1), stroke)
        }
    }

    private fun txt(s: String, sizeSp: Float = 14f, color: Int = Color.WHITE, bold: Boolean = false): TextView {
        return TextView(this).apply {
            text = s
            setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
            setTextColor(color)
            if (bold) typeface = Typeface.DEFAULT_BOLD
        }
    }

    private fun pillBtn(label: String, primary: Boolean, onClick: () -> Unit): TextView {
        return TextView(this).apply {
            text = label
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
            setTextColor(if (primary) Color.parseColor("#050506") else Color.WHITE)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            setPadding(dp(14), dp(8), dp(14), dp(8))
            background = roundedBg(
                if (primary) Color.WHITE else Color.parseColor("#181820"),
                if (primary) null else Color.parseColor("#353542"),
                7
            )
            setOnClickListener { onClick() }
        }
    }

    private fun buildRootUi() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#060608"))
        }
        // Respect Android status bar, camera cutout, and bottom gesture/navigation bar!
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
            )
            val safeBottom = if (bars.bottom > 0) bars.bottom + dp(8) else dp(22)
            v.setPadding(bars.left, bars.top, bars.right, safeBottom)
            insets
        }

        contentFrame = FrameLayout(this).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        }
        root.addView(contentFrame)

        // Update strip stays HIDDEN unless an actual newer release is available on GitHub
        updateDivider = View(this).apply {
            setBackgroundColor(Color.parseColor("#24242E"))
            visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1))
        }
        root.addView(updateDivider)

        updateStrip = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#0D0D13"))
            setPadding(dp(12), dp(7), dp(12), dp(7))
            visibility = View.GONE
        }

        updateLabel = txt("Update available", 11.5f, Color.parseColor("#7CE89B")).apply {
            maxLines = 1
            ellipsize = TextUtils.TruncateAt.END
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = dp(8) }
        }
        updateBtn = pillBtn("Update", true) { openUpdateDialog(false) }.apply {
            setPadding(dp(12), dp(6), dp(12), dp(6))
        }
        updateStrip.addView(updateLabel)
        updateStrip.addView(updateBtn)
        root.addView(updateStrip)

        // Raised floating PC-style vector icon navigation dock
        navBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER
            background = roundedBg(Color.parseColor("#111116"), Color.parseColor("#2A2A35"), 16)
            setPadding(dp(8), dp(6), dp(8), dp(6))
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(56)).apply {
                leftMargin = dp(18)
                rightMargin = dp(18)
                topMargin = dp(6)
                bottomMargin = dp(18)
            }
        }
        val tabs = listOf(
            "home" to R.drawable.ic_nav_home,
            "search" to R.drawable.ic_nav_search,
            "movies" to R.drawable.ic_nav_movies,
            "anime" to R.drawable.ic_nav_anime,
            "library" to R.drawable.ic_nav_list
        )
        for ((id, iconRes) in tabs) {
            val cell = FrameLayout(this).apply {
                tag = id
                contentDescription = id
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.MATCH_PARENT, 1f).apply {
                    leftMargin = dp(3)
                    rightMargin = dp(3)
                }
                setOnClickListener { renderTab(id) }
            }
            val iv = ImageView(this).apply {
                setImageResource(iconRes)
                scaleType = ImageView.ScaleType.FIT_CENTER
                layoutParams = FrameLayout.LayoutParams(dp(23), dp(23), Gravity.CENTER)
            }
            cell.addView(iv)
            navBar.addView(cell)
        }
        root.addView(navBar)
        setContentView(root)
        ViewCompat.requestApplyInsets(root)
        highlightNav()
        showMessage("Loading Movies, TV & Anime...")
    }

    private fun highlightNav() {
        for (i in 0 until navBar.childCount) {
            val cell = navBar.getChildAt(i) as? FrameLayout ?: continue
            val act = (cell.tag == activeTab)
            cell.background = if (act) roundedBg(Color.parseColor("#24FFFFFF"), null, 11) else null
            val iv = cell.getChildAt(0) as? ImageView
            iv?.setColorFilter(if (act) Color.WHITE else Color.parseColor("#8E8E98"))
        }
    }

    private fun showMessage(msg: String) {
        contentFrame.removeAllViews()
        contentFrame.addView(txt(msg, 15f, Color.parseColor("#A8A8B6")).apply {
            gravity = Gravity.CENTER
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        })
    }

    private fun loadCatalog() {
        if (catalogLoading) return
        catalogLoading = true
        showMessage("Loading Movies, TV & Anime...")
        scope.launch {
            try {
                coroutineScope {
                    val popD = async { withTimeoutOrNull(12_000L) { KomaApi.fetchJwPopular("ALL", 24) } ?: emptyList() }
                    val aniD = async { withTimeoutOrNull(12_000L) { KomaApi.fetchAnimeTrending(18) } ?: emptyList() }
                    val movD = async { withTimeoutOrNull(12_000L) { KomaApi.fetchJwPopular("MOVIE", 20) } ?: emptyList() }
                    val shwD = async { withTimeoutOrNull(12_000L) { KomaApi.fetchJwPopular("SHOW", 20) } ?: emptyList() }

                    val pop = popD.await()
                    val ani = aniD.await()
                    jwPopular = pop; animeList = ani
                    if ((pop.isNotEmpty() || ani.isNotEmpty()) && !inDetailView) {
                        catalogLoading = false
                        renderTab(activeTab)
                    }
                    jwMovies = movD.await()
                    jwShows = shwD.await()
                }
                if (jwPopular.isEmpty() && animeList.isEmpty() && !inDetailView) {
                    contentFrame.removeAllViews()
                    val box = LinearLayout(this@MainActivity).apply {
                        orientation = LinearLayout.VERTICAL
                        gravity = Gravity.CENTER
                        layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
                    }
                    box.addView(txt("Could not reach catalog servers.", 15f, Color.parseColor("#CFCFD9")).apply { setPadding(0, 0, 0, dp(12)) })
                    box.addView(pillBtn("Retry", true) { loadCatalog() })
                    contentFrame.addView(box)
                } else if (activeTab == "movies" && !inDetailView) {
                    renderTab("movies")
                }
            } finally {
                catalogLoading = false
            }
        }
    }

    private fun renderTab(tab: String) {
        detailJob?.cancel()
        inDetailView = false
        activeTab = tab
        highlightNav()
        contentFrame.removeAllViews()
        val sv = ScrollView(this).apply { setBackgroundColor(Color.parseColor("#060608")) }
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        sv.addView(col)
        contentFrame.addView(sv)

        when (tab) {
            "home" -> renderHome(col)
            "search" -> renderSearch(col)
            "movies" -> renderMovies(col)
            "anime" -> renderGridSection(col, "Top 10 & Trending Anime", animeList)
            "library" -> renderGridSection(col, "My Favorites", store.getFavorites())
        }
    }

    private fun posterCard(m: MediaItem, widthDp: Int, showMatch: Boolean = false): LinearLayout {
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(dp(widthDp), ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                rightMargin = dp(10); bottomMargin = dp(14)
            }
            val frame = FrameLayout(this@MainActivity).apply {
                background = roundedBg(Color.parseColor("#121218"), Color.parseColor("#282832"), 8)
                clipToOutline = true
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp((widthDp * 1.48).toInt()))
            }
            val iv = ImageView(this@MainActivity).apply {
                scaleType = ImageView.ScaleType.CENTER_CROP
                layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            }
            ImgLoader.load(scope, iv, m.poster)
            frame.addView(iv)

            if (m.imdbScore > 0) {
                frame.addView(txt("★ ${"%.1f".format(m.imdbScore)}", 10.5f, Color.parseColor("#F5C542"), true).apply {
                    setPadding(dp(6), dp(2), dp(6), dp(2))
                    background = roundedBg(Color.parseColor("#CC070709"), null, 4)
                    layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.START).apply {
                        leftMargin = dp(6); topMargin = dp(6)
                    }
                })
            } else if (m.kind == "anime") {
                frame.addView(txt("ANIME", 10f, Color.WHITE, true).apply {
                    setPadding(dp(6), dp(2), dp(6), dp(2))
                    background = roundedBg(Color.parseColor("#CC070709"), null, 4)
                    layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.START).apply {
                        leftMargin = dp(6); topMargin = dp(6)
                    }
                })
            }
            if (showMatch && m.matchPct > 0) {
                frame.addView(txt("${m.matchPct}%", 10f, Color.BLACK, true).apply {
                    setPadding(dp(6), dp(2), dp(6), dp(2))
                    background = roundedBg(Color.WHITE, null, 4)
                    layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.END).apply {
                        rightMargin = dp(6); topMargin = dp(6)
                    }
                })
            }
            addView(frame)
            addView(txt(m.title, 12.5f, Color.WHITE, true).apply {
                maxLines = 1; ellipsize = TextUtils.TruncateAt.END
                setPadding(dp(2), dp(5), dp(2), 0)
            })
            val sub = if (showMatch && m.reason.isNotBlank()) m.reason else if (m.kind == "anime") "Anime" else "${if (m.type == "SHOW") "TV" else "Film"} ${if (m.year > 0) "· ${m.year}" else ""}"
            addView(txt(sub, 10.5f, Color.parseColor("#9C9CA8")).apply {
                maxLines = 1; ellipsize = TextUtils.TruncateAt.END
                setPadding(dp(2), dp(1), dp(2), 0)
            })
            setOnClickListener { openDetail(m) }
        }
    }

    private fun renderHome(col: LinearLayout) {
        val hero = jwPopular.firstOrNull { it.backdrop.isNotBlank() } ?: jwPopular.firstOrNull()
        if (hero != null) {
            val hf = FrameLayout(this).apply {
                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(290))
            }
            val bg = ImageView(this).apply {
                scaleType = ImageView.ScaleType.CENTER_CROP
                layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            }
            ImgLoader.load(scope, bg, hero.backdrop.ifBlank { hero.poster })
            hf.addView(bg)
            hf.addView(View(this).apply {
                background = GradientDrawable(
                    GradientDrawable.Orientation.TOP_BOTTOM,
                    intArrayOf(Color.parseColor("#44060608"), Color.parseColor("#33060608"), Color.parseColor("#FF060608"))
                )
                layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            })
            val info = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(16), 0, dp(16), dp(16))
                layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM)
            }
            info.addView(txt(if (hero.type == "SHOW") "FEATURED SERIES" else "FEATURED FILM", 10.5f, Color.parseColor("#D8D8E4"), true))
            info.addView(txt(hero.title, 28f, Color.WHITE, true))
            val meta = buildString {
                if (hero.imdbScore > 0) append("IMDb ★ ${"%.1f".format(hero.imdbScore)}  ·  ")
                if (hero.tomatometer > 0) append("RT ${hero.tomatometer}%  ·  ")
                if (hero.year > 0) append("${hero.year}")
            }
            if (meta.isNotBlank()) info.addView(txt(meta, 11.5f, Color.parseColor("#DCDCE6")).apply { setPadding(0, dp(2), 0, dp(10)) })
            val btns = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            btns.addView(pillBtn("▶ Play", true) { openDetail(hero, autoPlay = true) }.apply {
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { rightMargin = dp(10) }
            })
            btns.addView(pillBtn("Details & Cast", false) { openDetail(hero) }.apply {
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { rightMargin = dp(10) }
            })
            btns.addView(pillBtn(if (store.isFavorite(hero)) "✓" else "+", false) {
                store.toggleFavorite(hero); renderTab("home")
            })
            info.addView(btns)
            hf.addView(info)
            col.addView(hf)
        }

        // Continue Watching
        val prog = store.getProgress()
        if (prog.isNotEmpty()) {
            col.addView(txt("Continue Watching", 18f, Color.WHITE, true).apply { setPadding(dp(16), dp(14), dp(16), dp(8)) })
            val hs = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; setPadding(dp(16), 0, dp(16), 0) }
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            for (p in prog.take(8)) {
                val card = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                    background = roundedBg(Color.parseColor("#13131A"), Color.parseColor("#2A2A34"), 8)
                    setPadding(dp(8), dp(8), dp(12), dp(8))
                    layoutParams = LinearLayout.LayoutParams(dp(220), ViewGroup.LayoutParams.WRAP_CONTENT).apply { rightMargin = dp(10) }
                }
                val th = ImageView(this).apply {
                    scaleType = ImageView.ScaleType.CENTER_CROP
                    background = roundedBg(Color.parseColor("#1F1F28"), null, 4)
                    layoutParams = LinearLayout.LayoutParams(dp(44), dp(62)).apply { rightMargin = dp(10) }
                }
                ImgLoader.load(scope, th, p.poster)
                card.addView(th)
                val ctxt = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f) }
                ctxt.addView(txt(p.title, 12.5f, Color.WHITE, true).apply { maxLines = 1; ellipsize = TextUtils.TruncateAt.END })
                val sec = p.positionMs / 1000
                val lbl = if (p.kind == "jw" && p.type == "SHOW") "S${p.season} E${p.episode} · ${sec / 60}:${"%02d".format(sec % 60)}"
                else if (p.kind == "anime") "EP ${p.episode} · ${sec / 60}:${"%02d".format(sec % 60)}" else "${sec / 60}:${"%02d".format(sec % 60)}"
                ctxt.addView(txt(lbl, 11f, Color.parseColor("#B0B0BC")))
                card.addView(ctxt)
                card.setOnClickListener {
                    val m = MediaItem(id = p.id, kind = p.kind, type = p.type, title = p.title, poster = p.poster)
                    openDetail(m, autoPlay = true, targetSeason = p.season, targetEp = p.episode, resumeMs = p.positionMs)
                }
                row.addView(card)
            }
            hs.addView(row); col.addView(hs)
        }

        // Picked For You
        val favIds = store.getFavorites().map { if (it.kind == "jw") "jw:${it.id}" else it.id }.toSet()
        val progIds = prog.map { it.key }.toSet()
        val fy = KomaApi.rankForYou(jwPopular, animeList, favIds, progIds, algoMode)
        if (fy.isNotEmpty()) {
            col.addView(txt("Picked For You", 18f, Color.WHITE, true).apply { setPadding(dp(16), dp(18), dp(16), dp(8)) })
            val modeScroll = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; setPadding(dp(16), 0, dp(16), dp(10)) }
            val modeRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            for ((mid, mlbl) in listOf("balanced" to "Balanced", "rated" to "Top Rated", "discovery" to "Hidden Gems", "fresh" to "Fresh")) {
                modeRow.addView(pillBtn(mlbl, algoMode == mid) { algoMode = mid; renderTab("home") }.apply {
                    layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { rightMargin = dp(8) }
                })
            }
            modeScroll.addView(modeRow); col.addView(modeScroll)
            val fhs = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; setPadding(dp(16), 0, dp(16), 0) }
            val frow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            for (m in fy) frow.addView(posterCard(m, 124, showMatch = true))
            fhs.addView(frow); col.addView(fhs)
        }

        // Combined Trending
        val mixed = mutableListOf<MediaItem>()
        val mx = maxOf(jwPopular.size, animeList.size)
        for (i in 0 until mx) {
            if (i < jwPopular.size) mixed.add(jwPopular[i])
            if (i < animeList.size) mixed.add(animeList[i])
        }
        renderGridSection(col, "Trending · Movies, TV & Anime", mixed)
    }

    private fun renderSearch(col: LinearLayout) {
        col.addView(txt("Search Movies, TV & Anime", 20f, Color.WHITE, true).apply { setPadding(dp(16), dp(16), dp(16), dp(10)) })
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(16), 0, dp(16), dp(10))
        }
        val et = EditText(this).apply {
            setText(searchQuery)
            hint = "Stranger Things, The Matrix, One Piece..."
            setHintTextColor(Color.parseColor("#7E7E8A"))
            setTextColor(Color.WHITE)
            setSingleLine(true)
            imeOptions = EditorInfo.IME_ACTION_SEARCH
            setPadding(dp(12), dp(10), dp(12), dp(10))
            background = roundedBg(Color.parseColor("#14141C"), Color.parseColor("#353542"), 8)
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { rightMargin = dp(8) }
        }
        val statusTv = txt("", 12.5f, Color.parseColor("#9C9CA8")).apply {
            visibility = View.GONE
            setPadding(dp(16), 0, dp(16), dp(8))
        }
        val run = {
            val q = et.text.toString().trim()
            if (q.isNotEmpty()) {
                searchQuery = q
                searchJob?.cancel()
                statusTv.text = "Searching \"$q\"..."
                statusTv.visibility = View.VISIBLE
                searchJob = scope.launch {
                    val merged = coroutineScope {
                        val jwD = async { withTimeoutOrNull(10_000L) { KomaApi.fetchJwSearch(q, 14) } ?: emptyList() }
                        val anD = async { withTimeoutOrNull(10_000L) { KomaApi.fetchAnimeSearch(q, 10) } ?: emptyList() }
                        val jw = jwD.await()
                        val an = anD.await()
                        val out = mutableListOf<MediaItem>()
                        val mx = maxOf(jw.size, an.size)
                        for (i in 0 until mx) {
                            if (i < jw.size) out.add(jw[i])
                            if (i < an.size) out.add(an[i])
                        }
                        out
                    }
                    searchResults = merged
                    if (!inDetailView && activeTab == "search") {
                        renderTab("search")
                    }
                }
            }
        }
        et.setOnEditorActionListener { _, _, _ -> run(); true }
        bar.addView(et)
        bar.addView(pillBtn("Go", true) { run() })
        col.addView(bar)
        col.addView(statusTv)

        val qs = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; setPadding(dp(16), 0, dp(16), dp(12)) }
        val qr = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for (q in listOf("Stranger Things", "The Matrix", "Breaking Bad", "One Piece", "Attack on Titan")) {
            qr.addView(pillBtn(q, false) { et.setText(q); run() }.apply {
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { rightMargin = dp(8) }
            })
        }
        qs.addView(qr); col.addView(qs)

        val list = if (searchResults.isNotEmpty()) searchResults else if (searchQuery.isBlank()) jwPopular.take(12) else emptyList()
        val lbl = when {
            searchResults.isNotEmpty() -> "Results for \"$searchQuery\""
            searchQuery.isNotBlank() -> "No matches for \"$searchQuery\""
            else -> "Popular Right Now"
        }
        renderGridSection(col, lbl, list)
    }

    private fun renderMovies(col: LinearLayout) {
        col.addView(txt("Movies & TV", 20f, Color.WHITE, true).apply { setPadding(dp(16), dp(16), dp(16), dp(10)) })
        val fr = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(dp(16), 0, dp(16), dp(10)) }
        for ((fid, flbl) in listOf("ALL" to "All", "MOVIE" to "Movies", "SHOW" to "TV Shows")) {
            fr.addView(pillBtn(flbl, jwFilter == fid) { jwFilter = fid; renderTab("movies") }.apply {
                layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { rightMargin = dp(8) }
            })
        }
        col.addView(fr)
        val list = when (jwFilter) {
            "MOVIE" -> jwMovies
            "SHOW" -> jwShows
            else -> jwPopular
        }
        renderGridSection(col, "", list)
    }

    private fun renderGridSection(col: LinearLayout, title: String, items: List<MediaItem>) {
        if (title.isNotBlank()) {
            col.addView(txt(title, 18f, Color.WHITE, true).apply { setPadding(dp(16), dp(16), dp(16), dp(10)) })
        }
        if (items.isEmpty()) {
            col.addView(txt("Nothing here yet.", 14f, Color.parseColor("#888894")).apply { setPadding(dp(16), dp(12), dp(16), dp(24)) })
            return
        }
        val cols = 3
        val cardW = ((resources.displayMetrics.widthPixels / resources.displayMetrics.density) - 52).toInt() / cols
        val grid = GridLayout(this).apply {
            columnCount = cols
            setPadding(dp(16), 0, dp(8), dp(20))
        }
        for (m in items) grid.addView(posterCard(m, cardW))
        col.addView(grid)
    }

    private fun openDetail(initial: MediaItem, autoPlay: Boolean = false, targetSeason: Int = 1, targetEp: Int = 1, resumeMs: Long = 0L) {
        detailJob?.cancel()
        prewarmJob?.cancel()
        inDetailView = true
        contentFrame.removeAllViews()
        val sv = ScrollView(this).apply { setBackgroundColor(Color.parseColor("#060608")) }
        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        sv.addView(col)
        contentFrame.addView(sv)

        var currentItem = initial
        var currentSeasons = KomaApi.seasonsCache[initial.id] ?: emptyList()
        var currentAnimeEps = KomaApi.animeEpsCache[initial.id] ?: emptyList()

        // Render framed hero + Back + Play IMMEDIATELY (never trap the user on a blank "Loading details..." screen!)
        val heroUrl0 = currentItem.backdrop.takeIf { it.isNotBlank() && it != "null" }
            ?: currentItem.poster.takeIf { it.isNotBlank() && it != "null" } ?: ""
        val hf = FrameLayout(this).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(250))
        }
        val bg = ImageView(this).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            alpha = 0.55f
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
        ImgLoader.load(scope, bg, heroUrl0)
        hf.addView(bg)
        hf.addView(View(this).apply {
            background = GradientDrawable(
                GradientDrawable.Orientation.TOP_BOTTOM,
                intArrayOf(Color.parseColor("#66060608"), Color.parseColor("#B0060608"), Color.parseColor("#FF060608"))
            )
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        })
        hf.addView(pillBtn("← Back", false) { renderTab(activeTab) }.apply {
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.TOP or Gravity.START).apply {
                leftMargin = dp(14); topMargin = dp(12)
            }
        })
        val heroRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.BOTTOM
            setPadding(dp(16), 0, dp(16), dp(14))
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM)
        }
        val posterFrame = FrameLayout(this).apply {
            background = roundedBg(Color.parseColor("#181822"), Color.parseColor("#363646"), 8)
            clipToOutline = true
            layoutParams = LinearLayout.LayoutParams(dp(86), dp(126)).apply { rightMargin = dp(14) }
        }
        val piv = ImageView(this).apply {
            scaleType = ImageView.ScaleType.CENTER_CROP
            layoutParams = FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
        ImgLoader.load(scope, piv, currentItem.poster.ifBlank { heroUrl0 })
        posterFrame.addView(piv)
        heroRow.addView(posterFrame)

        val titleBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }
        val titleTv = txt(currentItem.title, 20f, Color.WHITE, true).apply {
            maxLines = 3
            ellipsize = TextUtils.TruncateAt.END
        }
        titleBox.addView(titleTv)
        val teleTv = txt("", 11.5f, Color.parseColor("#C8C8D6")).apply { setPadding(0, dp(5), 0, 0) }
        titleBox.addView(teleTv)
        val genresTv = txt("", 11f, Color.parseColor("#8F8FA0")).apply { setPadding(0, dp(3), 0, 0) }
        titleBox.addView(genresTv)
        heroRow.addView(titleBox)
        hf.addView(heroRow)
        col.addView(hf)

        val body = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(16), dp(6), dp(16), dp(24)) }
        var synExpanded = false
        val synTv = txt("", 13f, Color.parseColor("#C8C8D4")).apply {
            maxLines = 4
            ellipsize = TextUtils.TruncateAt.END
            setLineSpacing(dp(2).toFloat(), 1.0f)
            setPadding(0, 0, 0, dp(12))
            visibility = View.GONE
            setOnClickListener {
                synExpanded = !synExpanded
                maxLines = if (synExpanded) 50 else 4
            }
        }
        body.addView(synTv)

        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, 0, 0, dp(14)) }
        actions.addView(pillBtn("▶ Play Now", true) {
            val ep = if (currentItem.kind == "jw" && currentItem.type == "SHOW") currentSeasons.firstOrNull()?.episodes?.firstOrNull()
            else if (currentItem.kind == "anime") currentAnimeEps.firstOrNull() else null
            launchPlayer(currentItem, ep?.season ?: 1, ep?.number ?: 1, ep?.title ?: "", ep?.id ?: "", 0L)
        }.apply { layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { rightMargin = dp(10) } })
        val favBtn = pillBtn(if (store.isFavorite(currentItem)) "✓ Favorited" else "+ Favorite", false) {}
        favBtn.setOnClickListener {
            val added = store.toggleFavorite(currentItem)
            favBtn.text = if (added) "✓ Favorited" else "+ Favorite"
        }
        actions.addView(favBtn)
        body.addView(actions)

        val extraMetaSlot = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val episodesSlot = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val castSlot = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        body.addView(extraMetaSlot)
        body.addView(episodesSlot)
        body.addView(castSlot)
        col.addView(body)

        fun bindHeader(item: MediaItem, rich: RichMeta = RichMeta()) {
            titleTv.text = item.title
            val tele = buildString {
                if (item.imdbScore > 0) append((if (item.kind == "anime") "★ " else "IMDb ★ ") + "${"%.1f".format(item.imdbScore)} · ")
                if (item.tomatometer > 0) append("RT ${item.tomatometer}% · ")
                if (item.year > 0) append("${item.year} · ")
                if (rich.network.isNotBlank()) append("${rich.network} · ")
                if (rich.status.isNotBlank()) append("${rich.status} · ")
                if (item.runtime > 0) append("${item.runtime}m")
            }.trimEnd(' ', '·')
            teleTv.text = tele
            teleTv.visibility = if (tele.isNotBlank()) View.VISIBLE else View.GONE
            genresTv.text = item.genres.take(3).joinToString(" · ")
            genresTv.visibility = if (item.genres.isNotEmpty()) View.VISIBLE else View.GONE
            if (item.synopsis.isNotBlank()) {
                synTv.text = item.synopsis
                synTv.visibility = View.VISIBLE
            }
            val newHero = item.backdrop.takeIf { it.isNotBlank() && it != "null" }
                ?: item.poster.takeIf { it.isNotBlank() && it != "null" } ?: ""
            if (newHero.isNotBlank() && newHero != heroUrl0) ImgLoader.load(scope, bg, newHero)
            if (item.poster.isNotBlank() && item.poster != initial.poster) ImgLoader.load(scope, piv, item.poster)
        }

        fun bindEpisodes(item: MediaItem, seasons: List<SeasonItem>, animeEps: List<EpisodeItem>, failed: Boolean = false) {
            episodesSlot.removeAllViews()
            if (item.kind == "jw" && item.type == "SHOW") {
                if (seasons.isNotEmpty()) {
                    var selS = 0
                    val epBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
                    fun renderEps() {
                        epBox.removeAllViews()
                        val eps = seasons[selS].episodes
                        for (ep in eps) {
                            val row = pillBtn("E${ep.number} · ${ep.title}", false) {
                                launchPlayer(item, ep.season, ep.number, ep.title, ep.id, 0L)
                            }.apply {
                                gravity = Gravity.START or Gravity.CENTER_VERTICAL
                                layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(6) }
                            }
                            epBox.addView(row)
                        }
                    }
                    val sh = HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; setPadding(0, 0, 0, dp(10)) }
                    val sr = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
                    val seasonBtns = mutableListOf<TextView>()
                    seasons.forEachIndexed { idx, s ->
                        val b = pillBtn("Season ${s.number}", idx == selS) {
                            selS = idx
                            seasonBtns.forEachIndexed { bi, btn ->
                                val act = (bi == selS)
                                btn.setTextColor(if (act) Color.parseColor("#050506") else Color.WHITE)
                                btn.background = roundedBg(
                                    if (act) Color.WHITE else Color.parseColor("#181820"),
                                    if (act) null else Color.parseColor("#353542"),
                                    7
                                )
                            }
                            renderEps()
                        }.apply {
                            layoutParams = LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { rightMargin = dp(8) }
                        }
                        seasonBtns.add(b)
                        sr.addView(b)
                    }
                    sh.addView(sr)
                    episodesSlot.addView(txt("Seasons & Episodes", 17f, Color.WHITE, true).apply { setPadding(0, dp(4), 0, dp(8)) })
                    episodesSlot.addView(sh)
                    episodesSlot.addView(epBox)
                    renderEps()
                } else if (failed) {
                    episodesSlot.addView(txt("Could not load episode list.", 13f, Color.parseColor("#9C9CA8")).apply { setPadding(0, dp(6), 0, dp(8)) })
                    episodesSlot.addView(pillBtn("Retry Episodes", false) { openDetail(currentItem) })
                }
            } else if (item.kind == "anime") {
                if (animeEps.isNotEmpty()) {
                    episodesSlot.addView(txt("Episodes (${animeEps.size})", 17f, Color.WHITE, true).apply { setPadding(0, dp(4), 0, dp(8)) })
                    val epCols = 5
                    val shown = animeEps.take(60)
                    var i = 0
                    while (i < shown.size) {
                        val row = LinearLayout(this).apply {
                            orientation = LinearLayout.HORIZONTAL
                            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(7) }
                        }
                        for (c in 0 until epCols) {
                            val idx = i + c
                            if (idx < shown.size) {
                                val ep = shown[idx]
                                row.addView(pillBtn("${ep.number}", false) {
                                    launchPlayer(item, 1, ep.number, ep.title, ep.id, 0L)
                                }.apply {
                                    layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                                        if (c < epCols - 1) rightMargin = dp(7)
                                    }
                                })
                            } else {
                                row.addView(View(this).apply {
                                    layoutParams = LinearLayout.LayoutParams(0, 1, 1f).apply { if (c < epCols - 1) rightMargin = dp(7) }
                                })
                            }
                        }
                        episodesSlot.addView(row)
                        i += epCols
                    }
                } else if (failed) {
                    episodesSlot.addView(txt("Could not load anime episodes.", 13f, Color.parseColor("#9C9CA8")).apply { setPadding(0, dp(6), 0, dp(8)) })
                    episodesSlot.addView(pillBtn("Retry Episodes", false) { openDetail(currentItem) })
                }
            }
        }

        fun bindRich(item: MediaItem, rich: RichMeta) {
            bindHeader(item, rich)
            extraMetaSlot.removeAllViews()
            if (rich.awards.isNotBlank()) {
                extraMetaSlot.addView(txt("Awards: ${rich.awards}", 12.5f, Color.parseColor("#F5D26A"), true).apply {
                    setPadding(dp(12), dp(8), dp(12), dp(8))
                    background = roundedBg(Color.parseColor("#17171F"), Color.parseColor("#3A3A48"), 7)
                    layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(10) }
                })
            }
            if (rich.directors.isNotEmpty() || rich.writers.isNotEmpty()) {
                val line = buildString {
                    if (rich.directors.isNotEmpty()) append("Director: ${rich.directors.take(3).joinToString(", ")}")
                    if (rich.writers.isNotEmpty()) {
                        if (isNotEmpty()) append("  ·  ")
                        append("Writers: ${rich.writers.take(3).joinToString(", ")}")
                    }
                }
                extraMetaSlot.addView(txt(line, 12f, Color.parseColor("#B8B8C6")).apply { setPadding(0, 0, 0, dp(12)) })
            }
            castSlot.removeAllViews()
            if (rich.cast.isNotEmpty()) {
                val hdrLabel = if (item.kind == "anime") "Characters (${rich.cast.size})" else "Cast & Crew (${rich.cast.size})"
                castSlot.addView(txt(hdrLabel, 17f, Color.WHITE, true).apply { setPadding(0, dp(14), 0, dp(8)) })
                for (cm in rich.cast.take(18)) {
                    val cr = LinearLayout(this).apply {
                        orientation = LinearLayout.HORIZONTAL
                        gravity = Gravity.CENTER_VERTICAL
                        setPadding(dp(8), dp(8), dp(12), dp(8))
                        background = roundedBg(Color.parseColor("#13131A"), Color.parseColor("#272732"), 8)
                        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(6) }
                    }
                    val av = ImageView(this).apply {
                        scaleType = ImageView.ScaleType.CENTER_CROP
                        background = roundedBg(Color.parseColor("#252530"), null, 6)
                        layoutParams = LinearLayout.LayoutParams(dp(42), dp(52)).apply { rightMargin = dp(12) }
                    }
                    ImgLoader.load(scope, av, cm.imageUrl)
                    cr.addView(av)
                    val ci = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
                    ci.addView(txt(cm.name, 13.5f, Color.WHITE, true))
                    ci.addView(txt(cm.character.ifBlank { cm.role }, 11.5f, Color.parseColor("#9C9CA8")))
                    cr.addView(ci)
                    cr.setOnClickListener {
                        scope.launch {
                            val (desc, bio) = withTimeoutOrNull(8_000L) { KomaApi.fetchPersonBio(cm.name) } ?: ("" to "Bio lookup timed out.")
                            AlertDialog.Builder(this@MainActivity)
                                .setTitle(cm.name)
                                .setMessage((if (desc.isNotBlank()) "$desc\n\n" else "") + bio)
                                .setPositiveButton("Close", null)
                                .show()
                        }
                    }
                    castSlot.addView(cr)
                }
            }
        }

        // Paint what we already know at 0ms
        bindHeader(currentItem)
        if (currentSeasons.isNotEmpty() || currentAnimeEps.isNotEmpty()) {
            bindEpisodes(currentItem, currentSeasons, currentAnimeEps)
        } else if (currentItem.kind == "anime" || currentItem.type == "SHOW") {
            episodesSlot.addView(txt("Loading episodes...", 13f, Color.parseColor("#888896")).apply { setPadding(0, dp(4), 0, dp(10)) })
        }
        castSlot.addView(txt(if (currentItem.kind == "anime") "Loading characters..." else "Loading cast...", 12.5f, Color.parseColor("#7E7E8C")).apply {
            setPadding(0, dp(10), 0, dp(8))
        })

        // Fast-path autoPlay immediately if we already have tmdbId/episodes
        var launchedAutoPlay = false
        if (autoPlay && initial.kind == "jw" && initial.tmdbId.isNotBlank() && (initial.type != "SHOW" || currentSeasons.isNotEmpty())) {
            val ep = if (initial.type == "SHOW") {
                currentSeasons.find { it.number == targetSeason }?.episodes?.find { it.number == targetEp }
                    ?: currentSeasons.firstOrNull()?.episodes?.firstOrNull()
            } else null
            launchedAutoPlay = true
            launchPlayer(currentItem, ep?.season ?: targetSeason, ep?.number ?: targetEp, ep?.title ?: "", ep?.id ?: "", resumeMs)
        }

        // Progressive async loading — NEVER blocks UI on richMeta or stream pre-warming!
        detailJob = scope.launch {
            if (initial.kind == "jw") {
                val (full, seas) = withTimeoutOrNull(10_000L) { KomaApi.fetchJwDetailsAndSeasons(initial.id) } ?: (null to emptyList())
                if (full != null) currentItem = full
                if (seas.isNotEmpty()) currentSeasons = seas
                bindHeader(currentItem)
                bindEpisodes(currentItem, currentSeasons, emptyList(), failed = (currentItem.type == "SHOW" && currentSeasons.isEmpty()))

                if (autoPlay && !launchedAutoPlay) {
                    val ep = if (currentItem.type == "SHOW") {
                        currentSeasons.find { it.number == targetSeason }?.episodes?.find { it.number == targetEp }
                            ?: currentSeasons.firstOrNull()?.episodes?.firstOrNull()
                    } else null
                    launchedAutoPlay = true
                    launchPlayer(currentItem, ep?.season ?: targetSeason, ep?.number ?: targetEp, ep?.title ?: "", ep?.id ?: "", resumeMs)
                }

                // Launch VixSrc stream pre-warm INDEPENDENTLY on `scope` (never inside coroutineScope!)
                if (!autoPlay && currentItem.tmdbId.isNotBlank()) {
                    val s0 = currentSeasons.firstOrNull()?.number ?: 1
                    val e0 = currentSeasons.firstOrNull()?.episodes?.firstOrNull()?.number ?: 1
                    val pItem = currentItem
                    prewarmJob = scope.launch {
                        KomaApi.resolveCinemaStream(pItem.type, pItem.tmdbId, s0, e0, pItem.imdbId)
                    }
                }

                // Load rich cast/awards/directors asynchronously (bounded to 10s max)
                val rich = withTimeoutOrNull(10_000L) { KomaApi.fetchRichMeta(currentItem) } ?: RichMeta()
                bindRich(currentItem, rich)
            } else {
                // Anime: run episodes AND AniList rich metadata independently in parallel so whichever finishes first updates immediately!
                val epTask = async { withTimeoutOrNull(10_000L) { KomaApi.fetchAnimeEpisodes(initial.id) } ?: emptyList() }
                val rmTask = async { withTimeoutOrNull(8_000L) { KomaApi.fetchAnimeRichMeta(initial.title) } ?: RichMeta() }

                val eps = epTask.await()
                if (eps.isNotEmpty()) currentAnimeEps = eps
                bindEpisodes(currentItem, emptyList(), currentAnimeEps, failed = currentAnimeEps.isEmpty())

                if (autoPlay && !launchedAutoPlay) {
                    val ep = currentAnimeEps.find { it.number == targetEp } ?: currentAnimeEps.firstOrNull()
                    launchedAutoPlay = true
                    launchPlayer(currentItem, 1, ep?.number ?: targetEp, ep?.title ?: "", ep?.id ?: "", resumeMs)
                }

                val rich = rmTask.await()
                val cleanBanner = rich.bannerUrl.takeIf { it.isNotBlank() && it != "null" } ?: ""
                val cleanCover = rich.coverUrl.takeIf { it.isNotBlank() && it != "null" } ?: ""
                currentItem = currentItem.copy(
                    synopsis = rich.synopsis.ifBlank { currentItem.synopsis },
                    poster = cleanCover.ifBlank { currentItem.poster },
                    backdrop = cleanBanner.ifBlank { cleanCover.ifBlank { currentItem.poster } },
                    imdbScore = if (rich.score > 0) rich.score else currentItem.imdbScore,
                    year = if (rich.year > 0) rich.year else currentItem.year,
                    genres = if (rich.genres.isNotEmpty()) rich.genres else currentItem.genres
                )
                bindRich(currentItem, rich)
            }
        }
    }

    private fun launchPlayer(m: MediaItem, season: Int, ep: Int, epTitle: String, epId: String, startMs: Long) {
        startActivity(
            Intent(this, PlayerActivity::class.java).apply {
                putExtra("kind", m.kind)
                putExtra("id", m.id)
                putExtra("type", m.type)
                putExtra("title", m.title)
                putExtra("poster", m.poster)
                putExtra("tmdbId", m.tmdbId)
                putExtra("imdbId", m.imdbId)
                putExtra("season", season)
                putExtra("episode", ep)
                putExtra("epTitle", epTitle)
                putExtra("epId", epId)
                putExtra("startMs", startMs)
            }
        )
    }

    private fun checkUpdatesQuietly() {
        scope.launch {
            val info = KomaApi.checkGitHubUpdate()
            lastUpdateInfo = info
            if (info.ok && info.updateAvailable) {
                updateLabel.text = "● Update available: ${info.tagName} (${info.publishedAt})"
                updateLabel.setTextColor(Color.parseColor("#7CE89B"))
                updateBtn.text = "Update ${info.tagName}"
                updateDivider.visibility = View.VISIBLE
                updateStrip.visibility = View.VISIBLE
            } else {
                updateDivider.visibility = View.GONE
                updateStrip.visibility = View.GONE
            }
        }
    }

    private fun openUpdateDialog(recheck: Boolean) {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(14), dp(20), dp(10))
            setBackgroundColor(Color.parseColor("#121218"))
        }
        val statusTv = txt("Checking GitHub Releases...", 12.5f, Color.parseColor("#A4A4B4"))
        val verTv = txt("Installed: v${BuildConfig.VERSION_NAME}   ·   Repo: ${BuildConfig.GH_REPO}", 12f, Color.WHITE, true)
        val assetTv = txt("", 11.5f, Color.parseColor("#7CE89B")).apply { setPadding(0, dp(6), 0, dp(6)) }
        val notesTv = txt("", 12.5f, Color.parseColor("#D6D6E2")).apply { setPadding(dp(10), dp(8), dp(10), dp(8)); background = roundedBg(Color.parseColor("#0B0B0F"), Color.parseColor("#2A2A36"), 6) }
        val progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100; visibility = View.GONE
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(10)).apply { topMargin = dp(10) }
        }
        val dlBtn = Button(this).apply { text = "Download & Install APK"; isEnabled = false }

        box.addView(verTv)
        box.addView(statusTv)
        box.addView(assetTv)
        box.addView(ScrollView(this).apply {
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(160))
            addView(notesTv)
        })
        box.addView(progress)
        box.addView(dlBtn)

        val dlg = AlertDialog.Builder(this)
            .setTitle("KomaDeck Update Center")
            .setView(box)
            .setNeutralButton("Open GitHub") { _, _ ->
                val u = lastUpdateInfo.htmlUrl.ifBlank { "https://github.com/${BuildConfig.GH_REPO}/releases" }
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(u)))
            }
            .setNegativeButton("Close", null)
            .show()

        fun populate(info: UpdateInfo) {
            if (!info.ok) {
                statusTv.text = info.error.ifBlank { "Could not check GitHub." }
                notesTv.text = "Check your internet connection or tap Open GitHub."
                return
            }
            statusTv.text = if (info.updateAvailable) "New release ${info.tagName} available (${info.publishedAt})"
            else "You are on the latest release (${info.tagName}, ${info.publishedAt})"
            statusTv.setTextColor(Color.parseColor("#7CE89B"))
            assetTv.text = if (info.assetName.isNotBlank()) "APK: ${info.assetName} · ${"%.2f".format(info.assetSize / 1048576.0)} MB · ${info.downloads} downloads"
            else "No .apk asset attached to latest release."
            notesTv.text = "${info.title}\n\n${info.body}"
            dlBtn.isEnabled = info.assetUrl.isNotBlank()
            dlBtn.text = if (info.updateAvailable) "Download & Install ${info.tagName}" else "Reinstall ${info.tagName}"
            dlBtn.setOnClickListener {
                dlBtn.isEnabled = false
                progress.visibility = View.VISIBLE
                statusTv.text = "Downloading ${info.assetName}..."
                scope.launch {
                    val err = KomaApi.downloadAndInstallApk(this@MainActivity, info.assetUrl, info.assetSize) { done, total ->
                        val pct = if (total > 0) ((done * 100) / total).toInt() else 0
                        progress.progress = pct
                        statusTv.text = "Downloading ${"%.2f".format(done / 1048576.0)} / ${"%.2f".format(total / 1048576.0)} MB ($pct%)"
                    }
                    if (err != null) {
                        statusTv.text = "Failed: $err"
                        statusTv.setTextColor(Color.parseColor("#FF7B7B"))
                        dlBtn.isEnabled = true
                    } else {
                        statusTv.text = "Installer launched!"
                        dlg.dismiss()
                    }
                }
            }
        }

        if (recheck) {
            scope.launch {
                val info = KomaApi.checkGitHubUpdate()
                lastUpdateInfo = info
                populate(info)
            }
        } else {
            populate(lastUpdateInfo)
        }
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }
}
