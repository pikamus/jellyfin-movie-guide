"""Build, install or remove the optional Movie Guide menu for Jellyfin Web."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import tempfile

HERE = Path(__file__).resolve().parent
HOOK = re.compile(rb'<!-- MovieGuide --><script defer src="movie-guide-[0-9a-f]{16}\.js"></script><!-- /MovieGuide -->')


def bundle():
    web = HERE.parent / 'MovieGuide' / 'Web'
    menu = (HERE / 'menu.js').read_text(encoding='utf8')
    html = (web / 'index.html').read_text(encoding='utf8')
    body = html[html.index('<main'):html.index('</main>') + 7]
    css = (web / 'guide.css').read_text(encoding='utf8').replace('body {', ':host {')
    guide = (web / 'guide.js').read_text(encoding='utf8')
    return menu.replace("'' /* GUIDE_HTML */", json.dumps(body)).replace(
        '/* GUIDE_CSS */', json.dumps(css)).replace('/* GUIDE_JS */', guide).encode()


def write(path, data, mode):
    fd, tmp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(data)
        os.chmod(tmp, mode)
        if path.exists() and hasattr(os, 'chown'):
            src = path.stat()
            os.chown(tmp, src.st_uid, src.st_gid)
        os.replace(tmp, path)
    finally:
        Path(tmp).unlink(missing_ok=True)


def install(web, script=None, remove=False):
    page = web / 'index.html'
    if page.is_symlink() or not page.is_file():
        raise ValueError('Expected a regular Jellyfin Web index.html')
    if any((web / ('index.html' + ext)).exists() for ext in ('.br', '.gz')):
        raise ValueError('Precompressed index present. No files changed.')
    original = page.read_bytes()
    if b'jellyfin' not in original.lower() or original.count(b'</head>') != 1:
        raise ValueError('Unrecognized Jellyfin Web index.html')
    clean = HOOK.sub(b'', original)
    if b'<!-- MovieGuide -->' in clean:
        raise ValueError('Unrecognized existing Movie Guide hook')
    updated = clean
    if not remove:
        data = script.read_bytes() if script else bundle()
        name = 'movie-guide-' + hashlib.sha256(data).hexdigest()[:16] + '.js'
        tag = f'<!-- MovieGuide --><script defer src="{name}"></script><!-- /MovieGuide -->'
        updated = clean.replace(b'</head>', tag.encode() + b'</head>')
    backup = web.parent / 'movie-guide-backups' / ('index-' + hashlib.sha256(original).hexdigest()[:16] + '.html')
    if updated != original:
        backup.parent.mkdir(exist_ok=True)
        if backup.exists():
            if backup.read_bytes() != original:
                raise ValueError('Backup does not match')
        else:
            write(backup, original, 0o600)
        print('Original saved to', backup)
    if not remove:
        asset = web / name
        if asset.is_symlink() or (asset.exists() and asset.read_bytes() != data):
            raise ValueError('Unexpected existing asset')
        if not asset.exists():
            write(asset, data, 0o644)
        print(name)
    if original != updated:
        write(page, updated, stat.S_IMODE(page.stat().st_mode))
    print('Movie Guide menu removed.' if remove else 'Movie Guide menu installed.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('web', type=Path, nargs='?')
    action = parser.add_mutually_exclusive_group()
    action.add_argument('--build', type=Path)
    action.add_argument('--script', type=Path)
    action.add_argument('--remove', action='store_true')
    args = parser.parse_args()
    if args.build:
        args.build.write_bytes(bundle())
    elif args.web:
        install(args.web.resolve(), args.script, args.remove)
    else:
        parser.error('Specify the Jellyfin Web directory or --build OUTPUT')
