// Browser experiment. Classify frames by energy, then apply the desktop
// turn policy (200 ms pre-roll and a configurable trailing pause).
function analyse(audio) {
  const pcm = audio.getChannelData(0),
    hop = audio.sampleRate / 100;
  const levels = [];
  let peak = 0;
  for (let start = 0; start < pcm.length; start += hop) {
    let energy = 0;
    const end = Math.min(pcm.length, Math.floor(start + hop));
    for (let i = Math.floor(start); i < end; i++) energy += pcm[i] * pcm[i];
    const value = Math.sqrt(energy / (end - Math.floor(start)));
    peak = Math.max(value, peak);
    levels.push(value);
  }
  const gate = Math.max(0.003, peak * 0.036);
  const active = levels.flatMap((x, i) => (x >= gate ? [i] : []));
  return { levels, peak, active };
}
function detect(active, delay, duration) {
  if (!active.length) return null;
  let gap = 0,
    stop = null;
  for (let i = 1; i < active.length; i++) {
    const pause = (active[i] - active[i - 1] - 1) * 10;
    gap = Math.max(pause, gap);
    if (stop === null && pause >= delay)
      stop = ((active[i - 1] + 1) * 10 + delay) / 1000;
  }
  return {
    start: Math.max(0, (active[0] - 20) / 100),
    cut: stop !== null,
    end: stop ?? Math.min(duration, (active.at(-1) + 1) / 100 + delay / 1000),
    safe: Math.floor(gap / 50) * 50 + 50,
  };
}

function initLab() {
  const get = (id) => document.getElementById(id);
  const canvas = get("wave"),
    slider = get("delay"),
    part = get("part"),
    full = get("full"),
    adapt = get("adapt");
  let ctx,
    clip,
    data,
    turn,
    source,
    frame,
    token = 0;
  const context = () => (ctx ??= new AudioContext());
  function paint() {
    if (!data || !canvas.clientWidth) return;
    const width = canvas.clientWidth,
      height = canvas.clientHeight,
      dpr = Math.min(3, devicePixelRatio);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    const c = canvas.getContext("2d");
    c.scale(dpr, dpr);
    const start = (turn?.start * width) / clip.duration,
      end = (turn?.end * width) / clip.duration;
    if (turn) {
      c.fillStyle = "#b79afe10";
      c.fillRect(start, 0, end - start, height);
    }
    const count = Math.floor(width / 3);
    for (let i = 0; i < count; i++) {
      const x = i * 3;
      const level = Math.max(
        0,
        ...data.levels.slice(
          Math.floor((i * data.levels.length) / count),
          Math.ceil(((i + 1) * data.levels.length) / count),
        ),
      );
      const h = Math.max(
        2,
        Math.sqrt(level / (data.peak || 1)) * (height - 12),
      );
      c.fillStyle = x >= start && x <= end ? "#be9fff" : "#636269";
      c.fillRect(x, (height - h) / 2, 1.7, h);
    }
    if (turn) {
      c.fillStyle = "#fff";
      c.fillRect(end - 1, 0, 1, height);
    }
  }
  function stop() {
    if (source) {
      source.onended = null;
      source.stop();
      source.disconnect();
      source = null;
    }
    cancelAnimationFrame(frame);
    get("cursor").hidden = true;
    part.textContent = "▶ First turn";
    full.textContent = "▶ Full clip";
  }
  function refresh() {
    stop();
    const delay = +slider.value;
    get("delay-value").textContent = delay + " ms";
    turn = detect(data.active, delay, clip.duration);
    part.disabled = !turn;
    get("result").textContent = !turn
      ? "No sound detected"
      : turn.cut
        ? "Cut at " + turn.end.toFixed(2) + " s"
        : "Full turn captured";
    get("hint").textContent = !turn
      ? "Try a louder clip."
      : turn.cut
        ? "The speaker pauses, then continues. Increase the wait to keep more of the recording."
        : "The detector keeps all audible phrases together. A longer wait also delays the reply.";
    adapt.hidden = !turn;
    adapt.disabled = false;
    if (turn) {
      adapt.dataset.ms = turn.cut ? Math.min(1200, turn.safe) : 100;
      adapt.textContent = turn.cut
        ? (turn.safe > 1200 ? "Try the maximum wait" : "Keep the whole turn") +
          " →"
        : "Try a short wait →";
      adapt.hidden = Number(adapt.dataset.ms) === delay;
    }
    paint();
  }
  async function load(file) {
    const request = ++token;
    stop();
    const notice = get("notice");
    notice.textContent = "Decoding audio locally…";
    try {
      if (file && file.size > 12 * 1024 * 1024) throw Error();
      const bytes = file
        ? await file.arrayBuffer()
        : await (await fetch("sample.wav")).arrayBuffer();
      const audio = await context().decodeAudioData(bytes);
      if (request !== token) return;
      if (audio.duration > 60) throw Error();
      clip = audio;
      data = analyse(audio);
      get("clip").textContent = file?.name || "Sample call";
      get("duration").textContent = clip.duration.toFixed(2) + " s";
      get("restore").hidden = !file;
      full.disabled = slider.disabled = false;
      slider.value = "400";
      refresh();
      notice.textContent =
        "Local playback · 10 ms energy detector · First channel · Up to 60 s / 12 MB";
    } catch {
      if (request !== token) return;
      if (!clip) get("result").textContent = "Audio unavailable";
      notice.textContent =
        "Could not open this audio. Try a WAV file under 60 seconds and 12 MB.";
      get("restore").hidden = false;
    }
  }
  function play(button) {
    const same = source?.button === button;
    stop();
    if (same) return;
    window.speechSynthesis?.cancel();
    const from = button === part ? turn.start : 0,
      to = button === part ? turn.end : clip.duration;
    const node = context().createBufferSource();
    ctx.resume().catch(() => {
      if (source === node) {
        stop();
        get("notice").textContent =
          "Playback blocked. Enable audio and try again.";
      }
    });
    source = node;
    node.button = button;
    node.buffer = clip;
    node.connect(ctx.destination);
    node.onended = stop;
    const start = ctx.currentTime;
    node.start(0, from, to - from);
    button.textContent = "■ Stop";
    const cursor = get("cursor");
    cursor.hidden = false;
    function tick() {
      cursor.style.left =
        (100 * Math.min(to, from + ctx.currentTime - start)) / clip.duration +
        "%";
      frame = requestAnimationFrame(tick);
    }
    tick();
  }
  for (const b of [part, full]) b.onclick = () => play(b);
  slider.oninput = refresh;
  adapt.onclick = () => {
    slider.value = adapt.dataset.ms;
    refresh();
  };
  get("load").onclick = () => get("file").click();
  get("file").onchange = (e) => {
    const file = e.target.files[0];
    if (file) load(file);
    e.target.value = "";
  };
  get("restore").onclick = () => load();
  new ResizeObserver(paint).observe(canvas);
  window.addEventListener("pagehide", stop);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
  });
  window.addEventListener("viewchange", stop);
  load();
}
initLab();
