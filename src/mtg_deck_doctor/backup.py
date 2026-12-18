"""Backup and restore of the data that can't be rebuilt.

A backup is one `.tar.gz` of the accounts, the decks and what hangs off them, and the other files that are
the only copy of something or cost tokens to make again. The caches that the app rebuilds from Scryfall and
EDHREC are left out: they are about 12 MB, and the backup stays under 1 MB without them.

A backup holds password hashes and the key that signs sign-in cookies. Keep it private, and never commit it.

The files are read one at a time, and each is written by the app with an atomic replace, so a backup taken
while the server runs holds a whole version of every file. Two files can come from slightly different
moments.
"""

import io
import os
import tarfile
import time
import zlib
from pathlib import Path, PurePosixPath

DATA_DIR = Path("data")

# Folders and files in the data folder that a backup holds. Each is the only copy of something, or costs
# tokens to make again (`suggestions`, `cuts`, `discoveries`, `new_commanders.json`).
FOLDERS = ("users", "decks", "suggestions", "cuts", "discoveries")
FILES = ("session_secret", "collection.json", "new_commanders.json", "usage.jsonl")
BACKED_UP = FOLDERS + FILES

# What the app rebuilds by itself, and so what a backup leaves out. The names are here so that
# tests/test_backup.py can tell a file left out on purpose from one nobody thought of.
REBUILT = (
    "card_cache.json",
    "printings_cache.json",
    "rulings_cache.json",
    "edhrec_cache.json",
    "new_cards_cache.json",
    "game_changers_cache.json",
)

# A restore refuses an archive that unpacks to more than this, so a mistake or a hostile file can't fill the
# disk. The real data is under 1 MB.
MAX_RESTORE_BYTES = 200 * 1024 * 1024


def default_name() -> str:
    return time.strftime("mtg-deck-doctor-backup-%Y-%m-%d-%H%M%S.tar.gz")


def _files(data: Path):
    """Every file a backup holds, as (path, name inside the archive). Links and in-progress writes
    (`*.tmp`) are skipped."""
    for name in BACKED_UP:
        top = data / name
        if top.is_symlink():
            continue
        if top.is_file():
            yield top, name
        elif top.is_dir():
            for folder, subfolders, files in os.walk(top):
                subfolders.sort()
                for file in sorted(files):
                    path = Path(folder) / file
                    if path.is_symlink() or file.endswith(".tmp"):
                        continue
                    yield path, path.relative_to(data).as_posix()


def make_backup(archive: Path, data: Path | None = None) -> list[str]:
    """Writes the backup to `archive`, which can't exist yet, and returns the names of the files in it.
    The archive is readable by its owner only. Raises ValueError, with a message to show the user."""
    data = DATA_DIR if data is None else data
    archive = Path(archive)
    if archive.exists():
        raise ValueError(f"{archive} already exists. Pick a name that isn't taken.")
    if not archive.parent.is_dir():
        raise ValueError(f"There is no folder {archive.parent} to write the backup to.")
    partial = archive.with_name(archive.name + ".part")
    names: list[str] = []
    partial.unlink(missing_ok=True)  # left by a backup that was killed
    try:
        fd = os.open(partial, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as raw, tarfile.open(fileobj=raw, mode="w:gz") as tar:
            for path, name in _files(data):
                try:
                    with path.open("rb") as handle:
                        stat = os.fstat(handle.fileno())
                        payload = handle.read()
                except FileNotFoundError:
                    continue  # replaced or deleted since the walk, by the server
                info = tarfile.TarInfo(name)
                info.size = len(payload)
                info.mode = stat.st_mode & 0o777
                info.mtime = int(stat.st_mtime)
                tar.addfile(info, io.BytesIO(payload))
                names.append(name)
        if not names:
            raise ValueError(f"There is nothing in {data}/ to back up.")
        os.replace(partial, archive)
    except BaseException:
        partial.unlink(missing_ok=True)
        raise
    return names


def _checked(archive: Path) -> list[tuple[str, int, bytes]]:
    """Reads the whole archive and returns (name, mode, bytes) for each file in it. Raises ValueError, before
    anything has been written, for an archive that isn't one of ours or that points outside the data folder."""
    try:
        tar = tarfile.open(archive, "r:gz")
    except (OSError, tarfile.TarError) as err:
        raise ValueError(f"{archive} isn't a backup this tool can read ({err}).")
    entries: list[tuple[str, int, bytes]] = []
    total = 0
    try:
        with tar:
            for member in tar:
                if member.isdir():
                    continue
                name = PurePosixPath(member.name)
                parts = name.parts
                if not member.isfile():
                    raise ValueError(f"{member.name} in the backup is not a plain file.")
                if not parts or ".." in parts:
                    raise ValueError(f"{member.name} in the backup points outside the data folder.")
                if len(parts) == 1:
                    ok = parts[0] in FILES
                else:
                    ok = parts[0] in FOLDERS
                if not ok:
                    raise ValueError(f"{member.name} in the backup is not something a backup holds.")
                total += member.size
                if total > MAX_RESTORE_BYTES:
                    raise ValueError(f"The backup unpacks to more than {MAX_RESTORE_BYTES // (1024 * 1024)} MB, which no real backup does.")
                entries.append((name.as_posix(), member.mode & 0o777, tar.extractfile(member).read()))
    except (OSError, EOFError, zlib.error, tarfile.TarError) as err:
        raise ValueError(f"{archive} is damaged ({err}).")
    return entries


def restore_backup(archive: Path, data: Path | None = None, overwrite: bool = False) -> list[str]:
    """Puts the files of the backup into `data`, and returns their names. Without `overwrite` it refuses to
    touch a file that exists. It never deletes: a deck made after the backup stays. Each file is written to
    a temporary name and moved into place, so a failure leaves whole files. Raises ValueError."""
    data = DATA_DIR if data is None else data
    entries = _checked(Path(archive))
    if not entries:
        raise ValueError(f"{archive} holds no files.")
    if not overwrite:
        taken = [name for name, _, _ in entries if (data / name).exists()]
        if taken:
            raise ValueError(
                f"{len(taken)} of the {len(entries)} files in the backup already exist in {data}/, such as {taken[0]}. "
                "Nothing was changed. Use --overwrite to replace them."
            )
    for name, mode, payload in entries:
        target = data / name
        target.parent.mkdir(parents=True, exist_ok=True)
        partial = target.with_name(target.name + ".restore.tmp")
        fd = os.open(partial, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        try:
            with os.fdopen(fd, "wb") as handle:
                os.fchmod(handle.fileno(), mode | 0o600)
                handle.write(payload)
            os.replace(partial, target)
        except BaseException:
            partial.unlink(missing_ok=True)
            raise
    return [name for name, _, _ in entries]
