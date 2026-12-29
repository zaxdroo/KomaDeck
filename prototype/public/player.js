const SVG_PLAY = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><polygon points="6 4 20 12 6 20 6 4"/></svg>';
const SVG_PAUSE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>';
const SVG_BACK10 = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/></svg>';
const SVG_FWD10 = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><polyline points="21 3 21 8 16 8"/></svg>';
const SVG_VOL = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
const SVG_MUTE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';
const SVG_CC = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="5" width="20" height="14" rx="2"/><path d="M10 10a2 2 0 1 0 0 4"/><path d="M17 10a2 2 0 1 0 0 4"/></svg>';
const SVG_GEAR = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
const SVG_PIP = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="16" rx="2"/><rect x="12" y="12" width="7" height="5" fill="currentColor"/></svg>';
const SVG_FULL = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';

function fmt(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
    : `${m}:${String(r).padStart(2, '0')}`;
}

function makeEl(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

export function mountCustomPlayer({
  container,
  extracted,
  audioType,
  servers,
  currentServer,
  settings,
  resumeTime,
  autoPlay = true,
  onPersistSetting,
  onSwitchAudioType,
  onSwitchServer,
  onProgress,
  onEnded,
  onShowHud,
  onHideHud,
  onPrefetchNext,
  onPrefetchIntro,
}) {
  const video = document.createElement('video');
  video.playsInline = true;
  video.autoplay = autoPlay !== false;
  video.crossOrigin = 'anonymous';
  video.preload = 'auto';

  let destroyed = false;
  let userPaused = false;
  const tryAutoPlay = () => {
    if (destroyed || autoPlay === false || userPaused || !video.paused) return;
    const p = video.play();
    if (p && typeof p.catch === 'function') {
      p.catch(err => {
        if (!destroyed && err?.name === 'NotAllowedError') {
          onShowHud?.(pendingResume > 2 ? `Resumed ${fmt(pendingResume)} — press Play` : 'Press Play to start');
        }
      });
    }
  };

  // Restore exact saved volume / mute / speed (defaultPlaybackRate prevents browser reset on media attach)
  let desiredSpeed = Number(settings.defaultSpeed) || 1;
  video.volume = typeof settings.playerVolume === 'number' ? Math.max(0, Math.min(1, settings.playerVolume)) : 1;
  video.muted = Boolean(settings.playerMuted);
  video.defaultPlaybackRate = desiredSpeed;
  video.playbackRate = desiredSpeed;
  const applyDesiredSpeed = () => {
    if (video.defaultPlaybackRate !== desiredSpeed) video.defaultPlaybackRate = desiredSpeed;
    if (Math.abs(video.playbackRate - desiredSpeed) > 0.01) video.playbackRate = desiredSpeed;
  };

  // Caption tracks & responsive HTML caption overlay (crisp scaling on mobile, desktop & fullscreen)
  const captions = extracted.captions || [];
  let selectedCapIdx = -1;
  let inPip = false;
  if (settings.subtitlesOn && captions.length > 0) {
    const pref = (settings.preferredSubLabel || '').toLowerCase();
    const byLabel = pref ? captions.findIndex(c => (c.label || '').toLowerCase() === pref) : -1;
    selectedCapIdx = byLabel >= 0 ? byLabel : captions.findIndex(c => c.default);
    if (selectedCapIdx < 0) selectedCapIdx = 0;
  }

  const captionsLayer = makeEl('div', 'vp-captions');
  captionsLayer.setAttribute('aria-live', 'polite');
  captionsLayer.hidden = true;

  const cleanCueText = raw => String(raw || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const renderActiveCues = () => {
    if (destroyed || selectedCapIdx < 0 || inPip) {
      captionsLayer.innerHTML = '';
      captionsLayer.hidden = true;
      return;
    }
    const tr = video.textTracks[selectedCapIdx];
    const cues = tr?.activeCues;
    if (!cues || cues.length === 0) {
      captionsLayer.innerHTML = '';
      captionsLayer.hidden = true;
      return;
    }
    captionsLayer.innerHTML = '';
    let shown = 0;
    for (let i = 0; i < cues.length; i++) {
      const txt = cleanCueText(cues[i]?.text);
      if (!txt) continue;
      captionsLayer.appendChild(makeEl('div', 'vp-caption-line', txt));
      shown++;
    }
    captionsLayer.hidden = shown === 0;
  };

  captions.forEach((cap, idx) => {
    const trackEl = document.createElement('track');
    trackEl.kind = 'subtitles';
    trackEl.label = cap.label || 'Subtitles';
    trackEl.srclang = (cap.label || 'en').toLowerCase().slice(0, 2);
    trackEl.src = cap.url;
    trackEl.default = idx === selectedCapIdx;
    trackEl.track?.addEventListener('cuechange', renderActiveCues);
    video.appendChild(trackEl);
  });

  const applyCaptions = () => {
    for (let i = 0; i < video.textTracks.length; i++) {
      video.textTracks[i].mode = i === selectedCapIdx ? (inPip ? 'showing' : 'hidden') : 'disabled';
    }
    renderActiveCues();
  };

  video.addEventListener('enterpictureinpicture', () => { inPip = true; applyCaptions(); });
  video.addEventListener('leavepictureinpicture', () => { inPip = false; applyCaptions(); });

  /* ---------- Sleek Skip Intro / Outro Pill ---------- */
  const skipBtn = makeEl('button', 'skip-btn is-fading');
  skipBtn.type = 'button';
  skipBtn.hidden = true;
  const skipLabel = makeEl('span', '', 'Skip Intro ›');
  const skipBar = makeEl('span', 'skip-btn-progress');
  skipBtn.append(skipLabel, skipBar);

  let skipTarget = 0;
  let autoSkippedIntro = false;
  let autoSkippedOutro = false;
  let skipHideTimer = null;

  const setSkipVisible = (show, label, target, pct) => {
    if (show) {
      clearTimeout(skipHideTimer);
      skipBtn.hidden = false;
      skipLabel.textContent = label;
      skipTarget = target;
      skipBar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
      requestAnimationFrame(() => skipBtn.classList.remove('is-fading'));
    } else if (!skipBtn.hidden) {
      skipBtn.classList.add('is-fading');
      clearTimeout(skipHideTimer);
      skipHideTimer = setTimeout(() => {
        if (skipBtn.classList.contains('is-fading')) skipBtn.hidden = true;
      }, 170);
    }
  };

  const evaluateSkip = () => {
    const t = video.currentTime || 0;
    const dur = Number(video.duration) || 0;
    const intro = extracted.intro;
    const recap = extracted.recap;
    const outro = extracted.outro;

    if (recap && recap.end > recap.start + 2 && t >= recap.start && t < recap.end - 0.35) {
      const target = dur > 0 ? Math.min(dur - 0.5, recap.end + 0.35) : recap.end + 0.35;
      const leftPct = ((recap.end - t) / (recap.end - recap.start)) * 100;
      const secsLeft = Math.max(1, Math.ceil(recap.end - t));
      setSkipVisible(true, `Skip Recap · ${secsLeft}s ›`, target, leftPct);
      return;
    }

    if (intro && intro.end > intro.start + 2 && t >= intro.start && t < intro.end - 0.35) {
      const target = dur > 0 ? Math.min(dur - 0.5, intro.end + 0.35) : intro.end + 0.35;
      if (settings.autoSkipIntro && !autoSkippedIntro) {
        autoSkippedIntro = true;
        video.currentTime = target;
        syncTimeline();
        onShowHud?.('Intro skipped');
        setSkipVisible(false);
        return;
      }
      const leftPct = ((intro.end - t) / (intro.end - intro.start)) * 100;
      const secsLeft = Math.max(1, Math.ceil(intro.end - t));
      setSkipVisible(true, `Skip Intro · ${secsLeft}s ›`, target, leftPct);
      return;
    }

    if (outro && outro.end > outro.start + 2 && t >= outro.start && t < outro.end - 0.35) {
      const target = dur > 0 ? Math.min(dur - 0.5, outro.end + 0.35) : outro.end + 0.35;
      if (settings.autoSkipOutro && !autoSkippedOutro) {
        autoSkippedOutro = true;
        video.currentTime = target;
        syncTimeline();
        onShowHud?.('Outro skipped');
        setSkipVisible(false);
        return;
      }
      const leftPct = ((outro.end - t) / (outro.end - outro.start)) * 100;
      setSkipVisible(true, 'Skip Outro ›', target, leftPct);
      return;
    }

    setSkipVisible(false);
  };

  skipBtn.addEventListener('click', e => {
    e.stopPropagation();
    if (skipTarget > 0) {
      video.currentTime = skipTarget;
      setSkipVisible(false);
      syncTimeline();
      onProgress?.(video, true);
      onShowHud?.('Skipped');
    }
  });

  /* ---------- Overlay Control Bar ---------- */
  const controls = makeEl('div', 'vp-controls');

  const tlWrap = makeEl('div', 'vp-timeline-wrap');
  const tlTrack = makeEl('div', 'vp-timeline-track');
  const tlBuf = makeEl('div', 'vp-timeline-buffered');
  const tlPlayed = makeEl('div', 'vp-timeline-played');
  const tlIntro = makeEl('div', 'vp-timeline-marker');
  tlIntro.hidden = true;
  const tlOutro = makeEl('div', 'vp-timeline-marker');
  tlOutro.hidden = true;
  const tlThumb = makeEl('div', 'vp-timeline-thumb');
  const tlTip = makeEl('div', 'vp-timeline-tip');
  tlTip.hidden = true;
  const tlPreviewBox = makeEl('div', 'vp-preview-box');
  const tlPreviewImg = document.createElement('img');
  tlPreviewImg.className = 'vp-preview-img';
  tlPreviewImg.alt = '';
  tlPreviewImg.hidden = true;
  const tlPreviewVideo = document.createElement('video');
  tlPreviewVideo.className = 'vp-preview-video';
  tlPreviewVideo.muted = true;
  tlPreviewVideo.playsInline = true;
  tlPreviewVideo.preload = 'metadata';
  tlPreviewVideo.crossOrigin = 'anonymous';
  tlPreviewVideo.hidden = true;
  const tlPreviewWait = makeEl('span', 'vp-preview-wait', 'Preview');
  tlPreviewBox.append(tlPreviewWait, tlPreviewVideo, tlPreviewImg);
  const tlTipTime = makeEl('span', 'vp-preview-time', '0:00');
  tlTip.append(tlPreviewBox, tlTipTime);
  tlTrack.append(tlBuf, tlIntro, tlOutro, tlPlayed, tlThumb);
  tlWrap.append(tlTrack, tlTip);

  const row = makeEl('div', 'vp-row');
  const left = makeEl('div', 'vp-left');
  const right = makeEl('div', 'vp-right');

  const playBtn = makeEl('button', 'vp-btn');
  playBtn.type = 'button';
  playBtn.title = 'Play / Pause (Space)';
  playBtn.innerHTML = SVG_PLAY;

  const backBtn = makeEl('button', 'vp-btn vp-skip-btn');
  backBtn.type = 'button';
  backBtn.title = 'Back 10s (J)';
  backBtn.innerHTML = SVG_BACK10;

  const fwdBtn = makeEl('button', 'vp-btn vp-skip-btn');
  fwdBtn.type = 'button';
  fwdBtn.title = 'Forward 10s (L)';
  fwdBtn.innerHTML = SVG_FWD10;

  const volWrap = makeEl('div', 'vp-vol-wrap');
  const muteBtn = makeEl('button', 'vp-btn');
  muteBtn.type = 'button';
  muteBtn.title = 'Mute (M)';
  const volSlider = document.createElement('input');
  volSlider.type = 'range';
  volSlider.min = '0';
  volSlider.max = '1';
  volSlider.step = '0.02';
  volSlider.className = 'vp-vol-slider';
  volSlider.value = String(video.muted ? 0 : video.volume);
  const syncVolIcon = () => {
    const isMuted = video.muted || video.volume === 0;
    muteBtn.innerHTML = isMuted ? SVG_MUTE : SVG_VOL;
    const label = isMuted ? 'Unmute (M)' : 'Mute (M)';
    muteBtn.title = label;
    muteBtn.setAttribute('aria-label', label);
  };
  syncVolIcon();
  volWrap.append(muteBtn, volSlider);

  const timeEl = makeEl('span', 'vp-time', '0:00 / 0:00');
  left.append(playBtn, backBtn, fwdBtn, volWrap, timeEl);

  // Popover menus helper (uses bottom-sheet backdrop on narrow mobile viewports)
  let openMenuName = null;
  const menus = {};
  const menuBtns = {};
  const menuBackdrop = makeEl('div', 'vp-menu-backdrop');
  menuBackdrop.hidden = true;
  const closeAllMenus = () => {
    openMenuName = null;
    menuBackdrop.hidden = true;
    container.classList.remove('has-open-menu');
    Object.values(menus).forEach(m => { m.hidden = true; });
    Object.values(menuBtns).forEach(b => b.classList.remove('is-open'));
  };
  menuBackdrop.addEventListener('click', e => {
    e.stopPropagation();
    closeAllMenus();
  });
  const toggleMenu = name => {
    const willOpen = openMenuName !== name;
    closeAllMenus();
    if (willOpen) {
      openMenuName = name;
      menus[name].hidden = false;
      menuBtns[name].classList.add('is-open');
      container.classList.add('has-open-menu');
      if (window.matchMedia('(max-width: 768px)').matches) {
        menuBackdrop.hidden = false;
      }
      wakeControls();
    }
  };

  // Audio / Language Menu (SUB / DUB + HLS audio tracks)
  const isCinema = Boolean(extracted.isCinema);
  const audioWrap = makeEl('div', 'vp-menu-wrap');
  const audioBtn = makeEl('button', 'vp-btn', isCinema ? 'ENG' : audioType.toUpperCase());
  audioBtn.type = 'button';
  audioBtn.title = 'Audio & Language';
  const audioMenu = makeEl('div', 'vp-menu');
  audioMenu.hidden = true;
  audioWrap.append(audioBtn, audioMenu);
  menus.audio = audioMenu;
  menuBtns.audio = audioBtn;
  audioBtn.addEventListener('click', e => { e.stopPropagation(); toggleMenu('audio'); });

  // Subtitles Menu
  const ccWrap = makeEl('div', 'vp-menu-wrap');
  const ccBtn = makeEl('button', 'vp-btn');
  ccBtn.type = 'button';
  ccBtn.title = 'Subtitles';
  ccBtn.innerHTML = SVG_CC;
  const ccMenu = makeEl('div', 'vp-menu');
  ccMenu.hidden = true;
  ccWrap.append(ccBtn, ccMenu);
  menus.cc = ccMenu;
  menuBtns.cc = ccBtn;
  ccBtn.addEventListener('click', e => { e.stopPropagation(); toggleMenu('cc'); });

  // Settings (Quality, Speed, Server, Toggles)
  const gearWrap = makeEl('div', 'vp-menu-wrap');
  const gearBtn = makeEl('button', 'vp-btn');
  gearBtn.type = 'button';
  gearBtn.title = 'Settings';
  gearBtn.innerHTML = SVG_GEAR;
  const gearMenu = makeEl('div', 'vp-menu');
  gearMenu.hidden = true;
  gearWrap.append(gearBtn, gearMenu);
  menus.gear = gearMenu;
  menuBtns.gear = gearBtn;
  gearBtn.addEventListener('click', e => { e.stopPropagation(); toggleMenu('gear'); });

  const pipBtn = makeEl('button', 'vp-btn');
  pipBtn.type = 'button';
  pipBtn.title = 'Picture in Picture';
  pipBtn.innerHTML = SVG_PIP;
  pipBtn.hidden = !document.pictureInPictureEnabled;

  const fullBtn = makeEl('button', 'vp-btn');
  fullBtn.type = 'button';
  fullBtn.title = 'Fullscreen (F)';
  fullBtn.innerHTML = SVG_FULL;

  right.append(audioWrap, ccWrap, gearWrap, pipBtn, fullBtn);
  row.append(left, right);
  controls.append(tlWrap, row);

  let hls = null;
  let levels = [];

  const renderMenuHeader = (menu, title) => {
    const head = makeEl('div', 'vp-menu-head');
    head.appendChild(makeEl('span', 'vp-menu-label', title));
    const closeX = makeEl('button', 'vp-menu-close', 'Done');
    closeX.type = 'button';
    closeX.addEventListener('click', e => {
      e.stopPropagation();
      closeAllMenus();
    });
    head.appendChild(closeX);
    menu.appendChild(head);
  };

  const syncAudioBtnLabel = () => {
    if (!isCinema) {
      audioBtn.textContent = audioType.toUpperCase();
      return;
    }
    const tracks = hls?.audioTracks || [];
    const active = tracks[hls?.audioTrack] || tracks[0];
    const tag = (active?.lang || active?.name || 'ENG').replace(/[^a-z0-9]/gi, '').slice(0, 3).toUpperCase();
    audioBtn.textContent = tag || 'ENG';
  };

  let cinemaAudioSynced = false;
  const syncCinemaDefaultAudio = () => {
    if (!isCinema || !hls) return;
    const tracks = hls.audioTracks || [];
    if (!cinemaAudioSynced && tracks.length > 0) {
      cinemaAudioSynced = true;
      const engIdx = tracks.findIndex(
        tr => /^eng?$/i.test(tr.lang || '') || /english/i.test(tr.name || '')
      );
      if (engIdx >= 0 && hls.audioTrack !== engIdx) hls.audioTrack = engIdx;
    }
    syncAudioBtnLabel();
  };

  const renderAudioMenu = () => {
    audioMenu.innerHTML = '';
    syncAudioBtnLabel();
    if (!isCinema) {
      renderMenuHeader(audioMenu, 'Audio Edition');
      ['sub', 'dub'].forEach(t => {
        const b = makeEl('button', `vp-menu-item${audioType === t ? ' is-active' : ''}`, t === 'sub' ? 'Japanese (SUB)' : 'English (DUB)');
        b.type = 'button';
        b.addEventListener('click', e => {
          e.stopPropagation();
          closeAllMenus();
          if (t !== audioType) {
            onPersistSetting?.({ defaultAudio: t });
            onSwitchAudioType?.(t, video.currentTime || 0);
          }
        });
        audioMenu.appendChild(b);
      });
    } else {
      renderMenuHeader(audioMenu, 'Audio Language');
    }

    const tracks = hls?.audioTracks || [];
    if ((!isCinema && tracks.length > 1) || (isCinema && tracks.length >= 1)) {
      if (!isCinema) {
        audioMenu.appendChild(makeEl('div', 'vp-menu-sep'));
        audioMenu.appendChild(makeEl('div', 'vp-menu-label', 'Stream Language'));
      }
      tracks.forEach((tr, idx) => {
        const label = tr.name || tr.lang || `Track ${idx + 1}`;
        const b = makeEl('button', `vp-menu-item${hls.audioTrack === idx ? ' is-active' : ''}`, label);
        b.type = 'button';
        b.addEventListener('click', e => {
          e.stopPropagation();
          hls.audioTrack = idx;
          syncAudioBtnLabel();
          renderAudioMenu();
          closeAllMenus();
          onShowHud?.(`Audio: ${label}`);
        });
        audioMenu.appendChild(b);
      });
    }
  };

  const renderCcMenu = () => {
    ccMenu.innerHTML = '';
    renderMenuHeader(ccMenu, 'Subtitles');
    const off = makeEl('button', `vp-menu-item${selectedCapIdx === -1 ? ' is-active' : ''}`, 'Off');
    off.type = 'button';
    off.addEventListener('click', e => {
      e.stopPropagation();
      selectedCapIdx = -1;
      settings.subtitlesOn = false;
      applyCaptions();
      onPersistSetting?.({ subtitlesOn: false });
      renderCcMenu();
      closeAllMenus();
    });
    ccMenu.appendChild(off);

    captions.forEach((cap, idx) => {
      const b = makeEl('button', `vp-menu-item${selectedCapIdx === idx ? ' is-active' : ''}`, cap.label || `Sub ${idx + 1}`);
      b.type = 'button';
      b.addEventListener('click', e => {
        e.stopPropagation();
        selectedCapIdx = idx;
        settings.subtitlesOn = true;
        settings.preferredSubLabel = cap.label || '';
        applyCaptions();
        onPersistSetting?.({ subtitlesOn: true, preferredSubLabel: cap.label || '' });
        renderCcMenu();
        closeAllMenus();
      });
      ccMenu.appendChild(b);
    });
    if (captions.length > 0) {
      ccMenu.appendChild(makeEl('div', 'vp-menu-sep'));
      ccMenu.appendChild(makeEl('div', 'vp-menu-label', 'Caption Size'));
      const sizeRow = makeEl('div', 'vp-size-row');
      [['sm', 'Small'], ['md', 'Medium'], ['lg', 'Large']].forEach(([val, lbl]) => {
        const curSize = settings.subtitleSize || 'md';
        const sb = makeEl('button', `vp-size-pill${curSize === val ? ' is-active' : ''}`, lbl);
        sb.type = 'button';
        sb.addEventListener('click', e => {
          e.stopPropagation();
          settings.subtitleSize = val;
          document.documentElement.setAttribute('data-sub-size', val);
          onPersistSetting?.({ subtitleSize: val });
          renderCcMenu();
        });
        sizeRow.appendChild(sb);
      });
      ccMenu.appendChild(sizeRow);
    }
    ccBtn.hidden = captions.length === 0;
  };

  const renderGearMenu = () => {
    gearMenu.innerHTML = '';
    renderMenuHeader(gearMenu, 'Player Settings');
    if (levels.length > 0) {
      gearMenu.appendChild(makeEl('div', 'vp-menu-label', 'Quality'));
      const curLvl = hls ? hls.currentLevel : -1;
      const autoBtn = makeEl('button', `vp-menu-item${settings.defaultQuality === 'auto' || curLvl === -1 ? ' is-active' : ''}`, 'Auto');
      autoBtn.type = 'button';
      autoBtn.addEventListener('click', e => {
        e.stopPropagation();
        if (hls) hls.currentLevel = -1;
        settings.defaultQuality = 'auto';
        onPersistSetting?.({ defaultQuality: 'auto' });
        renderGearMenu();
      });
      gearMenu.appendChild(autoBtn);

      [...levels]
        .map((l, idx) => ({ idx, h: l.height || 0 }))
        .sort((a, b) => b.h - a.h)
        .forEach(({ idx, h }) => {
          const b = makeEl('button', `vp-menu-item${curLvl === idx ? ' is-active' : ''}`, h ? `${h}p` : `L${idx}`);
          b.type = 'button';
          b.addEventListener('click', e => {
            e.stopPropagation();
            if (hls) hls.currentLevel = idx;
            if (h) {
              settings.defaultQuality = String(h);
              onPersistSetting?.({ defaultQuality: String(h) });
            }
            renderGearMenu();
          });
          gearMenu.appendChild(b);
        });
      gearMenu.appendChild(makeEl('div', 'vp-menu-sep'));
    }

    gearMenu.appendChild(makeEl('div', 'vp-menu-label', 'Speed'));
    [0.5, 0.75, 1, 1.25, 1.5, 2].forEach(rate => {
      const b = makeEl('button', `vp-menu-item${Math.abs(desiredSpeed - rate) < 0.01 ? ' is-active' : ''}`, `${rate}x`);
      b.type = 'button';
      b.addEventListener('click', e => {
        e.stopPropagation();
        desiredSpeed = rate;
        settings.defaultSpeed = rate;
        applyDesiredSpeed();
        onPersistSetting?.({ defaultSpeed: rate });
        renderGearMenu();
      });
      gearMenu.appendChild(b);
    });

    gearMenu.appendChild(makeEl('div', 'vp-menu-sep'));
    const skipToggle = makeEl('button', `vp-menu-item${settings.autoSkipIntro ? ' is-active' : ''}`, settings.autoSkipIntro ? 'Auto-skip intro: On' : 'Auto-skip intro: Off');
    skipToggle.type = 'button';
    skipToggle.addEventListener('click', e => {
      e.stopPropagation();
      settings.autoSkipIntro = !settings.autoSkipIntro;
      onPersistSetting?.({ autoSkipIntro: settings.autoSkipIntro });
      renderGearMenu();
    });
    const nextToggle = makeEl('button', `vp-menu-item${settings.autoPlayNext ? ' is-active' : ''}`, settings.autoPlayNext ? 'Auto-play next: On' : 'Auto-play next: Off');
    nextToggle.type = 'button';
    nextToggle.addEventListener('click', e => {
      e.stopPropagation();
      settings.autoPlayNext = !settings.autoPlayNext;
      onPersistSetting?.({ autoPlayNext: settings.autoPlayNext });
      renderGearMenu();
    });
    gearMenu.append(skipToggle, nextToggle);

    if (servers.length > 1) {
      gearMenu.appendChild(makeEl('div', 'vp-menu-sep'));
      gearMenu.appendChild(makeEl('div', 'vp-menu-label', 'Server'));
      servers.forEach((srv, idx) => {
        const b = makeEl('button', `vp-menu-item${srv === currentServer ? ' is-active' : ''}`, srv.serverName || `Server ${idx + 1}`);
        b.type = 'button';
        b.addEventListener('click', e => {
          e.stopPropagation();
          closeAllMenus();
          onSwitchServer?.(srv, video.currentTime || 0);
        });
        gearMenu.appendChild(b);
      });
    }
  };

  renderAudioMenu();
  renderCcMenu();
  renderGearMenu();

  /* ---------- Timeline & Progress UI ---------- */
  const syncTimeline = () => {
    const dur = Number(video.duration) || 0;
    const rawCur = Number(video.currentTime) || 0;
    const cur = pendingResume > 2 && rawCur < 1 ? pendingResume : rawCur;
    timeEl.textContent = `${fmt(cur)} / ${dur ? fmt(dur) : '--:--'}`;
    if (dur > 0) {
      const pct = Math.min(100, (cur / dur) * 100);
      tlPlayed.style.width = `${pct}%`;
      tlThumb.style.left = `${pct}%`;
      if (video.buffered.length > 0) {
        const end = video.buffered.end(video.buffered.length - 1);
        tlBuf.style.width = `${Math.min(100, (end / dur) * 100)}%`;
      }
      const intro = extracted.intro;
      if (intro && intro.end > intro.start) {
        tlIntro.hidden = false;
        tlIntro.style.left = `${(intro.start / dur) * 100}%`;
        tlIntro.style.width = `${Math.max(0.6, ((intro.end - intro.start) / dur) * 100)}%`;
      }
      const outro = extracted.outro;
      if (outro && outro.end > outro.start) {
        tlOutro.hidden = false;
        tlOutro.style.left = `${(outro.start / dur) * 100}%`;
        tlOutro.style.width = `${Math.max(0.6, ((outro.end - outro.start) / dur) * 100)}%`;
      }
    }
  };

  /* ---------- Live Timeline Scene Preview (lazy, lowest-bandwidth HLS + snapshot cache) ---------- */
  const previewCache = new Map();
  let previewHls = null;
  let previewReady = false;
  let previewSourceUrl = null;
  let previewSeekTimer = null;
  let previewTargetSec = 0;
  let previewActiveBucket = -1;
  let previewCanvas = null;
  let canvasTainted = false;
  let lastPreviewShownAt = 0;

  const previewBucketSize = dur => (dur > 3600 ? 10 : dur > 1200 ? 5 : 3);

  const destroyPreviewEngine = () => {
    clearTimeout(previewSeekTimer);
    previewSeekTimer = null;
    previewReady = false;
    previewSourceUrl = null;
    previewActiveBucket = -1;
    previewCache.clear();
    if (previewHls) {
      try {
        previewHls.stopLoad();
        previewHls.detachMedia();
        previewHls.destroy();
      } catch { /* ignore */ }
      previewHls = null;
    }
    try {
      tlPreviewVideo.pause();
      tlPreviewVideo.removeAttribute('src');
      tlPreviewVideo.load();
    } catch { /* ignore */ }
  };

  const ensurePreviewEngine = () => {
    if (destroyed || previewHls || !sourceChain[sourceIdx]) return;
    const srcUrl = sourceChain[sourceIdx];
    previewSourceUrl = srcUrl;
    if (window.Hls && window.Hls.isSupported()) {
      previewHls = new window.Hls({
        autoStartLoad: false,
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 6,
        maxMaxBufferLength: 10,
        backBufferLength: 4,
        maxBufferSize: 8 * 1000 * 1000,
        testBandwidth: false,
      });
      previewHls.loadSource(srcUrl);
      previewHls.attachMedia(tlPreviewVideo);
      previewHls.on(window.Hls.Events.MANIFEST_PARSED, (_, data) => {
        if (destroyed || !previewHls) return;
        const lvls = data.levels || [];
        if (lvls.length > 0) {
          let lowIdx = 0;
          let lowScore = Infinity;
          lvls.forEach((l, i) => {
            const sc = l.height || l.bitrate || Infinity;
            if (sc > 0 && sc < lowScore) {
              lowScore = sc;
              lowIdx = i;
            }
          });
          previewHls.currentLevel = lowIdx;
          previewHls.nextLevel = lowIdx;
          previewHls.loadLevel = lowIdx;
        }
        // Keep preview video audio-muted and lightweight
        if (previewHls.audioTracks?.length > 1) previewHls.audioTrack = -1;
        previewHls.startLoad(previewTargetSec);
      });
      previewHls.on(window.Hls.Events.ERROR, (_, data) => {
        if (!data?.fatal || destroyed) return;
        if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
          try { previewHls?.recoverMediaError(); } catch { /* ignore */ }
        }
      });
    } else if (tlPreviewVideo.canPlayType('application/vnd.apple.mpegurl')) {
      tlPreviewVideo.src = srcUrl;
    }
  };

  const capturePreviewFrame = () => {
    if (destroyed || tlPreviewVideo.videoWidth <= 0 || tlPreviewVideo.readyState < 2) return;
    tlPreviewWait.hidden = true;
    const dur = Number(video.duration) || Number(tlPreviewVideo.duration) || 0;
    const bSize = previewBucketSize(dur);
    const bucket = Math.floor(Math.max(0, tlPreviewVideo.currentTime || 0) / bSize);
    if (!canvasTainted) {
      try {
        if (!previewCanvas) {
          previewCanvas = document.createElement('canvas');
          previewCanvas.width = 176;
          previewCanvas.height = 99;
        }
        const ctx = previewCanvas.getContext('2d');
        ctx.drawImage(tlPreviewVideo, 0, 0, 176, 99);
        const dataUrl = previewCanvas.toDataURL('image/jpeg', 0.72);
        if (previewCache.size >= 90) {
          const oldest = previewCache.keys().next().value;
          if (oldest !== undefined) previewCache.delete(oldest);
        }
        previewCache.set(bucket, dataUrl);
        if (Math.abs(bucket - previewActiveBucket) <= 1) {
          tlPreviewImg.src = dataUrl;
          tlPreviewImg.hidden = false;
          tlPreviewVideo.hidden = true;
        }
        return;
      } catch {
        canvasTainted = true;
      }
    }
    tlPreviewImg.hidden = true;
    tlPreviewVideo.hidden = false;
  };

  tlPreviewVideo.addEventListener('loadedmetadata', () => {
    if (destroyed) return;
    previewReady = true;
    if (previewTargetSec > 0) {
      try { tlPreviewVideo.currentTime = previewTargetSec; } catch { /* ignore */ }
    }
  });
  tlPreviewVideo.addEventListener('seeked', capturePreviewFrame);
  tlPreviewVideo.addEventListener('loadeddata', capturePreviewFrame);

  const findNearestCachedPreview = bucket => {
    if (previewCache.has(bucket)) return previewCache.get(bucket);
    for (let d = 1; d <= 2; d++) {
      if (previewCache.has(bucket + d)) return previewCache.get(bucket + d);
      if (previewCache.has(bucket - d)) return previewCache.get(bucket - d);
    }
    return null;
  };

  const showTimelinePreview = (ratio, clientX) => {
    const dur = Number(video.duration) || 0;
    if (dur <= 0) return;
    const sec = Math.max(0, Math.min(dur - 0.1, ratio * dur));
    tlTip.hidden = false;
    tlTipTime.textContent = fmt(sec);

    // Clamp preview card inside player bounds so edges never clip
    const trackRect = tlTrack.getBoundingClientRect();
    const isNarrow = trackRect.width < 460;
    tlTip.classList.toggle('is-compact', isNarrow);
    const halfW = isNarrow ? 34 : 92;
    const rawPx = clientX - trackRect.left;
    const clampedPx = Math.max(halfW, Math.min(trackRect.width - halfW, rawPx));
    tlTip.style.left = `${clampedPx}px`;

    if (isNarrow && !dragging) return;
    if (isNarrow) return;

    // Re-sync preview source if main player switched fallback chain
    if (previewHls && previewSourceUrl !== sourceChain[sourceIdx]) {
      destroyPreviewEngine();
    }
    ensurePreviewEngine();

    const bSize = previewBucketSize(dur);
    const bucket = Math.floor(sec / bSize);
    previewActiveBucket = bucket;
    const cached = previewCache.get(bucket);
    if (cached) {
      tlPreviewImg.src = cached;
      tlPreviewImg.hidden = false;
      tlPreviewVideo.hidden = true;
      tlPreviewWait.hidden = true;
      return;
    }

    const nearest = findNearestCachedPreview(bucket);
    if (nearest) {
      tlPreviewImg.src = nearest;
      tlPreviewImg.hidden = false;
      tlPreviewVideo.hidden = true;
      tlPreviewWait.hidden = true;
    } else if (tlPreviewVideo.readyState >= 2 && tlPreviewVideo.videoWidth > 0) {
      tlPreviewImg.hidden = true;
      tlPreviewVideo.hidden = false;
      tlPreviewWait.hidden = true;
    } else {
      tlPreviewImg.hidden = true;
      tlPreviewVideo.hidden = true;
      tlPreviewWait.hidden = false;
    }

    previewTargetSec = sec;
    const now = performance.now();
    const delay = now - lastPreviewShownAt > 260 ? 55 : 130;
    clearTimeout(previewSeekTimer);
    previewSeekTimer = setTimeout(() => {
      if (destroyed) return;
      lastPreviewShownAt = performance.now();
      if (previewReady && previewHls) {
        try {
          previewHls.startLoad(previewTargetSec);
          tlPreviewVideo.currentTime = previewTargetSec;
        } catch { /* ignore */ }
      } else if (previewReady) {
        try { tlPreviewVideo.currentTime = previewTargetSec; } catch { /* ignore */ }
      }
    }, delay);
  };

  let dragging = false;
  const scrubAt = clientX => {
    const rect = tlTrack.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return ratio;
  };
  tlWrap.addEventListener('pointerdown', e => {
    dragging = true;
    tlWrap.setPointerCapture(e.pointerId);
    const ratio = scrubAt(e.clientX);
    if (video.duration > 0) video.currentTime = ratio * video.duration;
    showTimelinePreview(ratio, e.clientX);
    syncTimeline();
    evaluateSkip();
  });
  tlWrap.addEventListener('pointermove', e => {
    const ratio = scrubAt(e.clientX);
    if (video.duration > 0) {
      showTimelinePreview(ratio, e.clientX);
      if (dragging) {
        video.currentTime = ratio * video.duration;
        syncTimeline();
        evaluateSkip();
      }
    }
  });
  tlWrap.addEventListener('pointerup', () => { dragging = false; });
  tlWrap.addEventListener('pointerleave', () => {
    if (!dragging) {
      clearTimeout(previewSeekTimer);
      tlTip.hidden = true;
    }
  });

  /* ---------- Basic Button Wiring ---------- */
  const togglePlay = () => {
    if (destroyed) return;
    if (video.paused) {
      userPaused = false;
      video.play().catch(() => {});
    } else {
      userPaused = true;
      video.pause();
    }
  };
  playBtn.addEventListener('click', e => { e.stopPropagation(); togglePlay(); });
  video.addEventListener('click', () => {
    if (openMenuName) { closeAllMenus(); return; }
    togglePlay();
  });
  video.addEventListener('dblclick', () => fullBtn.click());

  backBtn.addEventListener('click', e => {
    e.stopPropagation();
    video.currentTime = Math.max(0, video.currentTime - 10);
    onShowHud?.('−10s');
    evaluateSkip();
  });
  fwdBtn.addEventListener('click', e => {
    e.stopPropagation();
    video.currentTime = Math.min(video.duration || Infinity, video.currentTime + 10);
    onShowHud?.('+10s');
    evaluateSkip();
  });

  muteBtn.addEventListener('click', e => {
    e.stopPropagation();
    video.muted = !video.muted;
    settings.playerMuted = video.muted;
    volSlider.value = String(video.muted ? 0 : video.volume);
    syncVolIcon();
    onPersistSetting?.({ playerMuted: video.muted });
  });
  volSlider.addEventListener('input', e => {
    e.stopPropagation();
    const v = Number(volSlider.value);
    video.volume = v;
    video.muted = v === 0;
    settings.playerVolume = v;
    settings.playerMuted = video.muted;
    syncVolIcon();
    onPersistSetting?.({ playerVolume: v, playerMuted: video.muted });
  });
  video.addEventListener('volumechange', () => {
    volSlider.value = String(video.muted ? 0 : video.volume);
    syncVolIcon();
  });

  pipBtn.addEventListener('click', e => {
    e.stopPropagation();
    if (document.pictureInPictureElement) document.exitPictureInPicture().catch(() => {});
    else video.requestPictureInPicture?.().catch(() => {});
  });
  fullBtn.addEventListener('click', e => {
    e.stopPropagation();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else container.requestFullscreen?.().catch(() => {});
  });

  video.addEventListener('play', () => {
    if (destroyed) return;
    playBtn.innerHTML = SVG_PAUSE;
    applyDesiredSpeed();
    onHideHud?.();
    wakeControls();
  });
  video.addEventListener('pause', () => {
    playBtn.innerHTML = SVG_PLAY;
    container.classList.remove('is-idle');
    onProgress?.(video, true);
  });
  video.addEventListener('seeked', () => {
    syncTimeline();
    evaluateSkip();
    onProgress?.(video, true);
  });
  video.addEventListener('timeupdate', () => {
    if (destroyed) return;
    syncTimeline();
    evaluateSkip();
    onProgress?.(video, false);
  });
  video.addEventListener('waiting', () => {
    if (!destroyed) onShowHud?.('Buffering…', true);
  });
  video.addEventListener('playing', () => {
    if (destroyed) return;
    applyDesiredSpeed();
    onHideHud?.();
  });
  video.addEventListener('canplay', () => {
    if (destroyed) return;
    onHideHud?.();
    applyDesiredSpeed();
    if (pendingResume > 2 && video.duration > pendingResume) {
      video.currentTime = pendingResume;
      pendingResume = 0;
    }
    syncTimeline();
    evaluateSkip();
    tryAutoPlay();
  });
  video.addEventListener('ended', () => {
    if (destroyed) return;
    setSkipVisible(false);
    onProgress?.(video, true);
    onEnded?.();
  });

  // High-frequency skip-intro evaluator (fixes lagging removal!)
  const skipPoll = setInterval(() => {
    if (!destroyed && !video.paused) evaluateSkip();
  }, 120);

  // Idle auto-hide
  let idleTimer = null;
  const wakeControls = () => {
    if (destroyed) return;
    container.classList.remove('is-idle');
    clearTimeout(idleTimer);
    if (!video.paused && !openMenuName) {
      idleTimer = setTimeout(() => {
        if (!destroyed) container.classList.add('is-idle');
      }, 2400);
    }
  };
  const onMouseLeave = () => {
    if (!destroyed && !video.paused && !openMenuName) container.classList.add('is-idle');
  };
  container.addEventListener('mousemove', wakeControls);
  container.addEventListener('mouseleave', onMouseLeave);

  const onVisibilityChange = () => {
    if (destroyed) return;
    if (document.visibilityState === 'hidden') {
      clearTimeout(previewSeekTimer);
      tlTip.hidden = true;
      return;
    }
    // Recover cleanly when switching back to this browser tab
    applyDesiredSpeed();
    applyCaptions();
    syncTimeline();
    evaluateSkip();
    if (video.readyState >= 3) onHideHud?.();
    else if (hls && !video.paused && !userPaused) {
      try { hls.startLoad(); } catch { /* ignore */ }
    }
  };
  document.addEventListener('visibilitychange', onVisibilityChange);

  const onDocClick = e => {
    if (!controls.contains(e.target) && !menuBackdrop.contains(e.target)) closeAllMenus();
  };
  document.addEventListener('click', onDocClick);

  container.innerHTML = '';
  container.append(video, captionsLayer, skipBtn, menuBackdrop, controls);

  /* ---------- Exact Resume & HLS Initialization ---------- */
  let pendingResume = resumeTime && resumeTime > 2 ? resumeTime : 0;
  if (pendingResume > 2) syncTimeline();
  const sourceChain = [extracted.fastHlsUrl, extracted.directHlsUrl, extracted.hlsUrl].filter(Boolean);
  let sourceIdx = 0;

  const startHls = sourceUrl => {
    if (hls) {
      try { hls.destroy(); } catch { /* ignore */ }
    }
    hls = new window.Hls({
      autoStartLoad: false,
      capLevelToPlayerSize: true,
      enableWorker: true,
      lowLatencyMode: false,
      startFragPrefetch: true,
      testBandwidth: false,
      abrEwmaDefaultEstimate: 5_000_000,
      maxBufferLength: 90,
      maxMaxBufferLength: 180,
      backBufferLength: 60,
      maxBufferSize: 120 * 1000 * 1000,
      maxFragLookUpTolerance: 0.2,
      fragLoadingMaxRetry: 4,
      fragLoadingRetryDelay: 350,
    });
    let introPrefetched = false;
    let nextPrefetched = false;
    hls.loadSource(sourceUrl);
    hls.attachMedia(video);

    hls.on(window.Hls.Events.MANIFEST_PARSED, (_, data) => {
      if (destroyed) return;
      levels = data.levels || [];
      const prefQ = settings.defaultQuality || '720';
      let initialIdx = -1;
      if (prefQ !== 'auto' && levels.length > 0) {
        const cap = Number(prefQ);
        let bestH = -1;
        levels.forEach((l, idx) => {
          const h = l.height || 0;
          if (h > 0 && h <= cap && h > bestH) {
            bestH = h;
            initialIdx = idx;
          }
        });
        if (initialIdx < 0) {
          let minH = Infinity;
          levels.forEach((l, idx) => {
            const h = l.height || 0;
            if (h > 0 && h < minH) {
              minH = h;
              initialIdx = idx;
            }
          });
        }
      }
      if (initialIdx >= 0 && levels.length > 1) {
        hls.currentLevel = initialIdx;
        hls.nextLevel = initialIdx;
        hls.loadLevel = initialIdx;
      }
      applyDesiredSpeed();
      syncCinemaDefaultAudio();
      renderGearMenu();
      renderAudioMenu();
      hls.startLoad(pendingResume > 0 ? pendingResume : 0);
      if (pendingResume > 0) onShowHud?.(`Resumed ${fmt(pendingResume)}`);
      tryAutoPlay();
    });

    hls.on(window.Hls.Events.AUDIO_TRACKS_UPDATED, () => {
      if (destroyed) return;
      syncCinemaDefaultAudio();
      renderAudioMenu();
    });
    hls.on(window.Hls.Events.FRAG_BUFFERED, (_, data) => {
      if (destroyed) return;
      if (!nextPrefetched) { nextPrefetched = true; onPrefetchNext?.(); }
      if (!introPrefetched && extracted.intro?.end > extracted.intro?.start && data?.frag?.sn === 0) {
        introPrefetched = true;
        const lvl = hls.levels?.[hls.currentLevel >= 0 ? hls.currentLevel : 0];
        const f = (lvl?.details?.fragments || []).find(x => x.start <= extracted.intro.end && x.start + x.duration > extracted.intro.end);
        if (f?.url) onPrefetchIntro?.(f.url);
      }
    });

    hls.on(window.Hls.Events.ERROR, (_, data) => {
      if (destroyed || !data.fatal) return;
      if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR && sourceIdx + 1 < sourceChain.length) {
        sourceIdx += 1;
        startHls(sourceChain[sourceIdx]);
        return;
      }
      if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) hls.startLoad();
      else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) hls.recoverMediaError();
    });
  };

  video.addEventListener('loadedmetadata', () => {
    if (destroyed) return;
    applyCaptions();
    applyDesiredSpeed();
    if (pendingResume > 2 && video.duration > pendingResume) {
      video.currentTime = pendingResume;
      pendingResume = 0;
    }
    syncTimeline();
    evaluateSkip();
    tryAutoPlay();
  });

  if (window.Hls && window.Hls.isSupported()) {
    startHls(sourceChain[0]);
  } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = sourceChain[0];
  }

  return {
    video,
    get hls() { return hls; },
    setQualityByValue(val) {
      if (destroyed || !hls) return;
      hls.currentLevel = Number(val);
      renderGearMenu();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      clearInterval(skipPoll);
      clearTimeout(idleTimer);
      clearTimeout(skipHideTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      document.removeEventListener('click', onDocClick);
      container.removeEventListener('mousemove', wakeControls);
      container.removeEventListener('mouseleave', onMouseLeave);
      container.classList.remove('is-idle', 'has-open-menu');
      destroyPreviewEngine();
      try {
        video.pause();
        video.autoplay = false;
        video.removeAttribute('src');
        while (video.firstChild) video.removeChild(video.firstChild);
        video.load();
      } catch { /* ignore */ }
      if (hls) {
        try {
          hls.stopLoad();
          hls.detachMedia();
          hls.destroy();
        } catch { /* ignore */ }
        hls = null;
      }
      container.innerHTML = '';
    },
  };
}
