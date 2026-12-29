#pragma once
#include "http.hpp"
#include "json.hpp"
#include <algorithm>
#include <cmath>
#include <ctime>
#include <fstream>
#include <future>
#include <map>
#include <mutex>
#include <regex>
#include <set>
#include <sstream>
#include <string>
#include <vector>

namespace kd {

struct MediaItem {
    std::string id;          // "ts38796", "tm10", or "one-piece-12"
    std::string kind;        // "jw" | "anime"
    std::string type;        // "MOVIE" | "SHOW" | "TV" | "OVA"
    std::string title;
    std::string synopsis;
    std::string poster;
    std::string backdrop;
    std::string imdb_id;
    std::string tmdb_id;
    std::string certification;
    int year = 0;
    int runtime = 0;
    double imdb_score = 0.0;
    int tomatometer = 0;
    int sub_eps = 0;
    int dub_eps = 0;
    std::vector<std::string> genres;
    // Computed by taste algorithm
    int match_pct = 0;
    std::string reason;
    double algo_score = 0.0;
};

struct EpisodeItem {
    std::string id;
    int season = 1;
    int number = 1;
    int runtime = 0;
    std::string title;
    std::string synopsis;
};

struct SeasonItem {
    std::string id;
    int number = 1;
    std::string title;
    std::string poster;
    std::vector<EpisodeItem> episodes;
};

struct CastMember {
    std::string name;
    std::string character;
    std::string role;
    std::string image_url;
};

struct RichMeta {
    std::string awards;
    std::vector<std::string> directors;
    std::vector<std::string> writers;
    std::string network;
    std::string status;
    std::vector<CastMember> cast;
    std::vector<CastMember> crew;
};

struct QualityOption {
    std::string id;    // "auto", "1080p", "720p", "480p"
    std::string label; // "Auto", "1080p", "720p", "480p"
    int height = 0;
    long long bandwidth = 0;
    std::string inf_line;
    std::string url;
};

struct AudioOption {
    std::string id;    // "eng", "ita", "sub", "dub"
    std::string label; // "English", "Italian"
    std::string line;  // #EXT-X-MEDIA:...
};

struct SubtitleOption {
    std::string label; // "English", "Spanish", ...
    std::string url;
};

struct PlayerPrefs {
    std::string quality = "auto";  // "auto" | "1080p" | "720p" | "480p"
    std::string audio_lang = "eng";
    bool subs_enabled = true;
    std::string sub_lang = "english";
    int sub_size = 20;             // 15 (S) | 20 (M) | 26 (L)
    double speed = 1.0;            // 0.75 | 1.0 | 1.25 | 1.5 | 2.0
    int volume = 100;              // 0..100
};

struct StreamInfo {
    std::string hls_url;
    std::string referer;
    std::string origin;
    std::string sub_url;
    std::string sub_label;
    std::string provider;
    std::string filtered_m3u8;
    std::string raw_master_m3u8;
    std::vector<QualityOption> qualities;
    std::vector<AudioOption> audio_tracks;
    std::vector<SubtitleOption> subtitles;
    double intro_start = 0.0;
    double intro_end = 0.0;
    std::string error;
    bool ok() const { return !hls_url.empty() && error.empty(); }
};

struct ProgressItem {
    std::string anime_id; // "jw:ts38796" or "one-piece-12"
    std::string title;
    std::string poster;
    std::string episode_id;
    int episode_num = 1;
    int season_num = 1;
    std::string episode_title;
    std::string audio_type = "sub";
    double current_time = 0.0;
    double duration = 0.0;
    int64_t updated_at = 0;
};

struct ProfileState {
    std::string store_path;
    std::string active_id = "default";
    std::string name = "Viewer";
    std::vector<MediaItem> favorites;
    std::vector<ProgressItem> progress;
    std::set<std::string> followed_names;
    Json full_store;
};

inline std::string strip_html(const std::string& in) {
    std::string out;
    bool in_tag = false;
    for (char c : in) {
        if (c == '<') { in_tag = true; continue; }
        if (c == '>') { in_tag = false; continue; }
        if (!in_tag) out.push_back(c);
    }
    auto rep = [&](const char* a, const char* b) {
        std::string sa(a), sb(b);
        size_t pos = 0;
        while ((pos = out.find(sa, pos)) != std::string::npos) {
            out.replace(pos, sa.size(), sb);
            pos += sb.size();
        }
    };
    rep("&amp;", "&");
    rep("&quot;", "\"");
    rep("&#039;", "'");
    rep("&#39;", "'");
    rep("&lt;", "<");
    rep("&gt;", ">");
    rep("&nbsp;", " ");
    // Collapse whitespace
    std::string clean;
    bool prev_ws = false;
    for (char c : out) {
        if (c == ' ' || c == '\t' || c == '\r' || c == '\n') {
            if (!prev_ws && !clean.empty()) clean.push_back(' ');
            prev_ws = true;
        } else {
            clean.push_back(c);
            prev_ws = false;
        }
    }
    while (!clean.empty() && clean.back() == ' ') clean.pop_back();
    return clean;
}

inline std::string to_lower(std::string s) {
    std::transform(s.begin(), s.end(), s.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
    return s;
}

inline std::string jw_img_url(std::string path, const char* profile) {
    if (path.empty()) return {};
    if (path.find("http") != 0) path = "https://images.justwatch.com" + path;
    size_t p = path.find("{profile}");
    if (p != std::string::npos) path.replace(p, 9, profile);
    size_t f = path.find("{format}");
    if (f != std::string::npos) path.replace(f, 8, "jpg");
    return path;
}

inline int64_t now_ms() {
    FILETIME ft; GetSystemTimeAsFileTime(&ft);
    ULARGE_INTEGER uli; uli.LowPart = ft.dwLowDateTime; uli.HighPart = ft.dwHighDateTime;
    return static_cast<int64_t>((uli.QuadPart - 116444736000000000ULL) / 10000ULL);
}

inline std::string find_store_path() {
    wchar_t exe[MAX_PATH]{};
    GetModuleFileNameW(nullptr, exe, MAX_PATH);
    std::wstring dir(exe);
    auto slash = dir.find_last_of(L"\\/");
    if (slash != std::wstring::npos) dir = dir.substr(0, slash);
    std::wstring shared = dir + L"\\..\\prototype\\data\\store.json";
    if (GetFileAttributesW(shared.c_str()) != INVALID_FILE_ATTRIBUTES) return to_utf8(shared);
    std::wstring local_dir = dir + L"\\data";
    CreateDirectoryW(local_dir.c_str(), nullptr);
    return to_utf8(local_dir + L"\\store.json");
}

inline ProfileState load_profile_state() {
    ProfileState ps;
    ps.store_path = find_store_path();
    std::ifstream ifs(to_wide(ps.store_path), std::ios::binary);
    if (!ifs.is_open()) {
        ps.full_store = Json::make_obj();
        ps.full_store["activeProfileId"] = Json::make_str("default");
        ps.full_store["profiles"] = Json::make_arr();
        return ps;
    }
    std::stringstream ss; ss << ifs.rdbuf();
    ps.full_store = Json::parse(ss.str());
    ps.active_id = ps.full_store.at("activeProfileId").as_str("default");

    const auto& profs = ps.full_store.at("profiles").arr;
    const Json* active = nullptr;
    for (const auto& pr : profs) {
        if (pr.at("id").as_str() == ps.active_id) { active = &pr; break; }
    }
    if (!active && !profs.empty()) active = &profs[0];
    if (!active) return ps;

    ps.active_id = active->at("id").as_str("default");
    ps.name = active->at("name").as_str("Viewer");

    for (const auto& fv : active->at("favorites").arr) {
        MediaItem m;
        std::string raw_id = fv.at("id").as_str();
        if (raw_id.rfind("jw:", 0) == 0) {
            m.kind = "jw";
            m.id = raw_id.substr(3);
            std::string t = to_lower(fv.at("type").as_str());
            m.type = (t.find("series") != std::string::npos || t.find("tv") != std::string::npos || t.find("show") != std::string::npos) ? "SHOW" : "MOVIE";
        } else {
            m.kind = "anime";
            m.id = raw_id;
            m.type = fv.at("type").as_str("TV");
        }
        m.title = fv.at("title").as_str();
        m.poster = fv.at("poster").as_str();
        ps.favorites.push_back(m);
    }

    const auto& prog_obj = active->at("progress").obj;
    for (const auto& kv : prog_obj) {
        const Json& p = kv.second;
        ProgressItem pi;
        pi.anime_id = p.at("animeId").as_str(kv.first);
        pi.title = p.at("title").as_str();
        pi.poster = p.at("poster").as_str();
        pi.episode_id = p.at("episodeId").as_str();
        pi.episode_num = static_cast<int>(p.at("episodeNumber").as_num(1));
        pi.episode_title = p.at("episodeTitle").as_str();
        pi.audio_type = p.at("audioType").as_str("sub");
        pi.current_time = p.at("currentTime").as_num(0);
        pi.duration = p.at("duration").as_num(0);
        pi.updated_at = p.at("updatedAt").as_i64(0);
        // Parse :sN:eM if jw show
        std::smatch sm;
        std::regex se_re(":s(\\d+):e(\\d+)$", std::regex::icase);
        if (std::regex_search(pi.episode_id, sm, se_re)) {
            pi.season_num = std::atoi(sm[1].str().c_str());
            pi.episode_num = std::atoi(sm[2].str().c_str());
        }
        ps.progress.push_back(pi);
    }
    std::sort(ps.progress.begin(), ps.progress.end(), [](const ProgressItem& a, const ProgressItem& b) {
        return a.updated_at > b.updated_at;
    });

    for (const auto& fw : active->at("following").arr) {
        std::string n = to_lower(fw.at("name").as_str());
        if (!n.empty()) ps.followed_names.insert(n);
    }
    return ps;
}

inline void save_profile_progress(ProfileState& ps, const ProgressItem& pi) {
    if (ps.store_path.empty() || pi.anime_id.empty()) return;
    if (!ps.full_store.is_obj()) ps.full_store = Json::make_obj();
    auto& profs = ps.full_store["profiles"];
    if (!profs.is_arr()) profs = Json::make_arr();

    Json* target = nullptr;
    for (auto& pr : profs.arr) {
        if (pr.at("id").as_str() == ps.active_id) { target = &pr; break; }
    }
    if (!target) {
        Json np = Json::make_obj();
        np["id"] = Json::make_str(ps.active_id);
        np["name"] = Json::make_str(ps.name);
        np["favorites"] = Json::make_arr();
        np["following"] = Json::make_arr();
        np["watchlist"] = Json::make_obj();
        np["progress"] = Json::make_obj();
        np["history"] = Json::make_arr();
        profs.arr.push_back(std::move(np));
        target = &profs.arr.back();
    }

    Json entry = Json::make_obj();
    entry["animeId"] = Json::make_str(pi.anime_id);
    entry["title"] = Json::make_str(pi.title);
    entry["poster"] = pi.poster.empty() ? Json::make_null() : Json::make_str(pi.poster);
    entry["episodeId"] = Json::make_str(pi.episode_id);
    entry["episodeNumber"] = Json::make_num(pi.episode_num);
    entry["episodeTitle"] = pi.episode_title.empty() ? Json::make_null() : Json::make_str(pi.episode_title);
    entry["audioType"] = Json::make_str(pi.audio_type.empty() ? "sub" : pi.audio_type);
    entry["currentTime"] = Json::make_num(pi.current_time);
    entry["duration"] = Json::make_num(pi.duration);
    entry["completed"] = Json::make_bool(pi.duration > 0 && pi.current_time / pi.duration >= 0.9);
    entry["updatedAt"] = Json::make_num(static_cast<double>(now_ms()));

    (*target)["progress"][pi.anime_id] = std::move(entry);

    std::string tmp_path = ps.store_path + ".tmp";
    std::ofstream ofs(to_wide(tmp_path), std::ios::binary | std::ios::trunc);
    if (ofs.is_open()) {
        std::string dump = ps.full_store.dump();
        ofs.write(dump.data(), static_cast<std::streamsize>(dump.size()));
        ofs.close();
        MoveFileExW(to_wide(tmp_path).c_str(), to_wide(ps.store_path).c_str(), MOVEFILE_REPLACE_EXISTING);
    }

    bool updated = false;
    for (auto& existing : ps.progress) {
        if (existing.anime_id == pi.anime_id) {
            existing = pi;
            existing.updated_at = now_ms();
            updated = true;
            break;
        }
    }
    if (!updated) {
        ProgressItem cp = pi; cp.updated_at = now_ms();
        ps.progress.insert(ps.progress.begin(), cp);
    }
    std::sort(ps.progress.begin(), ps.progress.end(), [](const ProgressItem& a, const ProgressItem& b) {
        return a.updated_at > b.updated_at;
    });
}

inline void toggle_profile_favorite(ProfileState& ps, const MediaItem& item) {
    std::string key = (item.kind == "jw") ? ("jw:" + item.id) : item.id;
    auto it = std::find_if(ps.favorites.begin(), ps.favorites.end(), [&](const MediaItem& m) {
        std::string mk = (m.kind == "jw") ? ("jw:" + m.id) : m.id;
        return mk == key;
    });
    bool removing = (it != ps.favorites.end());
    if (removing) ps.favorites.erase(it);
    else ps.favorites.insert(ps.favorites.begin(), item);

    // Sync into store.json
    auto& profs = ps.full_store["profiles"];
    for (auto& pr : profs.arr) {
        if (pr.at("id").as_str() != ps.active_id) continue;
        Json& favs = pr["favorites"];
        if (!favs.is_arr()) favs = Json::make_arr();
        if (removing) {
            favs.arr.erase(std::remove_if(favs.arr.begin(), favs.arr.end(),
                [&](const Json& j) { return j.at("id").as_str() == key; }), favs.arr.end());
        } else {
            Json f = Json::make_obj();
            f["id"] = Json::make_str(key);
            f["title"] = Json::make_str(item.title);
            f["poster"] = item.poster.empty() ? Json::make_null() : Json::make_str(item.poster);
            f["type"] = Json::make_str(item.type);
            f["addedAt"] = Json::make_num(static_cast<double>(now_ms()));
            favs.arr.insert(favs.arr.begin(), std::move(f));
        }
        std::string tmp = ps.store_path + ".tmp";
        std::ofstream ofs(to_wide(tmp), std::ios::binary | std::ios::trunc);
        if (ofs.is_open()) {
            std::string dump = ps.full_store.dump();
            ofs.write(dump.data(), static_cast<std::streamsize>(dump.size()));
            ofs.close();
            MoveFileExW(to_wide(tmp).c_str(), to_wide(ps.store_path).c_str(), MOVEFILE_REPLACE_EXISTING);
        }
        break;
    }
}

/* ---------- JustWatch GraphQL ---------- */
inline MediaItem parse_jw_node(const Json& node) {
    MediaItem m;
    m.kind = "jw";
    m.id = node.at("id").as_str();
    m.type = node.at("objectType").as_str("MOVIE");
    const Json& c = node.at("content");
    m.title = c.at("title").as_str("Untitled");
    m.year = static_cast<int>(c.at("originalReleaseYear").as_num(0));
    m.runtime = static_cast<int>(c.at("runtime").as_num(0));
    m.synopsis = c.at("shortDescription").as_str();
    m.certification = c.at("ageCertification").as_str();
    m.poster = jw_img_url(c.at("posterUrl").as_str(), "s332");
    if (!c.at("backdrops").arr.empty()) {
        m.backdrop = jw_img_url(c.at("backdrops").at(0).at("backdropUrl").as_str(), "s1440");
    }
    const Json& sc = c.at("scoring");
    m.imdb_score = sc.at("imdbScore").as_num(0.0);
    if (m.imdb_score <= 0) m.imdb_score = sc.at("tmdbScore").as_num(0.0);
    m.tomatometer = static_cast<int>(sc.at("tomatoMeter").as_num(0));
    const Json& ext = c.at("externalIds");
    m.imdb_id = ext.at("imdbId").as_str();
    m.tmdb_id = ext.at("tmdbId").as_str();
    for (const auto& g : c.at("genres").arr) {
        std::string gn = g.at("translation").as_str(g.at("shortName").as_str());
        if (!gn.empty()) m.genres.push_back(gn);
    }
    return m;
}

inline std::vector<MediaItem> fetch_jw_popular(const std::string& type_filter = "ALL", int count = 24) {
    std::string types_gql = (type_filter == "MOVIE") ? "[MOVIE]" : (type_filter == "SHOW") ? "[SHOW]" : "[MOVIE, SHOW]";
    Json body = Json::make_obj();
    body["query"] = Json::make_str(
        "query($c: Country!, $l: Language!, $n: Int!) {"
        " popularTitles(country: $c, filter: { objectTypes: " + types_gql + " }, first: $n) {"
        "  edges { node { id objectType content(country: $c, language: $l) {"
        "   title originalReleaseYear runtime shortDescription ageCertification posterUrl"
        "   backdrops { backdropUrl } genres { shortName translation(language: $l) }"
        "   scoring { imdbScore tmdbScore tomatoMeter } externalIds { imdbId tmdbId }"
        "  } } }"
        " } }"
    );
    Json vars = Json::make_obj();
    vars["c"] = Json::make_str("US");
    vars["l"] = Json::make_str("en");
    vars["n"] = Json::make_num(count);
    body["variables"] = std::move(vars);

    auto resp = http_post_json("https://apis.justwatch.com/graphql", body.dump());
    std::vector<MediaItem> out;
    if (!resp.ok()) return out;
    Json j = Json::parse(resp.body);
    for (const auto& e : j.at("data").at("popularTitles").at("edges").arr) {
        MediaItem m = parse_jw_node(e.at("node"));
        if (!m.id.empty()) out.push_back(std::move(m));
    }
    return out;
}

inline std::vector<MediaItem> fetch_jw_search(const std::string& q, int count = 18) {
    Json body = Json::make_obj();
    body["query"] = Json::make_str(
        "query($c: Country!, $l: Language!, $n: Int!, $q: String!) {"
        " popularTitles(country: $c, filter: { searchQuery: $q }, first: $n) {"
        "  edges { node { id objectType content(country: $c, language: $l) {"
        "   title originalReleaseYear runtime shortDescription ageCertification posterUrl"
        "   backdrops { backdropUrl } genres { shortName translation(language: $l) }"
        "   scoring { imdbScore tmdbScore tomatoMeter } externalIds { imdbId tmdbId }"
        "  } } }"
        " } }"
    );
    Json vars = Json::make_obj();
    vars["c"] = Json::make_str("US");
    vars["l"] = Json::make_str("en");
    vars["n"] = Json::make_num(count);
    vars["q"] = Json::make_str(q);
    body["variables"] = std::move(vars);

    auto resp = http_post_json("https://apis.justwatch.com/graphql", body.dump());
    std::vector<MediaItem> out;
    if (!resp.ok()) return out;
    Json j = Json::parse(resp.body);
    for (const auto& e : j.at("data").at("popularTitles").at("edges").arr) {
        MediaItem m = parse_jw_node(e.at("node"));
        if (!m.id.empty()) out.push_back(std::move(m));
    }
    return out;
}

inline std::pair<MediaItem, std::vector<SeasonItem>> fetch_jw_details_and_seasons(const std::string& id) {
    Json body = Json::make_obj();
    body["query"] = Json::make_str(
        "query($id: ID!, $c: Country!, $l: Language!) {"
        " node(id: $id) {"
        "  ... on MovieOrShow {"
        "   id objectType content(country: $c, language: $l) {"
        "    title originalReleaseYear runtime shortDescription ageCertification posterUrl"
        "    backdrops { backdropUrl } genres { shortName translation(language: $l) }"
        "    scoring { imdbScore tmdbScore tomatoMeter } externalIds { imdbId tmdbId }"
        "   }"
        "  }"
        "  ... on Show {"
        "   seasons {"
        "    id content(country: $c, language: $l) { title seasonNumber posterUrl }"
        "    episodes { id content(country: $c, language: $l) { title episodeNumber seasonNumber runtime shortDescription } }"
        "   }"
        "  }"
        " } }"
    );
    Json vars = Json::make_obj();
    vars["id"] = Json::make_str(id);
    vars["c"] = Json::make_str("US");
    vars["l"] = Json::make_str("en");
    body["variables"] = std::move(vars);

    auto resp = http_post_json("https://apis.justwatch.com/graphql", body.dump());
    MediaItem m;
    std::vector<SeasonItem> seasons;
    if (!resp.ok()) return { m, seasons };
    Json j = Json::parse(resp.body);
    const Json& node = j.at("data").at("node");
    m = parse_jw_node(node);
    for (const auto& s : node.at("seasons").arr) {
        SeasonItem si;
        si.id = s.at("id").as_str();
        si.number = static_cast<int>(s.at("content").at("seasonNumber").as_num(1));
        si.title = s.at("content").at("title").as_str("Season " + std::to_string(si.number));
        si.poster = jw_img_url(s.at("content").at("posterUrl").as_str(), "s332");
        if (si.number <= 0) continue;
        for (const auto& ep : s.at("episodes").arr) {
            EpisodeItem ei;
            ei.id = ep.at("id").as_str();
            const Json& ec = ep.at("content");
            ei.season = static_cast<int>(ec.at("seasonNumber").as_num(si.number));
            ei.number = static_cast<int>(ec.at("episodeNumber").as_num(1));
            ei.runtime = static_cast<int>(ec.at("runtime").as_num(0));
            ei.title = ec.at("title").as_str("Episode " + std::to_string(ei.number));
            ei.synopsis = ec.at("shortDescription").as_str();
            si.episodes.push_back(std::move(ei));
        }
        std::sort(si.episodes.begin(), si.episodes.end(), [](const EpisodeItem& a, const EpisodeItem& b) {
            return a.number < b.number;
        });
        if (!si.episodes.empty()) seasons.push_back(std::move(si));
    }
    std::sort(seasons.begin(), seasons.end(), [](const SeasonItem& a, const SeasonItem& b) {
        return a.number < b.number;
    });
    return { m, seasons };
}

inline RichMeta fetch_rich_meta(const MediaItem& m) {
    RichMeta rm;
    std::map<std::string, size_t> cast_idx;
    auto upsert = [&](const std::string& name, const std::string& ch, const std::string& role, const std::string& img) {
        if (name.empty()) return;
        std::string k = to_lower(name);
        auto it = cast_idx.find(k);
        if (it != cast_idx.end()) {
            if (rm.cast[it->second].character.empty() && !ch.empty()) rm.cast[it->second].character = ch;
            if (rm.cast[it->second].image_url.empty() && !img.empty()) rm.cast[it->second].image_url = img;
        } else {
            cast_idx[k] = rm.cast.size();
            rm.cast.push_back({ name, ch, role, img });
        }
    };

    // 1. TVMaze (full TV cast portraits + crew + network + status)
    if (m.type == "SHOW" && !m.imdb_id.empty()) {
        auto r1 = http_get("https://api.tvmaze.com/lookup/shows?imdb=" + url_encode(m.imdb_id));
        if (r1.ok()) {
            Json s = Json::parse(r1.body);
            int tv_id = static_cast<int>(s.at("id").as_num(0));
            if (tv_id > 0) {
                auto r2 = http_get("https://api.tvmaze.com/shows/" + std::to_string(tv_id) + "?embed[]=cast&embed[]=crew");
                if (r2.ok()) {
                    Json d = Json::parse(r2.body);
                    rm.status = d.at("status").as_str();
                    rm.network = d.at("network").at("name").as_str(d.at("webChannel").at("name").as_str());
                    for (const auto& ce : d.at("_embedded").at("cast").arr) {
                        std::string img = ce.at("person").at("image").at("medium").as_str();
                        if (img.rfind("http://", 0) == 0) img = "https://" + img.substr(7);
                        upsert(ce.at("person").at("name").as_str(), ce.at("character").at("name").as_str(), "ACTOR", img);
                    }
                    for (const auto& cr : d.at("_embedded").at("crew").arr) {
                        std::string n = cr.at("person").at("name").as_str();
                        std::string r = cr.at("type").as_str();
                        if (!n.empty() && rm.crew.size() < 12) rm.crew.push_back({ n, "", r, "" });
                    }
                }
            }
        }
    }

    // 2. JustWatch GraphQL credits (movies + TV)
    if (!m.id.empty() && m.kind == "jw") {
        Json body = Json::make_obj();
        body["query"] = Json::make_str(
            "query($id: ID!, $c: Country!, $l: Language!) {"
            " node(id: $id) { ... on MovieOrShow { content(country: $c, language: $l) {"
            "  credits { role name characterName } } } } }"
        );
        Json vars = Json::make_obj();
        vars["id"] = Json::make_str(m.id);
        vars["c"] = Json::make_str("US");
        vars["l"] = Json::make_str("en");
        body["variables"] = std::move(vars);
        auto rjw = http_post_json("https://apis.justwatch.com/graphql", body.dump());
        if (rjw.ok()) {
            Json j = Json::parse(rjw.body);
            for (const auto& cr : j.at("data").at("node").at("content").at("credits").arr) {
                std::string role = cr.at("role").as_str();
                std::string name = cr.at("name").as_str();
                if (role == "DIRECTOR") {
                    if (std::find(rm.directors.begin(), rm.directors.end(), name) == rm.directors.end())
                        rm.directors.push_back(name);
                } else if (role == "WRITER") {
                    if (std::find(rm.writers.begin(), rm.writers.end(), name) == rm.writers.end())
                        rm.writers.push_back(name);
                } else if (rm.cast.size() < 28) {
                    upsert(name, cr.at("characterName").as_str(), role, "");
                }
            }
        }
    }

    // 3. Cinemeta awards / director / writer
    if (!m.imdb_id.empty()) {
        std::string kind = (m.type == "SHOW") ? "series" : "movie";
        auto rcm = http_get("https://v3-cinemeta.strem.io/meta/" + kind + "/" + url_encode(m.imdb_id) + ".json");
        if (rcm.ok()) {
            Json cm = Json::parse(rcm.body).at("meta");
            rm.awards = cm.at("awards").as_str();
            for (const auto& d : cm.at("director").arr) {
                std::string dn = d.as_str();
                if (!dn.empty() && std::find(rm.directors.begin(), rm.directors.end(), dn) == rm.directors.end())
                    rm.directors.push_back(dn);
            }
            for (const auto& w : cm.at("writer").arr) {
                std::string wn = w.as_str();
                if (!wn.empty() && std::find(rm.writers.begin(), rm.writers.end(), wn) == rm.writers.end())
                    rm.writers.push_back(wn);
            }
        }
    }

    // 4. Wikipedia batch portraits for top cast lacking TVMaze images (1 HTTP request)
    std::vector<std::string> missing;
    for (const auto& c : rm.cast) {
        if (c.image_url.empty() && missing.size() < 16) missing.push_back(c.name);
    }
    if (!missing.empty()) {
        std::string titles;
        for (size_t i = 0; i < missing.size(); ++i) {
            if (i) titles.push_back('|');
            titles += missing[i];
        }
        std::string wu = "https://en.wikipedia.org/w/api.php?action=query&titles=" + url_encode(titles) +
            "&prop=pageimages&pithumbsize=240&redirects=1&format=json";
        auto rw = http_get(wu, "User-Agent: KomaDeck/1.0 (local native app)\r\n");
        if (rw.ok()) {
            Json jw = Json::parse(rw.body).at("query");
            std::map<std::string, std::string> img_by_title;
            for (const auto& kv : jw.at("pages").obj) {
                std::string pt = to_lower(kv.second.at("title").as_str());
                std::string src = kv.second.at("thumbnail").at("source").as_str();
                if (!pt.empty() && !src.empty()) img_by_title[pt] = src;
            }
            for (auto& c : rm.cast) {
                if (c.image_url.empty()) {
                    auto it = img_by_title.find(to_lower(c.name));
                    if (it != img_by_title.end()) c.image_url = it->second;
                }
            }
        }
    }
    if (rm.cast.size() > 24) rm.cast.resize(24);
    return rm;
}

/* ---------- VixSrc + sub.vdrk.site Native Stream Extractor ---------- */
inline std::string find_prefs_path() {
    wchar_t exe[MAX_PATH]{};
    GetModuleFileNameW(nullptr, exe, MAX_PATH);
    std::wstring dir(exe);
    auto slash = dir.find_last_of(L"\\/");
    if (slash != std::wstring::npos) dir = dir.substr(0, slash);
    std::wstring local_dir = dir + L"\\data";
    CreateDirectoryW(local_dir.c_str(), nullptr);
    return to_utf8(local_dir + L"\\prefs.json");
}

inline PlayerPrefs load_player_prefs() {
    PlayerPrefs pp;
    std::ifstream ifs(to_wide(find_prefs_path()), std::ios::binary);
    if (!ifs.is_open()) return pp;
    std::stringstream ss; ss << ifs.rdbuf();
    Json j = Json::parse(ss.str());
    if (!j.is_obj()) return pp;
    pp.quality = j.at("quality").as_str("auto");
    pp.audio_lang = j.at("audioLang").as_str("eng");
    pp.subs_enabled = j.at("subsEnabled").as_bool(true);
    pp.sub_lang = j.at("subLang").as_str("english");
    pp.sub_size = static_cast<int>(j.at("subSize").as_num(20));
    pp.speed = j.at("speed").as_num(1.0);
    pp.volume = std::max(0, std::min(100, static_cast<int>(j.at("volume").as_num(100))));
    return pp;
}

inline void save_player_prefs(const PlayerPrefs& pp) {
    Json j = Json::make_obj();
    j["quality"] = Json::make_str(pp.quality);
    j["audioLang"] = Json::make_str(pp.audio_lang);
    j["subsEnabled"] = Json::make_bool(pp.subs_enabled);
    j["subLang"] = Json::make_str(pp.sub_lang);
    j["subSize"] = Json::make_num(pp.sub_size);
    j["speed"] = Json::make_num(pp.speed);
    j["volume"] = Json::make_num(pp.volume);
    std::string p = find_prefs_path();
    std::string tmp = p + ".tmp";
    std::ofstream ofs(to_wide(tmp), std::ios::binary | std::ios::trunc);
    if (ofs.is_open()) {
        std::string dump = j.dump();
        ofs.write(dump.data(), static_cast<std::streamsize>(dump.size()));
        ofs.close();
        MoveFileExW(to_wide(tmp).c_str(), to_wide(p).c_str(), MOVEFILE_REPLACE_EXISTING);
    }
}

inline std::string build_selected_m3u8(const StreamInfo& st, const std::string& quality_pref, const std::string& audio_lang_pref) {
    if (st.qualities.empty()) return st.filtered_m3u8;
    const QualityOption* chosen_q = &st.qualities[0];
    if (quality_pref == "auto") {
        // Default to 720p when available for fast smooth startup, else highest
        for (const auto& q : st.qualities) {
            if (q.height >= chosen_q->height && q.height <= 720) chosen_q = &q;
        }
        if (chosen_q->height == 0) chosen_q = &st.qualities[0];
    } else {
        for (const auto& q : st.qualities) {
            if (to_lower(q.id) == to_lower(quality_pref) || to_lower(q.label) == to_lower(quality_pref)) {
                chosen_q = &q;
                break;
            }
        }
    }
    std::string chosen_audio;
    if (!st.audio_tracks.empty()) {
        const AudioOption* ao = &st.audio_tracks[0];
        for (const auto& a : st.audio_tracks) {
            if (to_lower(a.id) == to_lower(audio_lang_pref) ||
                to_lower(a.label).find(to_lower(audio_lang_pref)) != std::string::npos) {
                ao = &a;
                break;
            }
        }
        chosen_audio = ao->line;
        auto rep_all = [&](std::string& s, const char* from, const char* to) {
            size_t p = 0; std::string sf(from), st2(to);
            while ((p = s.find(sf, p)) != std::string::npos) { s.replace(p, sf.size(), st2); p += st2.size(); }
        };
        rep_all(chosen_audio, "DEFAULT=NO", "DEFAULT=YES");
        rep_all(chosen_audio, "AUTOSELECT=NO", "AUTOSELECT=YES");
    }
    std::string fm = "#EXTM3U\n";
    if (!chosen_audio.empty()) fm += chosen_audio + "\n";
    fm += chosen_q->inf_line + "\n" + chosen_q->url + "\n";
    return fm;
}

inline void parse_master_tracks(const std::string& m3u8, StreamInfo& info) {
    info.raw_master_m3u8 = m3u8;
    info.qualities.clear();
    info.audio_tracks.clear();
    std::istringstream iss(m3u8);
    std::string line, pending_inf;
    int pending_h = 0;
    long long pending_bw = 0;
    std::regex bw_re(R"(BANDWIDTH=(\d+))");
    std::regex res_re(R"(RESOLUTION=\d+x(\d+))");
    std::regex sub_attr_re(R"re(,SUBTITLES="[^"]*")re");
    std::regex lang_re(R"re(LANGUAGE="([^"]+)")re");
    std::regex name_re(R"re(NAME="([^"]+)")re");

    while (std::getline(iss, line)) {
        if (!line.empty() && line.back() == '\r') line.pop_back();
        if (line.rfind("#EXT-X-MEDIA:TYPE=AUDIO", 0) == 0) {
            AudioOption ao;
            std::smatch lm, nm;
            ao.id = std::regex_search(line, lm, lang_re) ? to_lower(lm[1].str()) : "aud";
            ao.label = std::regex_search(line, nm, name_re) ? nm[1].str() : ao.id;
            ao.line = line;
            bool dup = false;
            for (const auto& ex : info.audio_tracks) if (ex.id == ao.id && ex.label == ao.label) dup = true;
            if (!dup) info.audio_tracks.push_back(std::move(ao));
        } else if (line.rfind("#EXT-X-STREAM-INF:", 0) == 0) {
            std::smatch bm, rm;
            pending_bw = std::regex_search(line, bm, bw_re) ? std::atoll(bm[1].str().c_str()) : 0;
            pending_h = std::regex_search(line, rm, res_re) ? std::atoi(rm[1].str().c_str()) : 0;
            pending_inf = std::regex_replace(line, sub_attr_re, "");
        } else if (!pending_inf.empty() && !line.empty() && line[0] != '#') {
            QualityOption qo;
            qo.height = pending_h;
            qo.bandwidth = pending_bw;
            qo.label = (pending_h > 0) ? (std::to_string(pending_h) + "p") : (std::to_string(pending_bw / 1000) + "k");
            qo.id = qo.label;
            qo.inf_line = pending_inf;
            qo.url = line;
            info.qualities.push_back(std::move(qo));
            pending_inf.clear();
        }
    }
    std::sort(info.qualities.begin(), info.qualities.end(), [](const QualityOption& a, const QualityOption& b) {
        if (a.height != b.height) return a.height > b.height;
        return a.bandwidth > b.bandwidth;
    });
    // Put English first in audio_tracks
    std::sort(info.audio_tracks.begin(), info.audio_tracks.end(), [](const AudioOption& a, const AudioOption& b) {
        bool ae = (a.id.rfind("en", 0) == 0 || to_lower(a.label).find("english") != std::string::npos);
        bool be = (b.id.rfind("en", 0) == 0 || to_lower(b.label).find("english") != std::string::npos);
        if (ae != be) return ae;
        return a.label < b.label;
    });
}

inline std::string sub_lang_name(const std::string& code) {
    std::string c = to_lower(code);
    if (c == "eng" || c == "en") return "English";
    if (c == "spa" || c == "es") return "Spanish";
    if (c == "fra" || c == "fre" || c == "fr") return "French";
    if (c == "deu" || c == "ger" || c == "de") return "German";
    if (c == "ita" || c == "it") return "Italian";
    if (c == "por" || c == "pt") return "Portuguese";
    if (c == "pob") return "Portuguese (BR)";
    if (c == "jpn" || c == "ja") return "Japanese";
    if (c == "kor" || c == "ko") return "Korean";
    if (c == "zho" || c == "chi" || c == "zh") return "Chinese";
    if (c == "rus" || c == "ru") return "Russian";
    if (c == "ara" || c == "ar") return "Arabic";
    if (c == "tur" || c == "tr") return "Turkish";
    if (c == "pol" || c == "pl") return "Polish";
    if (c == "bul" || c == "bg") return "Bulgarian";
    if (c == "ell" || c == "gre" || c == "el") return "Greek";
    if (c == "srp" || c == "sr") return "Serbian";
    if (c == "swe" || c == "sv") return "Swedish";
    if (c == "fin" || c == "fi") return "Finnish";
    if (c == "dan" || c == "da") return "Danish";
    return code;
}

inline StreamInfo resolve_cinema_stream(const std::string& type, const std::string& tmdb_id, int season, int ep, bool want_sub = true, const std::string& imdb_id = "") {
    StreamInfo info;
    info.provider = "VixSrc";
    if (tmdb_id.empty()) { info.error = "No TMDB ID available for this title."; return info; }

    static std::mutex cache_mtx;
    static std::map<std::string, std::pair<StreamInfo, int64_t>> stream_cache;
    std::string ckey = type + ":" + tmdb_id + ":" + std::to_string(season) + ":" + std::to_string(ep) + ":" + imdb_id;
    {
        std::lock_guard<std::mutex> lk(cache_mtx);
        auto it = stream_cache.find(ckey);
        if (it != stream_cache.end() && it->second.second > now_ms()) return it->second.first;
    }

    // Fetch sub.vdrk.site & OpenSubtitles v3 in parallel with VixSrc lookup!
    std::future<HttpResponse> sub_fut, os_fut;
    if (want_sub) {
        std::string sub_api = (type == "SHOW")
            ? ("https://sub.vdrk.site/v2/tv/" + tmdb_id + "/" + std::to_string(season) + "/" + std::to_string(ep))
            : ("https://sub.vdrk.site/v2/movie/" + tmdb_id);
        sub_fut = std::async(std::launch::async, [sub_api]() {
            return http_request("GET", sub_api, "Referer: https://vidrock.net/\r\n", "", 2 * 1024 * 1024, 3000);
        });
        if (!imdb_id.empty()) {
            std::string os_url = (type == "SHOW")
                ? ("https://opensubtitles-v3.strem.io/subtitles/series/" + url_encode(imdb_id) + ":" + std::to_string(season) + ":" + std::to_string(ep) + ".json")
                : ("https://opensubtitles-v3.strem.io/subtitles/movie/" + url_encode(imdb_id) + ".json");
            os_fut = std::async(std::launch::async, [os_url]() {
                return http_request("GET", os_url, "", "", 2 * 1024 * 1024, 3200);
            });
        }
    }

    std::string api_url = (type == "SHOW")
        ? ("https://vixsrc.to/api/tv/" + tmdb_id + "/" + std::to_string(season) + "/" + std::to_string(ep))
        : ("https://vixsrc.to/api/movie/" + tmdb_id);

    auto r1 = http_get(api_url, "Referer: https://vixsrc.to/\r\nOrigin: https://vixsrc.to\r\n");
    if (!r1.ok()) { info.error = "VixSrc lookup HTTP " + std::to_string(r1.status); return info; }
    std::string src_path = Json::parse(r1.body).at("src").as_str();
    if (src_path.empty()) { info.error = "Title not available on VixSrc."; return info; }

    std::string page_url = (src_path.rfind("http", 0) == 0) ? src_path : ("https://vixsrc.to" + src_path);
    auto r2 = http_get(page_url, "Referer: https://vixsrc.to/\r\n");
    if (!r2.ok()) { info.error = "VixSrc embed HTTP " + std::to_string(r2.status); return info; }

    std::smatch m_tok, m_exp, m_pl, m_asn;
    std::regex re_tok(R"(token["']\s*:\s*["']([^"']+))");
    std::regex re_exp(R"(expires["']\s*:\s*["']([^"']+))");
    std::regex re_pl(R"(url\s*:\s*["'](https://vixsrc\.to/playlist/[^"']+))");
    std::regex re_asn(R"(asn["']\s*:\s*["']([^"']*))");
    if (!std::regex_search(r2.body, m_tok, re_tok) ||
        !std::regex_search(r2.body, m_exp, re_exp) ||
        !std::regex_search(r2.body, m_pl, re_pl)) {
        info.error = "VixSrc token unavailable.";
        return info;
    }
    std::string asn = std::regex_search(r2.body, m_asn, re_asn) ? m_asn[1].str() : "";
    std::string pl = m_pl[1].str();
    std::string sep = (pl.find('?') == std::string::npos) ? "?" : "&";
    info.hls_url = pl + sep + "token=" + m_tok[1].str() + "&expires=" + m_exp[1].str() + "&asn=" + asn;
    if (r2.body.find("window.canPlayFHD = true") != std::string::npos ||
        r2.body.find("canPlayFHD=true") != std::string::npos) {
        info.hls_url += "&h=1";
    }
    info.referer = page_url;
    info.origin = "https://vixsrc.to";

    // Parse all available qualities & audio tracks from master M3U8
    auto rm = http_get(info.hls_url, "Referer: " + page_url + "\r\nOrigin: https://vixsrc.to\r\n", 1024 * 1024);
    if (rm.ok() && rm.body.rfind("#EXTM3U", 0) == 0) {
        parse_master_tracks(rm.body, info);
        info.filtered_m3u8 = build_selected_m3u8(info, "auto", "eng");
    }

    if (want_sub) {
        std::set<std::string> seen_sub;
        if (sub_fut.valid()) {
            auto rs = sub_fut.get();
            if (rs.ok()) {
                Json sarr = Json::parse(rs.body);
                for (const auto& item : sarr.arr) {
                    std::string lbl = item.at("label").as_str();
                    std::string f = item.at("file").as_str();
                    if (!f.empty() && seen_sub.insert(to_lower(lbl)).second) {
                        info.subtitles.push_back({ lbl.empty() ? "Subtitles" : lbl, f });
                        if (info.sub_url.empty() && to_lower(lbl).find("english") == 0) {
                            info.sub_url = f; info.sub_label = lbl;
                        }
                    }
                }
            }
        }
        if (os_fut.valid()) {
            auto ro = os_fut.get();
            if (ro.ok()) {
                Json oj = Json::parse(ro.body);
                for (const auto& item : oj.at("subtitles").arr) {
                    std::string code = item.at("lang").as_str();
                    std::string f = item.at("url").as_str();
                    std::string lbl = sub_lang_name(code);
                    if (!f.empty() && seen_sub.insert(to_lower(lbl)).second) {
                        info.subtitles.push_back({ lbl, f });
                        if (info.sub_url.empty() && lbl == "English") {
                            info.sub_url = f; info.sub_label = lbl;
                        }
                    }
                }
            }
        }
        if (info.sub_url.empty() && !info.subtitles.empty()) {
            info.sub_url = info.subtitles[0].url;
            info.sub_label = info.subtitles[0].label;
        }
    }
    if (info.ok()) {
        std::lock_guard<std::mutex> lk(cache_mtx);
        stream_cache[ckey] = { info, now_ms() + 4 * 60 * 1000 };
    }
    return info;
}

/* ---------- HiAnime (zanix.tr + novuscloud.buzz) Native Client ---------- */
struct ZanixSession {
    std::string token;
    std::string cookie;
    int64_t expires_at = 0;
    std::mutex mtx;
};

inline ZanixSession& zanix_session() {
    static ZanixSession s;
    return s;
}

inline bool ensure_zanix_session(bool force = false) {
    auto& s = zanix_session();
    std::lock_guard<std::mutex> lk(s.mtx);
    if (!force && !s.token.empty() && s.expires_at > now_ms()) return true;
    auto r = http_get("https://zanix.tr/home", "Referer: https://zanix.tr/home\r\n");
    if (!r.ok()) return false;
    std::smatch m;
    std::regex re(R"re(window\.AJAX_TOKEN\s*=\s*"([^"]+)")re");
    if (!std::regex_search(r.body, m, re)) return false;
    s.token = m[1].str();
    s.cookie = r.set_cookie;
    s.expires_at = now_ms() + 7 * 60 * 1000;
    return true;
}

inline std::string zanix_ajax(const std::string& path) {
    for (int attempt = 0; attempt < 2; ++attempt) {
        if (!ensure_zanix_session(attempt > 0)) return {};
        std::string hdrs;
        {
            auto& s = zanix_session();
            std::lock_guard<std::mutex> lk(s.mtx);
            hdrs = "Accept: application/json\r\nReferer: https://zanix.tr/home\r\nX-Requested-With: XMLHttpRequest\r\nX-Page-Token: " + s.token + "\r\n";
            if (!s.cookie.empty()) hdrs += "Cookie: " + s.cookie + "\r\n";
        }
        auto r = http_get("https://zanix.tr" + path, hdrs);
        if (r.ok()) return r.body;
        if ((r.status == 401 || r.status == 403) && attempt == 0) continue;
        break;
    }
    return {};
}

inline std::string anime_num_id(const std::string& slug) {
    auto dash = slug.find_last_of('-');
    if (dash != std::string::npos && dash + 1 < slug.size()) {
        std::string tail = slug.substr(dash + 1);
        if (std::all_of(tail.begin(), tail.end(), [](unsigned char c) { return std::isdigit(c); })) return tail;
    }
    return slug;
}

inline std::vector<MediaItem> parse_zanix_cards_html(const std::string& html, int limit = 20) {
    std::vector<MediaItem> out;
    std::set<std::string> seen;
    // Match anchors inside film_list-wrap / trending items pointing to /watch/... or /<slug>-<id>
    std::regex card_re(R"re(<div class="flw-item"[\s\S]*?<img[^>]+data-src="([^"]+)"[\s\S]*?<a[^>]+href="/([^"?#]+)"[^>]*title="([^"]+)")re");
    auto it = std::sregex_iterator(html.begin(), html.end(), card_re);
    auto end = std::sregex_iterator();
    for (; it != end && static_cast<int>(out.size()) < limit; ++it) {
        std::string img = strip_html((*it)[1].str());
        std::string href = (*it)[2].str();
        std::string title = strip_html((*it)[3].str());
        if (href.rfind("watch/", 0) == 0) href = href.substr(6);
        auto q = href.find('?'); if (q != std::string::npos) href = href.substr(0, q);
        if (href.empty() || seen.count(href) || title.empty()) continue;
        if (img.rfind("//", 0) == 0) img = "https:" + img;
        else if (img.rfind("/", 0) == 0) img = "https://zanix.tr" + img;
        seen.insert(href);
        MediaItem m;
        m.kind = "anime";
        m.id = href;
        m.type = "TV";
        m.title = title;
        m.poster = img;
        m.genres.push_back("Anime");
        out.push_back(std::move(m));
    }
    return out;
}

inline std::vector<MediaItem> fetch_anime_trending(int limit = 16) {
    auto r = http_get("https://zanix.tr/home", "Referer: https://zanix.tr/\r\n");
    if (!r.ok()) return {};
    std::vector<MediaItem> out;
    std::set<std::string> seen;

    // Prefer popular Top 10 anime first
    size_t ti = r.body.find("Top 10");
    if (ti != std::string::npos) {
        std::string sub = r.body.substr(ti, std::min<size_t>(18000, r.body.size() - ti));
        std::regex t10_re(R"re(<li[^>]*>[\s\S]*?<img[^>]+data-src="([^"]+)"[\s\S]*?<a[^>]+href="/([^"?#]+)"[^>]*title="([^"]+)")re");
        auto it = std::sregex_iterator(sub.begin(), sub.end(), t10_re);
        auto end = std::sregex_iterator();
        for (; it != end && static_cast<int>(out.size()) < limit; ++it) {
            std::string img = strip_html((*it)[1].str());
            std::string href = (*it)[2].str();
            std::string title = strip_html((*it)[3].str());
            if (href.rfind("watch/", 0) == 0) href = href.substr(6);
            auto q = href.find('?'); if (q != std::string::npos) href = href.substr(0, q);
            if (href.empty() || seen.count(href) || title.empty() || img.find("poster") == std::string::npos) continue;
            if (img.rfind("//", 0) == 0) img = "https:" + img;
            else if (img.rfind("/", 0) == 0) img = "https://zanix.tr" + img;
            seen.insert(href);
            MediaItem m;
            m.kind = "anime";
            m.id = href;
            m.type = "TV";
            m.title = title;
            m.poster = img;
            m.genres.push_back("Anime");
            out.push_back(std::move(m));
        }
    }
    auto extra = parse_zanix_cards_html(r.body, limit + 12);
    for (auto& m : extra) {
        if (static_cast<int>(out.size()) >= limit) break;
        if (!seen.count(m.id)) {
            seen.insert(m.id);
            out.push_back(std::move(m));
        }
    }
    return out;
}

inline std::vector<MediaItem> fetch_anime_search(const std::string& q, int limit = 16) {
    auto r = http_get("https://zanix.tr/search?keyword=" + url_encode(q), "Referer: https://zanix.tr/home\r\n");
    if (!r.ok()) return {};
    return parse_zanix_cards_html(r.body, limit);
}

inline std::vector<EpisodeItem> fetch_anime_episodes(const std::string& slug) {
    std::string body = zanix_ajax("/ajax/episodes?id=" + url_encode(anime_num_id(slug)));
    std::vector<EpisodeItem> out;
    if (body.empty()) return out;
    Json j = Json::parse(body);
    if (j.at("episodes").is_arr() && !j.at("episodes").arr.empty()) {
        for (const auto& e : j.at("episodes").arr) {
            EpisodeItem ei;
            ei.id = e.at("id").as_str(e.at("episodeId").as_str());
            ei.number = static_cast<int>(e.at("number").as_num(e.at("episodeNumber").as_num(out.size() + 1)));
            ei.title = e.at("title").as_str("Episode " + std::to_string(ei.number));
            if (!ei.id.empty()) out.push_back(std::move(ei));
        }
        return out;
    }
    std::string html = j.at("result").as_str();
    std::regex ep_re(R"re(<a\b[^>]*class="[^"]*ep-item[^"]*"[^>]*>)re");
    std::regex id_re(R"re(data-id="([^"]+)")re");
    std::regex num_re(R"re(data-number="([^"]+)")re");
    std::regex tit_re(R"re(title="([^"]*)")re");
    auto it = std::sregex_iterator(html.begin(), html.end(), ep_re);
    auto end = std::sregex_iterator();
    for (; it != end; ++it) {
        std::string tag = (*it)[0].str();
        std::smatch m_id, m_num, m_tit;
        if (!std::regex_search(tag, m_id, id_re)) continue;
        EpisodeItem ei;
        ei.id = m_id[1].str();
        ei.number = std::regex_search(tag, m_num, num_re) ? std::atoi(m_num[1].str().c_str()) : static_cast<int>(out.size() + 1);
        ei.title = std::regex_search(tag, m_tit, tit_re) ? strip_html(m_tit[1].str()) : "";
        if (ei.title.empty()) ei.title = "Episode " + std::to_string(ei.number);
        out.push_back(std::move(ei));
    }
    return out;
}

inline std::string b64_decode(const std::string& in) {
    static const int T[256] = {
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,
        -1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,62,-1,-1,-1,63,
        52,53,54,55,56,57,58,59,60,61,-1,-1,-1,-1,-1,-1,
        -1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9,10,11,12,13,14,
        15,16,17,18,19,20,21,22,23,24,25,-1,-1,-1,-1,-1,
        -1,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,
        41,42,43,44,45,46,47,48,49,50,51,-1,-1,-1,-1,-1
    };
    std::string out; int val = 0, valb = -8;
    for (unsigned char c : in) {
        if (T[c] == -1) { if (c == '=') break; continue; }
        val = (val << 6) + T[c]; valb += 6;
        if (valb >= 0) { out.push_back(static_cast<char>((val >> valb) & 0xFF)); valb -= 8; }
    }
    return out;
}

inline StreamInfo resolve_anime_stream(const std::string& ep_id, const std::string& audio_type = "sub") {
    StreamInfo info;
    info.provider = "NovusCloud";
    std::string body = zanix_ajax("/ajax/server?ep=" + url_encode(ep_id));
    if (body.empty()) { info.error = "Failed to load anime servers."; return info; }
    Json j = Json::parse(body);

    std::string embed_url, fallback_url;
    std::string html = j.at("result").as_str();
    std::regex btn_re(R"re(data-server-type="([^"]+)"[^>]*data-server-name="([^"]+)"[^>]*data-embed="([^"]+)")re");
    auto bit = std::sregex_iterator(html.begin(), html.end(), btn_re);
    auto bend = std::sregex_iterator();
    for (; bit != bend; ++bit) {
        std::string st = to_lower((*bit)[1].str());
        std::string dec = b64_decode((*bit)[3].str());
        if (dec.find("novuscloud.buzz") != std::string::npos) {
            if (st == audio_type && embed_url.empty()) embed_url = dec;
            if (fallback_url.empty()) fallback_url = dec;
        }
    }
    if (embed_url.empty()) embed_url = fallback_url;
    if (embed_url.empty()) { info.error = "No direct anime stream available for this episode."; return info; }

    auto er = http_get(embed_url, "Referer: https://zanix.tr/\r\n");
    if (!er.ok()) { info.error = "Embed HTTP " + std::to_string(er.status); return info; }
    std::smatch m_src;
    std::regex re_src(R"re(sourcesUrl\s*=\s*['"]([^'"]+)['"])re");
    if (!std::regex_search(er.body, m_src, re_src)) { info.error = "Could not locate sourcesUrl."; return info; }

    std::regex orig_re(R"(^(https?://[^/]+))");
    std::smatch om;
    std::string orig = std::regex_search(embed_url, om, orig_re) ? om[1].str() : "https://novuscloud.buzz";

    std::string src_url = m_src[1].str();
    if (src_url.rfind("http", 0) != 0) src_url = orig + (src_url[0] == '/' ? "" : "/") + src_url;

    auto sr = http_get(src_url, "Accept: application/json\r\nReferer: " + embed_url + "\r\n");
    if (!sr.ok()) { info.error = "sourcesUrl HTTP " + std::to_string(sr.status); return info; }
    Json sj = Json::parse(sr.body);
    info.hls_url = sj.at("sources").at(0).at("file").as_str(sj.at("link").at("file").as_str());
    if (!info.hls_url.empty() && info.hls_url.rfind("http", 0) != 0)
        info.hls_url = orig + (info.hls_url[0] == '/' ? "" : "/") + info.hls_url;
    info.referer = embed_url;
    info.origin = orig;
    info.intro_start = sj.at("intro").at("start").as_num(0);
    info.intro_end = sj.at("intro").at("end").as_num(0);
    for (const auto& t : sj.at("tracks").arr) {
        std::string kind = t.at("kind").as_str();
        if (kind == "captions" || kind == "subtitles") {
            std::string f = t.at("file").as_str();
            std::string lbl = t.at("label").as_str("English");
            if (!f.empty()) {
                if (f.rfind("http", 0) != 0) f = orig + (f[0] == '/' ? "" : "/") + f;
                info.subtitles.push_back({ lbl, f });
                if (t.at("default").as_bool() || info.sub_url.empty()) {
                    info.sub_url = f;
                    info.sub_label = lbl;
                }
            }
        }
    }
    if (!info.hls_url.empty()) {
        auto rm = http_get(info.hls_url, "Referer: " + embed_url + "\r\n", 1024 * 1024);
        if (rm.ok() && rm.body.rfind("#EXTM3U", 0) == 0 && rm.body.find("#EXT-X-STREAM-INF") != std::string::npos) {
            parse_master_tracks(rm.body, info);
            info.filtered_m3u8 = build_selected_m3u8(info, "auto", "eng");
        }
    }
    if (info.hls_url.empty()) info.error = "Empty HLS stream URL.";
    return info;
}

/* ---------- Multi-Signal Taste Algorithm (Native C++) ---------- */
inline std::vector<MediaItem> rank_for_you(
    const std::vector<MediaItem>& jw_pool,
    const std::vector<MediaItem>& anime_pool,
    const ProfileState& ps,
    const std::string& mode)
{
    std::map<std::string, double> genre_w;
    std::set<std::string> seen;
    int64_t now = now_ms();
    const double half_life = 14.0 * 86400.0 * 1000.0;

    for (const auto& f : ps.favorites) seen.insert(f.kind == "jw" ? ("jw:" + f.id) : f.id);
    for (const auto& p : ps.progress) seen.insert(p.anime_id);

    // Seed genre weights from favorites & active progress that exist in catalog pools
    auto boost_from_id = [&](const std::string& key, double base, int64_t ts) {
        double rec = ts > 0 ? std::exp(-std::max(0.0, static_cast<double>(now - ts)) / half_life) : 0.7;
        double w = base * (0.45 + 0.55 * rec);
        auto scan = [&](const std::vector<MediaItem>& v) {
            for (const auto& m : v) {
                std::string mk = m.kind == "jw" ? ("jw:" + m.id) : m.id;
                if (mk == key) {
                    for (const auto& g : m.genres) genre_w[to_lower(g)] += w;
                }
            }
        };
        scan(jw_pool); scan(anime_pool);
    };
    for (const auto& f : ps.favorites) boost_from_id(f.kind == "jw" ? ("jw:" + f.id) : f.id, 3.0, now);
    for (const auto& p : ps.progress) boost_from_id(p.anime_id, 2.2, p.updated_at);

    double top_gw = 1.0;
    for (const auto& kv : genre_w) if (kv.second > top_gw) top_gw = kv.second;

    std::vector<MediaItem> cands;
    auto push_all = [&](const std::vector<MediaItem>& v) {
        for (size_t i = 0; i < v.size(); ++i) {
            MediaItem m = v[i];
            double q = std::max(0.2, std::min(1.0, (m.imdb_score > 0 ? m.imdb_score : 7.4) / 10.0));
            double fresh = m.year > 0 ? std::max(0.0, std::min(1.0, 1.0 - (2026.0 - m.year) / 14.0)) : 0.5;
            double pop = std::max(0.0, std::min(1.0, 1.0 - static_cast<double>(i) / 28.0));
            double gs = 0.0;
            std::string matched;
            for (const auto& g : m.genres) {
                auto it = genre_w.find(to_lower(g));
                if (it != genre_w.end()) {
                    gs += it->second;
                    if (matched.empty()) matched = g;
                    else if (matched.find(" · ") == std::string::npos) matched += " · " + g;
                }
            }
            double gn = genre_w.empty() ? 0.55 : std::min(1.0, gs / std::max(1.0, top_gw * 1.4));
            double total = 0.0;
            if (mode == "rated") total = q * 0.65 + gn * 0.25 + fresh * 0.10;
            else if (mode == "discovery") total = gn * 0.40 + q * 0.30 + (1.0 - pop) * 0.30;
            else if (mode == "fresh") total = fresh * 0.55 + gn * 0.25 + q * 0.20;
            else total = gn * 0.44 + q * 0.28 + fresh * 0.14 + pop * 0.14;

            std::string key = m.kind == "jw" ? ("jw:" + m.id) : m.id;
            m.algo_score = std::max(0.05, total - (seen.count(key) ? 0.28 : 0.0));
            m.match_pct = std::max(60, std::min(99, static_cast<int>(56.0 + std::min(1.0, total) * 43.0)));
            if (!matched.empty()) m.reason = matched;
            else if (mode == "fresh" && m.year >= 2025) m.reason = "New " + std::to_string(m.year);
            else if (mode == "discovery" && pop < 0.65) m.reason = "Hidden gem";
            else if (m.imdb_score >= 7.8) m.reason = "IMDb " + std::to_string(m.imdb_score).substr(0, 3);
            else m.reason = m.kind == "anime" ? "Anime pick" : (m.year > 0 ? std::to_string(m.year) : "Top pick");
            cands.push_back(std::move(m));
        }
    };
    push_all(jw_pool);
    push_all(anime_pool);
    std::sort(cands.begin(), cands.end(), [](const MediaItem& a, const MediaItem& b) {
        return a.algo_score > b.algo_score;
    });
    if (cands.size() > 14) cands.resize(14);
    return cands;
}

} // namespace kd
