#pragma once
#include <cctype>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <map>
#include <string>
#include <vector>

namespace kd {

struct Json {
    enum Type { Null, Bool, Number, String, Array, Object };
    Type type = Null;
    bool b = false;
    double n = 0.0;
    std::string s;
    std::vector<Json> arr;
    std::map<std::string, Json> obj;

    bool is_null() const { return type == Null; }
    bool is_bool() const { return type == Bool; }
    bool is_num() const { return type == Number; }
    bool is_str() const { return type == String; }
    bool is_arr() const { return type == Array; }
    bool is_obj() const { return type == Object; }

    static Json make_null() { return Json{}; }
    static Json make_bool(bool v) { Json j; j.type = Bool; j.b = v; return j; }
    static Json make_num(double v) { Json j; j.type = Number; j.n = v; return j; }
    static Json make_str(std::string v) { Json j; j.type = String; j.s = std::move(v); return j; }
    static Json make_arr() { Json j; j.type = Array; return j; }
    static Json make_obj() { Json j; j.type = Object; return j; }

    const Json& at(const std::string& key) const {
        static const Json kNull;
        if (type != Object) return kNull;
        auto it = obj.find(key);
        return it == obj.end() ? kNull : it->second;
    }
    const Json& at(size_t idx) const {
        static const Json kNull;
        if (type != Array || idx >= arr.size()) return kNull;
        return arr[idx];
    }
    Json& operator[](const std::string& key) {
        if (type != Object) { type = Object; obj.clear(); }
        return obj[key];
    }
    std::string as_str(const std::string& def = "") const {
        if (type == String) return s;
        if (type == Number) {
            if (std::floor(n) == n && std::fabs(n) < 1e15) {
                char buf[64]; std::snprintf(buf, sizeof(buf), "%.0f", n); return buf;
            }
            char buf[64]; std::snprintf(buf, sizeof(buf), "%g", n); return buf;
        }
        return def;
    }
    double as_num(double def = 0.0) const {
        if (type == Number) return n;
        if (type == String && !s.empty()) return std::strtod(s.c_str(), nullptr);
        return def;
    }
    int64_t as_i64(int64_t def = 0) const { return static_cast<int64_t>(as_num(static_cast<double>(def))); }
    bool as_bool(bool def = false) const { return type == Bool ? b : def; }

    static void append_utf8(std::string& out, uint32_t cp) {
        if (cp <= 0x7F) out.push_back(static_cast<char>(cp));
        else if (cp <= 0x7FF) {
            out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
        } else if (cp <= 0xFFFF) {
            out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
            out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
        } else {
            out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
            out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
        }
    }

    static std::string escape(const std::string& in) {
        std::string out;
        out.reserve(in.size() + 2);
        out.push_back('"');
        for (unsigned char c : in) {
            switch (c) {
                case '"': out += "\\\""; break;
                case '\\': out += "\\\\"; break;
                case '\b': out += "\\b"; break;
                case '\f': out += "\\f"; break;
                case '\n': out += "\\n"; break;
                case '\r': out += "\\r"; break;
                case '\t': out += "\\t"; break;
                default:
                    if (c < 0x20) {
                        char buf[8]; std::snprintf(buf, sizeof(buf), "\\u%04x", c); out += buf;
                    } else out.push_back(static_cast<char>(c));
            }
        }
        out.push_back('"');
        return out;
    }

    std::string dump() const {
        std::string out;
        dump_into(out);
        return out;
    }

    void dump_into(std::string& out) const {
        switch (type) {
            case Null: out += "null"; break;
            case Bool: out += (b ? "true" : "false"); break;
            case Number: {
                char buf[64];
                if (std::isfinite(n) && std::floor(n) == n && std::fabs(n) < 1e15) {
                    std::snprintf(buf, sizeof(buf), "%.0f", n);
                } else if (std::isfinite(n)) {
                    std::snprintf(buf, sizeof(buf), "%.6g", n);
                } else {
                    std::snprintf(buf, sizeof(buf), "null");
                }
                out += buf;
                break;
            }
            case String: out += escape(s); break;
            case Array:
                out.push_back('[');
                for (size_t i = 0; i < arr.size(); ++i) {
                    if (i) out.push_back(',');
                    arr[i].dump_into(out);
                }
                out.push_back(']');
                break;
            case Object: {
                out.push_back('{');
                bool first = true;
                for (const auto& kv : obj) {
                    if (!first) out.push_back(',');
                    first = false;
                    out += escape(kv.first);
                    out.push_back(':');
                    kv.second.dump_into(out);
                }
                out.push_back('}');
                break;
            }
        }
    }

    static Json parse(const std::string& text) {
        Parser p{ text.data(), text.data() + text.size() };
        return p.parse_val(0);
    }

private:
    struct Parser {
        const char* cur;
        const char* end;

        void skip_ws() {
            while (cur < end && (*cur == ' ' || *cur == '\t' || *cur == '\r' || *cur == '\n')) ++cur;
        }
        bool match(const char* lit) {
            size_t len = 0; while (lit[len]) ++len;
            if (static_cast<size_t>(end - cur) < len) return false;
            for (size_t i = 0; i < len; ++i) if (cur[i] != lit[i]) return false;
            cur += len;
            return true;
        }
        uint32_t hex4() {
            uint32_t v = 0;
            for (int i = 0; i < 4 && cur < end; ++i, ++cur) {
                char c = *cur;
                v <<= 4;
                if (c >= '0' && c <= '9') v |= (c - '0');
                else if (c >= 'a' && c <= 'f') v |= (c - 'a' + 10);
                else if (c >= 'A' && c <= 'F') v |= (c - 'A' + 10);
                else break;
            }
            return v;
        }
        std::string parse_str() {
            std::string out;
            if (cur >= end || *cur != '"') return out;
            ++cur;
            while (cur < end) {
                char c = *cur++;
                if (c == '"') break;
                if (c == '\\' && cur < end) {
                    char e = *cur++;
                    switch (e) {
                        case '"': out.push_back('"'); break;
                        case '\\': out.push_back('\\'); break;
                        case '/': out.push_back('/'); break;
                        case 'b': out.push_back('\b'); break;
                        case 'f': out.push_back('\f'); break;
                        case 'n': out.push_back('\n'); break;
                        case 'r': out.push_back('\r'); break;
                        case 't': out.push_back('\t'); break;
                        case 'u': {
                            uint32_t cp = hex4();
                            if (cp >= 0xD800 && cp <= 0xDBFF && cur + 2 <= end && cur[0] == '\\' && cur[1] == 'u') {
                                cur += 2;
                                uint32_t lo = hex4();
                                if (lo >= 0xDC00 && lo <= 0xDFFF) {
                                    cp = 0x10000 + (((cp - 0xD800) << 10) | (lo - 0xDC00));
                                }
                            }
                            append_utf8(out, cp);
                            break;
                        }
                        default: out.push_back(e); break;
                    }
                } else {
                    out.push_back(c);
                }
            }
            return out;
        }
        Json parse_val(int depth) {
            if (depth > 64) return Json::make_null();
            skip_ws();
            if (cur >= end) return Json::make_null();
            char c = *cur;
            if (c == '{') {
                ++cur;
                Json j = Json::make_obj();
                skip_ws();
                if (cur < end && *cur == '}') { ++cur; return j; }
                while (cur < end) {
                    skip_ws();
                    if (cur >= end || *cur != '"') break;
                    std::string key = parse_str();
                    skip_ws();
                    if (cur < end && *cur == ':') ++cur;
                    j.obj[std::move(key)] = parse_val(depth + 1);
                    skip_ws();
                    if (cur < end && *cur == ',') { ++cur; continue; }
                    if (cur < end && *cur == '}') { ++cur; break; }
                    break;
                }
                return j;
            }
            if (c == '[') {
                ++cur;
                Json j = Json::make_arr();
                skip_ws();
                if (cur < end && *cur == ']') { ++cur; return j; }
                while (cur < end) {
                    j.arr.push_back(parse_val(depth + 1));
                    skip_ws();
                    if (cur < end && *cur == ',') { ++cur; continue; }
                    if (cur < end && *cur == ']') { ++cur; break; }
                    break;
                }
                return j;
            }
            if (c == '"') return Json::make_str(parse_str());
            if (match("true")) return Json::make_bool(true);
            if (match("false")) return Json::make_bool(false);
            if (match("null")) return Json::make_null();
            if (c == '-' || (c >= '0' && c <= '9')) {
                char* next = nullptr;
                double v = std::strtod(cur, &next);
                if (next && next != cur) { cur = next; return Json::make_num(v); }
            }
            ++cur;
            return Json::make_null();
        }
    };
};

} // namespace kd
