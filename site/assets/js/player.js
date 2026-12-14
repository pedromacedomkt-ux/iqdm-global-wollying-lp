/* Player da gravação do 1º Fórum Internacional do Wollying.
 * A origem do vídeo e do download vem de um arquivo de configuração lido em tempo de execução:
 *   1) /media/config.json  (volume persistente do servidor: troca sem rebuild)
 *   2) /config.json        (padrão embutido na imagem: "em breve")
 * Nenhum vídeo é carregado até a pessoa clicar em reproduzir (preload="none").
 */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var player = $("player"), video = $("video");
  if (!player || !video) return;

  var els = {
    bigplay: $("bigplay"), notice: $("notice"), noticeText: $("notice-text"),
    resume: $("resume"), resumeTime: $("resume-time"), resumeYes: $("resume-yes"), resumeNo: $("resume-no"),
    error: $("error"), errorText: $("error-text"), retry: $("retry"),
    play: $("btn-play"), back: $("btn-back"), fwd: $("btn-fwd"), mute: $("btn-mute"), vol: $("vol"),
    fs: $("btn-fs"), speed: $("speed"), seek: $("seek"), fill: $("fill"), buffer: $("buffer"),
    tip: $("tip"), progress: $("progress-wrap"), cur: $("t-cur"), dur: $("t-dur"), live: $("live"),
    download: $("download"), downloadMeta: $("download-meta")
  };

  var SKIP = 10;              // segundos por toque em avançar/voltar
  var BIG_SKIP = 300;         // PageUp/PageDown: 5 minutos
  var cfg = null, sourceKey = "", started = false, duration = 0, seeking = false, idleTimer = 0, saveTimer = 0, hls = null;

  /* ---------- utilidades ---------- */
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function fmt(s) {
    if (!isFinite(s) || s < 0) s = 0;
    s = Math.floor(s);
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return h + ":" + pad(m) + ":" + pad(sec);
  }
  function spoken(s) {
    s = Math.floor(s || 0);
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60, out = [];
    if (h) out.push(h + (h === 1 ? " hora" : " horas"));
    if (m) out.push(m + (m === 1 ? " minuto" : " minutos"));
    if (sec || !out.length) out.push(sec + (sec === 1 ? " segundo" : " segundos"));
    return out.join(" e ");
  }
  function humanDuration(s) {
    s = Math.round(s);
    var h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
    if (m === 60) { h++; m = 0; }
    return h ? h + " h " + pad(m) + " min" : m + " min";
  }
  function humanSize(b) {
    var u = ["bytes", "KB", "MB", "GB", "TB"], i = 0;
    while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; }
    return b.toLocaleString("pt-BR", { maximumFractionDigits: i >= 3 ? 1 : 0 }) + " " + u[i];
  }
  function announce(msg) { els.live.textContent = ""; setTimeout(function () { els.live.textContent = msg; }, 30); }
  function setState(s) { player.setAttribute("data-state", s); }
  function store(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function read(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

  /* ---------- configuração ---------- */
  function getJSON(url) {
    return fetch(url, { cache: "no-store", credentials: "same-origin" }).then(function (r) {
      if (!r.ok) throw new Error(r.status);
      return r.json();
    });
  }
  function loadConfig() {
    return getJSON("/media/config.json").catch(function () { return getJSON("/config.json"); })
      .catch(function () { return { status: "em_breve" }; });
  }

  function applyConfig(c) {
    cfg = c || {};
    var v = cfg.video || {}, d = cfg.download || {};
    var available = cfg.status === "disponivel" && (v.mp4 || v.hls);

    if (!available) {
      setState("em-breve");
      els.noticeText.textContent = cfg.aviso || "A gravação completa do Fórum estará disponível em breve.";
      els.notice.hidden = false;
      setDownload(null);
      return;
    }

    els.notice.hidden = true;
    sourceKey = "iqdm-forum:posicao:" + (v.mp4 || v.hls);
    if (v.duracaoSegundos) setDuration(+v.duracaoSegundos);
    if (v.duracaoSegundos) $("bigplay-label").textContent = "Assistir à gravação · " + humanDuration(+v.duracaoSegundos);
    setState("pronto");
    setDownload(d.url ? d : null, v.duracaoSegundos);
    offerResume();
  }

  function setDownload(d, dur) {
    var a = els.download;
    if (!d) {
      a.removeAttribute("href"); a.removeAttribute("download");
      a.classList.add("is-disabled");
      a.setAttribute("aria-disabled", "true"); a.setAttribute("role", "link"); a.setAttribute("tabindex", "0");
      els.downloadMeta.textContent = "Disponível quando a gravação for publicada.";
      return;
    }
    a.href = d.url;
    if (d.nomeArquivo) a.setAttribute("download", d.nomeArquivo);
    a.classList.remove("is-disabled");
    a.removeAttribute("aria-disabled"); a.removeAttribute("role"); a.removeAttribute("tabindex");
    var parts = [d.formato || "MP4"];
    if (dur) parts.push(humanDuration(dur));
    if (d.tamanhoBytes) parts.push(humanSize(+d.tamanhoBytes));
    els.downloadMeta.textContent = parts.join(" · ");
  }
  els.download.addEventListener("click", function (e) {
    if (els.download.getAttribute("aria-disabled") === "true") { e.preventDefault(); announce("O download estará disponível quando a gravação for publicada."); }
  });
  els.download.addEventListener("keydown", function (e) {
    if ((e.key === "Enter" || e.key === " ") && els.download.getAttribute("aria-disabled") === "true") { e.preventDefault(); announce("O download estará disponível quando a gravação for publicada."); }
  });

  /* ---------- retomar de onde parou ---------- */
  function savedPosition() { var t = parseFloat(read(sourceKey)); return isFinite(t) ? t : 0; }
  function offerResume() {
    var t = savedPosition();
    var total = duration || Infinity;
    if (t > 30 && t < total - 30) {
      els.resumeTime.textContent = fmt(t);
      els.resume.hidden = false;
      player.classList.add("has-resume");
    }
  }
  function savePosition() {
    if (!sourceKey || !started) return;
    var t = video.currentTime;
    if (duration && t > duration - 20) store(sourceKey, null);
    else if (t > 5) store(sourceKey, String(Math.floor(t)));
  }
  els.resumeYes.addEventListener("click", function () { els.resume.hidden = true; start(savedPosition()); });
  els.resumeNo.addEventListener("click", function () { els.resume.hidden = true; store(sourceKey, null); start(0); });

  /* ---------- carregar a fonte só ao reproduzir ---------- */
  function attachSource() {
    var v = cfg.video || {};
    var nativeHls = video.canPlayType("application/vnd.apple.mpegurl");
    if (v.hls && (nativeHls || !v.mp4)) {
      if (nativeHls) { video.src = v.hls; return Promise.resolve(); }
      return loadScript("https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js").then(function () {
        if (!window.Hls || !window.Hls.isSupported()) throw new Error("hls");
        hls = new window.Hls({ maxBufferLength: 30, maxMaxBufferLength: 120 });
        hls.loadSource(v.hls); hls.attachMedia(video);
        hls.on(window.Hls.Events.ERROR, function (_, data) { if (data && data.fatal) showError(); });
      });
    }
    video.src = v.mp4;
    return Promise.resolve();
  }
  function loadScript(src) {
    return new Promise(function (ok, fail) {
      var s = document.createElement("script"); s.src = src; s.async = true; s.onload = ok; s.onerror = fail;
      document.head.appendChild(s);
    });
  }

  function start(at) {
    if (!cfg || player.getAttribute("data-state") === "em-breve") return;
    els.resume.hidden = true;
    player.classList.remove("has-resume");
    if (started) { play(); return; }
    started = true;
    player.classList.add("has-started", "is-waiting");
    setState("carregando");
    attachSource().then(function () {
      if (at > 0) {
        var jump = function () { video.removeEventListener("loadedmetadata", jump); try { video.currentTime = at; } catch (e) {} };
        if (video.readyState >= 1) jump(); else video.addEventListener("loadedmetadata", jump);
      }
      play();
    }).catch(showError);
  }

  function play() {
    var p = video.play();
    if (p && p.catch) p.catch(function (err) {
      if (err && err.name === "NotAllowedError") { player.classList.add("is-paused"); player.classList.remove("is-waiting"); }
    });
  }
  function toggle() {
    if (!started) { var t = savedPosition(); start(els.resume.hidden ? 0 : t); return; }
    if (video.paused || video.ended) play(); else video.pause();
  }
  function skip(delta) {
    if (!started) return;
    var t = Math.max(0, Math.min((duration || video.duration || 0) - 0.5, video.currentTime + delta));
    video.currentTime = t;
    announce((delta < 0 ? "Voltou para " : "Avançou para ") + spoken(t));
  }

  /* ---------- tempo, progresso e buffer ---------- */
  function setDuration(d) {
    if (!isFinite(d) || d <= 0) return;
    duration = d;
    els.seek.max = Math.floor(d);
    els.dur.textContent = fmt(d);
  }
  function renderTime() {
    var t = video.currentTime || 0;
    if (!seeking) {
      els.seek.value = Math.floor(t);
      els.fill.style.width = duration ? (t / duration * 100) + "%" : "0";
    }
    els.cur.textContent = fmt(seeking ? +els.seek.value : t);
    els.seek.setAttribute("aria-valuetext", spoken(seeking ? +els.seek.value : t) + " de " + spoken(duration));
  }
  function renderBuffer() {
    var b = video.buffered, t = video.currentTime, end = 0;
    for (var i = 0; i < b.length; i++) { if (b.start(i) <= t + 1 && b.end(i) >= t) { end = b.end(i); break; } }
    els.buffer.style.width = duration ? (end / duration * 100) + "%" : "0";
  }

  els.seek.addEventListener("input", function () {
    seeking = true;
    var t = +els.seek.value;
    els.fill.style.width = duration ? (t / duration * 100) + "%" : "0";
    els.cur.textContent = fmt(t);
  });
  els.seek.addEventListener("change", function () {
    var t = +els.seek.value;
    seeking = false;
    if (!started) { start(t); return; }
    video.currentTime = t;
  });
  els.seek.addEventListener("keydown", function (e) {
    var map = { ArrowLeft: -SKIP, ArrowDown: -SKIP, ArrowRight: SKIP, ArrowUp: SKIP, PageDown: -BIG_SKIP, PageUp: BIG_SKIP };
    if (e.key in map) { e.preventDefault(); e.stopPropagation(); skip(map[e.key]); }
    else if (e.key === "Home") { e.preventDefault(); if (started) video.currentTime = 0; }
    else if (e.key === "End") { e.preventDefault(); if (started) video.currentTime = Math.max(0, duration - 1); }
  });

  // pré-visualização do tempo ao passar o mouse na barra
  els.progress.addEventListener("pointermove", function (e) {
    if (!duration) return;
    var r = els.progress.getBoundingClientRect();
    var x = Math.max(0, Math.min(r.width, e.clientX - r.left));
    els.tip.textContent = fmt(x / r.width * duration);
    var half = els.tip.offsetWidth / 2;
    els.tip.style.left = Math.max(half, Math.min(r.width - half, x)) + "px";
    els.progress.classList.add("is-hover");
  });
  els.progress.addEventListener("pointerleave", function () { els.progress.classList.remove("is-hover"); });

  /* ---------- volume e velocidade ---------- */
  function renderVolume() {
    var muted = video.muted || video.volume === 0;
    player.classList.toggle("is-muted", muted);
    els.mute.setAttribute("aria-label", muted ? "Ativar áudio" : "Desativar áudio");
    els.vol.value = video.muted ? 0 : video.volume;
    els.vol.style.setProperty("--v", (els.vol.value * 100) + "%");
  }
  els.mute.addEventListener("click", function () {
    if (video.muted || video.volume === 0) { video.muted = false; if (video.volume === 0) video.volume = 0.6; }
    else video.muted = true;
  });
  els.vol.addEventListener("input", function () {
    video.volume = +els.vol.value; video.muted = +els.vol.value === 0;
    store("iqdm-forum:volume", els.vol.value);
  });
  els.speed.addEventListener("change", function () {
    video.playbackRate = +els.speed.value;
    store("iqdm-forum:velocidade", els.speed.value);
    announce("Velocidade " + els.speed.options[els.speed.selectedIndex].text);
  });
  (function restorePrefs() {
    var v = parseFloat(read("iqdm-forum:volume")); if (isFinite(v)) video.volume = v;
    var s = read("iqdm-forum:velocidade");
    if (s && els.speed.querySelector('option[value="' + s + '"]')) { els.speed.value = s; }
  })();

  /* ---------- tela cheia ---------- */
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement; }
  function toggleFullscreen() {
    if (fsElement()) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
    var req = player.requestFullscreen || player.webkitRequestFullscreen;
    if (req) {
      var p = req.call(player);
      if (p && p.then && screen.orientation && screen.orientation.lock) {
        p.then(function () { screen.orientation.lock("landscape").catch(function () {}); }).catch(function () {});
      }
    } else if (video.webkitEnterFullscreen) {
      video.webkitEnterFullscreen(); // iPhone
    }
  }
  function onFsChange() {
    var on = !!fsElement();
    player.classList.toggle("is-fullscreen", on);
    els.fs.setAttribute("aria-label", on ? "Sair da tela cheia" : "Tela cheia");
  }
  document.addEventListener("fullscreenchange", onFsChange);
  document.addEventListener("webkitfullscreenchange", onFsChange);

  /* ---------- erro ---------- */
  function showError() {
    player.classList.remove("is-waiting");
    setState("erro");
    var code = video.error && video.error.code;
    els.errorText.textContent = code === 4
      ? "Este navegador não conseguiu abrir o arquivo de vídeo. Tente outro navegador ou use o botão de download abaixo."
      : "Verifique sua conexão com a internet e tente novamente.";
    els.error.hidden = false;
    els.retry.focus({ preventScroll: true });
  }
  els.retry.addEventListener("click", function () {
    var t = video.currentTime || savedPosition();
    els.error.hidden = true;
    if (hls) { hls.destroy(); hls = null; }
    video.removeAttribute("src"); video.load();
    started = false;
    player.classList.remove("has-started");
    start(t);
  });

  /* ---------- eventos do vídeo ---------- */
  video.addEventListener("loadedmetadata", function () { if (isFinite(video.duration)) setDuration(video.duration); renderTime(); });
  video.addEventListener("durationchange", function () { if (isFinite(video.duration)) setDuration(video.duration); });
  video.addEventListener("timeupdate", function () {
    renderTime();
    if (!saveTimer) saveTimer = setTimeout(function () { saveTimer = 0; savePosition(); }, 5000);
  });
  video.addEventListener("progress", renderBuffer);
  video.addEventListener("seeked", renderBuffer);
  video.addEventListener("play", function () { player.classList.remove("is-paused"); els.play.setAttribute("aria-label", "Pausar"); setState("tocando"); bumpIdle(); });
  video.addEventListener("pause", function () { player.classList.add("is-paused"); els.play.setAttribute("aria-label", "Reproduzir"); if (started) setState("pausado"); savePosition(); });
  video.addEventListener("waiting", function () { player.classList.add("is-waiting"); });
  video.addEventListener("seeking", function () { player.classList.add("is-waiting"); });
  ["playing", "canplay", "seeked"].forEach(function (ev) {
    video.addEventListener(ev, function () { if (!video.seeking) player.classList.remove("is-waiting"); });
  });
  video.addEventListener("ended", function () { store(sourceKey, null); player.classList.add("is-paused"); });
  video.addEventListener("volumechange", renderVolume);
  video.addEventListener("ratechange", function () { els.speed.value = String(video.playbackRate); });
  video.addEventListener("error", function () { if (started && !hls) showError(); });
  window.addEventListener("pagehide", savePosition);
  document.addEventListener("visibilitychange", function () { if (document.hidden) savePosition(); });

  /* ---------- controles ---------- */
  els.bigplay.addEventListener("click", function () { toggle(); });
  els.play.addEventListener("click", toggle);
  els.back.addEventListener("click", function () { skip(-SKIP); });
  els.fwd.addEventListener("click", function () { skip(SKIP); });
  els.fs.addEventListener("click", toggleFullscreen);
  video.addEventListener("click", function () { if (started) toggle(); });
  video.addEventListener("dblclick", toggleFullscreen);

  // os controles somem durante a reprodução e voltam com qualquer movimento ou toque
  function bumpIdle() {
    player.classList.remove("is-idle");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(function () {
      var focusInControls = document.activeElement && els.progress.parentNode.contains(document.activeElement);
      if (!video.paused && !focusInControls) player.classList.add("is-idle");
    }, 2800);
  }
  ["pointermove", "pointerdown", "keydown", "focusin"].forEach(function (ev) { player.addEventListener(ev, bumpIdle); });

  // atalhos de teclado quando o foco está no player
  player.addEventListener("keydown", function (e) {
    if (e.target.tagName === "SELECT" || (e.target.tagName === "INPUT" && e.target !== els.vol) || e.altKey || e.ctrlKey || e.metaKey) return;
    var k = e.key.toLowerCase();
    if (e.target.tagName === "BUTTON" && (k === " " || k === "enter")) return;
    if (k === " " || k === "k") { e.preventDefault(); toggle(); }
    else if (k === "j" || k === "arrowleft") { e.preventDefault(); skip(-SKIP); }
    else if (k === "l" || k === "arrowright") { e.preventDefault(); skip(SKIP); }
    else if (k === "m") { e.preventDefault(); els.mute.click(); }
    else if (k === "f") { e.preventDefault(); toggleFullscreen(); }
  });

  /* ---------- Media Session (controles da tela de bloqueio) ---------- */
  if ("mediaSession" in navigator && window.MediaMetadata) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: "1º Fórum Internacional pelo Reconhecimento e Conscientização do Wollying",
      artist: "Instituto Quais de Mim Você Procura",
      album: "IQDM Global Wollying",
      artwork: [{ src: "/assets/img/icon-512.png", sizes: "512x512", type: "image/png" }]
    });
    try {
      navigator.mediaSession.setActionHandler("seekbackward", function () { skip(-SKIP); });
      navigator.mediaSession.setActionHandler("seekforward", function () { skip(SKIP); });
    } catch (e) {}
  }

  renderVolume();
  loadConfig().then(applyConfig);
})();
