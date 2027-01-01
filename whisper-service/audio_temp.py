from contextlib import contextmanager
from tempfile import NamedTemporaryFile


@contextmanager
def temporary_audio_file(suffix: str, data: bytes):
    with NamedTemporaryFile(suffix=suffix, delete=True) as temporary:
        temporary.write(data)
        temporary.flush()
        yield temporary.name
