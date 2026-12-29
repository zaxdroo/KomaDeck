# KomaDeck

Ultra-low-RAM native **Windows PC** and **Android** streaming client for **Movies, TV Shows, and Anime** — zero Electron, zero Chromium, zero WebView2.

## Releases & Auto-Update

Both the Windows desktop app and the Android app include a **detailed bottom Update bar** that checks `https://api.github.com/repos/zaxslikesu456-ship-it/KomaDeck/releases/latest`:

- Displays installed version vs latest GitHub tag, publish date, changelog/release notes, package name, file size, and download count.
- **Windows:** downloads `KomaDeck.exe`, verifies the PE header, swaps the binary safely after exit, and relaunches automatically.
- **Android:** downloads `KomaDeck-android.apk` with live progress and launches the system package installer via `FileProvider`.

Download binaries from the [Releases](https://github.com/zaxslikesu456-ship-it/KomaDeck/releases) page.

## Windows Native App (`desktop/`)

- **Stack:** Pure C++20 Win32 + Direct2D + DirectWrite + WIC + WinHTTP + Winsock + embedded `ffplay.exe`
- **Size:** ~750 KB standalone binary (static `/MT`)
- **Memory:** ~50–55 MB idle browsing (vs 350–600 MB Electron)
- **Anti-Lag Movie Proxy (`desktop/hls_proxy.hpp`):** In-process loopback HLS proxy with **5-thread parallel segment prefetching** (6 segments ahead, bounded ~16 MB cache) and in-RAM AES-128 key caching to eliminate buffering stalls on remote CDNs.
- **Full Player Controls:** Interactive seek scrubber with hover timestamps, live throughput/buffer readout, **Quality** (`Auto` / `1080p` / `720p` / `480p`), **Audio** (`English` / alternate tracks / Anime `SUB` & `DUB`), **Subtitles** (`Off` / languages + `S`/`M`/`L` size), **Playback Speed** (`0.75×`–`2.0×`), **Volume slider / Mute**, **Skip Intro**, **Prev / Next Episode**, and **true OS borderless monitor fullscreen** (`F`, `F11`, `Esc`).
- **Build:** Run `desktop\build.bat` with Visual Studio MSVC x64 Build Tools (`ffplay.exe` required on `PATH` for playback).

## Android Native App (`android/`)

- **Stack:** Kotlin + Android Views + OkHttp 5 (8-connection keep-alive pool) + **Media3 ExoPlayer HLS**
- **Anti-Lag Playback:** Tuned `DefaultLoadControl` (20s–90s buffer, 1.5s fast start) with custom `Referer`/`Origin` headers.
- **Full Player Controls:** Immersive landscape fullscreen, **Quality** (`Auto` / `1080p` / `720p` / `480p`), **Audio Track**, **Subtitles + S/M/L Caption Size**, **Playback Speed** (`0.75×`–`2.0×`), **Skip Intro**, and auto-resume.
- **Features:** Home (Hero + Continue Watching + `Picked For You` taste algorithm), combined Search, Movies & TV, Top 10 Anime, Favorites, Cast & Crew portraits + Wikipedia bio dialog, and bottom **Update Center**.
- **Build:** Open `android/` in Android Studio or run `gradle assembleRelease` with JDK 21 and Android SDK 36.

## Web Prototype (`prototype/`)

Original local web prototype powered by Node/Hono + TypeScript + vanilla JS.
