import unittest

from app.endpoint import capture_turn


def record(symbols, pause=30):
    return capture_turn((bytes([s]) for s in symbols), lambda s: s == b"v", pause)


class EndpointTests(unittest.TestCase):
    def test_long_lead_in(self):
        self.assertEqual(record(b"." * 200 + b"v....."), b"." * 20 + b"v...")

    def test_pause_resets_on_voice(self):
        self.assertEqual(record(b"v..v...v"), b"v..v...")

    def test_silent_clip(self):
        self.assertEqual(record(b"." * 1200), b"")

    def test_limit(self):
        self.assertEqual(record(b"vvvv"), b"vvvv")

    def test_round_up(self):
        self.assertEqual(record(b"v....", 21), b"v...")
