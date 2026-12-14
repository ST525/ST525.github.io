// Compositing page: one video holds every pass of a shot as tiles. Curtain
// lines across the picture choose which pass shows on either side of them,
// so the passes stay frame-locked while the shot plays.
export function initCompBreakdown() {
  const shots = document.querySelectorAll('[data-comp-breakdown]');
  if (!shots.length) return;
  shots.forEach(setup);
  document.querySelectorAll('[data-comp-stage]').forEach(setupSwitcher);

  // Keys work from anywhere on the page (so they work on arrival, before
  // anything has been clicked) instead of scrolling it: space plays/pauses
  // the shot on show, left/right step it a frame, up/down pick the shot.
  document.addEventListener('keydown', function (e) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target;
    if (t && t.closest('input, select, textarea, [contenteditable]')) return;
    const shot = Array.from(shots).find(function (el) { return !el.hidden && el.compToggle; });
    if (!shot) return;
    const stage = shot.closest('[data-comp-stage]');
    if (e.key === ' ') {
      if (t && t.closest('button, a')) return;
      shot.compToggle();
    } else if (e.key === 'ArrowLeft' && !e.shiftKey) shot.compStep(-1);
    else if (e.key === 'ArrowRight' && !e.shiftKey) shot.compStep(1);
    else if (e.key === 'ArrowUp' && stage && stage.compSelect) stage.compSelect(-1);
    else if (e.key === 'ArrowDown' && stage && stage.compSelect) stage.compSelect(1);
    else return;
    e.preventDefault();
  });
}

// Side list: show one shot (player + info) at a time.
function setupSwitcher(stage) {
  const shots = Array.from(stage.querySelectorAll('[data-comp-breakdown]'));
  const items = Array.from(stage.querySelectorAll('[data-comp-select]'));
  if (shots.length < 2) return;
  let current = Math.max(0, shots.findIndex(function (s) { return !s.hidden; }));
  function select(k, byPointer) {
    current = k;
    shots.forEach(function (shot, i) {
      const on = i === k;
      shot.hidden = !on;
      shot.classList.toggle('is-active', on);
      const info = document.getElementById(shot.dataset.compInfo || '');
      if (info) { info.hidden = !on; info.classList.toggle('is-active', on); }
    });
    // Side list and the gallery grid both carry a button per shot.
    items.forEach(function (item) {
      const on = Number(item.dataset.compSelect) === k;
      item.classList.toggle('is-active', on);
      item.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    // The newly shown shot had no size while hidden: redo its ruler and tags.
    window.dispatchEvent(new Event('resize'));
    // Hand focus to the shown shot so space and the arrow keys drive it.
    const screen = shots[k] && shots[k].querySelector('.comp-screen');
    if (screen) {
      screen.classList.toggle('is-pointer', !!byPointer);
      screen.focus({ preventScroll: true });
    }
    const listItem = stage.querySelector('[data-comp-list] [data-comp-select="' + k + '"]');
    if (listItem) listItem.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });

    // Picked from the gallery below (or the list under the player on narrow
    // screens): bring the whole player back into view. Last, so this window
    // scroll is not cancelled by the list item's own scrollIntoView.
    const theatre = stage.querySelector('.comp-theatre') || shots[k];
    const r = theatre.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) theatre.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }
  stage.compSelect = function (delta) {
    select(Math.min(shots.length - 1, Math.max(0, current + delta)), false);
  };
  items.forEach(function (item) {
    item.addEventListener('click', function (e) { select(Number(item.dataset.compSelect) || 0, e.detail > 0); });
  });

  // Down arrow under the list: scroll on by a page; gone once the end shows.
  const list = stage.querySelector('[data-comp-list]');
  const more = stage.querySelector('[data-comp-more]');
  if (list && more) {
    function updateMore() {
      more.hidden = list.scrollTop + list.clientHeight >= list.scrollHeight - 2;
    }
    more.addEventListener('click', function () {
      list.scrollBy({ top: list.clientHeight * 0.8, behavior: 'smooth' });
    });
    list.addEventListener('scroll', updateMore);
    window.addEventListener('resize', updateMore);
    updateMore();
  }
}

function setup(root) {
  const video = root.querySelector('.comp-source');
  const canvas = root.querySelector('.comp-canvas');
  const ctx = canvas && canvas.getContext('2d');
  if (!video || !ctx) return;

  const screen = root.querySelector('.comp-screen');
  const player = root.querySelector('[data-comp-player]') || screen;
  const frame = root.querySelector('[data-comp-frame]');
  const cols = Number(root.dataset.cols) || 1;
  const rows = Number(root.dataset.rows) || 1;
  const lines = Array.from(root.querySelectorAll('[data-comp-line]'));
  const count = lines.length + 1;
  const firstTag = root.querySelector('[data-comp-tag-first]');
  // The pass buttons live in the shot's info block below the theatre.
  const info = document.getElementById(root.dataset.compInfo || '') || root;
  const passes = Array.from(info.querySelectorAll('[data-comp-pass]'));
  const spreadBtn = info.querySelector('[data-comp-spread]');
  const playBtn = root.querySelector('[data-comp-play]');
  const fps = Number(root.dataset.fps) || 24;
  const scrub = root.querySelector('[data-comp-scrub]');
  const timeEl = root.querySelector('[data-comp-time]');
  const stepBtns = Array.from(root.querySelectorAll('[data-comp-step]'));
  const ruler = root.querySelector('[data-comp-ruler]');

  // pos[i] is where line i sits (0..1); pass i shows left of it, pass i+1 right.
  const pos = lines.map(function (_, i) { return (i + 1) / count; });
  let tileW = 0;
  let tileH = 0;
  let raf = 0;
  let scrubbing = false;
  // The clip is silent and the page is about the breakdown itself, so it
  // plays even when the system asks for reduced motion.
  let userPaused = false;
  let inView = true;

  function tile(i) {
    return { x: (i % cols) * tileW, y: Math.floor(i / cols) * tileH };
  }

  function edges(k) {
    return [k === 0 ? 0 : pos[k - 1], k === count - 1 ? 1 : pos[k]];
  }

  function draw() {
    raf = 0;
    if (video.readyState < 2) return;
    if (!tileW) {
      tileW = video.videoWidth / cols;
      tileH = video.videoHeight / rows;
      canvas.width = tileW;
      canvas.height = tileH;
    }
    const w = canvas.width;
    const h = canvas.height;
    let left = 0;
    for (let k = 0; k < count; k++) {
      const right = k < lines.length ? Math.max(left, pos[k]) : 1;
      const x0 = Math.round(left * w);
      const x1 = Math.round(right * w);
      if (x1 > x0) {
        const t = tile(k);
        ctx.drawImage(video, t.x + (x0 / w) * tileW, t.y, ((x1 - x0) / w) * tileW, tileH, x0, 0, x1 - x0, h);
      }
      left = right;
    }
  }

  function requestDraw() {
    if (!raf) raf = requestAnimationFrame(draw);
  }

  function tick() {
    draw();
    syncTime();
    if (!video.paused && !video.ended) raf = requestAnimationFrame(tick);
  }

  function fmt(s) {
    s = Math.max(0, Math.round(s || 0));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  function frames() {
    return Math.max(1, Math.round((video.duration || 0) * fps));
  }

  function syncTime() {
    if (!video.duration) return;
    if (scrub && !scrubbing) scrub.value = String(frameAt(video.currentTime));
    if (timeEl) timeEl.textContent = fmt(video.currentTime) + ' / ' + fmt(video.duration);
  }

  // Tick ruler under the picture: a tick per frame, taller every second.
  function drawRuler() {
    if (!ruler || !video.duration) return;
    const w = ruler.clientWidth;
    const h = ruler.clientHeight;
    if (!w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    ruler.width = Math.round(w * dpr);
    ruler.height = Math.round(h * dpr);
    const g = ruler.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const n = frames();
    // The range thumb's centre travels from half its width to width minus half,
    // so the ticks must sit on the same span for clicks to land on frames.
    const pad = (parseFloat(getComputedStyle(ruler.parentElement).getPropertyValue('--comp-thumb')) || 10) / 2;
    const span = w - pad * 2;
    const minor = n / span > 0.5 ? Math.ceil(n / span * 2) : 1;
    g.fillStyle = getComputedStyle(ruler).color;
    for (let f = 0; f < n; f += minor) {
      const x = Math.round(pad + (f / (n - 1 || 1)) * span);
      const major = f % fps === 0;
      g.fillRect(x, major ? 2 : h - 8, 1, major ? h - 2 : 6);
    }
  }

  // Until the video plays, preload="metadata" alone gives drawImage()
  // nothing: seeking in place makes the browser decode a frame.
  function ensureFrame() {
    if (video.readyState >= 2 || video.seeking) return;
    if (video.readyState >= 1) video.currentTime = video.currentTime;
    else video.addEventListener('loadedmetadata', ensureFrame, { once: true });
  }

  // A pass's tag only shows when its band is wide enough to hold it.
  function fitsTag(tag, k) {
    const e = edges(k);
    const px = canvas.getBoundingClientRect().width || 0;
    return (e[1] - e[0]) * px >= (tag ? tag.offsetWidth : 0) + 24;
  }

  function layout() {
    lines.forEach(function (line, i) {
      line.style.left = (pos[i] * 100).toFixed(3) + '%';
      line.setAttribute('aria-valuenow', String(Math.round(pos[i] * 100)));
      line.classList.toggle('is-narrow', !fitsTag(line.firstElementChild, i + 1));
    });
    if (firstTag) firstTag.classList.toggle('is-narrow', !fitsTag(firstTag, 0));
    passes.forEach(function (btn, k) {
      const e = edges(k);
      btn.classList.toggle('is-visible', e[1] - e[0] > 0.002);
    });
    requestDraw();
  }

  // Moving one line pushes the others ahead of it, like rings on a curtain rail.
  function setLine(i, v) {
    v = Math.min(1, Math.max(0, v));
    pos[i] = v;
    for (let j = 0; j < i; j++) if (pos[j] > v) pos[j] = v;
    for (let j = i + 1; j < pos.length; j++) if (pos[j] < v) pos[j] = v;
    layout();
  }

  function solo(k) {
    pos.forEach(function (_, j) { pos[j] = j < k ? 0 : 1; });
    layout();
  }

  function spread() {
    pos.forEach(function (_, j) { pos[j] = (j + 1) / count; });
    layout();
  }

  function setPlaying(on) {
    root.classList.toggle('is-playing', on);
    if (playBtn) playBtn.setAttribute('aria-label', on ? 'Pause' : 'Play');
  }

  // A browser set to block autoplay rejects play() until the visitor does
  // something on the page. The retry waits for the release of the first
  // click, key or tap (the moment the browser counts as activation) and
  // runs after the page's own handlers, so a Space press or a click on the
  // shot toggles play just once; it only starts a shot that is on screen.
  let resumeArmed = false;
  function armResume() {
    if (resumeArmed) return;
    resumeArmed = true;
    const events = ['pointerup', 'keyup', 'touchend'];
    function resume() {
      events.forEach(function (name) { window.removeEventListener(name, resume); });
      resumeArmed = false;
      if (!userPaused && inView && video.paused) play();
    }
    events.forEach(function (name) { window.addEventListener(name, resume, { passive: true }); });
  }

  function play() {
    const p = video.play();
    if (p && p.catch) p.catch(function () { setPlaying(false); armResume(); });
  }

  function togglePlay() {
    if (video.paused) { userPaused = false; play(); } else { userPaused = true; video.pause(); }
  }
  root.compToggle = togglePlay;
  root.compStep = function (dir) { stepFrame(dir); };

  video.addEventListener('loadeddata', function () { requestDraw(); syncTime(); drawRuler(); });
  // Ticks take the theme's text colour: redraw when the theme flips.
  new MutationObserver(drawRuler).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  function onMeta() {
    if (scrub) scrub.max = String(frames() - 1);
    drawRuler();
    ensureFrame();
  }
  // Metadata may already be in by the time this module runs.
  if (video.readyState >= 1) onMeta();
  else video.addEventListener('loadedmetadata', onMeta);
  window.addEventListener('resize', function () { drawRuler(); layout(); });
  video.addEventListener('seeked', function () { requestDraw(); syncTime(); });
  video.addEventListener('play', function () {
    setPlaying(true);
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(tick);
  });
  video.addEventListener('pause', function () { setPlaying(false); syncTime(); });
  video.addEventListener('ended', function () { setPlaying(false); });

  if (playBtn) playBtn.addEventListener('click', togglePlay);

  if (scrub) {
    scrub.addEventListener('pointerdown', function () { scrubbing = true; });
    scrub.addEventListener('input', function () {
      if (video.duration) seekFrame(Number(scrub.value));
      if (timeEl) timeEl.textContent = fmt(video.currentTime) + ' / ' + fmt(video.duration);
    });
    scrub.addEventListener('change', function () { scrubbing = false; });
    scrub.addEventListener('pointerup', function () { scrubbing = false; });
  }

  passes.forEach(function (btn, k) {
    btn.addEventListener('click', function () { solo(k); });
  });
  if (spreadBtn) spreadBtn.addEventListener('click', spread);

  stepBtns.forEach(function (btn) {
    btn.addEventListener('click', function () { stepFrame(Number(btn.dataset.compStep) || 1); });
  });

  // Keyboard, anywhere on the player: left/right step one frame (pausing),
  // space or k plays and pauses. A focused line nudges with up/down (or
  // shift+left/right) and jumps to an edge with Home/End.
  // Seeks land on the middle of a frame, so a browser rounding currentTime a
  // little either way still reads back as the same frame.
  function frameAt(t) {
    return Math.min(frames() - 1, Math.max(0, Math.floor(t * fps + 1e-3)));
  }
  function seekFrame(f) {
    video.currentTime = (Math.min(frames() - 1, Math.max(0, f)) + 0.5) / fps;
  }
  function stepFrame(dir) {
    userPaused = true;
    video.pause();
    const f = frameAt(video.currentTime);
    const n = Math.min(frames() - 1, Math.max(0, f + dir));
    if (n !== f) seekFrame(n);
  }
  lines.forEach(function (line, i) {
    line.addEventListener('keydown', function (e) {
      const left = e.shiftKey && e.key === 'ArrowLeft';
      const right = e.shiftKey && e.key === 'ArrowRight';
      if (left) setLine(i, pos[i] - 0.02);
      else if (right) setLine(i, pos[i] + 0.02);
      else if (e.key === 'Home') setLine(i, 0);
      else if (e.key === 'End') setLine(i, 1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    });
  });
  player.addEventListener('keydown', function (e) {
    if (e.key === 'Tab') screen.classList.remove('is-pointer');
    const tag = e.target && e.target.tagName;
    if (tag === 'BUTTON' || tag === 'INPUT') return;
    if (e.key === ' ' || e.key === 'k') togglePlay();
    else if (e.key === 'ArrowLeft' && !e.shiftKey) stepFrame(-1);
    else if (e.key === 'ArrowRight' && !e.shiftKey) stepFrame(1);
    else return;
    e.preventDefault();
  });

  // Pointer: a still click or tap on the picture plays and pauses; moving
  // grabs the nearest line and drags it. Where several lines sit on the same
  // spot, the drag direction decides which one comes away: pulling left takes
  // the lowest (releasing the next pass), pulling right the highest.
  let drag = null;
  function fracFromEvent(e) {
    const r = canvas.getBoundingClientRect();
    return (e.clientX - r.left) / r.width;
  }
  function nearest(x) {
    let best = 0;
    pos.forEach(function (p, i) { if (Math.abs(p - x) < Math.abs(pos[best] - x) - 1e-6) best = i; });
    const tied = [];
    pos.forEach(function (p, i) { if (Math.abs(p - pos[best]) < 1e-6) tied.push(i); });
    return tied;
  }
  function grab(i) {
    drag.index = i;
    lines[i].classList.add('is-grab');
    if (lines[i].focus) lines[i].focus({ preventScroll: true });
  }
  screen.addEventListener('pointerdown', function (e) {
    if (e.button !== 0 || e.target.closest('.comp-bar')) return;
    const tied = nearest(fracFromEvent(e));
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId, index: -1, tied: tied, moved: false };
    screen.setPointerCapture(e.pointerId);
    // preventDefault() below stops the click focusing anything; focus the
    // line under the pointer, or the screen, so the keys work straight away.
    screen.classList.add('is-pointer');
    (e.target.closest('[data-comp-line]') || screen).focus({ preventScroll: true });
    e.preventDefault();
  });
  screen.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x;
    if (Math.abs(dx) > 3) drag.moved = true;
    if (!pos.length) return;
    if (drag.index < 0) {
      if (Math.abs(dx) < 3) return;
      grab(dx < 0 ? Math.min.apply(null, drag.tied) : Math.max.apply(null, drag.tied));
      drag.moved = true;
    }
    setLine(drag.index, fracFromEvent(e));
  });
  function pointerEnd(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.index >= 0) lines[drag.index].classList.remove('is-grab');
    if (!drag.moved && e.type === 'pointerup') togglePlay();
    drag = null;
  }
  screen.addEventListener('pointerup', pointerEnd);
  screen.addEventListener('pointercancel', pointerEnd);

  // Play while on screen, pause when scrolled away.
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        inView = entry.isIntersecting && entry.intersectionRatio >= 0.2;
        if (inView) {
          if (!userPaused && video.paused) play();
        } else if (!video.paused) {
          video.pause();
        }
      });
    }, { threshold: [0, 0.2] });
    io.observe(screen);
  } else if (!userPaused) {
    play();
  }

  layout();
  setPlaying(false);
}
