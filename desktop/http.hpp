#pragma once
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <winhttp.h>
#include <string>
#include <vector>

namespace kd {

inline std::wstring to_wide(const std::string& utf8) {
    if (utf8.empty()) return {};
    int len = MultiByteToWideChar(CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), nullptr, 0);
    std::wstring w(len, L'\0');
    MultiByteToWideChar(CP_UTF8, 0, utf8.data(), static_cast<int>(utf8.size()), w.data(), len);
    return w;
}

inline std::string to_utf8(const std::wstring& w) {
    if (w.empty()) return {};
    int len = WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), nullptr, 0, nullptr, nullptr);
    std::string s(len, '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.data(), static_cast<int>(w.size()), s.data(), len, nullptr, nullptr);
    return s;
}

inline std::string url_encode(const std::string& s) {
    static const char hex[] = "0123456789ABCDEF";
    std::string out;
    out.reserve(s.size() * 2);
    for (unsigned char c : s) {
        if ((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') ||
            c == '-' || c == '_' || c == '.' || c == '~') {
            out.push_back(static_cast<char>(c));
        } else {
            out.push_back('%');
            out.push_back(hex[c >> 4]);
            out.push_back(hex[c & 0x0F]);
        }
    }
    return out;
}

struct HttpResponse {
    int status = 0;
    std::string body;
    std::string set_cookie;
    std::string final_url;
    bool ok() const { return status >= 200 && status < 300; }
};

inline HINTERNET shared_winhttp_session() {
    static HINTERNET hSession = []() -> HINTERNET {
        HINTERNET s = WinHttpOpen(
            L"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            WINHTTP_NO_PROXY_NAME,
            WINHTTP_NO_PROXY_BYPASS,
            0);
        if (s) {
            DWORD decomp = WINHTTP_DECOMPRESSION_FLAG_GZIP | WINHTTP_DECOMPRESSION_FLAG_DEFLATE;
            WinHttpSetOption(s, WINHTTP_OPTION_DECOMPRESSION, &decomp, sizeof(decomp));
            WinHttpSetTimeouts(s, 7000, 7000, 9000, 12000);
        }
        return s;
    }();
    return hSession;
}

inline HttpResponse http_request(
    const std::string& method,
    const std::string& url,
    const std::string& extra_headers = "",
    const std::string& post_body = "",
    size_t max_bytes = 8 * 1024 * 1024,
    int timeout_ms = 10000)
{
    HttpResponse resp;
    HINTERNET hSession = shared_winhttp_session();
    if (!hSession) return resp;

    std::wstring wurl = to_wide(url);
    URL_COMPONENTS uc{};
    uc.dwStructSize = sizeof(uc);
    uc.dwSchemeLength = static_cast<DWORD>(-1);
    uc.dwHostNameLength = static_cast<DWORD>(-1);
    uc.dwUrlPathLength = static_cast<DWORD>(-1);
    uc.dwExtraInfoLength = static_cast<DWORD>(-1);
    if (!WinHttpCrackUrl(wurl.c_str(), static_cast<DWORD>(wurl.size()), 0, &uc)) return resp;

    std::wstring host(uc.lpszHostName, uc.dwHostNameLength);
    std::wstring path(uc.lpszUrlPath, uc.dwUrlPathLength);
    if (uc.dwExtraInfoLength > 0) path.append(uc.lpszExtraInfo, uc.dwExtraInfoLength);
    bool is_https = (uc.nScheme == INTERNET_SCHEME_HTTPS);

    HINTERNET hConn = WinHttpConnect(hSession, host.c_str(), uc.nPort, 0);
    if (!hConn) return resp;

    std::wstring wmethod = to_wide(method);
    DWORD flags = is_https ? WINHTTP_FLAG_SECURE : 0;
    HINTERNET hReq = WinHttpOpenRequest(hConn, wmethod.c_str(), path.c_str(), nullptr,
        WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, flags);
    if (!hReq) {
        WinHttpCloseHandle(hConn);
        return resp;
    }

    WinHttpSetTimeouts(hReq, timeout_ms, timeout_ms, timeout_ms, timeout_ms);
    DWORD redir = WINHTTP_OPTION_REDIRECT_POLICY_ALWAYS;
    WinHttpSetOption(hReq, WINHTTP_OPTION_REDIRECT_POLICY, &redir, sizeof(redir));
    DWORD decomp = WINHTTP_DECOMPRESSION_FLAG_GZIP | WINHTTP_DECOMPRESSION_FLAG_DEFLATE;
    WinHttpSetOption(hReq, WINHTTP_OPTION_DECOMPRESSION, &decomp, sizeof(decomp));

    if (!extra_headers.empty()) {
        std::wstring wh = to_wide(extra_headers);
        WinHttpAddRequestHeaders(hReq, wh.c_str(), static_cast<DWORD>(wh.size()),
            WINHTTP_ADDREQ_FLAG_ADD | WINHTTP_ADDREQ_FLAG_REPLACE);
    }

    LPVOID body_ptr = post_body.empty() ? WINHTTP_NO_REQUEST_DATA : const_cast<char*>(post_body.data());
    DWORD body_len = static_cast<DWORD>(post_body.size());
    BOOL ok = WinHttpSendRequest(hReq, WINHTTP_NO_ADDITIONAL_HEADERS, 0, body_ptr, body_len, body_len, 0);
    if (ok) ok = WinHttpReceiveResponse(hReq, nullptr);

    if (ok) {
        DWORD status = 0, ssz = sizeof(status);
        WinHttpQueryHeaders(hReq, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            WINHTTP_HEADER_NAME_BY_INDEX, &status, &ssz, WINHTTP_NO_HEADER_INDEX);
        resp.status = static_cast<int>(status);

        // Collect Set-Cookie headers cleanly
        DWORD idx = 0;
        std::string cookies;
        for (;;) {
            DWORD clen = 0;
            WinHttpQueryHeaders(hReq, WINHTTP_QUERY_SET_COOKIE, WINHTTP_HEADER_NAME_BY_INDEX,
                nullptr, &clen, &idx);
            if (GetLastError() != ERROR_INSUFFICIENT_BUFFER || clen == 0) break;
            std::wstring cbuf(clen / sizeof(wchar_t), L'\0');
            DWORD next_idx = idx;
            if (!WinHttpQueryHeaders(hReq, WINHTTP_QUERY_SET_COOKIE, WINHTTP_HEADER_NAME_BY_INDEX,
                    cbuf.data(), &clen, &next_idx)) break;
            std::string c8 = to_utf8(cbuf);
            auto semi = c8.find(';');
            if (semi != std::string::npos) c8 = c8.substr(0, semi);
            if (!c8.empty() && c8.back() == '\0') c8.pop_back();
            if (!c8.empty()) {
                if (!cookies.empty()) cookies += "; ";
                cookies += c8;
            }
            idx = next_idx;
            if (idx == 0) break;
        }
        resp.set_cookie = cookies;

        // Read final URL
        DWORD ulen = 0;
        WinHttpQueryOption(hReq, WINHTTP_OPTION_URL, nullptr, &ulen);
        if (ulen > 0) {
            std::wstring fub(ulen / sizeof(wchar_t), L'\0');
            if (WinHttpQueryOption(hReq, WINHTTP_OPTION_URL, fub.data(), &ulen)) {
                resp.final_url = to_utf8(fub);
                while (!resp.final_url.empty() && resp.final_url.back() == '\0') resp.final_url.pop_back();
            }
        }

        // Stream response body with hard memory cap
        DWORD avail = 0;
        char buf[16384];
        while (WinHttpQueryDataAvailable(hReq, &avail) && avail > 0) {
            DWORD to_read = avail < sizeof(buf) ? avail : sizeof(buf);
            DWORD read = 0;
            if (!WinHttpReadData(hReq, buf, to_read, &read) || read == 0) break;
            if (resp.body.size() + read > max_bytes) break;
            resp.body.append(buf, read);
        }
    }

    WinHttpCloseHandle(hReq);
    WinHttpCloseHandle(hConn);
    return resp;
}

inline HttpResponse http_get(const std::string& url, const std::string& extra_headers = "", size_t max_bytes = 8 * 1024 * 1024) {
    return http_request("GET", url, extra_headers, "", max_bytes);
}

inline HttpResponse http_post_json(const std::string& url, const std::string& json_body, const std::string& extra_headers = "") {
    std::string h = "Content-Type: application/json\r\n" + extra_headers;
    return http_request("POST", url, h, json_body);
}

} // namespace kd
