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

// Move the correction in the actual PCM. Only the silent middle of the
// fixture changes. Re-run the same detector used for uploaded audio.
function changePause(sample, ms, makeBuffer) {
  const { active } = analyse(sample);
  let left = 0,
    right = 0;
  for (let i = 1; i < active.length; i++) {
    if (active[i] - active[i - 1] - 1 > right - left) {
      left = active[i - 1] + 1;
      right = active[i];
    }
  }
  const rate = sample.sampleRate;
  const shift = Math.round(((ms - (right - left) * 10) * rate) / 1000);
  if (!shift) return sample;
  const output = makeBuffer(1, sample.length + shift, rate);
  const input = sample.getChannelData(0);
  const pcm = output.getChannelData(0);
  // Trim equally on both sides of the midpoint so short gaps never
  // overwrite the end of the word “minutes”.
  const middle = Math.round(((left + right) * rate) / 200);
  const before = middle + Math.floor(Math.min(0, shift) / 2);
  const after = before - Math.min(0, shift);
  pcm.set(input.subarray(0, before));
  pcm.set(input.subarray(after), after + shift);
  return output;
}

function clockText(seconds) {
  return [Math.floor(seconds / 60), seconds % 60]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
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
  const pause = get("pause");
  let sample, replies, countdown;
  function stop() {
    if (source) {
      source.onended = null;
      source.stop();
      source.disconnect();
      source = null;
    }
    cancelAnimationFrame(frame);
    clearInterval(countdown);
    countdown = null;
    get("cursor").hidden = true;
    part.textContent = sample ? "▶ Run demo" : "▶ First turn";
    full.textContent = sample ? "▶ Full request" : "▶ Full clip";
    get("phase").textContent = "Demo timer";
    get("timer").textContent =
      sample && turn ? clockText(turn.cut ? 600 : 10) : "–:–";
  }

  function refresh() {
    const delay = +slider.value;
    get("delay-value").textContent = delay + " ms";
    slider.setAttribute("aria-valuetext", delay + " milliseconds");
    turn = detect(data.active, delay, clip.duration);
    stop();
    part.disabled = !turn;
    adapt.hidden = !turn;
    adapt.disabled = false;
    const result = get("result"),
      hint = get("hint");
    if (!turn) {
      result.textContent = "No sound detected";
      hint.textContent = "Try a louder clip.";
    } else if (sample) {
      get("correction").classList.toggle("missed", turn.cut);
      result.textContent = turn.cut
        ? "Missed the correction"
        : "Caught the correction";
      hint.textContent = turn.cut
        ? "The speaker pauses for " +
          pause.value +
          " ms. The assistant starts a ten-minute timer too soon."
        : "The assistant waits through the " +
          pause.value +
          " ms pause and hears both parts of the request.";
      adapt.dataset.ms = turn.cut
        ? turn.safe
        : Math.min(400, +pause.value - 50);
      adapt.textContent =
        (turn.cut ? "Catch it at " : "Hear the cutoff at ") +
        adapt.dataset.ms +
        " ms →";
    } else {
      result.textContent = turn.cut
        ? "Cut at " + turn.end.toFixed(2) + " s"
        : "Full turn captured";
      hint.textContent = turn.cut
        ? "The speaker pauses, then continues. Increase the wait to keep more of the recording."
        : "The detector keeps all audible phrases together. A longer wait also delays the reply.";
      adapt.dataset.ms = turn.cut ? Math.min(1200, turn.safe) : 100;
      adapt.textContent = turn.cut
        ? (turn.safe > 1200 ? "Try the maximum wait" : "Keep the whole turn") +
          " →"
        : "Try a short wait →";
      adapt.hidden = Number(adapt.dataset.ms) === delay;
    }
    paint();
  }

  function setClip(audio) {
    clip = audio;
    data = analyse(audio);
    refresh();
  }

  async function recording(name) {
    const response = await fetch("timer-" + name + ".wav");
    if (!response.ok) throw Error();
    return context().decodeAudioData(await response.arrayBuffer());
  }

  async function load(file) {
    const request = ++token;
    stop();
    const notice = get("notice");
    notice.textContent = "Decoding audio locally…";
    try {
      if (file && file.size > 12 * 1024 * 1024) throw Error();
      const [audio, minutes, seconds] = file
        ? [await context().decodeAudioData(await file.arrayBuffer())]
        : await Promise.all(["request", "minutes", "seconds"].map(recording));
      if (request !== token) return;
      if (audio.duration > 60) throw Error();
      sample = file ? null : audio;
      replies = { minutes, seconds };
      get("scenario").hidden = get("pace").hidden = !!file;
      get("recording").hidden = get("restore").hidden = !file;
      get("clip").textContent = file?.name || "";
      get("duration").textContent = audio.duration.toFixed(2) + " s";
      full.disabled = slider.disabled = pause.disabled = false;
      slider.value = "400";
      pause.value = "760";
      if (file) setClip(audio);
      else pause.onchange();
      notice.textContent = file
        ? "Local playback · 10 ms energy detector · First channel · Up to 60 s / 12 MB"
        : "Live pause detection · Recorded voices · Demo timer runs only in this tab";
    } catch {
      if (request !== token) return;
      if (!clip) get("result").textContent = "Audio unavailable";
      notice.textContent = file
        ? "Could not open this audio. Try a WAV file under 60 seconds and 12 MB."
        : "Could not load the demo. Reset the sample to retry.";
      get("restore").hidden = false;
    }
  }

  function startCountdown(seconds) {
    const end = performance.now() + seconds * 1000;
    get("phase").textContent = "Running";
    countdown = setInterval(() => {
      const left = Math.max(0, Math.ceil((end - performance.now()) / 1000));
      if (!left) {
        stop();
        get("phase").textContent = "Time’s up";
      }
      if (get("timer").textContent !== clockText(left))
        get("timer").textContent = clockText(left);
    }, 100);
  }

  function play(button) {
    const same =
      source?.button === button || (button === part && countdown !== null);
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
    node.onended = () => {
      if (!sample || button !== part) return stop();
      cancelAnimationFrame(frame);
      get("cursor").hidden = true;
      node.disconnect();
      // The sample has two known phrases. No transcription or model
      // download is needed to demonstrate the cost of a premature turn.
      const reply = ctx.createBufferSource();
      source = reply;
      reply.button = part;
      reply.buffer = turn.cut ? replies.minutes : replies.seconds;
      reply.connect(ctx.destination);
      get("phase").textContent = "Replying";
      reply.onended = () => {
        reply.disconnect();
        source = null;
        part.textContent = "■ Stop timer";
        startCountdown(turn.cut ? 600 : 10);
      };
      reply.start();
    };
    const start = ctx.currentTime;
    node.start(0, from, to - from);
    if (sample)
      get("phase").textContent = button === part ? "Listening" : "Request";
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
  pause.onchange = () => {
    setClip(changePause(sample, +pause.value, ctx.createBuffer.bind(ctx)));
  };
  for (const b of [part, full]) b.onclick = () => play(b);
  slider.oninput = refresh;
  adapt.onclick = () => {
    slider.value = adapt.dataset.ms;
    refresh();
    if (sample) play(part);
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
if (typeof document !== "undefined") initLab();
if (typeof module !== "undefined")
  module.exports = { analyse, detect, changePause, clockText };
