#ifndef UNICODE
#define UNICODE
#endif
#ifndef _UNICODE
#define _UNICODE
#endif
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#include <windows.h>
#include <d2d1.h>
#include <dwrite.h>
#include <wincodec.h>
#include <dwmapi.h>
#include <psapi.h>
#include <shellapi.h>

#pragma comment(lib, "ws2_32.lib")

#pragma comment(lib, "d2d1.lib")
#pragma comment(lib, "dwrite.lib")
#pragma comment(lib, "windowscodecs.lib")
#pragma comment(lib, "winhttp.lib")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "dwmapi.lib")
#pragma comment(lib, "psapi.lib")
#pragma comment(lib, "user32.lib")
#pragma comment(lib, "gdi32.lib")
#pragma comment(lib, "shell32.lib")

#include "api.hpp"
#include "hls_proxy.hpp"
#include "updater.hpp"
#include <algorithm>
#include <atomic>
#include <cmath>
#include <condition_variable>
#include <cstdio>
#include <deque>
#include <fstream>
#include <functional>
#include <future>
#include <list>
#include <map>
#include <mutex>
#include <queue>
#include <set>
#include <string>
#include <thread>
#include <vector>

namespace {

constexpr UINT WM_APP_IMG_READY   = WM_APP + 1;
constexpr UINT WM_APP_DATA_READY  = WM_APP + 2;
constexpr UINT WM_APP_STREAM_DONE = WM_APP + 3;
constexpr UINT_PTR TIMER_RAM_TICK = 1;
constexpr UINT_PTR TIMER_FF_FIND  = 2;
constexpr UINT_PTR TIMER_PLAY_TICK = 3;

constexpr float RAIL_W = 68.0f;
constexpr float TOP_SEARCH_H = 62.0f;
constexpr float BOTTOM_BAR_H = 38.0f;
constexpr float PLAYER_BAR_H = 88.0f;
constexpr float CARD_W = 154.0f;
constexpr float CARD_H = 230.0f;
constexpr float CARD_GAP = 14.0f;

template <typename T>
void safe_release(T*& p) { if (p) { p->Release(); p = nullptr; } }

D2D1_COLOR_F rgb(uint32_t hex, float a = 1.0f) {
    return D2D1::ColorF(
        ((hex >> 16) & 0xFF) / 255.0f,
        ((hex >> 8) & 0xFF) / 255.0f,
        (hex & 0xFF) / 255.0f, a);
}

std::string fmt_time(double sec) {
    if (sec < 0) sec = 0;
    int s = static_cast<int>(sec);
    int h = s / 3600, m = (s % 3600) / 60, r = s % 60;
    char buf[32];
    if (h > 0) std::snprintf(buf, sizeof(buf), "%d:%02d:%02d", h, m, r);
    else std::snprintf(buf, sizeof(buf), "%d:%02d", m, r);
    return buf;
}

std::wstring esc_ffplay_filter_path(const std::string& p) {
    std::string out;
    for (char c : p) {
        if (c == '\\') out.push_back('/');
        else if (c == ':') out += "\\:";
        else if (c == '\'') out += "\\'";
        else out.push_back(c);
    }
    return kd::to_wide(out);
}

/* ---------- Hitboxes ---------- */
enum class HitKind {
    None, Nav, PlayHero, DetailsHero, FavHero,
    MediaCard, ContinueCard, AlgoMode, JwFilter,
    SearchBox, SearchSubmit, QuickSearch,
    DetailPlay, DetailFav, DetailBack, DetailSeason, DetailEp, DetailSubToggle, DetailAudioToggle,
    PlayerBack, PlayerPause, PlayerBack10, PlayerFwd10, PlayerMute, PlayerCC, PlayerFull, PlayerStop, PlayerPrev, PlayerNext,
    PlayerScrub, PlayerVol, PlayerQualityBtn, PlayerAudioBtn, PlayerSubBtn, PlayerSpeedBtn, PlayerSkipIntro, PlayerPopupItem,
    PlayerSeasonBtn, PlayerEpisodeBtn,
    UpdateBtn, UpdateCheck, UpdateInstall, UpdateOpenWeb, UpdateClose,
    CastCard, CloseModal, RefreshBtn
};

struct HitBox {
    D2D1_RECT_F rect{};
    HitKind kind = HitKind::None;
    int idx = 0;
    std::string str;
};

/* ---------- Tiny In-Process Loopback M3U8 Server (active only during playback) ---------- */
class LoopbackM3u8 {
public:
    std::string start(const std::string& body) {
        stop();
        if (body.empty()) return {};
        WSADATA wd{};
        if (WSAStartup(MAKEWORD(2, 2), &wd) != 0) return {};
        wsa_ok = true;
        srv = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
        if (srv == INVALID_SOCKET) { stop(); return {}; }
        sockaddr_in addr{};
        addr.sin_family = AF_INET;
        addr.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
        addr.sin_port = 0;
        if (bind(srv, reinterpret_cast<sockaddr*>(&addr), sizeof(addr)) != 0 ||
            listen(srv, 4) != 0) {
            stop(); return {};
        }
        int len = sizeof(addr);
        if (getsockname(srv, reinterpret_cast<sockaddr*>(&addr), &len) != 0) {
            stop(); return {};
        }
        int port = ntohs(addr.sin_port);
        payload = body;
        running = true;
        thr = std::thread([this]() { serve_loop(); });
        return "http://127.0.0.1:" + std::to_string(port) + "/master.m3u8";
    }

    void stop() {
        running = false;
        if (srv != INVALID_SOCKET) {
            closesocket(srv);
            srv = INVALID_SOCKET;
        }
        if (thr.joinable()) thr.join();
        payload.clear();
        if (wsa_ok) { WSACleanup(); wsa_ok = false; }
    }

private:
    SOCKET srv = INVALID_SOCKET;
    std::atomic<bool> running{ false };
    std::thread thr;
    std::string payload;
    bool wsa_ok = false;

    void serve_loop() {
        while (running) {
            SOCKET cli = accept(srv, nullptr, nullptr);
            if (cli == INVALID_SOCKET) break;
            char req[1024];
            recv(cli, req, sizeof(req) - 1, 0);
            std::string resp = "HTTP/1.1 200 OK\r\nContent-Type: application/vnd.apple.mpegurl\r\nContent-Length: " +
                std::to_string(payload.size()) + "\r\nConnection: close\r\n\r\n" + payload;
            send(cli, resp.data(), static_cast<int>(resp.size()), 0);
            closesocket(cli);
        }
    }
};

/* ---------- Decoded Image Cache (Bounded LRU for tiny RAM!) ---------- */
struct DecodedRgba {
    int w = 0, h = 0;
    std::vector<uint8_t> pixels;
};

struct CachedBitmap {
    ID2D1Bitmap* bmp = nullptr;
    size_t bytes = 0;
};

class ImageManager {
public:
    HWND hwnd = nullptr;
    IWICImagingFactory* wic = nullptr;
    static constexpr size_t MAX_BITMAPS = 64;
    static constexpr size_t MAX_BYTES = 24 * 1024 * 1024;

    void start(HWND target) {
        hwnd = target;
        CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&wic));
        running = true;
        for (int i = 0; i < 6; ++i) workers.emplace_back([this]() { worker_loop(); });
    }

    void clear_pending() {
        std::lock_guard<std::mutex> lk(mtx);
        while (!req_queue.empty()) {
            inflight.erase(req_queue.front().key);
            req_queue.pop();
        }
    }

    void stop() {
        {
            std::lock_guard<std::mutex> lk(mtx);
            running = false;
        }
        cv.notify_all();
        for (auto& t : workers) if (t.joinable()) t.join();
        workers.clear();
        clear_gpu();
        safe_release(wic);
    }

    void clear_gpu() {
        for (auto& kv : bitmaps) safe_release(kv.second.bmp);
        bitmaps.clear();
        lru.clear();
        total_bytes = 0;
    }

    ID2D1Bitmap* get(ID2D1HwndRenderTarget* rt, const std::string& url, int max_w = 340) {
        if (url.empty() || !rt) return nullptr;
        std::string key = url + "#" + std::to_string(max_w);

        // Drain any newly decoded images into GPU bitmaps
        std::vector<std::pair<std::string, DecodedRgba>> ready;
        {
            std::lock_guard<std::mutex> lk(done_mtx);
            if (!decoded_queue.empty()) ready.swap(decoded_queue);
        }
        for (auto& item : ready) {
            if (item.second.w <= 0 || item.second.h <= 0) continue;
            ID2D1Bitmap* bmp = nullptr;
            D2D1_BITMAP_PROPERTIES props = D2D1::BitmapProperties(
                D2D1::PixelFormat(DXGI_FORMAT_B8G8R8A8_UNORM, D2D1_ALPHA_MODE_PREMULTIPLIED));
            if (SUCCEEDED(rt->CreateBitmap(D2D1::SizeU(item.second.w, item.second.h),
                item.second.pixels.data(), item.second.w * 4, props, &bmp)) && bmp) {
                size_t sz = static_cast<size_t>(item.second.w) * item.second.h * 4;
                insert_lru(item.first, bmp, sz);
            }
        }

        auto it = bitmaps.find(key);
        if (it != bitmaps.end()) {
            touch_lru(key);
            return it->second.bmp;
        }

        std::lock_guard<std::mutex> lk(mtx);
        if (inflight.count(key) || failed.count(key)) return nullptr;
        inflight.insert(key);
        req_queue.push({ key, url, max_w });
        cv.notify_one();
        return nullptr;
    }

private:
    struct Req { std::string key, url; int max_w; };
    std::atomic<bool> running{ false };
    std::vector<std::thread> workers;
    std::mutex mtx, done_mtx;
    std::condition_variable cv;
    std::queue<Req> req_queue;
    std::set<std::string> inflight, failed;
    std::vector<std::pair<std::string, DecodedRgba>> decoded_queue;

    std::map<std::string, CachedBitmap> bitmaps;
    std::list<std::string> lru;
    size_t total_bytes = 0;

    void touch_lru(const std::string& key) {
        lru.remove(key);
        lru.push_front(key);
    }

    void insert_lru(const std::string& key, ID2D1Bitmap* bmp, size_t sz) {
        auto old = bitmaps.find(key);
        if (old != bitmaps.end()) {
            total_bytes -= old->second.bytes;
            safe_release(old->second.bmp);
            lru.remove(key);
        }
        while ((bitmaps.size() >= MAX_BITMAPS || total_bytes + sz > MAX_BYTES) && !lru.empty()) {
            std::string ev = lru.back();
            lru.pop_back();
            auto eit = bitmaps.find(ev);
            if (eit != bitmaps.end()) {
                total_bytes -= eit->second.bytes;
                safe_release(eit->second.bmp);
                bitmaps.erase(eit);
            }
        }
        bitmaps[key] = { bmp, sz };
        lru.push_front(key);
        total_bytes += sz;
    }

    DecodedRgba decode_bytes(const std::string& bytes, int max_w) {
        DecodedRgba out;
        if (bytes.empty()) return out;
        IWICImagingFactory* local_wic = nullptr;
        CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&local_wic));
        if (!local_wic) return out;

        IWICStream* stream = nullptr;
        IWICBitmapDecoder* dec = nullptr;
        IWICBitmapFrameDecode* frame = nullptr;
        IWICFormatConverter* conv = nullptr;
        IWICBitmapScaler* scaler = nullptr;

        if (SUCCEEDED(local_wic->CreateStream(&stream)) &&
            SUCCEEDED(stream->InitializeFromMemory(reinterpret_cast<BYTE*>(const_cast<char*>(bytes.data())), static_cast<DWORD>(bytes.size()))) &&
            SUCCEEDED(local_wic->CreateDecoderFromStream(stream, nullptr, WICDecodeMetadataCacheOnDemand, &dec)) &&
            SUCCEEDED(dec->GetFrame(0, &frame))) {
            UINT w = 0, h = 0;
            frame->GetSize(&w, &h);
            IWICBitmapSource* src = frame;
            if (w > static_cast<UINT>(max_w) && max_w > 0) {
                UINT nh = std::max(1u, static_cast<UINT>(static_cast<uint64_t>(h) * max_w / w));
                if (SUCCEEDED(local_wic->CreateBitmapScaler(&scaler)) &&
                    SUCCEEDED(scaler->Initialize(frame, static_cast<UINT>(max_w), nh, WICBitmapInterpolationModeFant))) {
                    src = scaler;
                    w = static_cast<UINT>(max_w);
                    h = nh;
                }
            }
            if (w > 0 && h > 0 && SUCCEEDED(local_wic->CreateFormatConverter(&conv)) &&
                SUCCEEDED(conv->Initialize(src, GUID_WICPixelFormat32bppPBGRA, WICBitmapDitherTypeNone, nullptr, 0.0, WICBitmapPaletteTypeCustom))) {
                out.w = static_cast<int>(w);
                out.h = static_cast<int>(h);
                out.pixels.resize(static_cast<size_t>(w) * h * 4);
                conv->CopyPixels(nullptr, w * 4, static_cast<UINT>(out.pixels.size()), out.pixels.data());
            }
        }
        safe_release(scaler);
        safe_release(conv);
        safe_release(frame);
        safe_release(dec);
        safe_release(stream);
        safe_release(local_wic);
        return out;
    }

    void worker_loop() {
        CoInitializeEx(nullptr, COINIT_MULTITHREADED);
        for (;;) {
            Req r;
            {
                std::unique_lock<std::mutex> lk(mtx);
                cv.wait(lk, [&]() { return !running || !req_queue.empty(); });
                if (!running && req_queue.empty()) break;
                r = std::move(req_queue.front());
                req_queue.pop();
            }
            std::string hdrs;
            if (r.url.find("wikimedia.org") != std::string::npos || r.url.find("wikipedia.org") != std::string::npos) {
                hdrs = "User-Agent: KomaDeck/1.0 (local native app)\r\nReferer: https://en.wikipedia.org/\r\n";
            } else if (r.url.find("justwatch.com") != std::string::npos) {
                hdrs = "Referer: https://www.justwatch.com/\r\n";
            } else if (r.url.find("zanix.tr") != std::string::npos) {
                hdrs = "Referer: https://zanix.tr/\r\n";
            }
            auto resp = kd::http_get(r.url, hdrs, 3 * 1024 * 1024);
            DecodedRgba img;
            if (resp.ok()) img = decode_bytes(resp.body, r.max_w);
            {
                std::lock_guard<std::mutex> lk(mtx);
                inflight.erase(r.key);
                if (img.w <= 0) failed.insert(r.key);
            }
            if (img.w > 0) {
                {
                    std::lock_guard<std::mutex> lk(done_mtx);
                    decoded_queue.push_back({ r.key, std::move(img) });
                }
                if (hwnd) PostMessageW(hwnd, WM_APP_IMG_READY, 0, 0);
            }
        }
        CoUninitialize();
    }
};

/* ---------- Application State ---------- */
enum class View { Home, Search, Movies, Anime, Library, Detail, Watch };

struct App {
    HWND hwnd = nullptr;
    ID2D1Factory* d2d = nullptr;
    IDWriteFactory* dw = nullptr;
    ID2D1HwndRenderTarget* rt = nullptr;
    ID2D1SolidColorBrush* br = nullptr;

    IDWriteTextFormat* f_brand = nullptr;
    IDWriteTextFormat* f_hero = nullptr;
    IDWriteTextFormat* f_h2 = nullptr;
    IDWriteTextFormat* f_body = nullptr;
    IDWriteTextFormat* f_body_b = nullptr;
    IDWriteTextFormat* f_small = nullptr;
    IDWriteTextFormat* f_small_b = nullptr;
    IDWriteTextFormat* f_mono = nullptr;

    ImageManager imgs;
    kd::ParallelHlsProxy hls_proxy;
    kd::PlayerPrefs prefs;
    kd::UpdateInfo update_info;
    bool update_modal_open = false;
    bool update_checking = false;
    bool update_downloading = false;
    double update_dl_progress = 0.0;
    int64_t update_dl_done = 0;
    int64_t update_dl_total = 0;
    std::string update_status_text;
    std::string player_popup; // "", "quality", "audio", "sub", "speed"
    WINDOWPLACEMENT saved_wp{ sizeof(WINDOWPLACEMENT) };
    LONG_PTR saved_style = 0;
    LONG_PTR saved_exstyle = 0;
    bool is_os_fullscreen = false;
    HANDLE job = nullptr; // Kill ffplay automatically if app dies

    View view = View::Home;
    View prev_view = View::Home;
    float scroll_y = 0.0f;
    float max_scroll_y = 0.0f;
    POINT mouse{ -1, -1 };
    float win_w = 1280.0f, win_h = 800.0f;
    double ram_mb = 0.0;
    std::vector<HitBox> hits;

    // Catalog data
    kd::ProfileState profile;
    std::vector<kd::MediaItem> jw_popular;
    std::vector<kd::MediaItem> jw_movies;
    std::vector<kd::MediaItem> jw_shows;
    std::vector<kd::MediaItem> anime_home;
    std::vector<kd::MediaItem> for_you;
    std::vector<kd::MediaItem> search_results;
    std::string algo_mode = "balanced";
    std::string jw_filter = "ALL";
    std::string search_text;
    bool search_focused = false;
    std::string status_msg = "Loading catalog...";
    std::atomic<int> data_gen{ 0 };

    // Detail & Watch state
    kd::MediaItem detail_item;
    std::vector<kd::SeasonItem> detail_seasons;
    std::vector<kd::EpisodeItem> detail_anime_eps;
    kd::RichMeta detail_rich;
    int detail_season_idx = 0;
    int detail_ep_idx = 0;
    std::string detail_audio = "sub"; // "sub" | "dub" | "eng"
    bool detail_subs = true;
    bool detail_loading = false;
    std::string detail_error;

    // Modal state (cast bio)
    bool modal_open = false;
    std::string modal_title;
    std::string modal_sub;
    std::string modal_body;
    std::string modal_img;

    // Embedded ffplay state
    PROCESS_INFORMATION ff_pi{};
    HWND ff_hwnd = nullptr;
    bool playing = false;
    bool paused = false;
    bool muted = false;
    bool fullscreen = false;
    bool stream_loading = false;
    std::string stream_error;
    kd::StreamInfo active_stream;
    std::string temp_sub_path;
    double play_pos_sec = 0.0;
    double play_duration_sec = 0.0;
    int64_t play_tick_ms = 0;
    D2D1_RECT_F video_rect{};
    int ff_find_tries = 0;
    std::mutex data_mtx;
    std::vector<std::function<void()>> main_queue;

    void post_main(std::function<void()> fn) {
        {
            std::lock_guard<std::mutex> lk(data_mtx);
            main_queue.push_back(std::move(fn));
        }
        if (hwnd) PostMessageW(hwnd, WM_APP_DATA_READY, 0, 0);
    }

    void update_ram() {
        PROCESS_MEMORY_COUNTERS pmc{};
        if (GetProcessMemoryInfo(GetCurrentProcess(), &pmc, sizeof(pmc))) {
            ram_mb = pmc.WorkingSetSize / (1024.0 * 1024.0);
        }
        // Also add child ffplay working set if active so display stays honest
        if (playing && ff_pi.hProcess) {
            PROCESS_MEMORY_COUNTERS fpmc{};
            if (GetProcessMemoryInfo(ff_pi.hProcess, &fpmc, sizeof(fpmc))) {
                // Keep app ram_mb as KomaDeck.exe only; display separately when playing
            }
        }
    }

    void set_fullscreen(bool on) {
        player_popup.clear();
        if (on == is_os_fullscreen) {
            fullscreen = on;
            position_ffplay();
            return;
        }
        fullscreen = on;
        if (on) {
            saved_wp.length = sizeof(WINDOWPLACEMENT);
            GetWindowPlacement(hwnd, &saved_wp);
            saved_style = GetWindowLongPtrW(hwnd, GWL_STYLE);
            saved_exstyle = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            MONITORINFO mi{ sizeof(mi) };
            GetMonitorInfoW(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST), &mi);
            SetWindowLongPtrW(hwnd, GWL_STYLE, (saved_style & ~WS_OVERLAPPEDWINDOW) | WS_POPUP | WS_VISIBLE | WS_CLIPCHILDREN);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, saved_exstyle & ~(WS_EX_DLGMODALFRAME | WS_EX_CLIENTEDGE | WS_EX_STATICEDGE));
            int mw = mi.rcMonitor.right - mi.rcMonitor.left;
            int mh = mi.rcMonitor.bottom - mi.rcMonitor.top;
            SetWindowPos(hwnd, HWND_TOP, mi.rcMonitor.left, mi.rcMonitor.top, mw, mh,
                SWP_FRAMECHANGED | SWP_SHOWWINDOW | SWP_NOCOPYBITS);
            win_w = static_cast<float>(mw);
            win_h = static_cast<float>(mh);
            is_os_fullscreen = true;
        } else {
            SetWindowLongPtrW(hwnd, GWL_STYLE, saved_style ? saved_style : (WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN));
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, saved_exstyle);
            if (saved_wp.length == sizeof(WINDOWPLACEMENT)) {
                SetWindowPlacement(hwnd, &saved_wp);
            }
            SetWindowPos(hwnd, nullptr, 0, 0, 0, 0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_FRAMECHANGED | SWP_SHOWWINDOW | SWP_NOCOPYBITS);
            RECT cr{}; GetClientRect(hwnd, &cr);
            win_w = static_cast<float>(std::max<LONG>(1, cr.right));
            win_h = static_cast<float>(std::max<LONG>(1, cr.bottom));
            is_os_fullscreen = false;
        }
        position_ffplay();
        if (playing && active_stream.ok() && view == View::Watch) {
            launch_ffplay(active_stream, play_pos_sec, true);
        }
        RedrawWindow(hwnd, nullptr, nullptr, RDW_INVALIDATE | RDW_UPDATENOW | RDW_ALLCHILDREN);
    }

    void trigger_update_check(bool open_modal = false) {
        if (open_modal) {
            update_modal_open = true;
            InvalidateRect(hwnd, nullptr, FALSE);
        }
        if (update_checking || update_downloading) return;
        update_checking = true;
        update_status_text = "Checking GitHub Releases...";
        InvalidateRect(hwnd, nullptr, FALSE);
        std::thread([this]() {
            kd::UpdateInfo ui = kd::check_github_update();
            post_main([this, ui]() {
                update_checking = false;
                update_info = ui;
                if (!ui.ok) update_status_text = ui.error;
                else if (ui.update_available) update_status_text = "Update available: " + ui.tag_name;
                else update_status_text = "You are on the latest version (v" + std::string(kd::APP_VERSION) + ").";
                InvalidateRect(hwnd, nullptr, FALSE);
            });
        }).detach();
    }

    void start_update_download() {
        if (update_downloading || !update_info.ok || update_info.asset_url.empty()) return;
        update_downloading = true;
        update_dl_progress = 0.0;
        update_dl_done = 0;
        update_dl_total = update_info.asset_size;
        update_status_text = "Downloading " + update_info.asset_name + "...";
        InvalidateRect(hwnd, nullptr, FALSE);

        std::string url = update_info.asset_url;
        int64_t expected = update_info.asset_size;
        std::thread([this, url, expected]() {
            wchar_t tmp_dir[MAX_PATH]{};
            GetTempPathW(MAX_PATH, tmp_dir);
            std::wstring dest = std::wstring(tmp_dir) + L"KomaDeck-update.exe";
            std::string err;
            int64_t last_post = 0;
            bool ok = kd::download_file_progress(url, dest, expected, [&](int64_t done, int64_t total) {
                int64_t t = kd::now_ms();
                if (t - last_post >= 120 || (total > 0 && done >= total)) {
                    last_post = t;
                    post_main([this, done, total]() {
                        update_dl_done = done;
                        update_dl_total = total;
                        update_dl_progress = (total > 0) ? std::min(1.0, static_cast<double>(done) / total) : 0.0;
                        InvalidateRect(hwnd, nullptr, FALSE);
                    });
                }
            }, err);
            post_main([this, ok, dest, err]() {
                update_downloading = false;
                if (!ok) {
                    update_status_text = "Update failed: " + err;
                    InvalidateRect(hwnd, nullptr, FALSE);
                    return;
                }
                update_status_text = "Installing update & restarting...";
                InvalidateRect(hwnd, nullptr, FALSE);
                stop_ffplay(true);
                if (kd::launch_self_update_bat(dest)) {
                    PostMessageW(hwnd, WM_CLOSE, 0, 0);
                } else {
                    update_status_text = "Could not launch updater script.";
                    InvalidateRect(hwnd, nullptr, FALSE);
                }
            });
        }).detach();
    }

    std::string active_proxy_url;
    void stop_ffplay(bool save_progress = true, bool keep_proxy = false) {
        if (ff_pi.hProcess && save_progress && play_pos_sec >= 2.0) {
            kd::ProgressItem pi;
            pi.anime_id = (detail_item.kind == "jw") ? ("jw:" + detail_item.id) : detail_item.id;
            pi.title = detail_item.title;
            pi.poster = detail_item.poster;
            if (detail_item.kind == "jw") {
                if (detail_item.type == "SHOW" && !detail_seasons.empty()) {
                    const auto& s = detail_seasons[std::min(detail_season_idx, static_cast<int>(detail_seasons.size()) - 1)];
                    if (!s.episodes.empty()) {
                        const auto& e = s.episodes[std::min(detail_ep_idx, static_cast<int>(s.episodes.size()) - 1)];
                        pi.season_num = s.number;
                        pi.episode_num = e.number;
                        pi.episode_title = e.title;
                        pi.episode_id = "jw:" + detail_item.id + ":s" + std::to_string(s.number) + ":e" + std::to_string(e.number);
                        if (e.runtime > 0) pi.duration = e.runtime * 60.0;
                    }
                } else {
                    pi.episode_id = "jw:" + detail_item.id + ":movie";
                    pi.episode_num = 1;
                    pi.episode_title = detail_item.title;
                    if (detail_item.runtime > 0) pi.duration = detail_item.runtime * 60.0;
                }
            } else if (!detail_anime_eps.empty()) {
                const auto& e = detail_anime_eps[std::min(detail_ep_idx, static_cast<int>(detail_anime_eps.size()) - 1)];
                pi.episode_id = e.id;
                pi.episode_num = e.number;
                pi.episode_title = e.title;
                pi.audio_type = detail_audio;
            }
            pi.current_time = play_pos_sec;
            if (!pi.anime_id.empty() && !pi.episode_id.empty()) {
                kd::save_profile_progress(profile, pi);
            }
        }
        KillTimer(hwnd, TIMER_FF_FIND);
        KillTimer(hwnd, TIMER_PLAY_TICK);
        if (ff_hwnd && IsWindow(ff_hwnd)) {
            ShowWindow(ff_hwnd, SW_HIDE);
        }
        if (ff_pi.hProcess) {
            TerminateProcess(ff_pi.hProcess, 0);
            WaitForSingleObject(ff_pi.hProcess, 600);
            CloseHandle(ff_pi.hProcess);
            if (ff_pi.hThread) CloseHandle(ff_pi.hThread);
        }
        ff_pi = {};
        ff_hwnd = nullptr;
        playing = false;
        paused = false;
        player_popup.clear();
        if (!keep_proxy) {
            hls_proxy.stop();
            active_proxy_url.clear();
        }
        if (is_os_fullscreen && view != View::Watch) set_fullscreen(false);
        else if (!keep_proxy) fullscreen = false;
        if (!temp_sub_path.empty()) {
            DeleteFileW(kd::to_wide(temp_sub_path).c_str());
            temp_sub_path.clear();
        }
    }

    void position_ffplay() {
        float drawer_h = player_popup.empty() ? 0.0f : 44.0f;
        if (fullscreen) {
            video_rect = D2D1::RectF(0, 0, win_w, std::max(80.0f, win_h - PLAYER_BAR_H - drawer_h));
        } else {
            video_rect = D2D1::RectF(RAIL_W + 16, 56.0f, std::max(RAIL_W + 116.0f, win_w - 16),
                std::max(136.0f, win_h - PLAYER_BAR_H - drawer_h - 6));
        }
        if (!ff_hwnd || !IsWindow(ff_hwnd)) return;
        if (view != View::Watch) {
            ShowWindow(ff_hwnd, SW_HIDE);
            return;
        }
        int x = static_cast<int>(video_rect.left);
        int y = static_cast<int>(video_rect.top);
        int w = std::max(100, static_cast<int>(video_rect.right - video_rect.left));
        int h = std::max(80, static_cast<int>(video_rect.bottom - video_rect.top));
        SetWindowPos(ff_hwnd, HWND_TOP, x, y, w, h, SWP_SHOWWINDOW | SWP_NOACTIVATE | SWP_NOCOPYBITS);
    }

    void send_ffplay_key(WORD vk) {
        if (!ff_hwnd || !IsWindow(ff_hwnd)) return;
        PostMessageW(ff_hwnd, WM_KEYDOWN, vk, 0);
        PostMessageW(ff_hwnd, WM_KEYUP, vk, 0);
    }

    void launch_ffplay(const kd::StreamInfo& st, double start_sec, bool reuse_proxy = false) {
        bool keep_full = fullscreen;
        stop_ffplay(false, reuse_proxy);
        fullscreen = keep_full;
        active_stream = st;
        play_pos_sec = std::max(0.0, start_sec);
        play_tick_ms = kd::now_ms();
        paused = false;
        stream_error.clear();

        // Compute known duration for scrubber
        play_duration_sec = 0.0;
        if (detail_item.kind == "jw") {
            if (detail_item.type == "SHOW" && !detail_seasons.empty()) {
                const auto& s = detail_seasons[std::min(detail_season_idx, static_cast<int>(detail_seasons.size()) - 1)];
                if (!s.episodes.empty()) {
                    const auto& e = s.episodes[std::min(detail_ep_idx, static_cast<int>(s.episodes.size()) - 1)];
                    if (e.runtime > 0) play_duration_sec = e.runtime * 60.0;
                }
            }
            if (play_duration_sec <= 0 && detail_item.runtime > 0) play_duration_sec = detail_item.runtime * 60.0;
        } else {
            play_duration_sec = 24.0 * 60.0;
        }

        // Resolve selected subtitle track URL
        std::string chosen_sub_url = st.sub_url;
        if (!st.subtitles.empty()) {
            for (const auto& so : st.subtitles) {
                if (kd::to_lower(so.label).find(kd::to_lower(prefs.sub_lang)) != std::string::npos) {
                    chosen_sub_url = so.url;
                    break;
                }
            }
        }

        // Download VTT subtitle locally if enabled
        std::string vf_chain;
        if (std::abs(prefs.speed - 1.0) > 0.01) {
            char spb[48];
            std::snprintf(spb, sizeof(spb), "setpts=PTS/%.3f", prefs.speed);
            vf_chain = spb;
        }
        if (detail_subs && prefs.subs_enabled && !chosen_sub_url.empty()) {
            auto sr = kd::http_get(chosen_sub_url, "Referer: " + st.referer + "\r\n", 2 * 1024 * 1024);
            if (sr.ok() && sr.body.size() > 16) {
                wchar_t tmp_dir[MAX_PATH]{};
                GetTempPathW(MAX_PATH, tmp_dir);
                std::wstring wpath = std::wstring(tmp_dir) + L"komadeck_sub.vtt";
                temp_sub_path = kd::to_utf8(wpath);
                std::ofstream ofs(wpath, std::ios::binary | std::ios::trunc);
                ofs.write(sr.body.data(), static_cast<std::streamsize>(sr.body.size()));
                ofs.close();
                if (!vf_chain.empty()) vf_chain += ",";
                vf_chain += "subtitles='" + kd::to_utf8(esc_ffplay_filter_path(temp_sub_path)) +
                    "':force_style='FontName=Segoe UI,FontSize=" + std::to_string(std::max(12, prefs.sub_size)) +
                    ",PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BackColour=&H00000000,BorderStyle=1,Outline=2,Shadow=1,MarginV=42'";
            }
        }
        std::wstring vf_arg = vf_chain.empty() ? L"" : (L" -vf \"" + kd::to_wide(vf_chain) + L"\"");

        std::wstring af_arg;
        if (std::abs(prefs.speed - 1.0) > 0.01) {
            char ab[48];
            std::snprintf(ab, sizeof(ab), "atempo=%.2f", std::max(0.5, std::min(2.0, prefs.speed)));
            af_arg = L" -af \"" + kd::to_wide(ab) + L"\"";
        }

        // Start or reuse parallel prefetching HLS loopback proxy
        std::string play_url = st.hls_url;
        if (reuse_proxy && !active_proxy_url.empty()) {
            play_url = active_proxy_url;
        } else {
            std::string sel_m3u8 = kd::build_selected_m3u8(st, prefs.quality, detail_item.kind == "jw" ? prefs.audio_lang : "eng");
            if (!sel_m3u8.empty()) {
                std::string lb = hls_proxy.start(sel_m3u8, st.referer, st.origin);
                if (!lb.empty()) { play_url = lb; active_proxy_url = lb; }
            }
        }

        std::wstring hdrs = L"Referer: " + kd::to_wide(st.referer) + L"\r\nUser-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36\r\n";
        if (!st.origin.empty()) hdrs += L"Origin: " + kd::to_wide(st.origin) + L"\r\n";

        int vw = std::max(320, static_cast<int>(video_rect.right - video_rect.left));
        int vh = std::max(180, static_cast<int>(video_rect.bottom - video_rect.top));

        std::wstring cmd = L"ffplay.exe -noborder -autoexit -loglevel quiet -window_title KomaDeckVideo";
        cmd += L" -x " + std::to_wstring(vw) + L" -y " + std::to_wstring(vh);
        cmd += L" -left -3200 -top -3200";
        cmd += L" -allowed_extensions ALL -fflags +discardcorrupt+genpts -framedrop -sync audio -probesize 500000 -analyzeduration 1500000";
        cmd += L" -volume " + std::to_wstring(muted ? 0 : std::max(0, std::min(100, prefs.volume)));
        if (start_sec > 2.0) {
            cmd += L" -ss " + std::to_wstring(static_cast<int>(start_sec));
        }
        if (play_url == st.hls_url) cmd += L" -headers \"" + hdrs + L"\"";
        cmd += vf_arg;
        cmd += af_arg;
        cmd += L" \"" + kd::to_wide(play_url) + L"\"";

        STARTUPINFOW si{};
        si.cb = sizeof(si);
        si.dwFlags = STARTF_USESHOWWINDOW;
        si.wShowWindow = SW_SHOWNOACTIVATE;

        std::vector<wchar_t> cmd_buf(cmd.begin(), cmd.end());
        cmd_buf.push_back(L'\0');
        BOOL ok = CreateProcessW(nullptr, cmd_buf.data(), nullptr, nullptr, FALSE,
            CREATE_NO_WINDOW, nullptr, nullptr, &si, &ff_pi);
        if (!ok) {
            stream_error = "Could not launch ffplay.exe (ensure ffmpeg/ffplay is on PATH).";
            InvalidateRect(hwnd, nullptr, FALSE);
            return;
        }
        if (job) AssignProcessToJobObject(job, ff_pi.hProcess);
        playing = true;
        ff_find_tries = 0;
        SetTimer(hwnd, TIMER_FF_FIND, 60, nullptr);
        SetTimer(hwnd, TIMER_PLAY_TICK, 500, nullptr);
        InvalidateRect(hwnd, nullptr, FALSE);
    }

    void start_playback(double start_sec = -1.0) {
        if (detail_loading) return;
        view = View::Watch;
        scroll_y = 0;
        stream_loading = true;
        stream_error.clear();
        stop_ffplay(false);

        // Find resume time if not explicitly passed
        if (start_sec < 0.0) {
            start_sec = 0.0;
            std::string key = (detail_item.kind == "jw") ? ("jw:" + detail_item.id) : detail_item.id;
            for (const auto& pr : profile.progress) {
                if (pr.anime_id == key) {
                    if (detail_item.kind == "jw" && detail_item.type == "SHOW" && !detail_seasons.empty()) {
                        const auto& s = detail_seasons[std::min(detail_season_idx, static_cast<int>(detail_seasons.size()) - 1)];
                        if (!s.episodes.empty()) {
                            const auto& e = s.episodes[std::min(detail_ep_idx, static_cast<int>(s.episodes.size()) - 1)];
                            if (pr.season_num == s.number && pr.episode_num == e.number) start_sec = pr.current_time;
                        }
                    } else if (detail_item.kind == "jw") {
                        start_sec = pr.current_time;
                    } else if (!detail_anime_eps.empty()) {
                        const auto& e = detail_anime_eps[std::min(detail_ep_idx, static_cast<int>(detail_anime_eps.size()) - 1)];
                        if (pr.episode_id == e.id) start_sec = pr.current_time;
                    }
                    break;
                }
            }
        }

        kd::MediaItem item = detail_item;
        int season_num = 1, ep_num = 1;
        std::string ep_id;
        std::string audio = detail_audio;
        if (item.kind == "jw" && item.type == "SHOW" && !detail_seasons.empty()) {
            const auto& s = detail_seasons[std::min(detail_season_idx, static_cast<int>(detail_seasons.size()) - 1)];
            if (!s.episodes.empty()) {
                const auto& e = s.episodes[std::min(detail_ep_idx, static_cast<int>(s.episodes.size()) - 1)];
                season_num = s.number; ep_num = e.number;
            }
        } else if (item.kind == "anime" && !detail_anime_eps.empty()) {
            const auto& e = detail_anime_eps[std::min(detail_ep_idx, static_cast<int>(detail_anime_eps.size()) - 1)];
            ep_id = e.id;
        }
        int my_gen = ++data_gen;
        std::thread([this, my_gen, item, season_num, ep_num, ep_id, audio, start_sec]() {
            kd::StreamInfo st = (item.kind == "jw")
                ? kd::resolve_cinema_stream(item.type, item.tmdb_id, season_num, ep_num, true, item.imdb_id)
                : kd::resolve_anime_stream(ep_id, audio == "dub" ? "dub" : "sub");
            post_main([this, my_gen, st, start_sec]() {
                if (my_gen != data_gen.load() || view != View::Watch) return;
                stream_loading = false;
                if (st.ok()) {
                    // Ensure video_rect is computed before spawning
                    video_rect = D2D1::RectF(RAIL_W + 24, 62, win_w - 24, std::max(280.0f, win_h - PLAYER_BAR_H - 10));
                    launch_ffplay(st, start_sec);
                } else {
                    stream_error = st.error.empty() ? "Stream unavailable." : st.error;
                }
                InvalidateRect(hwnd, nullptr, FALSE);
            });
        }).detach();
        InvalidateRect(hwnd, nullptr, FALSE);
    }

    void open_item_detail(const kd::MediaItem& item, bool auto_play = false, int target_s = -1, int target_e = -1) {
        if (view == View::Watch) stop_ffplay(true);
        prev_view = (view == View::Detail || view == View::Watch) ? prev_view : view;
        detail_item = item;
        detail_seasons.clear();
        detail_anime_eps.clear();
        detail_rich = {};
        detail_season_idx = 0;
        detail_ep_idx = 0;
        detail_loading = true;
        detail_error.clear();
        detail_audio = (item.kind == "jw") ? "eng" : "sub";
        scroll_y = 0;
        view = auto_play ? View::Watch : View::Detail;
        stream_loading = auto_play;
        stream_error.clear();

        int my_gen = ++data_gen;
        std::thread([this, my_gen, item, auto_play, target_s, target_e]() {
            if (item.kind == "jw") {
                auto [full_m, seas] = kd::fetch_jw_details_and_seasons(item.id);
                if (full_m.id.empty()) full_m = item;
                post_main([this, my_gen, full_m, seas, auto_play, target_s, target_e]() {
                    if (my_gen != data_gen.load()) return;
                    detail_item = full_m;
                    detail_seasons = seas;
                    detail_loading = false;
                    if (target_s > 0) {
                        for (size_t i = 0; i < seas.size(); ++i) {
                            if (seas[i].number == target_s) {
                                detail_season_idx = static_cast<int>(i);
                                for (size_t j = 0; j < seas[i].episodes.size(); ++j) {
                                    if (seas[i].episodes[j].number == target_e) { detail_ep_idx = static_cast<int>(j); break; }
                                }
                                break;
                            }
                        }
                    }
                    if (auto_play) start_playback(-1.0);
                    else if (detail_item.kind == "jw" && !detail_item.tmdb_id.empty()) {
                        // Pre-warm first episode / movie stream in background so Play Now is instant!
                        std::string ty = detail_item.type, tid = detail_item.tmdb_id, iid = detail_item.imdb_id;
                        int s0 = detail_seasons.empty() ? 1 : detail_seasons[0].number;
                        int e0 = (detail_seasons.empty() || detail_seasons[0].episodes.empty()) ? 1 : detail_seasons[0].episodes[0].number;
                        std::thread([ty, tid, s0, e0, iid]() { kd::resolve_cinema_stream(ty, tid, s0, e0, true, iid); }).detach();
                    }
                    InvalidateRect(hwnd, nullptr, FALSE);
                });
                // Load cast/awards/directors asynchronously so they NEVER block detail or playback!
                kd::RichMeta rm = kd::fetch_rich_meta(full_m);
                post_main([this, my_gen, rm]() {
                    if (my_gen != data_gen.load()) return;
                    detail_rich = rm;
                    InvalidateRect(hwnd, nullptr, FALSE);
                });
            } else {
                auto eps = kd::fetch_anime_episodes(item.id);
                post_main([this, my_gen, eps, auto_play, target_e]() {
                    if (my_gen != data_gen.load()) return;
                    detail_anime_eps = eps;
                    detail_loading = false;
                    if (target_e > 0) {
                        for (size_t i = 0; i < eps.size(); ++i) {
                            if (eps[i].number == target_e) { detail_ep_idx = static_cast<int>(i); break; }
                        }
                    }
                    if (auto_play) start_playback(-1.0);
                    else if (detail_item.kind == "jw" && !detail_item.tmdb_id.empty()) {
                        // Pre-warm first episode / movie stream in background so Play Now is instant!
                        std::string ty = detail_item.type, tid = detail_item.tmdb_id, iid = detail_item.imdb_id;
                        int s0 = detail_seasons.empty() ? 1 : detail_seasons[0].number;
                        int e0 = (detail_seasons.empty() || detail_seasons[0].episodes.empty()) ? 1 : detail_seasons[0].episodes[0].number;
                        std::thread([ty, tid, s0, e0, iid]() { kd::resolve_cinema_stream(ty, tid, s0, e0, true, iid); }).detach();
                    }
                    InvalidateRect(hwnd, nullptr, FALSE);
                });
            }
        }).detach();
        InvalidateRect(hwnd, nullptr, FALSE);
    }

    void refresh_for_you() {
        for_you = kd::rank_for_you(jw_popular, anime_home, profile, algo_mode);
    }

    void load_initial_catalog() {
        profile = kd::load_profile_state();
        prefs = kd::load_player_prefs();
        detail_subs = prefs.subs_enabled;
        status_msg = "Loading Movies, TV & Anime...";
        trigger_update_check(false);
        std::thread([this]() {
            auto f_pop = std::async(std::launch::async, []() { return kd::fetch_jw_popular("ALL", 24); });
            auto f_mov = std::async(std::launch::async, []() { return kd::fetch_jw_popular("MOVIE", 20); });
            auto f_shw = std::async(std::launch::async, []() { return kd::fetch_jw_popular("SHOW", 20); });
            auto f_ani = std::async(std::launch::async, []() { return kd::fetch_anime_trending(16); });
            auto jw_pop = f_pop.get();
            auto jw_mov = f_mov.get();
            auto jw_shw = f_shw.get();
            auto an_tr = f_ani.get();
            post_main([this, jw_pop, jw_mov, jw_shw, an_tr]() {
                jw_popular = jw_pop;
                jw_movies = jw_mov;
                jw_shows = jw_shw;
                anime_home = an_tr;
                refresh_for_you();
                status_msg.clear();
                InvalidateRect(hwnd, nullptr, FALSE);
            });
        }).detach();
    }

    void run_search() {
        std::string q = search_text;
        while (!q.empty() && q.front() == ' ') q.erase(q.begin());
        while (!q.empty() && q.back() == ' ') q.pop_back();
        if (q.empty()) return;
        status_msg = "Searching \"" + q + "\"...";
        int my_gen = ++data_gen;
        std::thread([this, my_gen, q]() {
            auto f_jw = std::async(std::launch::async, [q]() { return kd::fetch_jw_search(q, 16); });
            auto f_an = std::async(std::launch::async, [q]() { return kd::fetch_anime_search(q, 12); });
            auto jw = f_jw.get();
            auto an = f_an.get();
            std::vector<kd::MediaItem> merged;
            size_t mx = std::max(jw.size(), an.size());
            for (size_t i = 0; i < mx; ++i) {
                if (i < jw.size()) merged.push_back(jw[i]);
                if (i < an.size()) merged.push_back(an[i]);
            }
            post_main([this, my_gen, merged, q]() {
                if (my_gen != data_gen.load()) return;
                search_results = merged;
                status_msg = merged.empty() ? ("No matches for \"" + q + "\"") : "";
                scroll_y = 0;
                InvalidateRect(hwnd, nullptr, FALSE);
            });
        }).detach();
        InvalidateRect(hwnd, nullptr, FALSE);
    }

    void switch_view(View next) {
        if (view == View::Watch && next != View::Watch) {
            stop_ffplay(true);
            if (is_os_fullscreen) set_fullscreen(false);
        }
        imgs.clear_pending();
        modal_open = false;
        player_popup.clear();
        search_focused = (next == View::Search);
        view = next;
        scroll_y = 0;
        if (next == View::Home) refresh_for_you();
        InvalidateRect(hwnd, nullptr, FALSE);
    }

    bool is_fav(const kd::MediaItem& m) const {
        std::string k = (m.kind == "jw") ? ("jw:" + m.id) : m.id;
        for (const auto& f : profile.favorites) {
            std::string fk = (f.kind == "jw") ? ("jw:" + f.id) : f.id;
            if (fk == k) return true;
        }
        return false;
    }

    /* ---------- Direct2D Helpers ---------- */
    void fill_rect(D2D1_RECT_F r, uint32_t hex, float a = 1.0f, float radius = 0.0f) {
        br->SetColor(rgb(hex, a));
        if (radius > 0.0f) rt->FillRoundedRectangle(D2D1::RoundedRect(r, radius, radius), br);
        else rt->FillRectangle(r, br);
    }

    void fill_vgrad(D2D1_RECT_F r, uint32_t top_hex, float top_a, uint32_t bot_hex, float bot_a) {
        D2D1_GRADIENT_STOP stops[2] = {
            { 0.0f, rgb(top_hex, top_a) },
            { 1.0f, rgb(bot_hex, bot_a) },
        };
        ID2D1GradientStopCollection* sc = nullptr;
        ID2D1LinearGradientBrush* lg = nullptr;
        if (SUCCEEDED(rt->CreateGradientStopCollection(stops, 2, &sc)) &&
            SUCCEEDED(rt->CreateLinearGradientBrush(
                D2D1::LinearGradientBrushProperties(D2D1::Point2F(r.left, r.top), D2D1::Point2F(r.left, r.bottom)),
                sc, &lg))) {
            rt->FillRectangle(r, lg);
        }
        safe_release(lg);
        safe_release(sc);
    }

    void fill_hgrad(D2D1_RECT_F r, uint32_t l_hex, float l_a, uint32_t r_hex, float r_a) {
        D2D1_GRADIENT_STOP stops[2] = {
            { 0.0f, rgb(l_hex, l_a) },
            { 1.0f, rgb(r_hex, r_a) },
        };
        ID2D1GradientStopCollection* sc = nullptr;
        ID2D1LinearGradientBrush* lg = nullptr;
        if (SUCCEEDED(rt->CreateGradientStopCollection(stops, 2, &sc)) &&
            SUCCEEDED(rt->CreateLinearGradientBrush(
                D2D1::LinearGradientBrushProperties(D2D1::Point2F(r.left, r.top), D2D1::Point2F(r.right, r.top)),
                sc, &lg))) {
            rt->FillRectangle(r, lg);
        }
        safe_release(lg);
        safe_release(sc);
    }

    void draw_hero_scrim(D2D1_RECT_F hr) {
        fill_hgrad(hr, 0x060608, 0.90f, 0x060608, 0.06f);
        D2D1_GRADIENT_STOP vstops[3] = {
            { 0.00f, rgb(0x060608, 0.35f) },
            { 0.42f, rgb(0x060608, 0.04f) },
            { 1.00f, rgb(0x060608, 1.00f) },
        };
        ID2D1GradientStopCollection* sc = nullptr;
        ID2D1LinearGradientBrush* lg = nullptr;
        if (SUCCEEDED(rt->CreateGradientStopCollection(vstops, 3, &sc)) &&
            SUCCEEDED(rt->CreateLinearGradientBrush(
                D2D1::LinearGradientBrushProperties(D2D1::Point2F(hr.left, hr.top), D2D1::Point2F(hr.left, hr.bottom)),
                sc, &lg))) {
            rt->FillRectangle(hr, lg);
        }
        safe_release(lg);
        safe_release(sc);
    }

    void draw_nav_icon(int idx, float cx, float cy, uint32_t hex) {
        br->SetColor(rgb(hex, 1.0f));
        if (idx == 0) { // Home
            rt->DrawLine(D2D1::Point2F(cx - 9, cy), D2D1::Point2F(cx, cy - 8.5f), br, 1.8f);
            rt->DrawLine(D2D1::Point2F(cx, cy - 8.5f), D2D1::Point2F(cx + 9, cy), br, 1.8f);
            rt->DrawRectangle(D2D1::RectF(cx - 6.5f, cy, cx + 6.5f, cy + 8.5f), br, 1.8f);
        } else if (idx == 1) { // Search
            rt->DrawEllipse(D2D1::Ellipse(D2D1::Point2F(cx - 2, cy - 2), 6.2f, 6.2f), br, 1.8f);
            rt->DrawLine(D2D1::Point2F(cx + 2.5f, cy + 2.5f), D2D1::Point2F(cx + 8.2f, cy + 8.2f), br, 1.9f);
        } else if (idx == 2) { // Movies & TV clapboard
            rt->DrawRoundedRectangle(D2D1::RoundedRect(D2D1::RectF(cx - 9, cy - 6.5f, cx + 9, cy + 7.5f), 2.0f, 2.0f), br, 1.8f);
            rt->DrawLine(D2D1::Point2F(cx - 9, cy - 1.5f), D2D1::Point2F(cx + 9, cy - 1.5f), br, 1.6f);
            rt->DrawLine(D2D1::Point2F(cx - 4, cy - 6.5f), D2D1::Point2F(cx - 1, cy - 1.5f), br, 1.6f);
            rt->DrawLine(D2D1::Point2F(cx + 2, cy - 6.5f), D2D1::Point2F(cx + 5, cy - 1.5f), br, 1.6f);
        } else if (idx == 3) { // Anime screen
            rt->DrawRoundedRectangle(D2D1::RoundedRect(D2D1::RectF(cx - 9.5f, cy - 7, cx + 9.5f, cy + 5), 2.0f, 2.0f), br, 1.8f);
            rt->DrawLine(D2D1::Point2F(cx - 4, cy + 8.5f), D2D1::Point2F(cx + 4, cy + 8.5f), br, 1.8f);
        } else { // My List plus/bookmark
            rt->DrawLine(D2D1::Point2F(cx, cy - 7.5f), D2D1::Point2F(cx, cy + 7.5f), br, 1.9f);
            rt->DrawLine(D2D1::Point2F(cx - 7.5f, cy), D2D1::Point2F(cx + 7.5f, cy), br, 1.9f);
        }
    }

    void stroke_rect(D2D1_RECT_F r, uint32_t hex, float a = 1.0f, float stroke = 1.0f, float radius = 0.0f) {
        br->SetColor(rgb(hex, a));
        if (radius > 0.0f) rt->DrawRoundedRectangle(D2D1::RoundedRect(r, radius, radius), br, stroke);
        else rt->DrawRectangle(r, br, stroke);
    }

    void draw_text(const std::string& utf8, D2D1_RECT_F r, IDWriteTextFormat* fmt, uint32_t hex, float a = 1.0f,
                   DWRITE_TEXT_ALIGNMENT align = DWRITE_TEXT_ALIGNMENT_LEADING,
                   DWRITE_WORD_WRAPPING wrap = DWRITE_WORD_WRAPPING_NO_WRAP) {
        if (utf8.empty()) return;
        std::wstring w = kd::to_wide(utf8);
        fmt->SetTextAlignment(align);
        fmt->SetWordWrapping(wrap);
        br->SetColor(rgb(hex, a));
        rt->DrawText(w.c_str(), static_cast<UINT32>(w.size()), fmt, r, br, D2D1_DRAW_TEXT_OPTIONS_CLIP);
    }

    void draw_button(D2D1_RECT_F r, const std::string& label, bool primary, HitKind hk, int idx = 0, const std::string& str = "") {
        bool hover = (mouse.x >= r.left && mouse.x <= r.right && mouse.y >= r.top && mouse.y <= r.bottom);
        if (primary) {
            fill_rect(r, hover ? 0xE6E6E6 : 0xFFFFFF, 1.0f, 6.0f);
            draw_text(label, r, f_body_b, 0x050506, 1.0f, DWRITE_TEXT_ALIGNMENT_CENTER);
        } else {
            fill_rect(r, hover ? 0x242428 : 0x161619, 0.94f, 6.0f);
            stroke_rect(r, hover ? 0xFFFFFF : 0x38383E, hover ? 0.55f : 1.0f, 1.0f, 6.0f);
            draw_text(label, r, f_small_b, 0xFFFFFF, 0.95f, DWRITE_TEXT_ALIGNMENT_CENTER);
        }
        hits.push_back({ r, hk, idx, str });
    }

    void draw_poster_card(const kd::MediaItem& m, D2D1_RECT_F r, bool show_match = false) {
        bool hover = (mouse.x >= r.left && mouse.x <= r.right && mouse.y >= r.top && mouse.y <= r.bottom);
        fill_rect(r, 0x111114, 1.0f, 8.0f);
        ID2D1Bitmap* bmp = imgs.get(rt, m.poster, 332);
        if (bmp) {
            D2D1_SIZE_F bs = bmp->GetSize();
            float rw = r.right - r.left, rh = r.bottom - r.top;
            float scale = std::max(rw / bs.width, rh / bs.height);
            float sw = rw / scale, sh = rh / scale;
            D2D1_RECT_F src = D2D1::RectF((bs.width - sw) * 0.5f, (bs.height - sh) * 0.5f,
                                          (bs.width + sw) * 0.5f, (bs.height + sh) * 0.5f);
            rt->DrawBitmap(bmp, r, 1.0f, D2D1_BITMAP_INTERPOLATION_MODE_LINEAR, src);
        }
        // Smooth bottom gradient veil
        fill_vgrad(D2D1::RectF(r.left, r.bottom - 94, r.right, r.bottom), 0x050506, 0.0f, 0x050506, 0.94f);
        stroke_rect(r, hover ? 0xFFFFFF : 0x26262C, hover ? 0.85f : 1.0f, hover ? 1.5f : 1.0f, 8.0f);

        // Top badges (IMDb / Anime & Match %)
        if (m.imdb_score > 0.0) {
            char buf[32]; std::snprintf(buf, sizeof(buf), "★ %.1f", m.imdb_score);
            D2D1_RECT_F b = D2D1::RectF(r.left + 8, r.top + 8, r.left + 62, r.top + 27);
            fill_rect(b, 0x070709, 0.86f, 4.0f);
            draw_text(buf, b, f_mono, 0xF5C542, 1.0f, DWRITE_TEXT_ALIGNMENT_CENTER);
        } else if (m.kind == "anime") {
            D2D1_RECT_F b = D2D1::RectF(r.left + 8, r.top + 8, r.left + 58, r.top + 27);
            fill_rect(b, 0x070709, 0.86f, 4.0f);
            draw_text("ANIME", b, f_mono, 0xFFFFFF, 0.92f, DWRITE_TEXT_ALIGNMENT_CENTER);
        }
        if (show_match && m.match_pct > 0) {
            D2D1_RECT_F mb = D2D1::RectF(r.right - 46, r.top + 8, r.right - 8, r.top + 27);
            fill_rect(mb, 0xFFFFFF, 0.94f, 4.0f);
            draw_text(std::to_string(m.match_pct) + "%", mb, f_mono, 0x050506, 1.0f, DWRITE_TEXT_ALIGNMENT_CENTER);
        }

        // Title + subtitle
        draw_text(m.title, D2D1::RectF(r.left + 9, r.bottom - 52, r.right - 9, r.bottom - 26), f_small_b, 0xFFFFFF);
        std::string sub;
        if (show_match && !m.reason.empty()) sub = m.reason;
        else {
            sub = (m.kind == "anime") ? "Anime" : (m.type == "SHOW" ? "TV" : "Film");
            if (m.year > 0) sub += " · " + std::to_string(m.year);
        }
        draw_text(sub, D2D1::RectF(r.left + 9, r.bottom - 27, r.right - 9, r.bottom - 7), f_mono, 0xB8B8C0);
    }

    float bottom_bar_h() const {
        return ((update_info.ok && update_info.update_available) || update_downloading) ? BOTTOM_BAR_H : 0.0f;
    }

    void draw_rail() {
        float bh = bottom_bar_h();
        fill_rect(D2D1::RectF(0, 0, RAIL_W, win_h), 0x0A0A0D, 1.0f);
        fill_rect(D2D1::RectF(RAIL_W - 1, 0, RAIL_W, win_h), 0x1F1F24, 1.0f);

        // Brand mark
        stroke_rect(D2D1::RectF(20, 20, 48, 42), 0xFFFFFF, 1.0f, 2.0f, 3.0f);
        fill_rect(D2D1::RectF(25, 25, 36, 37), 0xFFFFFF, 1.0f, 1.0f);

        struct NavItem { View v; const char* lbl; };
        NavItem navs[] = {
            { View::Home,    "HOME" },
            { View::Search,  "FIND" },
            { View::Movies,  "FILM" },
            { View::Anime,   "ANIM" },
            { View::Library, "LIST" },
        };
        float y = 84.0f;
        for (int i = 0; i < 5; ++i) {
            D2D1_RECT_F r = D2D1::RectF(8, y, RAIL_W - 8, y + 48);
            bool active = (view == navs[i].v) || (view == View::Detail && prev_view == navs[i].v);
            bool hover = (mouse.x >= r.left && mouse.x <= r.right && mouse.y >= r.top && mouse.y <= r.bottom);
            if (active) fill_rect(r, 0xFFFFFF, 0.14f, 8.0f);
            else if (hover) fill_rect(r, 0xFFFFFF, 0.07f, 8.0f);
            if (active) fill_rect(D2D1::RectF(0, y + 10, 3, y + 38), 0xFFFFFF, 1.0f, 1.5f);
            draw_nav_icon(i, RAIL_W * 0.5f, y + 24.0f, active ? 0xFFFFFF : (hover ? 0xD8D8E0 : 0x8E8E98));
            hits.push_back({ r, HitKind::Nav, static_cast<int>(navs[i].v), "" });
            y += 58.0f;
        }

        // Live RAM badge at bottom of rail
        char rbuf[32];
        std::snprintf(rbuf, sizeof(rbuf), "%.0f\nMB", ram_mb);
        D2D1_RECT_F rr = D2D1::RectF(8, win_h - bh - 58, RAIL_W - 8, win_h - bh - 10);
        fill_rect(rr, 0x151519, 1.0f, 8.0f);
        stroke_rect(rr, 0x2B2B32, 1.0f, 1.0f, 8.0f);
        draw_text(rbuf, rr, f_mono, 0x7CE89B, 1.0f, DWRITE_TEXT_ALIGNMENT_CENTER, DWRITE_WORD_WRAPPING_WRAP);
    }

    void draw_bottom_update_bar() {
        // Only show when an actual update is available or actively downloading
        if (!((update_info.ok && update_info.update_available) || update_downloading)) return;
        float by = win_h - BOTTOM_BAR_H;
        fill_rect(D2D1::RectF(0, by, win_w, win_h), 0x0A0A0E, 1.0f);
        fill_rect(D2D1::RectF(0, by, win_w, by + 1), 0x25252D, 1.0f);

        char left_txt[200];
        std::snprintf(left_txt, sizeof(left_txt),
            "KomaDeck v%s  ·  Native Win32 / Direct2D  ·  %.1f MB WS  ·  GitHub: %s",
            kd::APP_VERSION, ram_mb, kd::GH_REPO);
        draw_text(left_txt, D2D1::RectF(16, by, win_w - 380, win_h), f_mono, 0x9C9CA8);

        std::string badge_txt;
        uint32_t badge_col = 0x9C9CA8;
        if (update_downloading) {
            char pb[64];
            std::snprintf(pb, sizeof(pb), "Downloading %.0f%%...", update_dl_progress * 100.0);
            badge_txt = pb; badge_col = 0x7CC4FF;
        } else if (update_checking) {
            badge_txt = "Checking GitHub..."; badge_col = 0xD0D0DC;
        } else if (update_info.ok && update_info.update_available) {
            badge_txt = "● Update available: " + update_info.tag_name; badge_col = 0x7CE89B;
        } else if (update_info.ok) {
            badge_txt = "✓ Up to date (" + update_info.tag_name + ")"; badge_col = 0x7CE89B;
        } else if (!update_status_text.empty()) {
            badge_txt = update_status_text; badge_col = 0xC8A86C;
        }
        draw_text(badge_txt, D2D1::RectF(win_w - 390, by, win_w - 156, win_h), f_mono, badge_col, 1.0f, DWRITE_TEXT_ALIGNMENT_TRAILING);

        bool has_upd = (update_info.ok && update_info.update_available);
        std::string btn_lbl = has_upd ? ("Update " + update_info.tag_name) : "Check Updates";
        draw_button(D2D1::RectF(win_w - 146, by + 5, win_w - 12, win_h - 5), btn_lbl, has_upd, HitKind::UpdateBtn);
    }

    void draw_update_modal() {
        if (!update_modal_open) return;
        fill_rect(D2D1::RectF(0, 0, win_w, win_h), 0x000000, 0.78f);
        float mw = std::min(680.0f, win_w - 64.0f), mh = 430.0f;
        D2D1_RECT_F mr = D2D1::RectF((win_w - mw) * 0.5f, (win_h - mh) * 0.5f, (win_w + mw) * 0.5f, (win_h + mh) * 0.5f);
        fill_rect(mr, 0x111116, 1.0f, 12.0f);
        stroke_rect(mr, 0x3D3D4A, 1.0f, 1.5f, 12.0f);

        draw_text("KomaDeck Update Center", D2D1::RectF(mr.left + 24, mr.top + 18, mr.right - 72, mr.top + 50), f_h2, 0xFFFFFF);
        draw_text(std::string("Source: github.com/") + kd::GH_REPO + "  ·  Official Releases API",
            D2D1::RectF(mr.left + 24, mr.top + 50, mr.right - 24, mr.top + 70), f_mono, 0x9C9CA8);
        draw_button(D2D1::RectF(mr.right - 56, mr.top + 18, mr.right - 20, mr.top + 50), "×", false, HitKind::UpdateClose);

        // Version cards
        float card_y = mr.top + 82;
        float half_w = (mw - 60.0f) * 0.5f;
        D2D1_RECT_F c1 = D2D1::RectF(mr.left + 24, card_y, mr.left + 24 + half_w, card_y + 68);
        fill_rect(c1, 0x18181F, 1.0f, 8.0f); stroke_rect(c1, 0x2C2C36, 1.0f, 1.0f, 8.0f);
        draw_text("INSTALLED VERSION", D2D1::RectF(c1.left + 14, c1.top + 10, c1.right - 14, c1.top + 28), f_mono, 0x8F8F9C);
        draw_text(std::string("v") + kd::APP_VERSION + "  (Win32 Native)", D2D1::RectF(c1.left + 14, c1.top + 30, c1.right - 14, c1.top + 58), f_body_b, 0xFFFFFF);

        D2D1_RECT_F c2 = D2D1::RectF(c1.right + 12, card_y, mr.right - 24, card_y + 68);
        bool has_upd = (update_info.ok && update_info.update_available);
        fill_rect(c2, has_upd ? 0x12261B : 0x18181F, 1.0f, 8.0f);
        stroke_rect(c2, has_upd ? 0x3D8A5E : 0x2C2C36, 1.0f, 1.0f, 8.0f);
        draw_text("LATEST ON GITHUB", D2D1::RectF(c2.left + 14, c2.top + 10, c2.right - 14, c2.top + 28), f_mono, 0x8F8F9C);
        std::string lat = update_checking ? "Checking..." : (update_info.ok ? (update_info.tag_name + (update_info.published_at.empty() ? "" : ("  ·  " + update_info.published_at))) : "Unavailable");
        draw_text(lat, D2D1::RectF(c2.left + 14, c2.top + 30, c2.right - 14, c2.top + 58), f_body_b, has_upd ? 0x7CE89B : 0xFFFFFF);

        // Asset metadata line
        float my = card_y + 82;
        if (update_info.ok && !update_info.asset_name.empty()) {
            char ab[180];
            std::snprintf(ab, sizeof(ab), "Package: %s   ·   Size: %.2f MB   ·   Downloads: %d",
                update_info.asset_name.c_str(),
                update_info.asset_size / (1024.0 * 1024.0),
                update_info.download_count);
            draw_text(ab, D2D1::RectF(mr.left + 24, my, mr.right - 24, my + 24), f_mono, 0xB8B8C6);
        } else {
            draw_text(update_status_text, D2D1::RectF(mr.left + 24, my, mr.right - 24, my + 24), f_mono, 0xC8B07C);
        }

        // Release Notes box
        D2D1_RECT_F nr = D2D1::RectF(mr.left + 24, my + 32, mr.right - 24, mr.bottom - 98);
        fill_rect(nr, 0x0C0C10, 1.0f, 8.0f); stroke_rect(nr, 0x262630, 1.0f, 1.0f, 8.0f);
        std::string notes_hdr = update_info.ok && !update_info.title.empty() ? (update_info.title + "\n") : "";
        std::string notes = update_info.ok ? (notes_hdr + update_info.body) :
            (update_checking ? "Fetching latest release metadata and changelog from GitHub..." : update_status_text);
        draw_text(notes, D2D1::RectF(nr.left + 14, nr.top + 10, nr.right - 14, nr.bottom - 10), f_small, 0xD2D2DE, 1.0f,
            DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_WORD_WRAPPING_WRAP);

        // Download progress bar (if active)
        float pby = mr.bottom - 86;
        if (update_downloading || update_dl_progress > 0.0) {
            D2D1_RECT_F trk = D2D1::RectF(mr.left + 24, pby, mr.right - 24, pby + 8);
            fill_rect(trk, 0x25252E, 1.0f, 4.0f);
            float fw = (trk.right - trk.left) * static_cast<float>(std::max(0.02, std::min(1.0, update_dl_progress)));
            fill_rect(D2D1::RectF(trk.left, trk.top, trk.left + fw, trk.bottom), 0x7CE89B, 1.0f, 4.0f);
            char db[128];
            std::snprintf(db, sizeof(db), "%.2f / %.2f MB (%.0f%%)",
                update_dl_done / (1024.0 * 1024.0),
                update_dl_total / (1024.0 * 1024.0),
                update_dl_progress * 100.0);
            draw_text(db, D2D1::RectF(mr.left + 24, pby + 10, mr.right - 24, pby + 28), f_mono, 0x7CE89B);
        } else {
            draw_text(update_status_text, D2D1::RectF(mr.left + 24, pby, mr.right - 24, pby + 24), f_mono,
                has_upd ? 0x7CE89B : 0x9C9CA8);
        }

        // Action buttons
        float by = mr.bottom - 52;
        draw_button(D2D1::RectF(mr.left + 24, by, mr.left + 148, by + 36), update_checking ? "Checking..." : "Check Again", false, HitKind::UpdateCheck);
        draw_button(D2D1::RectF(mr.left + 158, by, mr.left + 298, by + 36), "Open on GitHub", false, HitKind::UpdateOpenWeb);
        if (update_info.ok && !update_info.asset_url.empty()) {
            std::string inst_lbl = update_downloading ? "Downloading..." : (has_upd ? "Download & Install" : "Reinstall Latest");
            draw_button(D2D1::RectF(mr.right - 196, by, mr.right - 24, by + 36), inst_lbl, has_upd && !update_downloading, HitKind::UpdateInstall);
        }
    }

    void draw_home(float x0, float cw) {
        float y = -scroll_y;
        const kd::MediaItem* hero = nullptr;
        for (const auto& m : jw_popular) if (!m.backdrop.empty()) { hero = &m; break; }
        if (!hero && !jw_popular.empty()) hero = &jw_popular[0];

        if (hero) {
            D2D1_RECT_F hr = D2D1::RectF(x0, y, win_w, y + 382);
            fill_rect(hr, 0x0B0B0E);
            ID2D1Bitmap* bg = imgs.get(rt, !hero->backdrop.empty() ? hero->backdrop : hero->poster, 960);
            if (bg) {
                D2D1_SIZE_F bs = bg->GetSize();
                float rw = hr.right - hr.left, rh = hr.bottom - hr.top;
                float sc = std::max(rw / bs.width, rh / bs.height);
                float sw = rw / sc, sh = rh / sc;
                D2D1_RECT_F src = D2D1::RectF((bs.width - sw) * 0.5f, (bs.height - sh) * 0.25f,
                                              (bs.width + sw) * 0.5f, (bs.height - sh) * 0.25f + sh);
                rt->DrawBitmap(bg, hr, 0.94f, D2D1_BITMAP_INTERPOLATION_MODE_LINEAR, src);
            }
            // Smooth cinema gradients (no boxy seams)
            draw_hero_scrim(hr);

            float hx = x0 + 36.0f;
            draw_text(hero->type == "SHOW" ? "■  FEATURED SERIES" : "■  FEATURED FILM",
                D2D1::RectF(hx, y + 74, hx + 420, y + 96), f_mono, 0xD8D8DF);
            draw_text(hero->title, D2D1::RectF(hx, y + 100, hx + 680, y + 160), f_hero, 0xFFFFFF);

            std::string tele;
            if (hero->imdb_score > 0) { char tb[32]; std::snprintf(tb, sizeof(tb), "IMDb ★ %.1f  ·  ", hero->imdb_score); tele += tb; }
            if (hero->tomatometer > 0) tele += "RT " + std::to_string(hero->tomatometer) + "%  ·  ";
            if (hero->year > 0) tele += std::to_string(hero->year) + "  ·  ";
            if (!hero->certification.empty()) tele += hero->certification + "  ·  ";
            if (hero->runtime > 0) tele += std::to_string(hero->runtime) + "m";
            draw_text(tele, D2D1::RectF(hx, y + 166, hx + 600, y + 188), f_mono, 0xDCDCE3);

            draw_text(hero->synopsis, D2D1::RectF(hx, y + 198, hx + 560, y + 274), f_body, 0xD2D2DA, 1.0f,
                DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_WORD_WRAPPING_WRAP);

            draw_button(D2D1::RectF(hx, y + 288, hx + 132, y + 330), "▶  Play", true, HitKind::PlayHero, 0, hero->id);
            draw_button(D2D1::RectF(hx + 144, y + 288, hx + 292, y + 330), "Details & Cast", false, HitKind::DetailsHero, 0, hero->id);
            draw_button(D2D1::RectF(hx + 304, y + 288, hx + 350, y + 330), is_fav(*hero) ? "✓" : "+", false, HitKind::FavHero, 0, hero->id);
            y += 396.0f;
        } else {
            draw_text(status_msg.empty() ? "KomaDeck Native" : status_msg,
                D2D1::RectF(x0 + 36, y + 80, win_w - 36, y + 140), f_h2, 0xFFFFFF);
            y += 180.0f;
        }

        // Continue Watching row
        if (!profile.progress.empty()) {
            draw_text("Continue Watching", D2D1::RectF(x0 + 28, y, win_w - 28, y + 30), f_h2, 0xFFFFFF);
            y += 38.0f;
            float cx = x0 + 28.0f;
            for (size_t i = 0; i < profile.progress.size() && cx + 240 < win_w; ++i) {
                const auto& pr = profile.progress[i];
                D2D1_RECT_F cr = D2D1::RectF(cx, y, cx + 248, y + 84);
                bool hover = (mouse.x >= cr.left && mouse.x <= cr.right && mouse.y >= cr.top && mouse.y <= cr.bottom);
                fill_rect(cr, hover ? 0x1E1E24 : 0x121216, 1.0f, 8.0f);
                stroke_rect(cr, hover ? 0xFFFFFF : 0x282830, hover ? 0.7f : 1.0f, 1.0f, 8.0f);
                D2D1_RECT_F th = D2D1::RectF(cr.left + 8, cr.top + 8, cr.left + 58, cr.bottom - 8);
                fill_rect(th, 0x1A1A20, 1.0f, 4.0f);
                ID2D1Bitmap* bmp = imgs.get(rt, pr.poster, 120);
                if (bmp) rt->DrawBitmap(bmp, th, 1.0f, D2D1_BITMAP_INTERPOLATION_MODE_LINEAR);
                draw_text(pr.title, D2D1::RectF(cr.left + 68, cr.top + 10, cr.right - 10, cr.top + 32), f_small_b, 0xFFFFFF);
                std::string meta = (pr.anime_id.rfind("jw:", 0) == 0 && pr.season_num > 0)
                    ? ("S" + std::to_string(pr.season_num) + " E" + std::to_string(pr.episode_num) + " · " + fmt_time(pr.current_time))
                    : ("EP " + std::to_string(pr.episode_num) + " · " + fmt_time(pr.current_time));
                draw_text(meta, D2D1::RectF(cr.left + 68, cr.top + 34, cr.right - 10, cr.top + 54), f_mono, 0xB8B8C0);
                // Progress bar
                float pct = (pr.duration > 0) ? std::max(0.03f, std::min(1.0f, static_cast<float>(pr.current_time / pr.duration))) : 0.25f;
                fill_rect(D2D1::RectF(cr.left + 68, cr.bottom - 18, cr.right - 12, cr.bottom - 13), 0x2B2B33, 1.0f, 2.5f);
                fill_rect(D2D1::RectF(cr.left + 68, cr.bottom - 18, cr.left + 68 + (cr.right - cr.left - 80) * pct, cr.bottom - 13), 0xFFFFFF, 1.0f, 2.5f);
                hits.push_back({ cr, HitKind::ContinueCard, static_cast<int>(i), pr.anime_id });
                cx += 262.0f;
            }
            y += 108.0f;
        }

        // Picked For You + Algorithm Mode pills
        if (!for_you.empty()) {
            draw_text("Picked For You", D2D1::RectF(x0 + 28, y, x0 + 240, y + 32), f_h2, 0xFFFFFF);
            const char* modes[][2] = { {"balanced", "Balanced"}, {"rated", "Top Rated"}, {"discovery", "Hidden Gems"}, {"fresh", "Fresh"} };
            float mx = x0 + 225.0f;
            for (int i = 0; i < 4; ++i) {
                bool act = (algo_mode == modes[i][0]);
                D2D1_RECT_F mr = D2D1::RectF(mx, y + 2, mx + 98, y + 30);
                fill_rect(mr, act ? 0xFFFFFF : 0x16161B, 1.0f, 5.0f);
                if (!act) stroke_rect(mr, 0x32323A, 1.0f, 1.0f, 5.0f);
                draw_text(modes[i][1], mr, f_small_b, act ? 0x050506 : 0xB8B8C0, 1.0f, DWRITE_TEXT_ALIGNMENT_CENTER);
                hits.push_back({ mr, HitKind::AlgoMode, i, modes[i][0] });
                mx += 106.0f;
            }
            y += 42.0f;
            float cx = x0 + 28.0f;
            for (size_t i = 0; i < for_you.size() && cx + CARD_W < win_w + 6; ++i) {
                D2D1_RECT_F cr = D2D1::RectF(cx, y, cx + CARD_W, y + CARD_H);
                draw_poster_card(for_you[i], cr, true);
                hits.push_back({ cr, HitKind::MediaCard, static_cast<int>(i), "fy" });
                cx += CARD_W + CARD_GAP;
            }
            y += CARD_H + 34.0f;
        }

        // Combined Trending Now grid (Movies/TV + Anime interleaved)
        draw_text("Trending Now  ·  Movies, TV & Anime", D2D1::RectF(x0 + 28, y, win_w - 28, y + 30), f_h2, 0xFFFFFF);
        y += 40.0f;
        int cols = std::max(3, static_cast<int>((cw - 56.0f + CARD_GAP) / (CARD_W + CARD_GAP)));
        std::vector<kd::MediaItem> mixed;
        size_t mx_len = std::max(jw_popular.size(), anime_home.size());
        for (size_t i = 0; i < mx_len; ++i) {
            if (i < jw_popular.size()) mixed.push_back(jw_popular[i]);
            if (i < anime_home.size()) mixed.push_back(anime_home[i]);
        }
        float gw = cols * CARD_W + (cols - 1) * CARD_GAP;
        float gx0 = x0 + 28.0f + std::max(0.0f, (cw - 56.0f - gw) * 0.5f);
        for (size_t i = 0; i < mixed.size(); ++i) {
            int col = static_cast<int>(i) % cols;
            int row = static_cast<int>(i) / cols;
            float rx = gx0 + col * (CARD_W + CARD_GAP);
            float ry = y + row * (CARD_H + CARD_GAP);
            if (ry + CARD_H > -40 && ry < win_h + 40) {
                D2D1_RECT_F cr = D2D1::RectF(rx, ry, rx + CARD_W, ry + CARD_H);
                draw_poster_card(mixed[i], cr, false);
                hits.push_back({ cr, HitKind::MediaCard, static_cast<int>(i), "mix" });
            }
        }
        int total_rows = static_cast<int>((mixed.size() + cols - 1) / cols);
        y += total_rows * (CARD_H + CARD_GAP) + 48.0f;
        max_scroll_y = std::max(0.0f, y + scroll_y - win_h);
    }

    void draw_grid_view(float x0, float cw, const std::string& title, const std::vector<kd::MediaItem>& items, const std::string& tag, bool show_search_bar = false, bool show_jw_filters = false) {
        float y = 26.0f - scroll_y;
        draw_text(title, D2D1::RectF(x0 + 28, y, win_w - 28, y + 36), f_h2, 0xFFFFFF);
        y += 46.0f;

        if (show_search_bar) {
            D2D1_RECT_F sb = D2D1::RectF(x0 + 28, y, win_w - 150, y + 42);
            fill_rect(sb, 0x131317, 1.0f, 8.0f);
            stroke_rect(sb, search_focused ? 0xFFFFFF : 0x35353F, 1.0f, search_focused ? 1.5f : 1.0f, 8.0f);
            std::string shown = search_text.empty() ? "Type a movie, TV show, or anime and press Enter..." : search_text + (search_focused ? "|" : "");
            draw_text(shown, D2D1::RectF(sb.left + 14, sb.top, sb.right - 14, sb.bottom), f_body, search_text.empty() ? 0x7A7A86 : 0xFFFFFF);
            hits.push_back({ sb, HitKind::SearchBox, 0, "" });
            draw_button(D2D1::RectF(win_w - 138, y, win_w - 28, y + 42), "Search", true, HitKind::SearchSubmit);
            y += 54.0f;

            const char* quick[] = { "Stranger Things", "The Matrix", "Breaking Bad", "One Piece", "Attack on Titan" };
            float qx = x0 + 28.0f;
            for (int i = 0; i < 5; ++i) {
                float qw = 118.0f;
                draw_button(D2D1::RectF(qx, y, qx + qw, y + 28), quick[i], false, HitKind::QuickSearch, i, quick[i]);
                qx += qw + 8.0f;
            }
            y += 44.0f;
        }

        if (show_jw_filters) {
            const char* flt[][2] = { {"ALL", "All"}, {"MOVIE", "Movies"}, {"SHOW", "TV Shows"} };
            float fx = x0 + 28.0f;
            for (int i = 0; i < 3; ++i) {
                bool act = (jw_filter == flt[i][0]);
                D2D1_RECT_F fr = D2D1::RectF(fx, y, fx + 92, y + 32);
                fill_rect(fr, act ? 0xFFFFFF : 0x16161B, 1.0f, 6.0f);
                if (!act) stroke_rect(fr, 0x32323A, 1.0f, 1.0f, 6.0f);
                draw_text(flt[i][1], fr, f_small_b, act ? 0x050506 : 0xB8B8C0, 1.0f, DWRITE_TEXT_ALIGNMENT_CENTER);
                hits.push_back({ fr, HitKind::JwFilter, i, flt[i][0] });
                fx += 100.0f;
            }
            y += 46.0f;
        }

        if (items.empty()) {
            if (show_search_bar && status_msg.empty() && !jw_popular.empty()) {
                draw_text("Popular Right Now  ·  Type above to search Movies, TV & Anime",
                    D2D1::RectF(x0 + 28, y, win_w - 28, y + 30), f_small_b, 0x9C9CA6);
                y += 38.0f;
                int cols = std::max(3, static_cast<int>((cw - 56.0f + CARD_GAP) / (CARD_W + CARD_GAP)));
                float gw = cols * CARD_W + (cols - 1) * CARD_GAP;
                float gx0 = x0 + 28.0f + std::max(0.0f, (cw - 56.0f - gw) * 0.5f);
                size_t show_n = std::min<size_t>(jw_popular.size(), cols * 2);
                for (size_t i = 0; i < show_n; ++i) {
                    int col = static_cast<int>(i) % cols;
                    int row = static_cast<int>(i) / cols;
                    float rx = gx0 + col * (CARD_W + CARD_GAP);
                    float ry = y + row * (CARD_H + CARD_GAP);
                    D2D1_RECT_F cr = D2D1::RectF(rx, ry, rx + CARD_W, ry + CARD_H);
                    draw_poster_card(jw_popular[i], cr, false);
                    hits.push_back({ cr, HitKind::MediaCard, static_cast<int>(i), "jwp" });
                }
                max_scroll_y = std::max(0.0f, y + ((show_n + cols - 1) / cols) * (CARD_H + CARD_GAP) + 40.0f + scroll_y - win_h);
                return;
            }
            draw_text(status_msg.empty() ? "Nothing here yet." : status_msg,
                D2D1::RectF(x0 + 28, y + 20, win_w - 28, y + 60), f_body, 0x9C9CA6);
            max_scroll_y = 0.0f;
            return;
        }

        int cols = std::max(3, static_cast<int>((cw - 56.0f + CARD_GAP) / (CARD_W + CARD_GAP)));
        float gw = cols * CARD_W + (cols - 1) * CARD_GAP;
        float gx0 = x0 + 28.0f + std::max(0.0f, (cw - 56.0f - gw) * 0.5f);
        for (size_t i = 0; i < items.size(); ++i) {
            int col = static_cast<int>(i) % cols;
            int row = static_cast<int>(i) / cols;
            float rx = gx0 + col * (CARD_W + CARD_GAP);
            float ry = y + row * (CARD_H + CARD_GAP);
            if (ry + CARD_H > -40 && ry < win_h + 40) {
                D2D1_RECT_F cr = D2D1::RectF(rx, ry, rx + CARD_W, ry + CARD_H);
                draw_poster_card(items[i], cr, false);
                hits.push_back({ cr, HitKind::MediaCard, static_cast<int>(i), tag });
            }
        }
        int total_rows = static_cast<int>((items.size() + cols - 1) / cols);
        y += total_rows * (CARD_H + CARD_GAP) + 48.0f;
        max_scroll_y = std::max(0.0f, y + scroll_y - win_h);
    }

    void draw_detail(float x0, float cw) {
        float y = -scroll_y;
        const auto& m = detail_item;
        D2D1_RECT_F hr = D2D1::RectF(x0, y, win_w, y + 360);
        fill_rect(hr, 0x0B0B0E);
        ID2D1Bitmap* bg = imgs.get(rt, !m.backdrop.empty() ? m.backdrop : m.poster, 960);
        if (bg) {
            D2D1_SIZE_F bs = bg->GetSize();
            float rw = hr.right - hr.left, rh = hr.bottom - hr.top;
            float sc = std::max(rw / bs.width, rh / bs.height);
            float sw = rw / sc, sh = rh / sc;
            D2D1_RECT_F src = D2D1::RectF((bs.width - sw) * 0.5f, (bs.height - sh) * 0.25f,
                                          (bs.width + sw) * 0.5f, (bs.height - sh) * 0.25f + sh);
            rt->DrawBitmap(bg, hr, 0.88f, D2D1_BITMAP_INTERPOLATION_MODE_LINEAR, src);
        }
        draw_hero_scrim(hr);

        draw_button(D2D1::RectF(x0 + 28, y + 20, x0 + 112, y + 52), "← Back", false, HitKind::DetailBack);

        float hx = x0 + 28.0f;
        draw_text(m.title, D2D1::RectF(hx, y + 84, win_w - 40, y + 142), f_hero, 0xFFFFFF);
        std::string tele;
        if (m.imdb_score > 0) { char tb[32]; std::snprintf(tb, sizeof(tb), "IMDb ★ %.1f · ", m.imdb_score); tele += tb; }
        if (m.tomatometer > 0) tele += "RT " + std::to_string(m.tomatometer) + "% · ";
        if (m.year > 0) tele += std::to_string(m.year) + " · ";
        if (!detail_rich.network.empty()) tele += detail_rich.network + " · ";
        if (!detail_rich.status.empty()) tele += detail_rich.status + " · ";
        if (m.runtime > 0) tele += std::to_string(m.runtime) + "m";
        draw_text(tele, D2D1::RectF(hx, y + 146, win_w - 40, y + 168), f_mono, 0xDCDCE3);

        draw_text(m.synopsis, D2D1::RectF(hx, y + 178, x0 + std::min(760.0f, cw - 60), y + 258), f_body, 0xCFCFD7, 1.0f,
            DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_WORD_WRAPPING_WRAP);

        draw_button(D2D1::RectF(hx, y + 278, hx + 150, y + 320), detail_loading ? "Loading..." : "▶  Play Now", true, HitKind::DetailPlay);
        draw_button(D2D1::RectF(hx + 162, y + 278, hx + 270, y + 320), is_fav(m) ? "✓ Favorited" : "+ Favorite", false, HitKind::DetailFav);
        draw_button(D2D1::RectF(hx + 282, y + 278, hx + 398, y + 320),
            (m.kind == "jw") ? (detail_subs ? "EN · CC: On" : "EN · CC: Off") : (detail_subs ? "CC: On" : "CC: Off"),
            false, HitKind::DetailSubToggle);
        if (m.kind == "anime") {
            draw_button(D2D1::RectF(hx + 410, y + 278, hx + 500, y + 320), detail_audio == "dub" ? "DUB" : "SUB", false, HitKind::DetailAudioToggle);
        }
        y += 380.0f;

        if (!detail_rich.awards.empty()) {
            D2D1_RECT_F ar = D2D1::RectF(x0 + 28, y, win_w - 28, y + 38);
            fill_rect(ar, 0x16161B, 1.0f, 6.0f);
            stroke_rect(ar, 0x3A3A44, 1.0f, 1.0f, 6.0f);
            draw_text("Awards: " + detail_rich.awards, D2D1::RectF(ar.left + 14, ar.top, ar.right - 14, ar.bottom), f_small_b, 0xF5D26A);
            y += 52.0f;
        }
        if (!detail_rich.directors.empty() || !detail_rich.writers.empty()) {
            std::string crew_line;
            if (!detail_rich.directors.empty()) {
                crew_line += "Director: ";
                for (size_t i = 0; i < std::min<size_t>(3, detail_rich.directors.size()); ++i) {
                    if (i) crew_line += ", "; crew_line += detail_rich.directors[i];
                }
            }
            if (!detail_rich.writers.empty()) {
                if (!crew_line.empty()) crew_line += "   ·   ";
                crew_line += "Writers: ";
                for (size_t i = 0; i < std::min<size_t>(3, detail_rich.writers.size()); ++i) {
                    if (i) crew_line += ", "; crew_line += detail_rich.writers[i];
                }
            }
            draw_text(crew_line, D2D1::RectF(x0 + 28, y, win_w - 28, y + 26), f_small, 0xB8B8C2);
            y += 36.0f;
        }

        // Seasons & Episodes (TV Shows & Anime)
        if (m.kind == "jw" && m.type == "SHOW" && !detail_seasons.empty()) {
            draw_text("Seasons & Episodes", D2D1::RectF(x0 + 28, y, win_w - 28, y + 30), f_h2, 0xFFFFFF);
            y += 38.0f;
            float sx = x0 + 28.0f;
            for (size_t i = 0; i < detail_seasons.size() && sx + 96 < win_w; ++i) {
                bool act = (static_cast<int>(i) == detail_season_idx);
                D2D1_RECT_F sr = D2D1::RectF(sx, y, sx + 94, y + 32);
                fill_rect(sr, act ? 0xFFFFFF : 0x16161B, 1.0f, 5.0f);
                if (!act) stroke_rect(sr, 0x32323A, 1.0f, 1.0f, 5.0f);
                draw_text("Season " + std::to_string(detail_seasons[i].number), sr, f_small_b, act ? 0x050506 : 0xB8B8C0, 1.0f, DWRITE_TEXT_ALIGNMENT_CENTER);
                hits.push_back({ sr, HitKind::DetailSeason, static_cast<int>(i), "" });
                sx += 102.0f;
            }
            y += 46.0f;
            const auto& eps = detail_seasons[std::min(detail_season_idx, static_cast<int>(detail_seasons.size()) - 1)].episodes;
            int ecols = 2;
            float ew = (cw - 56.0f - 12.0f) / ecols;
            for (size_t i = 0; i < eps.size(); ++i) {
                int c = static_cast<int>(i) % ecols;
                int r = static_cast<int>(i) / ecols;
                D2D1_RECT_F er = D2D1::RectF(x0 + 28 + c * (ew + 12), y + r * 54, x0 + 28 + c * (ew + 12) + ew, y + r * 54 + 46);
                bool hover = (mouse.x >= er.left && mouse.x <= er.right && mouse.y >= er.top && mouse.y <= er.bottom);
                fill_rect(er, hover ? 0x222228 : 0x121216, 1.0f, 6.0f);
                stroke_rect(er, hover ? 0xFFFFFF : 0x282830, 1.0f, 1.0f, 6.0f);
                draw_text("E" + std::to_string(eps[i].number) + " · " + eps[i].title, D2D1::RectF(er.left + 12, er.top, er.right - 72, er.bottom), f_small_b, 0xFFFFFF);
                draw_text("▶ Play", D2D1::RectF(er.right - 68, er.top, er.right - 10, er.bottom), f_mono, 0xD0D0D8, 1.0f, DWRITE_TEXT_ALIGNMENT_TRAILING);
                hits.push_back({ er, HitKind::DetailEp, static_cast<int>(i), "" });
            }
            int erows = static_cast<int>((eps.size() + ecols - 1) / ecols);
            y += erows * 54.0f + 22.0f;
        } else if (m.kind == "anime" && !detail_anime_eps.empty()) {
            draw_text("Episodes (" + std::to_string(detail_anime_eps.size()) + ")", D2D1::RectF(x0 + 28, y, win_w - 28, y + 30), f_h2, 0xFFFFFF);
            y += 38.0f;
            int ecols = std::max(6, static_cast<int>((cw - 56.0f) / 68.0f));
            for (size_t i = 0; i < std::min<size_t>(detail_anime_eps.size(), 60); ++i) {
                int c = static_cast<int>(i) % ecols;
                int r = static_cast<int>(i) / ecols;
                D2D1_RECT_F er = D2D1::RectF(x0 + 28 + c * 64, y + r * 44, x0 + 28 + c * 64 + 56, y + r * 44 + 36);
                bool hover = (mouse.x >= er.left && mouse.x <= er.right && mouse.y >= er.top && mouse.y <= er.bottom);
                fill_rect(er, hover ? 0xFFFFFF : 0x16161B, 1.0f, 5.0f);
                stroke_rect(er, 0x32323A, 1.0f, 1.0f, 5.0f);
                draw_text(std::to_string(detail_anime_eps[i].number), er, f_small_b, hover ? 0x050506 : 0xFFFFFF, 1.0f, DWRITE_TEXT_ALIGNMENT_CENTER);
                hits.push_back({ er, HitKind::DetailEp, static_cast<int>(i), "" });
            }
            int erows = static_cast<int>((std::min<size_t>(detail_anime_eps.size(), 60) + ecols - 1) / ecols);
            y += erows * 44.0f + 22.0f;
        }

        // Cast & Crew with portraits
        if (!detail_rich.cast.empty()) {
            draw_text("Cast & Crew (" + std::to_string(detail_rich.cast.size()) + ")", D2D1::RectF(x0 + 28, y, win_w - 28, y + 30), f_h2, 0xFFFFFF);
            y += 40.0f;
            int ccols = std::max(3, static_cast<int>((cw - 56.0f + 10.0f) / 230.0f));
            float ccw = (cw - 56.0f - (ccols - 1) * 10.0f) / ccols;
            for (size_t i = 0; i < detail_rich.cast.size(); ++i) {
                const auto& cm = detail_rich.cast[i];
                int c = static_cast<int>(i) % ccols;
                int r = static_cast<int>(i) / ccols;
                D2D1_RECT_F cr = D2D1::RectF(x0 + 28 + c * (ccw + 10), y + r * 76, x0 + 28 + c * (ccw + 10) + ccw, y + r * 76 + 66);
                bool hover = (mouse.x >= cr.left && mouse.x <= cr.right && mouse.y >= cr.top && mouse.y <= cr.bottom);
                fill_rect(cr, hover ? 0x202026 : 0x121216, 1.0f, 7.0f);
                stroke_rect(cr, hover ? 0xFFFFFF : 0x282830, 1.0f, 1.0f, 7.0f);
                D2D1_RECT_F av = D2D1::RectF(cr.left + 8, cr.top + 8, cr.left + 48, cr.bottom - 8);
                fill_rect(av, 0x24242B, 1.0f, 4.0f);
                ID2D1Bitmap* pimg = imgs.get(rt, cm.image_url, 140);
                if (pimg) {
                    rt->DrawBitmap(pimg, av, 1.0f, D2D1_BITMAP_INTERPOLATION_MODE_LINEAR);
                } else {
                    std::string init = cm.name.empty() ? "?" : cm.name.substr(0, 1);
                    draw_text(init, av, f_body_b, 0xCFCFD8, 1.0f, DWRITE_TEXT_ALIGNMENT_CENTER);
                }
                draw_text(cm.name, D2D1::RectF(cr.left + 58, cr.top + 12, cr.right - 8, cr.top + 34), f_small_b, 0xFFFFFF);
                draw_text(cm.character.empty() ? cm.role : cm.character, D2D1::RectF(cr.left + 58, cr.top + 34, cr.right - 8, cr.top + 56), f_mono, 0x9C9CA8);
                hits.push_back({ cr, HitKind::CastCard, static_cast<int>(i), cm.name });
            }
            int crows = static_cast<int>((detail_rich.cast.size() + ccols - 1) / ccols);
            y += crows * 76.0f + 40.0f;
        }
        max_scroll_y = std::max(0.0f, y + scroll_y - win_h);
    }

    void draw_watch(float x0) {
        float drawer_h = player_popup.empty() ? 0.0f : 44.0f;
        float top_h = fullscreen ? 0.0f : 56.0f;
        if (!fullscreen) {
            draw_button(D2D1::RectF(x0 + 24, 12, x0 + 106, 44), "← Back", false, HitKind::PlayerBack);
            std::string hdr = detail_item.title;
            if (detail_item.kind == "jw" && detail_item.type == "SHOW" && !detail_seasons.empty()) {
                const auto& s = detail_seasons[std::min(detail_season_idx, static_cast<int>(detail_seasons.size()) - 1)];
                if (!s.episodes.empty()) {
                    const auto& e = s.episodes[std::min(detail_ep_idx, static_cast<int>(s.episodes.size()) - 1)];
                    hdr += "  ·  S" + std::to_string(s.number) + " E" + std::to_string(e.number) + " — " + e.title;
                }
            } else if (detail_item.kind == "anime" && !detail_anime_eps.empty()) {
                const auto& e = detail_anime_eps[std::min(detail_ep_idx, static_cast<int>(detail_anime_eps.size()) - 1)];
                hdr += "  ·  EP " + std::to_string(e.number);
            }
            draw_text(hdr, D2D1::RectF(x0 + 122, 12, win_w - 390, 44), f_body_b, 0xFFFFFF);
            // Top-right Season & Episode pickers + live buffer speed
            float tr = win_w - 20.0f;
            if ((detail_item.kind == "jw" && detail_item.type == "SHOW" && !detail_seasons.empty()) ||
                (detail_item.kind == "anime" && !detail_anime_eps.empty())) {
                int ep_n = 1;
                if (detail_item.kind == "jw" && !detail_seasons.empty()) {
                    const auto& s = detail_seasons[std::min(detail_season_idx, static_cast<int>(detail_seasons.size()) - 1)];
                    if (!s.episodes.empty()) ep_n = s.episodes[std::min(detail_ep_idx, static_cast<int>(s.episodes.size()) - 1)].number;
                } else if (!detail_anime_eps.empty()) {
                    ep_n = detail_anime_eps[std::min(detail_ep_idx, static_cast<int>(detail_anime_eps.size()) - 1)].number;
                }
                std::string elbl = (detail_item.kind == "anime" ? "EP " : "E") + std::to_string(ep_n) + " ▾";
                draw_button(D2D1::RectF(tr - 74, 12, tr, 44), elbl, player_popup == "episode", HitKind::PlayerEpisodeBtn); tr -= 80;
                if (detail_item.kind == "jw" && detail_seasons.size() > 1) {
                    int sn = detail_seasons[std::min(detail_season_idx, static_cast<int>(detail_seasons.size()) - 1)].number;
                    draw_button(D2D1::RectF(tr - 68, 12, tr, 44), "S" + std::to_string(sn) + " ▾", player_popup == "season", HitKind::PlayerSeasonBtn); tr -= 74;
                }
            }
            if (playing) {
                char netb[96];
                double mbps = hls_proxy.current_kbps() / 1000.0;
                if (mbps > 0.1) std::snprintf(netb, sizeof(netb), "● %.1f Mbps · %d buf", mbps, hls_proxy.cached_segments());
                else std::snprintf(netb, sizeof(netb), "● Prefetching (%d buf)", hls_proxy.cached_segments());
                draw_text(netb, D2D1::RectF(tr - 190, 12, tr - 8, 44), f_mono, 0x7CE89B, 1.0f, DWRITE_TEXT_ALIGNMENT_TRAILING);
            }
            video_rect = D2D1::RectF(x0 + 16, top_h, win_w - 16, win_h - PLAYER_BAR_H - drawer_h - 6);
        } else {
            video_rect = D2D1::RectF(0, 0, win_w, win_h - PLAYER_BAR_H - drawer_h);
        }

        fill_rect(video_rect, 0x000000);
        if (!playing || !ff_hwnd) {
            std::string msg = stream_loading ? "Resolving stream & subtitles..."
                : (!stream_error.empty() ? stream_error : (playing ? "Buffering HD video & English audio..." : "Ready"));
            draw_text(msg, video_rect, f_h2, stream_error.empty() ? 0xCCCCCC : 0xFF7B7B, 1.0f, DWRITE_TEXT_ALIGNMENT_CENTER);
        }

        float bar_x0 = fullscreen ? 0.0f : x0;
        float by = win_h - PLAYER_BAR_H;

        // Inline selector drawer directly above bottom controls (zero HWND z-order clipping!)
        if (!player_popup.empty()) {
            float dy = by - drawer_h;
            fill_rect(D2D1::RectF(bar_x0, dy, win_w, by), 0x121218, 1.0f);
            fill_rect(D2D1::RectF(bar_x0, dy, win_w, dy + 1), 0x2E2E3A, 1.0f);
            float px = bar_x0 + 20.0f;
            auto draw_opt = [&](const std::string& label, bool active, const std::string& payload, float w = 88.0f) {
                D2D1_RECT_F r = D2D1::RectF(px, dy + 7, px + w, dy + drawer_h - 7);
                fill_rect(r, active ? 0xFFFFFF : 0x1E1E27, 1.0f, 6.0f);
                if (!active) stroke_rect(r, 0x353544, 1.0f, 1.0f, 6.0f);
                draw_text(label, r, f_small_b, active ? 0x050506 : 0xDCDCE6, 1.0f, DWRITE_TEXT_ALIGNMENT_CENTER);
                hits.push_back({ r, HitKind::PlayerPopupItem, 0, payload });
                px += w + 8.0f;
            };
            if (player_popup == "quality") {
                draw_text("QUALITY:", D2D1::RectF(px, dy, px + 64, by), f_mono, 0x9C9CA8); px += 70;
                draw_opt("Auto (720p)", prefs.quality == "auto", "q:auto", 104);
                for (const auto& q : active_stream.qualities) {
                    draw_opt(q.label, kd::to_lower(prefs.quality) == kd::to_lower(q.id), "q:" + q.id, 78);
                }
            } else if (player_popup == "audio") {
                draw_text("AUDIO:", D2D1::RectF(px, dy, px + 54, by), f_mono, 0x9C9CA8); px += 58;
                if (detail_item.kind == "anime") {
                    draw_opt("Japanese (SUB)", detail_audio != "dub", "an:sub", 124);
                    draw_opt("English (DUB)", detail_audio == "dub", "an:dub", 124);
                } else if (!active_stream.audio_tracks.empty()) {
                    for (const auto& a : active_stream.audio_tracks) {
                        draw_opt(a.label, kd::to_lower(prefs.audio_lang) == kd::to_lower(a.id), "a:" + a.id, 108);
                    }
                } else {
                    draw_opt("English", true, "a:eng", 94);
                }
            } else if (player_popup == "sub") {
                draw_text("SUBS:", D2D1::RectF(px, dy, px + 44, by), f_mono, 0x9C9CA8); px += 48;
                draw_opt("Off", !detail_subs, "s:off", 58);
                int shown = 0;
                for (const auto& so : active_stream.subtitles) {
                    if (px + 108 > win_w - 220 || ++shown > 6) break;
                    bool act = detail_subs && (kd::to_lower(so.label).find(kd::to_lower(prefs.sub_lang)) != std::string::npos);
                    draw_opt(so.label, act, "s:" + so.label, 96);
                }
                // Size selector at right of drawer
                float sx = win_w - 208;
                draw_text("SIZE:", D2D1::RectF(sx, dy, sx + 42, by), f_mono, 0x9C9CA8); sx += 44;
                const char* szn[3] = { "S", "M", "L" };
                int szv[3] = { 15, 20, 26 };
                for (int i = 0; i < 3; ++i) {
                    D2D1_RECT_F r = D2D1::RectF(sx, dy + 7, sx + 44, dy + drawer_h - 7);
                    bool act = (prefs.sub_size == szv[i]);
                    fill_rect(r, act ? 0xFFFFFF : 0x1E1E27, 1.0f, 6.0f);
                    if (!act) stroke_rect(r, 0x353544, 1.0f, 1.0f, 6.0f);
                    draw_text(szn[i], r, f_small_b, act ? 0x050506 : 0xDCDCE6, 1.0f, DWRITE_TEXT_ALIGNMENT_CENTER);
                    hits.push_back({ r, HitKind::PlayerPopupItem, szv[i], "sz:" + std::to_string(szv[i]) });
                    sx += 50;
                }
            } else if (player_popup == "speed") {
                draw_text("SPEED:", D2D1::RectF(px, dy, px + 54, by), f_mono, 0x9C9CA8); px += 58;
                const double spds[] = { 0.75, 1.0, 1.25, 1.5, 2.0 };
                for (double sp : spds) {
                    char lb[16]; std::snprintf(lb, sizeof(lb), "%.2gx", sp);
                    draw_opt(lb, std::abs(prefs.speed - sp) < 0.02, "sp:" + std::to_string(sp), 70);
                }
            } else if (player_popup == "season" && !detail_seasons.empty()) {
                draw_text("SEASON:", D2D1::RectF(px, dy, px + 62, by), f_mono, 0x9C9CA8); px += 66;
                for (size_t i = 0; i < detail_seasons.size() && px + 90 < win_w - 16; ++i) {
                    draw_opt("Season " + std::to_string(detail_seasons[i].number), static_cast<int>(i) == detail_season_idx, "se:" + std::to_string(i), 86);
                }
            } else if (player_popup == "episode") {
                draw_text("EPISODE:", D2D1::RectF(px, dy, px + 68, by), f_mono, 0x9C9CA8); px += 72;
                if (detail_item.kind == "jw" && !detail_seasons.empty()) {
                    const auto& eps = detail_seasons[std::min(detail_season_idx, static_cast<int>(detail_seasons.size()) - 1)].episodes;
                    for (size_t i = 0; i < eps.size() && px + 56 < win_w - 16; ++i) {
                        draw_opt("E" + std::to_string(eps[i].number), static_cast<int>(i) == detail_ep_idx, "ep:" + std::to_string(i), 50);
                    }
                } else {
                    for (size_t i = 0; i < detail_anime_eps.size() && px + 56 < win_w - 16; ++i) {
                        draw_opt(std::to_string(detail_anime_eps[i].number), static_cast<int>(i) == detail_ep_idx, "ep:" + std::to_string(i), 50);
                    }
                }
            }
        }

        // Bottom 2-row control bar
        fill_rect(D2D1::RectF(bar_x0, by, win_w, win_h), 0x0D0D12, 1.0f);
        fill_rect(D2D1::RectF(bar_x0, by, win_w, by + 1), 0x262630, 1.0f);

        // Row 1: Interactive Timeline Scrubber
        float sy = by + 14.0f;
        float tl_l = bar_x0 + 82.0f;
        float tl_r = win_w - 86.0f;
        double dur = (play_duration_sec > 1.0) ? play_duration_sec : std::max(60.0, play_pos_sec + 60.0);
        float frac = static_cast<float>(std::max(0.0, std::min(1.0, play_pos_sec / dur)));
        draw_text(fmt_time(play_pos_sec), D2D1::RectF(bar_x0 + 16, by + 4, tl_l - 10, by + 26), f_mono, 0xE6E6EE, 1.0f, DWRITE_TEXT_ALIGNMENT_TRAILING);
        draw_text(fmt_time(dur), D2D1::RectF(tl_r + 10, by + 4, win_w - 16, by + 26), f_mono, 0x9C9CA8);

        D2D1_RECT_F scrub_hit = D2D1::RectF(tl_l, by + 2, tl_r, by + 28);
        fill_rect(D2D1::RectF(tl_l, sy, tl_r, sy + 5), 0x2A2A34, 1.0f, 2.5f);
        float kx = tl_l + (tl_r - tl_l) * frac;
        fill_rect(D2D1::RectF(tl_l, sy, kx, sy + 5), 0xFFFFFF, 1.0f, 2.5f);
        fill_rect(D2D1::RectF(kx - 6, sy - 3.5f, kx + 6, sy + 8.5f), 0xFFFFFF, 1.0f, 6.0f);
        // Hover timestamp preview pill
        if (mouse.x >= scrub_hit.left && mouse.x <= scrub_hit.right && mouse.y >= scrub_hit.top && mouse.y <= scrub_hit.bottom) {
            float hf = static_cast<float>(mouse.x - tl_l) / std::max(1.0f, tl_r - tl_l);
            D2D1_RECT_F tip = D2D1::RectF(mouse.x - 28, by - 22, mouse.x + 28, by - 2);
            fill_rect(tip, 0x1A1A22, 0.96f, 4.0f); stroke_rect(tip, 0x454556, 1.0f, 1.0f, 4.0f);
            draw_text(fmt_time(hf * dur), tip, f_mono, 0xFFFFFF, 1.0f, DWRITE_TEXT_ALIGNMENT_CENTER);
        }
        hits.push_back({ scrub_hit, HitKind::PlayerScrub, 0, "" });

        // Row 2: Full Controls
        float r2y = by + 36.0f;
        float bx = bar_x0 + 20.0f;
        draw_button(D2D1::RectF(bx, r2y, bx + 84, r2y + 38), paused ? "▶ Play" : "❚❚ Pause", true, HitKind::PlayerPause); bx += 90;
        draw_button(D2D1::RectF(bx, r2y, bx + 52, r2y + 38), "−10s", false, HitKind::PlayerBack10); bx += 58;
        draw_button(D2D1::RectF(bx, r2y, bx + 52, r2y + 38), "+10s", false, HitKind::PlayerFwd10); bx += 58;
        draw_button(D2D1::RectF(bx, r2y, bx + 58, r2y + 38), muted ? "Muted" : "Mute", false, HitKind::PlayerMute); bx += 66;

        // Volume slider
        D2D1_RECT_F vol_hit = D2D1::RectF(bx, r2y + 4, bx + 78, r2y + 34);
        fill_rect(D2D1::RectF(bx, r2y + 17, bx + 78, r2y + 21), 0x2E2E38, 1.0f, 2.0f);
        float vf = muted ? 0.0f : (prefs.volume / 100.0f);
        fill_rect(D2D1::RectF(bx, r2y + 17, bx + 78 * vf, r2y + 21), 0xFFFFFF, 1.0f, 2.0f);
        fill_rect(D2D1::RectF(bx + 78 * vf - 4.5f, r2y + 14.5f, bx + 78 * vf + 4.5f, r2y + 23.5f), 0xFFFFFF, 1.0f, 4.5f);
        hits.push_back({ vol_hit, HitKind::PlayerVol, 0, "" });
        bx += 90;

        // Skip Intro button (anime)
        if (active_stream.intro_end > active_stream.intro_start &&
            play_pos_sec >= active_stream.intro_start && play_pos_sec <= active_stream.intro_end) {
            draw_button(D2D1::RectF(bx, r2y, bx + 92, r2y + 38), "Skip Intro", true, HitKind::PlayerSkipIntro);
        }

        // Right cluster: Quality, Audio, CC, Speed, Prev/Next, Real Fullscreen, Stop
        float rx = win_w - 20.0f;
        draw_button(D2D1::RectF(rx - 58, r2y, rx, r2y + 38), "Stop", false, HitKind::PlayerStop); rx -= 64;
        draw_button(D2D1::RectF(rx - 86, r2y, rx, r2y + 38), fullscreen ? "Exit Full" : "Fullscreen", fullscreen, HitKind::PlayerFull); rx -= 92;
        if ((detail_item.kind == "jw" && detail_item.type == "SHOW") || detail_item.kind == "anime") {
            draw_button(D2D1::RectF(rx - 52, r2y, rx, r2y + 38), "Next›", false, HitKind::PlayerNext); rx -= 58;
            draw_button(D2D1::RectF(rx - 52, r2y, rx, r2y + 38), "‹Prev", false, HitKind::PlayerPrev); rx -= 58;
        }
        char sp_lbl[16]; std::snprintf(sp_lbl, sizeof(sp_lbl), "%.2gx ▾", prefs.speed);
        draw_button(D2D1::RectF(rx - 62, r2y, rx, r2y + 38), sp_lbl, player_popup == "speed", HitKind::PlayerSpeedBtn); rx -= 68;
        std::string cc_lbl = detail_subs ? "CC:On ▾" : "CC:Off ▾";
        draw_button(D2D1::RectF(rx - 74, r2y, rx, r2y + 38), cc_lbl, player_popup == "sub", HitKind::PlayerSubBtn); rx -= 80;
        std::string aud_lbl = (detail_item.kind == "anime") ? (detail_audio == "dub" ? "DUB ▾" : "SUB ▾") : (kd::to_lower(prefs.audio_lang).substr(0, 3) + " ▾");
        if (detail_item.kind == "jw") for (auto& c : aud_lbl) c = static_cast<char>(std::toupper(static_cast<unsigned char>(c)));
        draw_button(D2D1::RectF(rx - 64, r2y, rx, r2y + 38), aud_lbl, player_popup == "audio", HitKind::PlayerAudioBtn); rx -= 70;
        std::string q_lbl = (prefs.quality == "auto" ? "Auto" : prefs.quality) + " ▾";
        draw_button(D2D1::RectF(rx - 72, r2y, rx, r2y + 38), q_lbl, player_popup == "quality", HitKind::PlayerQualityBtn);

        position_ffplay();
    }

    void draw_modal() {
        if (!modal_open) return;
        fill_rect(D2D1::RectF(0, 0, win_w, win_h), 0x000000, 0.72f);
        float mw = std::min(620.0f, win_w - 80.0f), mh = 320.0f;
        D2D1_RECT_F mr = D2D1::RectF((win_w - mw) * 0.5f, (win_h - mh) * 0.5f, (win_w + mw) * 0.5f, (win_h + mh) * 0.5f);
        fill_rect(mr, 0x131317, 1.0f, 10.0f);
        stroke_rect(mr, 0x42424E, 1.0f, 1.5f, 10.0f);
        D2D1_RECT_F av = D2D1::RectF(mr.left + 22, mr.top + 22, mr.left + 126, mr.top + 168);
        fill_rect(av, 0x24242B, 1.0f, 6.0f);
        ID2D1Bitmap* pimg = imgs.get(rt, modal_img, 200);
        if (pimg) rt->DrawBitmap(pimg, av, 1.0f, D2D1_BITMAP_INTERPOLATION_MODE_LINEAR);
        draw_text(modal_title, D2D1::RectF(mr.left + 144, mr.top + 20, mr.right - 72, mr.top + 52), f_h2, 0xFFFFFF);
        draw_text(modal_sub, D2D1::RectF(mr.left + 144, mr.top + 54, mr.right - 22, mr.top + 76), f_mono, 0xAFAFBA);
        draw_text(modal_body, D2D1::RectF(mr.left + 144, mr.top + 84, mr.right - 22, mr.bottom - 20), f_body, 0xD8D8E0, 1.0f,
            DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_WORD_WRAPPING_WRAP);
        draw_button(D2D1::RectF(mr.right - 56, mr.top + 18, mr.right - 18, mr.top + 50), "×", false, HitKind::CloseModal);
    }

    void render() {
        if (!rt) return;
        hits.clear();
        rt->BeginDraw();
        rt->Clear(rgb(0x060608));

        float x0 = fullscreen && view == View::Watch ? 0.0f : RAIL_W;
        float cw = win_w - x0;

        switch (view) {
            case View::Home:   draw_home(x0, cw); break;
            case View::Search: draw_grid_view(x0, cw, "Search Movies, TV & Anime", search_results, "sr", true, false); break;
            case View::Movies: draw_grid_view(x0, cw, "Movies & TV", jw_filter == "MOVIE" ? jw_movies : (jw_filter == "SHOW" ? jw_shows : jw_popular), jw_filter == "MOVIE" ? "jwm" : (jw_filter == "SHOW" ? "jws" : "jwp"), false, true); break;
            case View::Anime:  draw_grid_view(x0, cw, "Trending Anime", anime_home, "an", false, false); break;
            case View::Library: draw_grid_view(x0, cw, "My Favorites (" + profile.name + ")", profile.favorites, "fav", false, false); break;
            case View::Detail: draw_detail(x0, cw); break;
            case View::Watch:  draw_watch(x0); break;
        }
        if (!(fullscreen && view == View::Watch)) draw_rail();
        if (view != View::Watch) draw_bottom_update_bar();
        draw_modal();
        draw_update_modal();

        HRESULT hr = rt->EndDraw();
        if (hr == D2DERR_RECREATE_TARGET) {
            imgs.clear_gpu();
            safe_release(br);
            safe_release(rt);
        }
    }

    const kd::MediaItem* lookup_card(const std::string& tag, int idx) {
        if (tag == "fy" && idx >= 0 && idx < static_cast<int>(for_you.size())) return &for_you[idx];
        if (tag == "sr" && idx >= 0 && idx < static_cast<int>(search_results.size())) return &search_results[idx];
        if (tag == "jwp" && idx >= 0 && idx < static_cast<int>(jw_popular.size())) return &jw_popular[idx];
        if (tag == "jwm" && idx >= 0 && idx < static_cast<int>(jw_movies.size())) return &jw_movies[idx];
        if (tag == "jws" && idx >= 0 && idx < static_cast<int>(jw_shows.size())) return &jw_shows[idx];
        if (tag == "an" && idx >= 0 && idx < static_cast<int>(anime_home.size())) return &anime_home[idx];
        if (tag == "fav" && idx >= 0 && idx < static_cast<int>(profile.favorites.size())) return &profile.favorites[idx];
        return nullptr;
    }

    void handle_click(int x, int y) {
        for (int i = static_cast<int>(hits.size()) - 1; i >= 0; --i) {
            const auto& h = hits[i];
            if (x < h.rect.left || x > h.rect.right || y < h.rect.top || y > h.rect.bottom) continue;
            search_focused = (h.kind == HitKind::SearchBox);
            switch (h.kind) {
                case HitKind::Nav: switch_view(static_cast<View>(h.idx)); return;
                case HitKind::CloseModal: modal_open = false; InvalidateRect(hwnd, nullptr, FALSE); return;
                case HitKind::PlayHero:
                case HitKind::DetailsHero:
                    for (const auto& m : jw_popular) if (m.id == h.str) { open_item_detail(m, h.kind == HitKind::PlayHero); return; }
                    return;
                case HitKind::FavHero:
                    for (const auto& m : jw_popular) if (m.id == h.str) { kd::toggle_profile_favorite(profile, m); refresh_for_you(); InvalidateRect(hwnd, nullptr, FALSE); return; }
                    return;
                case HitKind::AlgoMode:
                    algo_mode = h.str; refresh_for_you(); InvalidateRect(hwnd, nullptr, FALSE); return;
                case HitKind::JwFilter:
                    jw_filter = h.str; scroll_y = 0; InvalidateRect(hwnd, nullptr, FALSE); return;
                case HitKind::SearchBox:
                    InvalidateRect(hwnd, nullptr, FALSE); return;
                case HitKind::SearchSubmit:
                    run_search(); return;
                case HitKind::QuickSearch:
                    search_text = h.str; run_search(); return;
                case HitKind::ContinueCard: {
                    if (h.idx < 0 || h.idx >= static_cast<int>(profile.progress.size())) return;
                    const auto& pr = profile.progress[h.idx];
                    kd::MediaItem m;
                    if (pr.anime_id.rfind("jw:", 0) == 0) {
                        m.kind = "jw"; m.id = pr.anime_id.substr(3);
                        m.type = (pr.season_num > 0 && pr.episode_id.find(":movie") == std::string::npos) ? "SHOW" : "MOVIE";
                    } else {
                        m.kind = "anime"; m.id = pr.anime_id; m.type = "TV";
                    }
                    m.title = pr.title; m.poster = pr.poster;
                    open_item_detail(m, true, pr.season_num, pr.episode_num);
                    return;
                }
                case HitKind::MediaCard: {
                    if (h.str == "mix") {
                        std::vector<kd::MediaItem> mixed;
                        size_t mx = std::max(jw_popular.size(), anime_home.size());
                        for (size_t k = 0; k < mx; ++k) {
                            if (k < jw_popular.size()) mixed.push_back(jw_popular[k]);
                            if (k < anime_home.size()) mixed.push_back(anime_home[k]);
                        }
                        if (h.idx >= 0 && h.idx < static_cast<int>(mixed.size())) open_item_detail(mixed[h.idx], false);
                        return;
                    }
                    const auto* m = lookup_card(h.str, h.idx);
                    if (m) open_item_detail(*m, false);
                    return;
                }
                case HitKind::DetailBack: switch_view(prev_view); return;
                case HitKind::DetailPlay: start_playback(-1.0); return;
                case HitKind::DetailFav: kd::toggle_profile_favorite(profile, detail_item); InvalidateRect(hwnd, nullptr, FALSE); return;
                case HitKind::DetailSubToggle: detail_subs = !detail_subs; InvalidateRect(hwnd, nullptr, FALSE); return;
                case HitKind::DetailAudioToggle: detail_audio = (detail_audio == "dub") ? "sub" : "dub"; InvalidateRect(hwnd, nullptr, FALSE); return;
                case HitKind::DetailSeason: detail_season_idx = h.idx; detail_ep_idx = 0; InvalidateRect(hwnd, nullptr, FALSE); return;
                case HitKind::DetailEp: detail_ep_idx = h.idx; start_playback(0.0); return;
                case HitKind::CastCard: {
                    if (h.idx < 0 || h.idx >= static_cast<int>(detail_rich.cast.size())) return;
                    const auto& cm = detail_rich.cast[h.idx];
                    modal_open = true; modal_title = cm.name;
                    modal_sub = cm.character.empty() ? cm.role : ("as " + cm.character);
                    modal_body = "Loading biography..."; modal_img = cm.image_url;
                    InvalidateRect(hwnd, nullptr, FALSE);
                    std::string name = cm.name;
                    std::thread([this, name]() {
                        std::string slug = name;
                        std::replace(slug.begin(), slug.end(), ' ', '_');
                        auto r = kd::http_get("https://en.wikipedia.org/api/rest_v1/page/summary/" + kd::url_encode(slug),
                            "User-Agent: KomaDeck/1.0 (local native app)\r\n");
                        std::string bio = "No biography summary found.", desc;
                        if (r.ok()) {
                            kd::Json j = kd::Json::parse(r.body);
                            desc = j.at("description").as_str();
                            std::string ext = j.at("extract").as_str();
                            if (!ext.empty()) bio = ext;
                        }
                        post_main([this, name, desc, bio]() {
                            if (modal_open && modal_title == name) {
                                if (!desc.empty()) modal_sub += "  ·  " + desc;
                                modal_body = bio;
                                InvalidateRect(hwnd, nullptr, FALSE);
                            }
                        });
                    }).detach();
                    return;
                }
                case HitKind::UpdateBtn: trigger_update_check(true); return;
                case HitKind::UpdateClose: update_modal_open = false; InvalidateRect(hwnd, nullptr, FALSE); return;
                case HitKind::UpdateCheck: trigger_update_check(true); return;
                case HitKind::UpdateInstall: start_update_download(); return;
                case HitKind::UpdateOpenWeb: {
                    std::string u = update_info.html_url.empty() ? (std::string("https://github.com/") + kd::GH_REPO + "/releases") : update_info.html_url;
                    ShellExecuteW(hwnd, L"open", kd::to_wide(u).c_str(), nullptr, nullptr, SW_SHOWNORMAL);
                    return;
                }
                case HitKind::PlayerBack:
                case HitKind::PlayerStop:
                    stop_ffplay(true);
                    if (is_os_fullscreen) set_fullscreen(false);
                    view = View::Detail;
                    InvalidateRect(hwnd, nullptr, FALSE);
                    return;
                case HitKind::PlayerPause: paused = !paused; send_ffplay_key(VK_SPACE); InvalidateRect(hwnd, nullptr, FALSE); return;
                case HitKind::PlayerBack10: play_pos_sec = std::max(0.0, play_pos_sec - 10.0); send_ffplay_key(VK_LEFT); InvalidateRect(hwnd, nullptr, FALSE); return;
                case HitKind::PlayerFwd10: play_pos_sec += 10.0; send_ffplay_key(VK_RIGHT); InvalidateRect(hwnd, nullptr, FALSE); return;
                case HitKind::PlayerMute: muted = !muted; send_ffplay_key('M'); InvalidateRect(hwnd, nullptr, FALSE); return;
                case HitKind::PlayerVol: {
                    float f = std::max(0.0f, std::min(1.0f, (x - h.rect.left) / std::max(1.0f, h.rect.right - h.rect.left)));
                    prefs.volume = static_cast<int>(std::round(f * 100.0f));
                    muted = (prefs.volume == 0);
                    kd::save_player_prefs(prefs);
                    if (playing) launch_ffplay(active_stream, play_pos_sec);
                    InvalidateRect(hwnd, nullptr, FALSE);
                    return;
                }
                case HitKind::PlayerScrub: {
                    float f = std::max(0.0f, std::min(1.0f, (x - h.rect.left) / std::max(1.0f, h.rect.right - h.rect.left)));
                    double dur = (play_duration_sec > 1.0) ? play_duration_sec : std::max(60.0, play_pos_sec + 60.0);
                    double target = f * dur;
                    if (playing) launch_ffplay(active_stream, target);
                    InvalidateRect(hwnd, nullptr, FALSE);
                    return;
                }
                case HitKind::PlayerSkipIntro:
                    if (playing && active_stream.intro_end > 0) launch_ffplay(active_stream, active_stream.intro_end);
                    return;
                case HitKind::PlayerQualityBtn:
                    player_popup = (player_popup == "quality") ? "" : "quality";
                    InvalidateRect(hwnd, nullptr, FALSE);
                    return;
                case HitKind::PlayerAudioBtn:
                    player_popup = (player_popup == "audio") ? "" : "audio";
                    InvalidateRect(hwnd, nullptr, FALSE);
                    return;
                case HitKind::PlayerSubBtn:
                    player_popup = (player_popup == "sub") ? "" : "sub";
                    InvalidateRect(hwnd, nullptr, FALSE);
                    return;
                case HitKind::PlayerSpeedBtn:
                    player_popup = (player_popup == "speed") ? "" : "speed";
                    InvalidateRect(hwnd, nullptr, FALSE);
                    return;
                case HitKind::PlayerSeasonBtn:
                    player_popup = (player_popup == "season") ? "" : "season";
                    InvalidateRect(hwnd, nullptr, FALSE);
                    return;
                case HitKind::PlayerEpisodeBtn:
                    player_popup = (player_popup == "episode") ? "" : "episode";
                    InvalidateRect(hwnd, nullptr, FALSE);
                    return;
                case HitKind::PlayerPopupItem: {
                    if (h.str.rfind("q:", 0) == 0) {
                        prefs.quality = h.str.substr(2);
                        kd::save_player_prefs(prefs);
                        player_popup.clear();
                        if (playing) launch_ffplay(active_stream, play_pos_sec);
                    } else if (h.str.rfind("a:", 0) == 0) {
                        prefs.audio_lang = h.str.substr(2);
                        kd::save_player_prefs(prefs);
                        player_popup.clear();
                        if (playing) launch_ffplay(active_stream, play_pos_sec);
                    } else if (h.str.rfind("an:", 0) == 0) {
                        detail_audio = h.str.substr(3);
                        player_popup.clear();
                        start_playback(play_pos_sec);
                    } else if (h.str == "s:off") {
                        detail_subs = false;
                        prefs.subs_enabled = false;
                        kd::save_player_prefs(prefs);
                        player_popup.clear();
                        if (playing) launch_ffplay(active_stream, play_pos_sec);
                    } else if (h.str.rfind("s:", 0) == 0) {
                        detail_subs = true;
                        prefs.subs_enabled = true;
                        prefs.sub_lang = h.str.substr(2);
                        kd::save_player_prefs(prefs);
                        player_popup.clear();
                        if (playing) launch_ffplay(active_stream, play_pos_sec);
                    } else if (h.str.rfind("sz:", 0) == 0) {
                        prefs.sub_size = h.idx;
                        kd::save_player_prefs(prefs);
                        if (playing && detail_subs) launch_ffplay(active_stream, play_pos_sec);
                    } else if (h.str.rfind("sp:", 0) == 0) {
                        prefs.speed = std::atof(h.str.substr(3).c_str());
                        kd::save_player_prefs(prefs);
                        player_popup.clear();
                        if (playing) launch_ffplay(active_stream, play_pos_sec);
                    } else if (h.str.rfind("se:", 0) == 0) {
                        int ni = std::atoi(h.str.substr(3).c_str());
                        if (ni >= 0 && ni < static_cast<int>(detail_seasons.size())) {
                            detail_season_idx = ni;
                            detail_ep_idx = 0;
                            player_popup.clear();
                            start_playback(0.0);
                        }
                    } else if (h.str.rfind("ep:", 0) == 0) {
                        int ni = std::atoi(h.str.substr(3).c_str());
                        detail_ep_idx = ni;
                        player_popup.clear();
                        start_playback(0.0);
                    }
                    InvalidateRect(hwnd, nullptr, FALSE);
                    return;
                }
                case HitKind::PlayerCC: detail_subs = !detail_subs; prefs.subs_enabled = detail_subs; kd::save_player_prefs(prefs); if (playing) launch_ffplay(active_stream, play_pos_sec); InvalidateRect(hwnd, nullptr, FALSE); return;
                case HitKind::PlayerFull: set_fullscreen(!fullscreen); return;
                case HitKind::PlayerPrev:
                    if (detail_ep_idx > 0) { --detail_ep_idx; start_playback(0.0); }
                    return;
                case HitKind::PlayerNext: {
                    int max_ep = (detail_item.kind == "jw" && !detail_seasons.empty())
                        ? static_cast<int>(detail_seasons[detail_season_idx].episodes.size())
                        : static_cast<int>(detail_anime_eps.size());
                    if (detail_ep_idx + 1 < max_ep) { ++detail_ep_idx; start_playback(0.0); }
                    return;
                }
                default: return;
            }
        }
        search_focused = false;
        InvalidateRect(hwnd, nullptr, FALSE);
    }

    bool init_graphics(HWND h) {
        hwnd = h;
        D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, &d2d);
        DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED, __uuidof(IDWriteFactory), reinterpret_cast<IUnknown**>(&dw));

        auto mk_fmt = [&](IDWriteTextFormat*& out, float sz, DWRITE_FONT_WEIGHT w, const wchar_t* fam = L"Segoe UI") {
            dw->CreateTextFormat(fam, nullptr, w, DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, sz, L"en-US", &out);
            out->SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_CENTER);
            DWRITE_TRIMMING tr{ DWRITE_TRIMMING_GRANULARITY_CHARACTER, 0, 0 };
            out->SetTrimming(&tr, nullptr);
        };
        mk_fmt(f_brand, 18.0f, DWRITE_FONT_WEIGHT_BOLD);
        mk_fmt(f_hero, 42.0f, DWRITE_FONT_WEIGHT_BOLD);
        mk_fmt(f_h2, 20.0f, DWRITE_FONT_WEIGHT_SEMI_BOLD);
        mk_fmt(f_body, 14.0f, DWRITE_FONT_WEIGHT_NORMAL);
        mk_fmt(f_body_b, 14.0f, DWRITE_FONT_WEIGHT_SEMI_BOLD);
        mk_fmt(f_small, 12.5f, DWRITE_FONT_WEIGHT_NORMAL);
        mk_fmt(f_small_b, 12.5f, DWRITE_FONT_WEIGHT_SEMI_BOLD);
        mk_fmt(f_mono, 11.0f, DWRITE_FONT_WEIGHT_SEMI_BOLD, L"Consolas");
        f_body->SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_NEAR);
        f_hero->SetParagraphAlignment(DWRITE_PARAGRAPH_ALIGNMENT_NEAR);

        recreate_rt();
        imgs.start(h);
        return true;
    }

    void recreate_rt() {
        if (rt) return;
        RECT rc{}; GetClientRect(hwnd, &rc);
        D2D1_SIZE_U sz = D2D1::SizeU(std::max<LONG>(1, rc.right), std::max<LONG>(1, rc.bottom));
        d2d->CreateHwndRenderTarget(D2D1::RenderTargetProperties(), D2D1::HwndRenderTargetProperties(hwnd, sz), &rt);
        if (rt) {
            rt->SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
            rt->CreateSolidColorBrush(rgb(0xFFFFFF), &br);
        }
    }

    void cleanup() {
        stop_ffplay(true);
        imgs.stop();
        safe_release(f_brand); safe_release(f_hero); safe_release(f_h2);
        safe_release(f_body); safe_release(f_body_b); safe_release(f_small);
        safe_release(f_small_b); safe_release(f_mono);
        safe_release(br); safe_release(rt); safe_release(dw); safe_release(d2d);
        if (job) { CloseHandle(job); job = nullptr; }
    }
};

App g_app;

struct FindCtx { DWORD pid; HWND found; };
BOOL CALLBACK enum_ffplay_cb(HWND hw, LPARAM lp) {
    auto* ctx = reinterpret_cast<FindCtx*>(lp);
    DWORD wp = 0;
    GetWindowThreadProcessId(hw, &wp);
    if (wp == ctx->pid && IsWindowVisible(hw)) {
        wchar_t cls[64]{};
        GetClassNameW(hw, cls, 64);
        if (wcsstr(cls, L"SDL") || wcsstr(cls, L"KomaDeck") == nullptr) {
            ctx->found = hw;
            return FALSE;
        }
    }
    return TRUE;
}

LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) {
    switch (msg) {
        case WM_CREATE: {
            g_app.job = CreateJobObjectW(nullptr, nullptr);
            if (g_app.job) {
                JOBOBJECT_EXTENDED_LIMIT_INFORMATION jeli{};
                jeli.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                SetInformationJobObject(g_app.job, JobObjectExtendedLimitInformation, &jeli, sizeof(jeli));
            }
            BOOL dark = TRUE;
            DwmSetWindowAttribute(hwnd, 20 /* DWMWA_USE_IMMERSIVE_DARK_MODE */, &dark, sizeof(dark));
            g_app.init_graphics(hwnd);
            g_app.update_ram();
            SetTimer(hwnd, TIMER_RAM_TICK, 1500, nullptr);
            g_app.load_initial_catalog();
            return 0;
        }
        case WM_SIZE: {
            g_app.win_w = static_cast<float>(LOWORD(lp));
            g_app.win_h = static_cast<float>(HIWORD(lp));
            if (g_app.rt) g_app.rt->Resize(D2D1::SizeU(std::max<UINT>(1, LOWORD(lp)), std::max<UINT>(1, HIWORD(lp))));
            g_app.position_ffplay();
            InvalidateRect(hwnd, nullptr, FALSE);
            return 0;
        }
        case WM_GETMINMAXINFO: {
            auto* mmi = reinterpret_cast<MINMAXINFO*>(lp);
            mmi->ptMinTrackSize.x = 920;
            mmi->ptMinTrackSize.y = 600;
            return 0;
        }
        case WM_TIMER: {
            if (wp == TIMER_RAM_TICK) {
                g_app.update_ram();
                InvalidateRect(hwnd, nullptr, FALSE);
            } else if (wp == TIMER_FF_FIND) {
                if (!g_app.ff_pi.dwProcessId) { KillTimer(hwnd, TIMER_FF_FIND); return 0; }
                FindCtx ctx{ g_app.ff_pi.dwProcessId, nullptr };
                EnumWindows(enum_ffplay_cb, reinterpret_cast<LPARAM>(&ctx));
                if (ctx.found) {
                    KillTimer(hwnd, TIMER_FF_FIND);
                    g_app.ff_hwnd = ctx.found;
                    LONG_PTR style = GetWindowLongPtrW(g_app.ff_hwnd, GWL_STYLE);
                    style = (style & ~(WS_POPUP | WS_CAPTION | WS_THICKFRAME)) | WS_CHILD | WS_VISIBLE;
                    SetWindowLongPtrW(g_app.ff_hwnd, GWL_STYLE, style);
                    SetParent(g_app.ff_hwnd, hwnd);
                    g_app.position_ffplay();
                    InvalidateRect(hwnd, nullptr, FALSE);
                } else if (++g_app.ff_find_tries > 500) {
                    KillTimer(hwnd, TIMER_FF_FIND);
                }
            } else if (wp == TIMER_PLAY_TICK) {
                if (g_app.ff_pi.hProcess) {
                    DWORD ec = STILL_ACTIVE;
                    if (GetExitCodeProcess(g_app.ff_pi.hProcess, &ec) && ec != STILL_ACTIVE) {
                        g_app.stop_ffplay(true);
                        InvalidateRect(hwnd, nullptr, FALSE);
                        return 0;
                    }
                    int64_t now = kd::now_ms();
                    if (!g_app.paused && g_app.ff_hwnd) {
                        g_app.play_pos_sec += (now - g_app.play_tick_ms) / 1000.0;
                    }
                    g_app.play_tick_ms = now;
                    InvalidateRect(hwnd, nullptr, FALSE);
                }
            }
            return 0;
        }
        case WM_APP_IMG_READY:
            InvalidateRect(hwnd, nullptr, FALSE);
            return 0;
        case WM_APP_DATA_READY: {
            std::vector<std::function<void()>> fns;
            {
                std::lock_guard<std::mutex> lk(g_app.data_mtx);
                fns.swap(g_app.main_queue);
            }
            for (auto& fn : fns) fn();
            return 0;
        }
        case WM_MOUSEMOVE:
            g_app.mouse.x = static_cast<short>(LOWORD(lp));
            g_app.mouse.y = static_cast<short>(HIWORD(lp));
            InvalidateRect(hwnd, nullptr, FALSE);
            return 0;
        case WM_LBUTTONDOWN:
            g_app.handle_click(static_cast<short>(LOWORD(lp)), static_cast<short>(HIWORD(lp)));
            return 0;
        case WM_MOUSEWHEEL: {
            int delta = GET_WHEEL_DELTA_WPARAM(wp);
            g_app.scroll_y = std::max(0.0f, std::min(g_app.max_scroll_y, g_app.scroll_y - delta * 0.72f));
            InvalidateRect(hwnd, nullptr, FALSE);
            return 0;
        }
        case WM_CHAR: {
            if (g_app.search_focused && wp >= 32 && wp < 127) {
                g_app.search_text.push_back(static_cast<char>(wp));
                InvalidateRect(hwnd, nullptr, FALSE);
            }
            return 0;
        }
        case WM_KEYDOWN: {
            if (wp == VK_ESCAPE) {
                if (g_app.update_modal_open) g_app.update_modal_open = false;
                else if (g_app.modal_open) g_app.modal_open = false;
                else if (!g_app.player_popup.empty()) g_app.player_popup.clear();
                else if (g_app.view == View::Watch && g_app.fullscreen) { g_app.set_fullscreen(false); }
                else if (g_app.view == View::Watch) { g_app.stop_ffplay(true); g_app.view = View::Detail; }
                else if (g_app.view == View::Detail) g_app.switch_view(g_app.prev_view);
                InvalidateRect(hwnd, nullptr, FALSE);
                return 0;
            }
            if (g_app.search_focused) {
                if (wp == VK_BACK && !g_app.search_text.empty()) { g_app.search_text.pop_back(); InvalidateRect(hwnd, nullptr, FALSE); }
                else if (wp == VK_RETURN) g_app.run_search();
                return 0;
            }
            if (g_app.view == View::Watch) {
                if (wp == 'F' || wp == VK_F11) { g_app.set_fullscreen(!g_app.fullscreen); return 0; }
                if (g_app.playing) {
                    if (wp == VK_SPACE) { g_app.paused = !g_app.paused; g_app.send_ffplay_key(VK_SPACE); InvalidateRect(hwnd, nullptr, FALSE); }
                    else if (wp == VK_LEFT) { g_app.play_pos_sec = std::max(0.0, g_app.play_pos_sec - 10.0); g_app.send_ffplay_key(VK_LEFT); }
                    else if (wp == VK_RIGHT) { g_app.play_pos_sec += 10.0; g_app.send_ffplay_key(VK_RIGHT); }
                    else if (wp == 'M') { g_app.muted = !g_app.muted; g_app.send_ffplay_key('M'); InvalidateRect(hwnd, nullptr, FALSE); }
                }
            }
            return 0;
        }
        case WM_PAINT: {
            PAINTSTRUCT ps;
            BeginPaint(hwnd, &ps);
            g_app.recreate_rt();
            g_app.render();
            EndPaint(hwnd, &ps);
            return 0;
        }
        case WM_ERASEBKGND:
            return 1;
        case WM_DESTROY:
            g_app.cleanup();
            PostQuitMessage(0);
            return 0;
    }
    return DefWindowProcW(hwnd, msg, wp, lp);
}

} // namespace

int WINAPI wWinMain(HINSTANCE hInst, HINSTANCE, PWSTR, int nCmdShow) {
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    WNDCLASSEXW wc{};
    wc.cbSize = sizeof(wc);
    wc.lpfnWndProc = WndProc;
    wc.hInstance = hInst;
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hIcon = LoadIconW(hInst, MAKEINTRESOURCEW(101));
    wc.hIconSm = wc.hIcon;
    wc.lpszClassName = L"KomaDeckNativeWindow";
    RegisterClassExW(&wc);

    HWND hwnd = CreateWindowExW(
        0, wc.lpszClassName, L"KomaDeck",
        WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
        CW_USEDEFAULT, CW_USEDEFAULT, 1280, 800,
        nullptr, nullptr, hInst, nullptr);
    if (!hwnd) return 1;

    ShowWindow(hwnd, nCmdShow);
    UpdateWindow(hwnd);

    MSG msg{};
    while (GetMessageW(&msg, nullptr, 0, 0)) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    CoUninitialize();
    return static_cast<int>(msg.wParam);
}
