(function () {
  'use strict';

  var CONTAINER_ID = 'claude-yt-transcript';
  var OUTPUT_ID = 'claude-yt-transcript-output';
  var META_ID = 'claude-yt-transcript-meta';
  var FILE_ID = 'claude-yt-transcript-file';
  var DETAILS_FILE_ID = 'claude-yt-details-file';
  var DB_NAME = 'claude-yt-transcript-db';
  var STORE_NAME = 'settings';
  var currentVideoId = null;
  var running = false;
  var autoTimer = null;
  var autoScheduledVideoId = null;

  var settings = {
    autoExport: false,
    showOverlay: true,
    overlaySize: 'medium',
    delayMin: 3,
    delayMax: 7,
    flashEnabled: true
  };

  var SIZE_PRESETS = {
    small:  { width: '300px', minHeight: '52px',  extractMinHeight: '100px', padding: '12px 16px', fontSize: '14px', extractFontSize: '16px', radius: '10px', iconSize: '14px', gap: '8px' },
    medium: { width: '420px', minHeight: '76px',  extractMinHeight: '168px', padding: '20px 24px', fontSize: '18px', extractFontSize: '20px', radius: '14px', iconSize: '18px', gap: '10px' },
    large:  { width: '500px', minHeight: '100px', extractMinHeight: '220px', padding: '28px 32px', fontSize: '22px', extractFontSize: '24px', radius: '18px', iconSize: '22px', gap: '12px' }
  };

  function getSize() {
    return SIZE_PRESETS[settings.overlaySize] || SIZE_PRESETS.medium;
  }

  function loadSettings() {
    return new Promise(function (resolve) {
      if (!window.chrome || !chrome.storage || !chrome.storage.sync) {
        resolve(settings);
        return;
      }
      chrome.storage.sync.get(settings, function (items) {
        if (chrome.runtime && chrome.runtime.lastError) {
          resolve(settings);
          return;
        }
        settings.autoExport = !!items.autoExport;
        settings.showOverlay = !!items.showOverlay;
        settings.overlaySize = items.overlaySize || 'medium';
        settings.delayMin = parseInt(items.delayMin, 10) || 3;
        settings.delayMax = parseInt(items.delayMax, 10) || 7;
        settings.flashEnabled = !!items.flashEnabled;
        resolve(settings);
      });
    });
  }

  function sendFlash() {
    if (!settings.flashEnabled) return;
    try {
      chrome.runtime.sendMessage({ type: 'TRANSCRIPT_READY' });
    } catch (e) {}
  }

  function clearFlash() {
    try {
      chrome.runtime.sendMessage({ type: 'TRANSCRIPT_CLEARED' });
    } catch (e) {}
  }

  // ─── File System Access API — save transcripts to disk ────────────

  function openDB() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () {
        req.result.createObjectStore(STORE_NAME);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function saveDirHandle(handle) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(handle, 'dirHandle');
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function getDirHandle() {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE_NAME, 'readonly');
        var req = tx.objectStore(STORE_NAME).get('dirHandle');
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { resolve(null); };
      });
    });
  }

  async function pickFolder() {
    var handle = await window.showDirectoryPicker({ mode: 'readwrite' });
    await saveDirHandle(handle);
    return handle;
  }

  async function writeTranscriptFile(videoId, text) {
    var handle = await getDirHandle();
    if (!handle) return null;

    var perm = await handle.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') return null;

    var filename = videoId + '.txt';
    var fileHandle = await handle.getFileHandle(filename, { create: true });
    var writable = await fileHandle.createWritable();
    await writable.write(text);
    await writable.close();
    return filename;
  }

  function getVideoId() {
    return new URL(window.location.href).searchParams.get('v');
  }

  function wait(ms) {
    return new Promise(function (r) { setTimeout(r, ms); });
  }

  function randomBetween(minMs, maxMs) {
    return minMs + Math.floor(Math.random() * (maxMs - minMs + 1));
  }

  function humanWait(baseMs, jitterMs) {
    var delay = baseMs + Math.floor(Math.random() * (jitterMs || baseMs * 0.5));
    return wait(delay);
  }

  function actionWait() {
    return humanWait(3000, 2000);
  }

  function autoStartDelay() {
    var minMs = settings.delayMin * 1000;
    var maxMs = settings.delayMax * 1000;
    return randomBetween(minMs, maxMs);
  }

  function formatDelay(ms) {
    return (ms / 1000).toFixed(1) + 's';
  }

  function clearAutoTimer() {
    if (autoTimer) {
      clearTimeout(autoTimer);
      autoTimer = null;
    }
  }

  function waitFor(selectorFn, timeoutMs) {
    var deadline = Date.now() + (timeoutMs || 10000);
    return new Promise(function (resolve, reject) {
      function check() {
        var el = selectorFn();
        if (el) return resolve(el);
        if (Date.now() > deadline) return reject(new Error('timeout'));
        setTimeout(check, 300);
      }
      check();
    });
  }

  // ─── video details export ─────────────────────────────────────────

  function cleanText(text) {
    return (text || '')
      .replace(/\r/g, '')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function textFromSelector(selector) {
    var el = document.querySelector(selector);
    return cleanText(el ? (el.innerText || el.textContent || '') : '');
  }

  function getVideoTitle() {
    var title =
      textFromSelector('ytd-watch-metadata h1 yt-formatted-string') ||
      textFromSelector('h1.ytd-watch-metadata') ||
      textFromSelector('h1') ||
      cleanText(document.title || '');

    return title.replace(/\s+-\s+YouTube\s*$/i, '').trim();
  }

  function getChannelName() {
    return textFromSelector('ytd-watch-metadata ytd-channel-name #text a') ||
      textFromSelector('#owner ytd-channel-name #text a') ||
      textFromSelector('ytd-video-owner-renderer ytd-channel-name a');
  }

  function getCanonicalWatchUrl(videoId) {
    if (!videoId) return window.location.href;
    return 'https://www.youtube.com/watch?v=' + encodeURIComponent(videoId);
  }

  function getDetailsFilename(videoId, title) {
    var slug = (title || 'youtube-video')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/['']/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 90)
      .replace(/-+$/g, '');

    if (!slug) slug = 'youtube-video';
    return 'yt-details__' + (videoId || 'unknown-video') + '__' + slug + '.md';
  }

  var PUBLISH_FETCH_TIMEOUT_MS = 6000;

  function extractDateField(html, field) {
    var re = new RegExp('"' + field + '"\\s*:\\s*"(\\d{4}-\\d{2}-\\d{2})');
    var match = re.exec(html);
    return match ? match[1] : '';
  }

  // Fallback only. The <meta> microdata can go stale across SPA navigations,
  // so it is used solely when the same-origin fetch fails.
  function getPublishDatesFromDom() {
    var meta = document.querySelector('meta[itemprop="datePublished"]') ||
      document.querySelector('meta[itemprop="uploadDate"]');
    var content = meta ? (meta.getAttribute('content') || '') : '';
    var match = /(\d{4}-\d{2}-\d{2})/.exec(content);
    if (!match) return null;
    return { publishDate: match[1], uploadDate: '', source: 'dom-microdata' };
  }

  // Refetch the canonical watch page (same origin, no extra permissions) and
  // read publishDate / uploadDate out of the embedded player JSON. Keyed to the
  // video ID explicitly, so auto-export after a client-side navigation cannot
  // pick up the previous video's date.
  async function fetchPublishDates(videoId) {
    if (!videoId || typeof fetch !== 'function') return null;

    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = controller
      ? setTimeout(function () { controller.abort(); }, PUBLISH_FETCH_TIMEOUT_MS)
      : null;

    try {
      var response = await fetch(getCanonicalWatchUrl(videoId), {
        signal: controller ? controller.signal : undefined
      });
      if (!response.ok) return null;

      var html = await response.text();
      if (html.indexOf(videoId) === -1) return null;

      var publishDate = extractDateField(html, 'publishDate');
      var uploadDate = extractDateField(html, 'uploadDate');
      if (!publishDate && !uploadDate) return null;

      return {
        publishDate: publishDate || uploadDate,
        uploadDate: uploadDate,
        source: 'watch-page-json'
      };
    } catch (err) {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function getPublishInfo(videoId) {
    var viaFetch = await fetchPublishDates(videoId);
    if (viaFetch) return viaFetch;

    var viaDom = getPublishDatesFromDom();
    if (viaDom) return viaDom;

    return { publishDate: '', uploadDate: '', source: '' };
  }

  function getDescriptionRoot() {
    return document.querySelector('ytd-watch-metadata #description-inline-expander') ||
      document.querySelector('ytd-watch-metadata ytd-text-inline-expander') ||
      document.querySelector('ytd-expander#description') ||
      document.querySelector('#description');
  }

  async function getVideoDescription() {
    var root = getDescriptionRoot();
    if (!root) return '';

    var clone = root.cloneNode(true);
    var removeSelectors = [
      'script',
      'style',
      'button',
      'tp-yt-paper-button',
      'yt-button-shape',
      'ytd-button-renderer',
      'ytd-video-description-transcript-section-renderer'
    ];

    removeSelectors.forEach(function (selector) {
      var nodes = clone.querySelectorAll(selector);
      for (var i = 0; i < nodes.length; i++) nodes[i].remove();
    });

    return cleanText(clone.innerText || clone.textContent || '');
  }

  function getTranscriptText(fallbackText) {
    var out = document.getElementById(OUTPUT_ID);
    if (out && cleanText(out.textContent)) return cleanText(out.textContent);
    if (cleanText(fallbackText)) return cleanText(fallbackText);

    var segments = scrapeSegments();
    if (segments.length === 0) return '';
    return segments
      .map(function (s) { return '[' + s.ts + '] ' + s.text; })
      .join('\n');
  }

  async function collectVideoDetails(transcriptText) {
    var videoId = getVideoId();
    var title = getVideoTitle();

    // Run in parallel — the date fetch overlaps the description work and so
    // adds no wall-clock time to the export.
    var gathered = await Promise.all([
      getVideoDescription(),
      getPublishInfo(videoId)
    ]);
    var description = gathered[0];
    var publishInfo = gathered[1];

    return {
      videoId: videoId,
      title: title,
      channel: getChannelName(),
      url: window.location.href,
      canonicalUrl: getCanonicalWatchUrl(videoId),
      publishDate: publishInfo.publishDate,
      uploadDate: publishInfo.uploadDate,
      dateSource: publishInfo.source,
      capturedAt: new Date().toISOString(),
      description: description,
      transcript: getTranscriptText(transcriptText)
    };
  }

  function buildDetailsMarkdown(details) {
    var lines = [
      '# ' + (details.title || 'YouTube Video'),
      '',
      'URL: ' + details.url,
      'Canonical URL: ' + details.canonicalUrl,
      'Video ID: ' + (details.videoId || ''),
      'Channel: ' + (details.channel || ''),
      'Published: ' + (details.publishDate || 'unknown')
    ];

    // Premieres and livestreams can be uploaded well before they go public.
    if (details.uploadDate && details.uploadDate !== details.publishDate) {
      lines.push('Upload Date: ' + details.uploadDate);
    }

    lines.push('Captured: ' + details.capturedAt);

    lines = lines.concat([
      '',
      '## Description',
      '',
      details.description || '_No description captured._',
      '',
      '## Transcript',
      '',
      details.transcript || '_No transcript captured._',
      ''
    ]);

    return lines.join('\n');
  }

  function downloadTextFile(filename, text) {
    var blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
      a.remove();
    }, 1000);
  }

  function setButtonLabel(btn, labelText) {
    var spans = btn.querySelectorAll('span');
    if (spans.length > 1) spans[1].textContent = labelText;
    else btn.textContent = labelText;
  }

  function updateDetailsFileStatus(filename) {
    var el = document.getElementById(DETAILS_FILE_ID);
    if (!el) return;
    el.textContent = JSON.stringify({ videoId: getVideoId(), filename: filename, saved: true });
  }

  function makeDetailsFileElement() {
    var detailsEl = document.createElement('div');
    detailsEl.id = DETAILS_FILE_ID;
    detailsEl.style.display = 'none';
    return detailsEl;
  }

  function makeExtractButton() {
    var s = getSize();
    var extractBtn = makeButton('linear-gradient(135deg,#dc2626,#b91c1c)', '📄', 'Click Here For Full Details + Transcript');
    extractBtn.style.cursor = 'pointer';
    extractBtn.style.minHeight = s.extractMinHeight;
    extractBtn.style.fontSize = s.extractFontSize;
    extractBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      run(false);
    });
    return extractBtn;
  }

  // ─── UI ────────────────────────────────────────────────────────────

  function removeUI() {
    var el = document.getElementById(CONTAINER_ID);
    if (el) el.remove();
  }

  function makeContainer() {
    var s = getSize();
    var c = document.createElement('div');
    c.id = CONTAINER_ID;
    c.style.cssText =
      'position:fixed; right:24px; top:80px; z-index:99999;' +
      'font-family:Roboto,Arial,sans-serif; width:' + s.width + ';';
    return c;
  }

  function makeButton(bg, iconText, labelText) {
    var s = getSize();
    var btn = document.createElement('div');
    btn.style.cssText =
      'background:' + bg + ';' +
      'color:#fff; min-height:' + s.minHeight + '; padding:' + s.padding + '; border-radius:' + s.radius + ';' +
      'font-size:' + s.fontSize + '; line-height:1.2; font-weight:800;' +
      'box-shadow:0 4px 20px rgba(0,0,0,.25);' +
      'display:flex; align-items:center; gap:' + s.gap + ';' +
      'user-select:none;';
    var icon = document.createElement('span');
    icon.style.fontSize = s.iconSize;
    icon.textContent = iconText;
    var label = document.createElement('span');
    label.textContent = labelText;
    btn.appendChild(icon);
    btn.appendChild(label);
    return btn;
  }

  function showStatus(bg, iconText, labelText, showExtract) {
    removeUI();
    var c = makeContainer();
    c.appendChild(makeButton(bg, iconText, labelText));
    if (window.location.pathname === '/watch' && getVideoId()) {
      if (showExtract && settings.showOverlay) {
        var retryBtn = makeExtractButton();
        retryBtn.style.marginTop = '8px';
        c.appendChild(retryBtn);
      }
      c.appendChild(makeDetailsFileElement());
    }
    document.body.appendChild(c);
  }

  function scheduleAutoExport(videoId) {
    if (running || autoScheduledVideoId === videoId) return;

    clearAutoTimer();
    autoScheduledVideoId = videoId;

    var delay = autoStartDelay();
    showStatus(
      'linear-gradient(135deg,#9f1239,#881337)',
      '⏱',
      'Auto Export Enabled — starting in ' + formatDelay(delay)
    );

    autoTimer = setTimeout(function () {
      autoTimer = null;
      if (getVideoId() !== videoId || window.location.pathname !== '/watch') return;
      run(true);
    }, delay);
  }

  async function showActionPanel() {
    if (window.location.pathname !== '/watch' || !getVideoId()) {
      clearAutoTimer();
      autoScheduledVideoId = null;
      removeUI();
      return;
    }

    if (!document.body) {
      setTimeout(showActionPanel, 300);
      return;
    }

    if (running) return;

    await loadSettings();
    if (window.location.pathname !== '/watch' || !getVideoId()) return;

    if (settings.autoExport) {
      scheduleAutoExport(getVideoId());
      return;
    }

    clearAutoTimer();
    autoScheduledVideoId = null;

    if (!settings.showOverlay) {
      removeUI();
      return;
    }

    removeUI();
    var c = makeContainer();
    c.appendChild(makeExtractButton());
    c.appendChild(makeDetailsFileElement());
    document.body.appendChild(c);
  }

  function showReady(segments) {
    removeUI();
    var c = makeContainer();
    var n = segments.length;
    var transcriptText = segments
      .map(function (s) { return '[' + s.ts + '] ' + s.text; })
      .join('\n');

    var btn = makeButton('linear-gradient(135deg,#dc2626,#b91c1c)', '📄', 'Transcript Ready — ' + n + ' segments');
    btn.style.cursor = 'pointer';
    btn.style.transition = 'transform .15s';
    btn.onmouseenter = function () { btn.style.transform = 'scale(1.03)'; };
    btn.onmouseleave = function () { btn.style.transform = 'scale(1)'; };

    var panel = document.createElement('div');
    panel.style.cssText =
      'display:none; margin-top:6px; border-radius:12px;' +
      'background:#fff; box-shadow:0 4px 20px rgba(0,0,0,.18);' +
      'overflow:hidden;';

    var hdr = document.createElement('div');
    hdr.style.cssText =
      'padding:10px 14px; border-bottom:1px solid #e5e7eb;' +
      'display:flex; justify-content:space-between; align-items:center;' +
      'font-size:12px; color:#6b7280;';
    var info = document.createElement('span');
    info.textContent = n + ' segments';
    hdr.appendChild(info);

    var copyBtn = document.createElement('button');
    copyBtn.textContent = 'Copy';
    copyBtn.style.cssText =
      'background:#dc2626; color:#fff; border:none;' +
      'padding:5px 14px; border-radius:6px; font-size:12px;' +
      'cursor:pointer; font-weight:500;';
    copyBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      navigator.clipboard.writeText(transcriptText);
      copyBtn.textContent = 'Copied';
      setTimeout(function () { copyBtn.textContent = 'Copy'; }, 1500);
    });
    hdr.appendChild(copyBtn);

    var saveBtn = document.createElement('button');
    saveBtn.textContent = 'Save';
    saveBtn.style.cssText =
      'background:#059669; color:#fff; border:none;' +
      'padding:5px 14px; border-radius:6px; font-size:12px;' +
      'cursor:pointer; font-weight:500; margin-left:6px;';
    saveBtn.addEventListener('click', async function (e) {
      e.stopPropagation();
      try {
        var handle = await getDirHandle();
        if (!handle) handle = await pickFolder();
        var perm = await handle.requestPermission({ mode: 'readwrite' });
        if (perm !== 'granted') { saveBtn.textContent = 'Denied'; return; }
        var vid = getVideoId();
        var filename = vid + '.txt';
        var fh = await handle.getFileHandle(filename, { create: true });
        var wr = await fh.createWritable();
        await wr.write(transcriptText);
        await wr.close();
        saveBtn.textContent = 'Saved';
        updateFileStatus(filename);
        setTimeout(function () { saveBtn.textContent = 'Save'; }, 2000);
      } catch (err) {
        saveBtn.textContent = 'Error';
        setTimeout(function () { saveBtn.textContent = 'Save'; }, 2000);
      }
    });
    hdr.appendChild(saveBtn);

    var body = document.createElement('div');
    body.style.cssText =
      'max-height:480px; overflow-y:auto; padding:12px 14px;' +
      'font-size:12px; line-height:1.8; white-space:pre-wrap;' +
      'color:#374151; font-family:"SF Mono",Menlo,Consolas,monospace;';
    body.textContent = transcriptText;

    panel.appendChild(hdr);
    panel.appendChild(body);

    var open = false;
    btn.addEventListener('click', function () {
      open = !open;
      panel.style.display = open ? 'block' : 'none';
    });

    var out = document.createElement('div');
    out.id = OUTPUT_ID;
    out.style.display = 'none';
    out.textContent = transcriptText;

    var meta = document.createElement('div');
    meta.id = META_ID;
    meta.style.display = 'none';
    meta.textContent = JSON.stringify({ videoId: getVideoId(), segments: n });

    var fileEl = document.createElement('div');
    fileEl.id = FILE_ID;
    fileEl.style.display = 'none';

    function updateFileStatus(filename) {
      fileEl.textContent = JSON.stringify({ videoId: getVideoId(), filename: filename, saved: true });
    }

    c.appendChild(btn);
    c.appendChild(panel);
    c.appendChild(out);
    c.appendChild(meta);
    c.appendChild(fileEl);
    c.appendChild(makeDetailsFileElement());
    document.body.appendChild(c);

    (async function () {
      try {
        var vid = getVideoId();
        var saved = await writeTranscriptFile(vid, transcriptText);
        if (saved) updateFileStatus(saved);
      } catch (e) {}
    })();
  }

  // ─── transcript extraction via UI automation ──────────────────────

  function scrapeSegments() {
    var segments = [];

    // Old DOM: ytd-transcript-segment-renderer
    var oldNodes = document.querySelectorAll('ytd-transcript-segment-renderer');
    for (var i = 0; i < oldNodes.length; i++) {
      var node = oldNodes[i];
      var tsEl = node.querySelector('.segment-timestamp');
      var txtEl = node.querySelector('.segment-text');
      if (!tsEl || !txtEl) continue;
      var ts = (tsEl.textContent || '').trim();
      var text = (txtEl.textContent || '').replace(/\n/g, ' ').trim();
      if (text) segments.push({ ts: ts, text: text });
    }
    if (segments.length > 0) return segments;

    // New DOM: transcript-segment-view-model
    var newNodes = document.querySelectorAll('transcript-segment-view-model');
    for (var j = 0; j < newNodes.length; j++) {
      var seg = newNodes[j];
      var tsEl2 = seg.querySelector('.ytwTranscriptSegmentViewModelTimestamp');
      var txtEl2 = seg.querySelector('.ytAttributedStringHost');
      if (!tsEl2 || !txtEl2) continue;
      var ts2 = (tsEl2.textContent || '').trim();
      var text2 = (txtEl2.textContent || '').replace(/\n/g, ' ').trim();
      if (text2) segments.push({ ts: ts2, text: text2 });
    }
    return segments;
  }

  function isTranscriptPanelOpen() {
    // Old DOM
    var panel = document.querySelector('ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]');
    if (panel && panel.getAttribute('visibility') === 'ENGAGEMENT_PANEL_VISIBILITY_EXPANDED') return true;
    // New DOM
    var modern = document.querySelector('[data-target-id="PAmodern_transcript_view"]');
    if (modern) return true;
    return false;
  }

  function findDescriptionTranscriptButton() {
    var btn = document.querySelector('ytd-video-description-transcript-section-renderer button[aria-label="Show transcript"]');
    if (btn) return btn;
    var renderer = document.querySelector('ytd-video-description-transcript-section-renderer');
    if (renderer) {
      var b = renderer.querySelector('yt-button-shape button, ytd-button-renderer button');
      if (b) return b;
    }
    return null;
  }

  function findDescriptionExpandButton() {
    var btn = document.querySelector('ytd-text-inline-expander tp-yt-paper-button#expand:not([hidden])');
    if (btn) return btn;
    var alt = document.querySelector('ytd-text-inline-expander #expand:not([hidden])');
    return alt || null;
  }

  function isDescriptionExpanded() {
    var expander = document.querySelector('ytd-text-inline-expander');
    if (!expander) return false;
    return expander.hasAttribute('is-expanded') ||
           expander.getAttribute('should-use-number-of-lines') === '';
  }

  function findMoreActionsButton() {
    var btns = document.querySelectorAll('ytd-watch-metadata ytd-menu-renderer yt-button-shape button, #actions ytd-menu-renderer yt-button-shape button');
    for (var i = 0; i < btns.length; i++) {
      var label = (btns[i].getAttribute('aria-label') || '').toLowerCase();
      if (label.includes('more actions') || label.includes('more')) {
        return btns[i];
      }
    }
    var allBtns = document.querySelectorAll('#actions ytd-menu-renderer button, ytd-watch-metadata ytd-menu-renderer button');
    if (allBtns.length > 0) return allBtns[allBtns.length - 1];
    return null;
  }

  function findShowTranscriptItem() {
    var items = document.querySelectorAll('tp-yt-paper-listbox ytd-menu-service-item-renderer, ytd-menu-popup-renderer ytd-menu-service-item-renderer');
    for (var i = 0; i < items.length; i++) {
      var text = (items[i].textContent || '').toLowerCase();
      if (text.includes('transcript')) return items[i];
    }
    return null;
  }

  function findTranscriptChip() {
    var chips = document.querySelectorAll('chip-shape button, chip-view-model button');
    for (var i = 0; i < chips.length; i++) {
      var label = (chips[i].getAttribute('aria-label') || chips[i].textContent || '').toLowerCase().trim();
      if (label === 'transcript') return chips[i];
    }
    return null;
  }

  async function openTranscriptPanel() {
    if (isTranscriptPanelOpen()) return true;

    var descBtn = findDescriptionTranscriptButton();
    if (!descBtn) {
      var expandBtn = findDescriptionExpandButton();
      if (expandBtn) {
        expandBtn.click();
        await humanWait(1200, 1500);
        descBtn = findDescriptionTranscriptButton();
      }
    }
    if (descBtn) {
      await humanWait(600, 800);
      descBtn.click();
      for (var i = 0; i < 20; i++) {
        await humanWait(400, 400);
        if (isTranscriptPanelOpen()) return true;
      }
    }

    var moreBtn = findMoreActionsButton();
    if (moreBtn) {
      await humanWait(800, 1200);
      moreBtn.click();
      await humanWait(700, 800);
      var transcriptItem = await waitFor(findShowTranscriptItem, 5000)
        .catch(function () { return null; });
      if (transcriptItem) {
        await humanWait(400, 600);
        transcriptItem.click();
        await humanWait(300, 500);
        document.body.click();
        for (var j = 0; j < 20; j++) {
          await humanWait(400, 400);
          if (isTranscriptPanelOpen()) return true;
        }
      } else {
        document.body.click();
        await humanWait(300, 400);
      }
    }

    var chip = findTranscriptChip();
    if (chip) {
      await humanWait(500, 700);
      chip.click();
      for (var k = 0; k < 20; k++) {
        await humanWait(400, 400);
        if (isTranscriptPanelOpen()) return true;
      }
    }

    return false;
  }

  async function openTranscriptFromExpandedDescription() {
    showStatus('linear-gradient(135deg,#f59e0b,#d97706)', '⏳', 'Waiting before expanding description…');
    await actionWait();

    showStatus('linear-gradient(135deg,#f59e0b,#d97706)', '⏳', 'Expanding description…');
    var expandBtn = findDescriptionExpandButton();
    if (expandBtn) {
      expandBtn.click();
    }

    showStatus('linear-gradient(135deg,#f59e0b,#d97706)', '⏳', 'Waiting before opening transcript…');
    await actionWait();

    if (isTranscriptPanelOpen()) return true;

    showStatus('linear-gradient(135deg,#f59e0b,#d97706)', '⏳', 'Opening transcript from description…');
    var descBtn = findDescriptionTranscriptButton();
    if (!descBtn) {
      throw new Error('Show transcript button not found in expanded description');
    }

    descBtn.click();
    showStatus('linear-gradient(135deg,#f59e0b,#d97706)', '⏳', 'Waiting for transcript panel…');
    for (var i = 0; i < 25; i++) {
      await humanWait(500, 500);
      if (isTranscriptPanelOpen()) return true;
    }

    return false;
  }

  async function run(isAuto) {
    var vid = getVideoId();
    if (!vid || running) return;
    running = true;
    currentVideoId = vid;

    showStatus(
      'linear-gradient(135deg,#f59e0b,#d97706)',
      '⏳',
      isAuto ? 'Auto export running…' : 'Preparing full export…'
    );

    try {
      var opened = await openTranscriptFromExpandedDescription();
      if (!opened) throw new Error('Could not open transcript panel');

      showStatus('linear-gradient(135deg,#f59e0b,#d97706)', '⏳', 'Reading transcript rows…');
      var segments = [];
      for (var attempt = 0; attempt < 20; attempt++) {
        await humanWait(500, 400);
        segments = scrapeSegments();
        if (segments.length > 0) break;
      }

      if (segments.length === 0) throw new Error('Transcript panel empty');

      sendFlash();

      var transcriptText = segments
        .map(function (s) { return '[' + s.ts + '] ' + s.text; })
        .join('\n');
      showStatus('linear-gradient(135deg,#f59e0b,#d97706)', '⏳', 'Downloading Markdown export…');
      var details = await collectVideoDetails(transcriptText);
      var filename = getDetailsFilename(details.videoId, details.title);
      downloadTextFile(filename, buildDetailsMarkdown(details));

      showStatus('linear-gradient(135deg,#16a34a,#15803d)', '✓', 'Downloaded Full Details + Transcript');
      updateDetailsFileStatus(filename);

    } catch (e) {
      showStatus('linear-gradient(135deg,#ef4444,#dc2626)', '⚠', e.message, true);
    }

    running = false;
  }

  // ─── navigation hooks ─────────────────────────────────────────────

  window.addEventListener('yt-navigate-finish', function () {
    clearAutoTimer();
    clearFlash();
    if (window.location.pathname === '/watch') {
      currentVideoId = null;
      autoScheduledVideoId = null;
      running = false;
      setTimeout(showActionPanel, 500);
    } else {
      removeUI();
      currentVideoId = null;
      autoScheduledVideoId = null;
      running = false;
    }
  });

  if (window.chrome && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener(function (changes, areaName) {
      if (areaName !== 'sync') return;
      var dominated = ['autoExport', 'showOverlay', 'overlaySize', 'delayMin', 'delayMax', 'flashEnabled'];
      var dominated_changed = dominated.some(function (k) { return !!changes[k]; });
      if (!dominated_changed) return;
      clearAutoTimer();
      autoScheduledVideoId = null;
      setTimeout(showActionPanel, 100);
    });
  }

  if (window.chrome && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener(function (msg, sender, sendResponse) {
      if (msg.type === 'GET_VIDEO_INFO') {
        sendResponse({
          title: getVideoTitle(),
          channel: getChannelName(),
          videoId: getVideoId()
        });
        return false;
      }
      if (msg.type === 'RUN_EXPORT') {
        sendResponse({ ok: true });
        run(false);
        return false;
      }
    });
  }

  if (window.location.pathname === '/watch') {
    if (document.readyState === 'complete') {
      setTimeout(showActionPanel, 500);
    } else {
      window.addEventListener('load', function () { setTimeout(showActionPanel, 500); });
    }
  }
})();
