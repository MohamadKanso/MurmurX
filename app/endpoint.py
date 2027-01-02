"""Bounded turn capture for a stream of 10 ms PCM frames."""


from collections import deque
from collections.abc import Callable, Iterable


def capture_turn(
    frames: Iterable[bytes],
    is_speech: Callable[[bytes], bool],
    silence_ms: int = 600,
    pre_roll_ms: int = 200,
) -> bytes:
    """Wait for voice, keep pre-roll, then end on sustained silence."""
    if silence_ms <= 0 or pre_roll_ms < 0:
        raise ValueError("Expected positive silence and non-negative pre-roll")
    lead: deque[bytes] = deque(maxlen=(pre_roll_ms + 9) // 10)
    recording = bytearray()
    quiet = 0
    for frame in frames:
        voiced = is_speech(frame)
        if not recording:
            if not voiced:
                lead.append(frame)
                continue
            recording.extend(b"".join(lead))
        recording.extend(frame)
        quiet = 0 if voiced else quiet + 10
        if quiet >= silence_ms:
            break
    return bytes(recording)
