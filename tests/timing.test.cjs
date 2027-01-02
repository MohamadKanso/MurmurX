const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const {
  analyse,
  detect,
  changePause,
  clockText,
} = require("../docs/timing.js");

function buffer(channels, length, sampleRate) {
  const samples = new Float32Array(length);
  return {
    sampleRate,
    length,
    duration: length / sampleRate,
    getChannelData: () => samples,
  };
}

// Exercise the exact mono PCM16 request served by Pages.
const wav = readFileSync(join(__dirname, "../docs/timer-request.wav"));
assert.equal(wav.readUInt16LE(22), 1);
assert.equal(wav.readUInt16LE(34), 16);
const sample = buffer(1, (wav.length - 44) / 2, wav.readUInt32LE(24));
const pcm = sample.getChannelData();
for (let i = 0; i < sample.length; i++)
  pcm[i] = wav.readInt16LE(44 + i * 2) / 32768;

for (const gap of [300, 760, 1050]) {
  test("Speaker pause of " + gap + " ms", () => {
    const clip = changePause(sample, gap, buffer);
    const { active } = analyse(clip);
    for (let wait = 100; wait <= 1200; wait += 50) {
      const turn = detect(active, wait, clip.duration);
      assert.equal(turn.cut, wait <= gap, "wait = " + wait);
      assert.equal(turn.safe, Math.floor(gap / 50) * 50 + 50);
      // Every cutoff keeps the first sentence and excludes the correction.
      assert.ok(turn.end >= 1.9);
      if (turn.cut) assert.ok(turn.end <= 1.91 + gap / 1000);
      else assert.ok(turn.end >= 3 + gap / 1000);
    }
  });
}
test("Silent uploads do not start a turn", () => {
  assert.equal(detect(analyse(buffer(1, 24000, 24000)).active, 400, 1), null);
});
test("Clock crosses minute and second boundaries", () => {
  assert.deepEqual([600, 599, 10, 9, 0].map(clockText), [
    "10:00",
    "09:59",
    "00:10",
    "00:09",
    "00:00",
  ]);
});
