import pyaudio
import webrtcvad

from app.endpoint import capture_turn

RATE = 16000
CHUNK = RATE // 100


def record_until_silence(max_secs=12, silence_ms=600) -> bytes:
    """Bound the full capture, including any initial wait, by max_secs."""
    vad = webrtcvad.Vad(2)
    pa = pyaudio.PyAudio()
    try:
        stream = pa.open(
            format=pyaudio.paInt16, channels=1, rate=RATE,
            input=True, frames_per_buffer=CHUNK,
        )
        try:
            frames = (
                stream.read(CHUNK, exception_on_overflow=False)
                for _ in range(int(max_secs * 100))
            )
            return capture_turn(frames, lambda buf: vad.is_speech(buf, RATE), silence_ms)
        finally:
            stream.close()
    finally:
        pa.terminate()
