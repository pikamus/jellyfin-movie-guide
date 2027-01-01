from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import install


class MenuTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.web = Path(temp.name) / 'web'
        self.web.mkdir()
        self.page = self.web / 'index.html'
        self.original = b'<head><title>Jellyfin</title>\r\n</head>'
        self.page.write_bytes(self.original)

    def test_install_upgrade_and_remove(self):
        install.install(self.web)
        self.assertEqual(next((self.web.parent / 'movie-guide-backups').glob('*')).read_bytes(), self.original)
        first = self.page.read_bytes()
        self.assertIn(b'id="schedule"', install.bundle().replace(b'\\"', b'"'))
        install.install(self.web)
        self.assertEqual(self.page.read_bytes(), first)
        script = self.web.parent / 'new.js'
        script.write_bytes(b'// revision')
        install.install(self.web, script)
        self.assertNotEqual(self.page.read_bytes(), first)
        self.assertEqual(len(install.HOOK.findall(self.page.read_bytes())), 1)
        self.page.write_bytes(self.page.read_bytes() + b'<!-- later changes -->')
        install.install(self.web, remove=True)
        self.assertEqual(self.page.read_bytes(), self.original + b'<!-- later changes -->')

    def test_unsupported_files_are_untouched(self):
        compressed = self.web / 'index.html.br'
        compressed.touch()
        with self.assertRaises(ValueError):
            install.install(self.web)
        self.assertEqual(self.page.read_bytes(), self.original)
        compressed.unlink()
        for data in [b'<head></head>', self.original + b'<!-- MovieGuide -->']:
            self.page.write_bytes(data)
            with self.assertRaises(ValueError):
                install.install(self.web)
            self.assertEqual(self.page.read_bytes(), data)
