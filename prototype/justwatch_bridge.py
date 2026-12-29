import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import simplejustwatchapi as jw

GENRE_MAP = {
    "act": "Action & Adventure",
    "ani": "Animation",
    "cmy": "Comedy",
    "crm": "Crime",
    "doc": "Documentary",
    "drm": "Drama",
    "eur": "Made in Europe",
    "fnt": "Fantasy",
    "fmly": "Family",
    "fml": "Family",
    "hst": "History",
    "hrr": "Horror",
    "msc": "Music & Musical",
    "mys": "Mystery & Thriller",
    "rly": "Reality TV",
    "rma": "Romance",
    "scf": "Sci-Fi",
    "spt": "Sport",
    "trl": "Thriller",
    "war": "War & Military",
    "wsn": "Western",
    "kds": "Kids",
}

POPULAR_PROVIDER_SHORTNAMES = [
    "nfx", "amp", "dnp", "mxx", "hlu", "atp", "crn", "pmp", "pck", "tbv", "plu", "rkc", "mbi",
]


def to_dict(obj):
    if hasattr(obj, "_asdict"):
        return {k: to_dict(v) for k, v in obj._asdict().items()}
    if isinstance(obj, (list, tuple)):
        return [to_dict(x) for x in obj]
    if isinstance(obj, dict):
        return {k: to_dict(v) for k, v in obj.items()}
    return obj


def normalize_entry(raw):
    d = to_dict(raw)
    genres_raw = d.get("genres") or []
    genres = [GENRE_MAP.get(g, g.upper()) for g in genres_raw]
    scoring = d.get("scoring") or {}
    offers_raw = d.get("offers") or []

    # Deduplicate offers by (package.short_name, monetization_type) keeping highest quality
    rank_q = {"_4K": 4, "HD": 3, "SD": 2, "BLURAY": 3, "DVD": 1}
    dedup = {}
    for o in offers_raw:
        pkg = o.get("package") or {}
        key = (pkg.get("short_name") or pkg.get("name"), o.get("monetization_type"))
        q_score = rank_q.get(o.get("presentation_type") or "", 0)
        prev = dedup.get(key)
        if prev is None or q_score > prev["_q"]:
            dedup[key] = {
                "_q": q_score,
                "monetizationType": o.get("monetization_type") or "",
                "presentationType": (o.get("presentation_type") or "").lstrip("_"),
                "price": o.get("price_string"),
                "url": o.get("url"),
                "providerName": pkg.get("name") or "",
                "providerShort": pkg.get("short_name") or "",
                "providerIcon": pkg.get("icon"),
                "videoTech": o.get("video_technology") or [],
                "audioTech": o.get("audio_technology") or [],
            }

    offers = [{k: v for k, v in item.items() if k != "_q"} for item in dedup.values()]

    return {
        "id": d.get("entry_id"),
        "objectId": d.get("object_id"),
        "type": d.get("object_type"),
        "title": d.get("title") or "Untitled",
        "url": d.get("url"),
        "releaseYear": d.get("release_year"),
        "releaseDate": d.get("release_date"),
        "runtime": d.get("runtime_minutes"),
        "synopsis": d.get("short_description") or "",
        "genres": genres,
        "genreCodes": genres_raw,
        "imdbId": d.get("imdb_id"),
        "tmdbId": d.get("tmdb_id"),
        "poster": d.get("poster"),
        "backdrops": d.get("backdrops") or [],
        "certification": d.get("age_certification"),
        "imdbScore": scoring.get("imdb_score"),
        "imdbVotes": scoring.get("imdb_votes"),
        "tmdbScore": scoring.get("tmdb_score"),
        "tomatometer": scoring.get("tomatometer"),
        "jwRating": round(scoring["jw_rating"] * 100) if isinstance(scoring.get("jw_rating"), (int, float)) else None,
        "totalSeasons": d.get("total_season_count"),
        "totalEpisodes": d.get("total_episode_count"),
        "seasonNumber": d.get("season_number"),
        "offers": offers,
    }


def normalize_episode(raw):
    d = to_dict(raw)
    return {
        "id": d.get("episode_id"),
        "title": d.get("title") or "",
        "seasonNumber": d.get("season_number"),
        "episodeNumber": d.get("episode_number"),
        "releaseDate": d.get("release_date"),
        "releaseYear": d.get("release_year"),
        "runtime": d.get("runtime_minutes"),
        "synopsis": d.get("short_description") or "",
    }


class JustWatchHandler(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        return

    def send_json(self, code, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query)

        def q1(name, default=""):
            vals = qs.get(name)
            return vals[0] if vals else default

        country = (q1("country", "US") or "US").upper()[:2]
        lang = (q1("language", "en") or "en").lower()[:2]

        try:
            if parsed.path == "/health":
                self.send_json(200, {"ok": True})
                return

            if parsed.path == "/popular":
                count = max(1, min(40, int(q1("count", "20") or 20)))
                offset = max(0, int(q1("offset", "0") or 0))
                obj_type = q1("type", "ALL").upper()
                object_types = [obj_type] if obj_type in ("MOVIE", "SHOW") else None
                prov = q1("provider", "").strip()
                providers_arg = [p.strip() for p in prov.split(",") if p.strip()] if prov else None
                res = jw.popular(
                    country=country,
                    language=lang,
                    count=count,
                    offset=offset,
                    providers=providers_arg,
                    object_types=object_types,
                )
                entries = res.entries if hasattr(res, "entries") else res
                self.send_json(200, {
                    "country": country,
                    "items": [normalize_entry(e) for e in entries],
                })
                return

            if parsed.path == "/search":
                query = q1("q", "").strip()
                if not query:
                    self.send_json(400, {"error": "q is required"})
                    return
                count = max(1, min(30, int(q1("count", "20") or 20)))
                offset = max(0, int(q1("offset", "0") or 0))
                obj_type = q1("type", "ALL").upper()
                object_types = [obj_type] if obj_type in ("MOVIE", "SHOW") else None
                prov = q1("provider", "").strip()
                providers_arg = [p.strip() for p in prov.split(",") if p.strip()] if prov else None
                entries = jw.search(
                    title=query,
                    country=country,
                    language=lang,
                    count=count,
                    offset=offset,
                    providers=providers_arg,
                    object_types=object_types,
                )
                self.send_json(200, {
                    "country": country,
                    "query": query,
                    "items": [normalize_entry(e) for e in entries],
                })
                return

            if parsed.path == "/details":
                node_id = q1("id", "").strip()
                if not node_id:
                    self.send_json(400, {"error": "id is required"})
                    return
                entry = jw.details(node_id, country=country, language=lang)
                data = normalize_entry(entry)
                seasons_out = []
                if data.get("type") == "SHOW":
                    try:
                        seas = jw.seasons(node_id, country=country, language=lang)
                        seasons_out = [normalize_entry(s) for s in seas]
                        seasons_out.sort(key=lambda x: x.get("seasonNumber") or 0)
                    except Exception:
                        seasons_out = []
                data["seasons"] = seasons_out
                self.send_json(200, data)
                return

            if parsed.path == "/episodes":
                season_id = q1("id", "").strip()
                if not season_id:
                    self.send_json(400, {"error": "id is required"})
                    return
                eps = jw.episodes(season_id, country=country, language=lang)
                out = [normalize_episode(e) for e in eps]
                out.sort(key=lambda x: x.get("episodeNumber") or 0)
                self.send_json(200, {"seasonId": season_id, "episodes": out})
                return

            if parsed.path == "/providers":
                provs = jw.providers(country=country)
                by_short = {}
                all_list = []
                for p in provs:
                    pd = to_dict(p)
                    item = {
                        "id": pd.get("package_id"),
                        "name": pd.get("name"),
                        "shortName": pd.get("short_name"),
                        "technicalName": pd.get("technical_name"),
                        "icon": pd.get("icon"),
                        "monetizationTypes": pd.get("monetization_types") or [],
                    }
                    if item["shortName"]:
                        by_short[item["shortName"]] = item
                    all_list.append(item)

                featured = [by_short[s] for s in POPULAR_PROVIDER_SHORTNAMES if s in by_short]
                for item in all_list:
                    if len(featured) >= 18:
                        break
                    if item not in featured and "FLATRATE" in item["monetizationTypes"]:
                        featured.append(item)
                self.send_json(200, {"country": country, "providers": featured})
                return

            self.send_json(404, {"error": "Not found"})
        except Exception as exc:
            self.send_json(502, {"error": f"{type(exc).__name__}: {exc}"})


if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", 0), JustWatchHandler)
    port = server.server_address[1]
    sys.stdout.write(json.dumps({"port": port}) + "\n")
    sys.stdout.flush()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
