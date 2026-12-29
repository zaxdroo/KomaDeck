#pragma once
#include "http.hpp"
#include "json.hpp"
#include <algorithm>
#include <atomic>
#include <fstream>
#include <functional>
#include <sstream>
#include <string>
#include <vector>

namespace kd {

inline constexpr const char* APP_VERSION = "1.0.7";
inline constexpr const char* GH_REPO     = "zaxslikesu456-ship-it/KomaDeck";

struct UpdateInfo {
    bool checked = false;
    bool ok = false;
    bool update_available = false;
    std::string current_version = APP_VERSION;
    std::string latest_version;
    std::string tag_name;
    std::string title;
    std::string published_at;
    std::string body;
    std::string html_url;
    std::string asset_name;
    std::string asset_url;
    int64_t asset_size = 0;
    int download_count = 0;
    std::string error;
};

inline std::vector<int> parse_semver(const std::string& v) {
    std::string s = v;
    if (!s.empty() && (s[0] == 'v' || s[0] == 'V')) s = s.substr(1);
    std::vector<int> parts;
    std::string cur;
    for (char c : s) {
        if (c >= '0' && c <= '9') cur.push_back(c);
        else if (c == '.' && !cur.empty()) { parts.push_back(std::atoi(cur.c_str())); cur.clear(); }
        else if (!cur.empty()) break;
    }
    if (!cur.empty()) parts.push_back(std::atoi(cur.c_str()));
    while (parts.size() < 3) parts.push_back(0);
    return parts;
}

inline bool is_newer_version(const std::string& latest, const std::string& current) {
    auto a = parse_semver(latest);
    auto b = parse_semver(current);
    for (size_t i = 0; i < 3; ++i) {
        if (a[i] != b[i]) return a[i] > b[i];
    }
    return false;
}

inline UpdateInfo check_github_update() {
    UpdateInfo ui;
    ui.checked = true;
    std::string url = std::string("https://api.github.com/repos/") + GH_REPO + "/releases/latest";
    std::string hdrs = "Accept: application/vnd.github+json\r\nUser-Agent: KomaDeck/" + std::string(APP_VERSION) + "\r\n";
    auto resp = http_request("GET", url, hdrs, "", 2 * 1024 * 1024, 10000);
    if (!resp.ok()) {
        if (resp.status == 404) ui.error = "No releases published on GitHub yet.";
        else if (resp.status == 0) ui.error = "Network error while contacting GitHub.";
        else ui.error = "GitHub returned HTTP " + std::to_string(resp.status) + ".";
        return ui;
    }
    Json j = Json::parse(resp.body);
    ui.tag_name = j.at("tag_name").as_str();
    ui.latest_version = ui.tag_name;
    if (!ui.latest_version.empty() && (ui.latest_version[0] == 'v' || ui.latest_version[0] == 'V'))
        ui.latest_version = ui.latest_version.substr(1);
    ui.title = j.at("name").as_str(ui.tag_name);
    ui.published_at = j.at("published_at").as_str();
    if (ui.published_at.size() >= 10) ui.published_at = ui.published_at.substr(0, 10);
    ui.body = j.at("body").as_str("No release notes provided.");
    ui.html_url = j.at("html_url").as_str(std::string("https://github.com/") + GH_REPO + "/releases");

    for (const auto& a : j.at("assets").arr) {
        std::string nm = a.at("name").as_str();
        std::string lower = nm;
        std::transform(lower.begin(), lower.end(), lower.begin(), [](unsigned char c) { return static_cast<char>(std::tolower(c)); });
        if (lower.size() > 4 && lower.substr(lower.size() - 4) == ".exe") {
            ui.asset_name = nm;
            ui.asset_url = a.at("browser_download_url").as_str();
            ui.asset_size = a.at("size").as_i64(0);
            ui.download_count = static_cast<int>(a.at("download_count").as_num(0));
            break;
        }
    }
    ui.ok = true;
    ui.update_available = !ui.tag_name.empty() && is_newer_version(ui.tag_name, APP_VERSION);
    return ui;
}

inline bool download_file_progress(
    const std::string& url,
    const std::wstring& dest_path,
    int64_t expected_size,
    std::function<void(int64_t done, int64_t total)> on_progress,
    std::string& err_out)
{
    HINTERNET hSession = shared_winhttp_session();
    if (!hSession) { err_out = "HTTP session unavailable."; return false; }

    std::wstring wurl = to_wide(url);
    URL_COMPONENTS uc{};
    uc.dwStructSize = sizeof(uc);
    uc.dwSchemeLength = static_cast<DWORD>(-1);
    uc.dwHostNameLength = static_cast<DWORD>(-1);
    uc.dwUrlPathLength = static_cast<DWORD>(-1);
    uc.dwExtraInfoLength = static_cast<DWORD>(-1);
    if (!WinHttpCrackUrl(wurl.c_str(), static_cast<DWORD>(wurl.size()), 0, &uc)) {
        err_out = "Invalid asset download URL.";
        return false;
    }

    std::wstring host(uc.lpszHostName, uc.dwHostNameLength);
    std::wstring path(uc.lpszUrlPath, uc.dwUrlPathLength);
    if (uc.dwExtraInfoLength > 0) path.append(uc.lpszExtraInfo, uc.dwExtraInfoLength);
    bool is_https = (uc.nScheme == INTERNET_SCHEME_HTTPS);

    HINTERNET hConn = WinHttpConnect(hSession, host.c_str(), uc.nPort, 0);
    if (!hConn) { err_out = "Failed to connect to GitHub CDN."; return false; }
    HINTERNET hReq = WinHttpOpenRequest(hConn, L"GET", path.c_str(), nullptr,
        WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, is_https ? WINHTTP_FLAG_SECURE : 0);
    if (!hReq) { WinHttpCloseHandle(hConn); err_out = "Failed to open download request."; return false; }

    DWORD redir = WINHTTP_OPTION_REDIRECT_POLICY_ALWAYS;
    WinHttpSetOption(hReq, WINHTTP_OPTION_REDIRECT_POLICY, &redir, sizeof(redir));
    WinHttpSetTimeouts(hReq, 15000, 15000, 30000, 60000);
    std::wstring hdr = L"User-Agent: KomaDeck/" + to_wide(APP_VERSION) + L"\r\n";
    WinHttpAddRequestHeaders(hReq, hdr.c_str(), static_cast<DWORD>(hdr.size()),
        WINHTTP_ADDREQ_FLAG_ADD | WINHTTP_ADDREQ_FLAG_REPLACE);

    BOOL ok = WinHttpSendRequest(hReq, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0);
    if (ok) ok = WinHttpReceiveResponse(hReq, nullptr);
    if (!ok) {
        WinHttpCloseHandle(hReq); WinHttpCloseHandle(hConn);
        err_out = "Download connection failed.";
        return false;
    }

    DWORD status = 0, ssz = sizeof(status);
    WinHttpQueryHeaders(hReq, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
        WINHTTP_HEADER_NAME_BY_INDEX, &status, &ssz, WINHTTP_NO_HEADER_INDEX);
    if (status < 200 || status >= 300) {
        WinHttpCloseHandle(hReq); WinHttpCloseHandle(hConn);
        err_out = "Download returned HTTP " + std::to_string(status) + ".";
        return false;
    }

    DWORD clen = 0, csz = sizeof(clen);
    int64_t total = expected_size;
    if (WinHttpQueryHeaders(hReq, WINHTTP_QUERY_CONTENT_LENGTH | WINHTTP_QUERY_FLAG_NUMBER,
            WINHTTP_HEADER_NAME_BY_INDEX, &clen, &csz, WINHTTP_NO_HEADER_INDEX) && clen > 0) {
        total = clen;
    }

    std::ofstream ofs(dest_path, std::ios::binary | std::ios::trunc);
    if (!ofs.is_open()) {
        WinHttpCloseHandle(hReq); WinHttpCloseHandle(hConn);
        err_out = "Cannot write temporary update file.";
        return false;
    }

    char buf[32768];
    int64_t done = 0;
    DWORD avail = 0;
    while (WinHttpQueryDataAvailable(hReq, &avail) && avail > 0) {
        DWORD to_read = avail < sizeof(buf) ? avail : sizeof(buf);
        DWORD read = 0;
        if (!WinHttpReadData(hReq, buf, to_read, &read) || read == 0) break;
        ofs.write(buf, static_cast<std::streamsize>(read));
        done += read;
        if (on_progress) on_progress(done, total);
    }
    ofs.close();
    WinHttpCloseHandle(hReq);
    WinHttpCloseHandle(hConn);

    // Basic PE executable sanity check (MZ header + > 100 KB)
    if (done < 100 * 1024) {
        DeleteFileW(dest_path.c_str());
        err_out = "Downloaded file is unexpectedly small.";
        return false;
    }
    std::ifstream chk(dest_path, std::ios::binary);
    char mz[2]{};
    chk.read(mz, 2);
    chk.close();
    if (mz[0] != 'M' || mz[1] != 'Z') {
        DeleteFileW(dest_path.c_str());
        err_out = "Downloaded file is not a valid Windows executable.";
        return false;
    }
    return true;
}

inline bool launch_self_update_bat(const std::wstring& new_exe_path) {
    wchar_t cur_exe[MAX_PATH]{};
    GetModuleFileNameW(nullptr, cur_exe, MAX_PATH);
    wchar_t tmp_dir[MAX_PATH]{};
    GetTempPathW(MAX_PATH, tmp_dir);
    std::wstring bat_path = std::wstring(tmp_dir) + L"komadeck_apply_update.bat";
    DWORD pid = GetCurrentProcessId();

    std::ostringstream ss;
    ss << "@echo off\r\n"
       << "setlocal\r\n"
       << "set PID=" << pid << "\r\n"
       << "set SRC=" << to_utf8(new_exe_path) << "\r\n"
       << "set DST=" << to_utf8(cur_exe) << "\r\n"
       << ":waitloop\r\n"
       << "tasklist /FI \"PID eq %PID%\" 2>NUL | find \"%PID%\" >NUL\r\n"
       << "if not errorlevel 1 (\r\n"
       << "  timeout /t 1 /nobreak >NUL\r\n"
       << "  goto waitloop\r\n"
       << ")\r\n"
       << "move /Y \"%SRC%\" \"%DST%\" >NUL\r\n"
       << "start \"\" \"%DST%\"\r\n"
       << "del \"%~f0\"\r\n";

    std::ofstream ofs(bat_path, std::ios::binary | std::ios::trunc);
    if (!ofs.is_open()) return false;
    std::string content = ss.str();
    ofs.write(content.data(), static_cast<std::streamsize>(content.size()));
    ofs.close();

    STARTUPINFOW si{};
    si.cb = sizeof(si);
    si.dwFlags = STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_HIDE;
    PROCESS_INFORMATION pi{};
    std::wstring cmd = L"cmd.exe /C \"" + bat_path + L"\"";
    std::vector<wchar_t> buf(cmd.begin(), cmd.end());
    buf.push_back(L'\0');
    BOOL ok = CreateProcessW(nullptr, buf.data(), nullptr, nullptr, FALSE,
        CREATE_NO_WINDOW, nullptr, nullptr, &si, &pi);
    if (ok) {
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
        return true;
    }
    return false;
}

} // namespace kd
