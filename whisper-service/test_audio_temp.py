import os
import unittest

from audio_temp import temporary_audio_file


class TemporaryAudioFileTests(unittest.TestCase):
    def test_audio_exists_during_processing_and_is_removed_after_success(self):
        filename = None
        with temporary_audio_file(".wav", b"test audio bytes") as filename:
            self.assertTrue(os.path.exists(filename))
            with open(filename, "rb") as audio:
                self.assertEqual(audio.read(), b"test audio bytes")
        self.assertFalse(os.path.exists(filename))

    def test_audio_is_removed_when_processing_raises(self):
        filename = None
        with self.assertRaises(RuntimeError):
            with temporary_audio_file(".m4a", b"test audio bytes") as filename:
                self.assertTrue(os.path.exists(filename))
                raise RuntimeError("transcription failed")
        self.assertFalse(os.path.exists(filename))


if __name__ == "__main__":
    unittest.main()
