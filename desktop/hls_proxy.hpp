#pragma once
#include "http.hpp"
#include <algorithm>
#include <atomic>
#include <condition_variable>
#include <cstdint>
#include <deque>
#include <map>
#include <mutex>
#include <regex>
#include <set>
#include <sstream>
#include <string>
#include <thread>
#include <vector>

namespace kd {

/*
 * In-process Winsock loopback HLS proxy active ONLY during playback.
 * - Filters VixSrc master M3U8 to the user-selected quality & audio track.
 * - Rewrites sub-playlists so segments go through /seg with a 5-worker parallel
 *   sliding-window prefetch cache (6 segments ahead, bounded ~14 MB RAM cap).
 * - Caches AES-128 decryption keys in RAM so ffplay never stalls fetching enc.key.
 */
class ParallelHlsProxy {
public:
    static constexpr size_t MAX_CACHED_SEGS = 16;
    static constexpr size_t MAX_CACHE_BYTES = 20 * 1024 * 1024;
    static constexpr int PREFETCH_AHEAD = 8;
    static constexpr int WORKER_COUNT = 8;

    ~ParallelHlsProxy() { stop(); }

    std::string start(
        const std::string& master_m3u8_body,
        const std::string& referer,
        const std::string& origin,
        const std::string& user_agent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
    {
        stop();
        if (master_m3u8_body.empty()) return {};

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
            listen(srv, 16) != 0) {
            stop();
            return {};
        }
        int len = sizeof(addr);
        if (getsockname(srv, reinterpret_cast<sockaddr*>(&addr), &len) != 0) {
            stop();
            return {};
        }
        port = ntohs(addr.sin_port);
        base_referer = referer;
        base_origin = origin;
        base_ua = user_agent;
        extra_hdrs = "User-Agent: " + user_agent + "\r\n";
        if (!referer.empty()) extra_hdrs += "Referer: " + referer + "\r\n";
        if (!origin.empty()) extra_hdrs += "Origin: " + origin + "\r\n";

        master_payload = rewrite_master(master_m3u8_body);
        running = true;

        for (int i = 0; i < WORKER_COUNT; ++i) {
            prefetch_workers.emplace_back([this]() { prefetch_loop(); });
        }
        accept_thr = std::thread([this]() { accept_loop(); });
        // Pre-warm sub-playlists + AES key + initial segments before ffplay finishes spawning!
        prewarm_master(master_m3u8_body);
        return "http://127.0.0.1:" + std::to_string(port) + "/master.m3u8";
    }

    void stop() {
        running = false;
        if (srv != INVALID_SOCKET) {
            closesocket(srv);
            srv = INVALID_SOCKET;
        }
        cv.notify_all();
        if (accept_thr.joinable()) accept_thr.join();
        for (auto& t : prefetch_workers) if (t.joinable()) t.join();
        prefetch_workers.clear();
        // Wait for any active detached client handlers to finish before clearing state
        {
            std::unique_lock<std::mutex> lk(mtx);
            client_cv.wait_for(lk, std::chrono::seconds(4), [&]() { return active_clients.load() == 0; });
            seg_cache.clear();
            seg_lru.clear();
            inflight.clear();
            prefetch_q.clear();
            playlists.clear();
            sub_cache.clear();
            key_cache.clear();
            total_cache_bytes = 0;
            master_payload.clear();
        }
        if (wsa_ok) { WSACleanup(); wsa_ok = false; }
    }

    double current_kbps() const { return avg_kbps.load(); }
    int cached_segments() const { return cached_count.load(); }

private:
    struct CachedSeg {
        std::string bytes;
        bool ok = false;
    };

    SOCKET srv = INVALID_SOCKET;
    int port = 0;
    bool wsa_ok = false;
    std::atomic<bool> running{ false };
    std::atomic<double> avg_kbps{ 0.0 };
    std::atomic<int> cached_count{ 0 };

    std::string base_referer, base_origin, base_ua, extra_hdrs;
    std::string master_payload;

    std::thread accept_thr;
    std::vector<std::thread> prefetch_workers;

    std::mutex mtx;
    std::condition_variable cv;
    std::condition_variable client_cv;
    std::atomic<int> active_clients{ 0 };
    std::map<std::string, CachedSeg> seg_cache;
    std::deque<std::string> seg_lru;
    std::set<std::string> inflight;
    std::deque<std::string> prefetch_q;
    std::map<int, std::vector<std::string>> playlists;
    std::map<std::string, std::string> sub_cache;
    std::map<std::string, std::string> key_cache;
    size_t total_cache_bytes = 0;
    int next_pl_id = 1;

    static std::string resolve_url(const std::string& base, const std::string& ref) {
        if (ref.empty()) return {};
        if (ref.rfind("http://", 0) == 0 || ref.rfind("https://", 0) == 0) return ref;
        if (ref.rfind("//", 0) == 0) return "https:" + ref;
        std::regex orig_re(R"(^(https?://[^/]+))");
        std::smatch m;
        if (!std::regex_search(base, m, orig_re)) return ref;
        std::string origin = m[1].str();
        if (ref[0] == '/') return origin + ref;
        auto slash = base.find_last_of('/');
        auto q = base.find('?');
        std::string b = (q != std::string::npos) ? base.substr(0, q) : base;
        slash = b.find_last_of('/');
        if (slash != std::string::npos && slash > 8) return b.substr(0, slash + 1) + ref;
        return origin + "/" + ref;
    }

    static std::string url_decode(const std::string& s) {
        std::string out;
        out.reserve(s.size());
        auto hv = [](char c) -> int {
            if (c >= '0' && c <= '9') return c - '0';
            if (c >= 'a' && c <= 'f') return c - 'a' + 10;
            if (c >= 'A' && c <= 'F') return c - 'A' + 10;
            return -1;
        };
        for (size_t i = 0; i < s.size(); ++i) {
            if (s[i] == '%' && i + 2 < s.size()) {
                int a = hv(s[i + 1]), b = hv(s[i + 2]);
                if (a >= 0 && b >= 0) {
                    out.push_back(static_cast<char>((a << 4) | b));
                    i += 2;
                    continue;
                }
            }
            if (s[i] == '+') out.push_back(' ');
            else out.push_back(s[i]);
        }
        return out;
    }

    static std::string query_param(const std::string& path, const std::string& key) {
        auto qpos = path.find('?');
        if (qpos == std::string::npos) return {};
        std::string qs = path.substr(qpos + 1);
        std::string prefix = key + "=";
        size_t pos = 0;
        while (pos < qs.size()) {
            size_t amp = qs.find('&', pos);
            std::string pair = (amp == std::string::npos) ? qs.substr(pos) : qs.substr(pos, amp - pos);
            if (pair.rfind(prefix, 0) == 0) return url_decode(pair.substr(prefix.size()));
            if (amp == std::string::npos) break;
            pos = amp + 1;
        }
        return {};
    }

    std::string local_sub_url(const std::string& abs_url) const {
        return "http://127.0.0.1:" + std::to_string(port) + "/sub.m3u8?u=" + url_encode(abs_url);
    }
    std::string local_key_url(const std::string& abs_url) const {
        return "http://127.0.0.1:" + std::to_string(port) + "/enc.key?u=" + url_encode(abs_url);
    }
    std::string local_seg_url(const std::string& abs_url, int pl_id, int idx) const {
        return "http://127.0.0.1:" + std::to_string(port) + "/seg/" + std::to_string(pl_id) + "/" +
            std::to_string(idx) + ".ts?u=" + url_encode(abs_url);
    }

    std::string rewrite_master(const std::string& m3u8) {
        std::istringstream iss(m3u8);
        std::string line, out;
        std::regex uri_re(R"re(URI="([^"]+)")re");
        while (std::getline(iss, line)) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            if (line.empty()) continue;
            if (line[0] == '#') {
                std::smatch m;
                if (line.find("TYPE=AUDIO") != std::string::npos && std::regex_search(line, m, uri_re)) {
                    std::string abs_u = resolve_url(base_referer, m[1].str());
                    out += std::regex_replace(line, uri_re, "URI=\"" + local_sub_url(abs_u) + "\"") + "\n";
                } else {
                    out += line + "\n";
                }
            } else {
                std::string abs_u = resolve_url(base_referer, line);
                out += local_sub_url(abs_u) + "\n";
            }
        }
        return out;
    }

    void prewarm_master(const std::string& m3u8) {
        std::istringstream iss(m3u8);
        std::string line;
        std::regex uri_re(R"re(URI="([^"]+)")re");
        std::vector<std::string> targets;
        while (std::getline(iss, line)) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            if (line.empty()) continue;
            if (line[0] == '#') {
                std::smatch m;
                if (line.find("TYPE=AUDIO") != std::string::npos && std::regex_search(line, m, uri_re)) {
                    targets.push_back(resolve_url(base_referer, m[1].str()));
                }
            } else {
                targets.push_back(resolve_url(base_referer, line));
            }
        }
        for (const auto& u : targets) {
            active_clients.fetch_add(1);
            std::thread([this, u]() {
                if (running) fetch_and_rewrite_sub(u);
                if (active_clients.fetch_sub(1) == 1) {
                    std::lock_guard<std::mutex> lk(mtx);
                    client_cv.notify_all();
                }
            }).detach();
        }
    }

    std::string fetch_and_rewrite_sub(const std::string& abs_url) {
        {
            std::lock_guard<std::mutex> lk(mtx);
            auto it = sub_cache.find(abs_url);
            if (it != sub_cache.end()) return it->second;
        }
        auto resp = http_request("GET", abs_url, extra_hdrs, "", 4 * 1024 * 1024, 10000);
        if (!resp.ok() || resp.body.empty()) return {};

        int pl_id = 0;
        std::vector<std::string> segs;
        std::istringstream iss(resp.body);
        std::string line, out;
        std::regex uri_re(R"re(URI="([^"]+)")re");

        {
            std::lock_guard<std::mutex> lk(mtx);
            pl_id = next_pl_id++;
        }

        std::string first_key_url;
        while (std::getline(iss, line)) {
            if (!line.empty() && line.back() == '\r') line.pop_back();
            if (line.empty()) continue;
            if (line[0] == '#') {
                std::smatch m;
                if ((line.rfind("#EXT-X-KEY", 0) == 0 || line.rfind("#EXT-X-MAP", 0) == 0) &&
                    std::regex_search(line, m, uri_re)) {
                    std::string ku = resolve_url(abs_url, m[1].str());
                    if (line.rfind("#EXT-X-KEY", 0) == 0) {
                        if (first_key_url.empty()) first_key_url = ku;
                        out += std::regex_replace(line, uri_re, "URI=\"" + local_key_url(ku) + "\"") + "\n";
                    } else {
                        out += std::regex_replace(line, uri_re, "URI=\"" + local_seg_url(ku, pl_id, -1) + "\"") + "\n";
                    }
                } else {
                    out += line + "\n";
                }
            } else {
                std::string su = resolve_url(abs_url, line);
                int idx = static_cast<int>(segs.size());
                segs.push_back(su);
                out += local_seg_url(su, pl_id, idx) + "\n";
            }
        }
        {
            std::lock_guard<std::mutex> lk(mtx);
            playlists[pl_id] = std::move(segs);
            sub_cache[abs_url] = out;
        }
        if (!first_key_url.empty()) fetch_key(first_key_url);
        schedule_ahead(pl_id, -1);
        return out;
    }

    std::string fetch_key(const std::string& abs_url) {
        {
            std::lock_guard<std::mutex> lk(mtx);
            auto it = key_cache.find(abs_url);
            if (it != key_cache.end()) return it->second;
        }
        auto resp = http_request("GET", abs_url, extra_hdrs, "", 64 * 1024, 8000);
        if (!resp.ok()) return {};
        {
            std::lock_guard<std::mutex> lk(mtx);
            key_cache[abs_url] = resp.body;
        }
        return resp.body;
    }

    void store_seg(const std::string& url, CachedSeg cs) {
        size_t sz = cs.bytes.size();
        auto old = seg_cache.find(url);
        if (old != seg_cache.end()) {
            total_cache_bytes -= old->second.bytes.size();
            seg_cache.erase(old);
            seg_lru.erase(std::remove(seg_lru.begin(), seg_lru.end(), url), seg_lru.end());
        }
        while ((seg_cache.size() >= MAX_CACHED_SEGS || total_cache_bytes + sz > MAX_CACHE_BYTES) && !seg_lru.empty()) {
            std::string ev = seg_lru.front();
            seg_lru.pop_front();
            auto eit = seg_cache.find(ev);
            if (eit != seg_cache.end()) {
                total_cache_bytes -= eit->second.bytes.size();
                seg_cache.erase(eit);
            }
        }
        seg_cache[url] = std::move(cs);
        seg_lru.push_back(url);
        total_cache_bytes += sz;
        cached_count.store(static_cast<int>(seg_cache.size()));
    }

    void schedule_ahead(int pl_id, int cur_idx) {
        if (pl_id <= 0 || cur_idx < -1) return;
        std::lock_guard<std::mutex> lk(mtx);
        auto pit = playlists.find(pl_id);
        if (pit == playlists.end()) return;
        const auto& segs = pit->second;
        for (int k = 1; k <= PREFETCH_AHEAD; ++k) {
            size_t ni = static_cast<size_t>(cur_idx + k);
            if (ni >= segs.size()) break;
            const std::string& u = segs[ni];
            if (seg_cache.count(u) || inflight.count(u)) continue;
            if (std::find(prefetch_q.begin(), prefetch_q.end(), u) != prefetch_q.end()) continue;
            prefetch_q.push_back(u);
        }
        cv.notify_all();
    }

    std::string download_seg_blocking(const std::string& url) {
        int64_t t0 = now_ms();
        auto resp = http_request("GET", url, extra_hdrs, "", 16 * 1024 * 1024, 15000);
        int64_t dt = std::max<int64_t>(1, now_ms() - t0);
        if (resp.ok() && !resp.body.empty()) {
            double kbps = (static_cast<double>(resp.body.size()) * 8.0) / static_cast<double>(dt);
            double prev = avg_kbps.load();
            avg_kbps.store(prev <= 1.0 ? kbps : (prev * 0.7 + kbps * 0.3));
            return resp.body;
        }
        return {};
    }

    std::string get_segment(const std::string& url, int pl_id, int idx) {
        schedule_ahead(pl_id, idx);
        bool need_fetch = false;
        {
            std::unique_lock<std::mutex> lk(mtx);
            auto it = seg_cache.find(url);
            if (it != seg_cache.end() && it->second.ok) {
                return it->second.bytes;
            }
            if (inflight.count(url)) {
                cv.wait_for(lk, std::chrono::seconds(16), [&]() {
                    return !running || !inflight.count(url) || seg_cache.count(url);
                });
                auto it2 = seg_cache.find(url);
                if (it2 != seg_cache.end() && it2->second.ok) return it2->second.bytes;
            }
            if (!inflight.count(url)) {
                inflight.insert(url);
                need_fetch = true;
            }
        }
        if (!need_fetch) return {};
        std::string bytes = download_seg_blocking(url);
        {
            std::lock_guard<std::mutex> lk(mtx);
            inflight.erase(url);
            if (!bytes.empty()) store_seg(url, { bytes, true });
        }
        cv.notify_all();
        return bytes;
    }

    void prefetch_loop() {
        while (running) {
            std::string url;
            {
                std::unique_lock<std::mutex> lk(mtx);
                cv.wait(lk, [&]() { return !running || !prefetch_q.empty(); });
                if (!running) break;
                url = prefetch_q.front();
                prefetch_q.pop_front();
                if (seg_cache.count(url) || inflight.count(url)) continue;
                inflight.insert(url);
            }
            std::string bytes = download_seg_blocking(url);
            {
                std::lock_guard<std::mutex> lk(mtx);
                inflight.erase(url);
                if (!bytes.empty()) store_seg(url, { std::move(bytes), true });
            }
            cv.notify_all();
        }
    }

    static void send_http(SOCKET cli, int status, const char* ctype, const std::string& body) {
        std::string st = (status == 200) ? "200 OK" : (status == 404 ? "404 Not Found" : "502 Bad Gateway");
        std::string hdr = "HTTP/1.1 " + st + "\r\nContent-Type: " + ctype +
            "\r\nContent-Length: " + std::to_string(body.size()) +
            "\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
        send(cli, hdr.data(), static_cast<int>(hdr.size()), 0);
        size_t sent = 0;
        while (sent < body.size()) {
            int chunk = static_cast<int>(std::min<size_t>(65536, body.size() - sent));
            int n = send(cli, body.data() + sent, chunk, 0);
            if (n <= 0) break;
            sent += static_cast<size_t>(n);
        }
    }

    void handle_client(SOCKET cli) {
        char buf[4096]{};
        int n = recv(cli, buf, sizeof(buf) - 1, 0);
        if (n <= 0) { closesocket(cli); return; }
        std::string req(buf, n);
        size_t sp1 = req.find(' ');
        size_t sp2 = (sp1 != std::string::npos) ? req.find(' ', sp1 + 1) : std::string::npos;
        if (sp1 == std::string::npos || sp2 == std::string::npos) { closesocket(cli); return; }
        std::string path = req.substr(sp1 + 1, sp2 - sp1 - 1);

        if (path.rfind("/master.m3u8", 0) == 0) {
            send_http(cli, 200, "application/vnd.apple.mpegurl", master_payload);
        } else if (path.rfind("/sub.m3u8?", 0) == 0 || path.rfind("/sub?", 0) == 0) {
            std::string u = query_param(path, "u");
            std::string body = fetch_and_rewrite_sub(u);
            if (!body.empty()) send_http(cli, 200, "application/vnd.apple.mpegurl", body);
            else send_http(cli, 502, "text/plain", "sub-playlist failed");
        } else if (path.rfind("/enc.key?", 0) == 0 || path.rfind("/key?", 0) == 0) {
            std::string u = query_param(path, "u");
            std::string body = fetch_key(u);
            if (!body.empty()) send_http(cli, 200, "application/octet-stream", body);
            else send_http(cli, 502, "text/plain", "key failed");
        } else if (path.rfind("/seg/", 0) == 0) {
            // /seg/<pl_id>/<idx>.ts?u=<url>
            std::string rest = path.substr(5);
            size_t sl = rest.find('/');
            size_t dot = (sl != std::string::npos) ? rest.find(".ts", sl) : std::string::npos;
            int pl_id = (sl != std::string::npos) ? std::atoi(rest.substr(0, sl).c_str()) : 0;
            int idx = (sl != std::string::npos && dot != std::string::npos) ? std::atoi(rest.substr(sl + 1, dot - sl - 1).c_str()) : 0;
            std::string u = query_param(path, "u");
            std::string body = get_segment(u, pl_id, idx);
            if (!body.empty()) send_http(cli, 200, "video/mp2t", body);
            else send_http(cli, 502, "text/plain", "segment failed");
        } else if (path.rfind("/seg?", 0) == 0) {
            std::string u = query_param(path, "u");
            int pl_id = std::atoi(query_param(path, "p").c_str());
            int idx = std::atoi(query_param(path, "n").c_str());
            std::string body = get_segment(u, pl_id, idx);
            if (!body.empty()) send_http(cli, 200, "video/mp2t", body);
            else send_http(cli, 502, "text/plain", "segment failed");
        } else {
            send_http(cli, 404, "text/plain", "not found");
        }
        closesocket(cli);
    }

    void accept_loop() {
        while (running) {
            SOCKET cli = accept(srv, nullptr, nullptr);
            if (cli == INVALID_SOCKET) break;
            active_clients.fetch_add(1);
            std::thread([this, cli]() {
                if (running) handle_client(cli);
                else closesocket(cli);
                if (active_clients.fetch_sub(1) == 1) {
                    std::lock_guard<std::mutex> lk(mtx);
                    client_cv.notify_all();
                }
            }).detach();
        }
    }
};

} // namespace kd
