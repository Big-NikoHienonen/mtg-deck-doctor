"""Tests for backup and restore of the data folder: what a backup holds and leaves out, that a restore gives the
files back exactly, that it refuses an archive that points outside the data folder before it writes anything,
that it never overwrites unasked, and that a new data file can't be forgotten. No network and no model. Run with

    uv run python tests/test_backup.py
"""

import contextlib
import io
import os
import re
import sys
import tarfile
import tempfile
from pathlib import Path

from mtg_deck_doctor import backup, cli

tmp = Path(tempfile.mkdtemp())
results: list[bool] = []


def check(name: str, ok: object, detail: str = "") -> None:
    results.append(bool(ok))
    print(("PASS " if ok else "FAIL ") + name + (f"  [{detail}]" if detail else ""))


def raises(call) -> str | None:
    """The message of the ValueError the call raised, or None if it finished."""
    try:
        call()
    except ValueError as err:
        return str(err)
    return None


def tree(root: Path) -> dict[str, bytes]:
    return {p.relative_to(root).as_posix(): p.read_bytes() for p in sorted(root.rglob("*")) if p.is_file()}


def write(root: Path, name: str, content: str, mode: int = 0o644) -> None:
    path = root / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content)
    path.chmod(mode)


# ---- a data folder with everything in it -------------------------------------------------------------

data = tmp / "data"
write(data, "users/a1.json", '{"email": "a@example.com", "hash": "scrypt$x"}', 0o600)
write(data, "decks/d1.json", '{"name": "One"}')
write(data, "decks/d2.json", '{"name": "Two"}')
write(data, "decks/d3.json.tmp", "half a write")
write(data, "suggestions/d1.json", "[1]")
write(data, "cuts/d1.json", "[2]")
write(data, "discoveries/d1.json", "[3]")
write(data, "session_secret", "s3cret", 0o600)
write(data, "collection.json", "{}")
write(data, "new_commanders.json", "{}")
write(data, "usage.jsonl", '{"n": 1}\n')
for cache in backup.REBUILT:
    write(data, cache, "{}" * 100)
write(data, "notes.txt", "nobody's data")
outside = tmp / "outside.txt"
outside.write_text("not in the data folder")
os.symlink(outside, data / "decks" / "link.json")
os.symlink(tmp, data / "cuts" / "folder-link")

WANT = {"users/a1.json", "decks/d1.json", "decks/d2.json", "suggestions/d1.json", "cuts/d1.json", "discoveries/d1.json",
        "session_secret", "collection.json", "new_commanders.json", "usage.jsonl"}

# ---- making a backup ---------------------------------------------------------------------------------

archive = tmp / "one.tar.gz"
names = backup.make_backup(archive, data)
check("a backup holds the accounts, decks, AI results and the other files that can't be rebuilt", set(names) == WANT, str(sorted(set(names) ^ WANT)))
check("a name is listed once", len(names) == len(set(names)))
check("the names come in a fixed order: folders and files as the list has them, each folder's files by name", names == ["users/a1.json", "decks/d1.json", "decks/d2.json", "suggestions/d1.json", "cuts/d1.json", "discoveries/d1.json", "session_secret", "collection.json", "new_commanders.json", "usage.jsonl"], str(names))
with tarfile.open(archive) as tar:
    members = tar.getmembers()
check("the archive holds what the list says", {m.name for m in members} == WANT)
check("it holds no cache, no unfinished write, no link and no stray file", not {m.name for m in members} & ({*backup.REBUILT, "notes.txt", "decks/d3.json.tmp", "decks/link.json", "cuts/folder-link"}))
check("the archive can be read by its owner only", archive.stat().st_mode & 0o777 == 0o600, oct(archive.stat().st_mode & 0o777))
check("no half-written file is left beside it", not list(tmp.glob("one.tar.gz.part")))
check("the archive gives away no account or group of the machine", all(m.uid == 0 and m.gid == 0 and not m.uname and not m.gname for m in members))
check("a file keeps its mode in the archive", {m.name: m.mode for m in members}["session_secret"] == 0o600 and {m.name: m.mode for m in members}["decks/d1.json"] == 0o644)
check("the backup is much smaller than the caches it leaves out", archive.stat().st_size < 2000, str(archive.stat().st_size))

before = archive.read_bytes()
check("it won't write over a backup that exists", "already exists" in (raises(lambda: backup.make_backup(archive, data)) or "") and archive.read_bytes() == before)
check("it says so when the folder to write to isn't there", "no folder" in (raises(lambda: backup.make_backup(tmp / "nope" / "x.tar.gz", data)) or ""))

empty = tmp / "empty-data"
(empty / "decks").mkdir(parents=True)
write(empty, "card_cache.json", "{}")
none = tmp / "none.tar.gz"
check("a data folder with nothing to back up is an error, not an empty archive", "nothing" in (raises(lambda: backup.make_backup(none, empty)) or ""))
check("and leaves no file behind", not none.exists() and not list(tmp.glob("none.tar.gz*")))
check("a data folder that doesn't exist is the same error", "nothing" in (raises(lambda: backup.make_backup(tmp / "n2.tar.gz", tmp / "no-such-data")) or ""))

stale = tmp / "after-crash.tar.gz"
Path(str(stale) + ".part").write_text("left by a backup that was killed")
check("a leftover partial file doesn't stop the next backup", backup.make_backup(stale, data) and stale.exists() and not Path(str(stale) + ".part").exists())

real_files = backup._files
backup._files = lambda d: [(d / "decks" / "gone.json", "decks/gone.json"), *real_files(d)]
vanished = backup.make_backup(tmp / "vanished.tar.gz", data)
backup._files = real_files
check("a file the server deleted during the backup is skipped, not an error", set(vanished) == WANT)

linked = tmp / "linked-data"
(linked / "decks").mkdir(parents=True)
write(linked, "session_secret", "k", 0o600)
(tmp / "elsewhere-decks").mkdir()
write(tmp, "elsewhere-decks/x.json", "{}")
(linked / "cuts").symlink_to(tmp / "elsewhere-decks")
check("a folder that is a link to somewhere else isn't followed", backup.make_backup(tmp / "linked.tar.gz", linked) == ["session_secret"])

# ---- restoring ---------------------------------------------------------------------------------------

fresh = tmp / "fresh-data"
restored = backup.restore_backup(archive, fresh)
check("a restore returns what it put back", set(restored) == WANT)
check("every file comes back with the same bytes", tree(fresh) == {n: (data / n).read_bytes() for n in WANT})
check("and the same mode, so the secret and the accounts stay private", (fresh / "session_secret").stat().st_mode & 0o777 == 0o600 and (fresh / "users/a1.json").stat().st_mode & 0o777 == 0o600 and (fresh / "decks/d1.json").stat().st_mode & 0o777 == 0o644)
check("it leaves no temporary file", not [p for p in fresh.rglob("*") if p.name.endswith(".tmp")])
readonly = tmp / "readonly.tar.gz"
with tarfile.open(readonly, "w:gz") as tar:
    info = tarfile.TarInfo("decks/ro.json")
    info.size, info.mode = 2, 0o400
    tar.addfile(info, io.BytesIO(b"{}"))
backup.restore_backup(readonly, tmp / "ro-data")
check("a file that was read-only comes back writable by its owner, so the server can save it", (tmp / "ro-data" / "decks" / "ro.json").stat().st_mode & 0o777 == 0o600)

taken = tmp / "taken-data"
backup.restore_backup(archive, taken)
write(taken, "decks/d1.json", '{"name": "Edited since"}')
write(taken, "decks/d9.json", '{"name": "Made since"}')
snapshot = tree(taken)
message = raises(lambda: backup.restore_backup(archive, taken)) or ""
check("a restore won't replace files that exist, and says how to", "--overwrite" in message and "already exist" in message, message)
check("and changes nothing when it refuses", tree(taken) == snapshot)
one = tmp / "one-data"
write(one, "usage.jsonl", "already here")
message = raises(lambda: backup.restore_backup(archive, one)) or ""
check("one file that exists is enough to refuse, wherever it is in the backup", "1 of the 10 files" in message and not (one / "decks").exists(), message)
backup.restore_backup(archive, taken, overwrite=True)
after = tree(taken)
check("with overwrite, the files in the backup come back as they were", after["decks/d1.json"] == b'{"name": "One"}')
check("and a deck that isn't in the backup stays", after.get("decks/d9.json") == b'{"name": "Made since"}')

# ---- an archive that isn't a good backup -------------------------------------------------------------


def archive_of(name: str, members: list[tuple[str, str, bytes | str]]) -> Path:
    """Makes a tar.gz of (kind, name, content or link target) where kind is file, dir, symlink or hardlink."""
    path = tmp / name
    with tarfile.open(path, "w:gz") as tar:
        for kind, member, content in members:
            info = tarfile.TarInfo(member)
            if kind == "file":
                info.size = len(content)
                tar.addfile(info, io.BytesIO(content if isinstance(content, bytes) else content.encode()))
            elif kind == "dir":
                info.type = tarfile.DIRTYPE
                tar.addfile(info)
            else:
                info.type = tarfile.SYMTYPE if kind == "symlink" else tarfile.LNKTYPE
                info.linkname = str(content)
                tar.addfile(info)
    return path


GOOD = ("file", "decks/ok.json", b"{}")
hostile = {
    "a path out of the data folder": ("file", "../evil.txt", b"x"),
    "a path out of a folder": ("file", "decks/../../evil.txt", b"x"),
    "an absolute path": ("file", str(tmp / "abs-evil.txt"), b"x"),
    "a cache, which a backup never holds": ("file", "card_cache.json", b"{}"),
    "a file no backup holds": ("file", "evil/x.json", b"x"),
    "a file where a folder belongs": ("file", "decks", b"x"),
    "a folder where a file belongs": ("file", "session_secret/x", b"x"),
    "a symbolic link": ("symlink", "decks/link.json", "/etc/passwd"),
    "a hard link": ("hardlink", "decks/link2.json", "decks/ok.json"),
}
for what, member in hostile.items():
    bad = archive_of("bad.tar.gz", [GOOD, member])
    target = tmp / "guarded-data"
    message = raises(lambda: backup.restore_backup(bad, target)) or ""
    check(f"a backup with {what} is refused", bool(message), message)
    check(f"and nothing is written for it, not even its good files", not target.exists() and not (tmp / "evil.txt").exists() and not (tmp / "abs-evil.txt").exists())

check("a folder entry for a real folder is fine", backup.restore_backup(archive_of("dirs.tar.gz", [("dir", "decks", ""), GOOD]), tmp / "dirs-data") == ["decks/ok.json"])
check("so is a name that starts with ./", backup.restore_backup(archive_of("dot.tar.gz", [("file", "./decks/dot.json", b"{}")]), tmp / "dot-data") == ["decks/dot.json"])

check("an archive with no files is refused", "no files" in (raises(lambda: backup.restore_backup(archive_of("none2.tar.gz", [("dir", "decks", "")]), tmp / "e-data")) or ""))
notgz = tmp / "plain.txt"
notgz.write_text("not an archive")
check("a file that isn't an archive is refused", "isn't a backup" in (raises(lambda: backup.restore_backup(notgz, tmp / "n-data")) or ""))
check("a backup that doesn't exist is refused", "isn't a backup" in (raises(lambda: backup.restore_backup(tmp / "missing.tar.gz", tmp / "m-data")) or ""))
cut = tmp / "cut.tar.gz"
cut.write_bytes(archive.read_bytes()[: archive.stat().st_size // 2])
message = raises(lambda: backup.restore_backup(cut, tmp / "cut-data")) or ""
check("a backup that was cut short is refused as damaged", "damaged" in message or "isn't a backup" in message, message)
check("and writes nothing", not (tmp / "cut-data").exists())

real_max = backup.MAX_RESTORE_BYTES
backup.MAX_RESTORE_BYTES = 10
big = raises(lambda: backup.restore_backup(archive_of("big.tar.gz", [("file", "decks/big.json", b"x" * 11)]), tmp / "big-data")) or ""
backup.MAX_RESTORE_BYTES = real_max
check("an archive that unpacks to more than the limit is refused", "more than" in big, big)
check("and writes nothing when it is", not (tmp / "big-data").exists())

# ---- no data file can be forgotten -------------------------------------------------------------------

source = "\n".join(p.read_text() for p in sorted(Path(backup.__file__).parent.glob("*.py")) if p.name != "backup.py")
used = set(re.findall(r'Path\("data/([^"/]+)', source))
known = set(backup.BACKED_UP) | set(backup.REBUILT)
check("every file the app writes in data/ is either backed up or listed as rebuilt", used <= known, f"unlisted: {sorted(used - known)}")
check("every name in those lists is one the app still uses", known <= used, f"unused: {sorted(known - used)}")
check("nothing is both backed up and rebuilt", not set(backup.BACKED_UP) & set(backup.REBUILT))

# ---- the command -------------------------------------------------------------------------------------

start = os.getcwd()
elsewhere = tmp / "elsewhere"
(elsewhere / "out").mkdir(parents=True)
backup.DATA_DIR = data
os.chdir(elsewhere)


def run(*argv: str) -> tuple[str | None, str]:
    """(the message the command stopped with, or None; what it printed). Starts in `elsewhere` each time."""
    os.chdir(elsewhere)
    out = io.StringIO()
    try:
        with contextlib.redirect_stdout(out):
            cli.main(list(argv))
        stopped = None
    except SystemExit as stop:
        stopped = str(stop.code)
    os.chdir(elsewhere)
    return stopped, out.getvalue()


stopped, printed = run("backup", "named.tar.gz")
check("backup PATH writes the file in the folder the command was typed in, not the project's", stopped is None and (elsewhere / "named.tar.gz").exists(), stopped or "")
check("it says what it wrote: the decks, the accounts and the file count", "2 decks, 1 account, 10 files" in printed and "named.tar.gz" in printed, printed.strip())
check("and warns that the file holds password hashes and must be kept private", "password hashes" in printed and "Keep it private" in printed, printed.strip())

stopped, printed = run("backup", "out")
dated = list((elsewhere / "out").glob("mtg-deck-doctor-backup-*.tar.gz"))
check("backup FOLDER writes a dated file in it", stopped is None and len(dated) == 1, stopped or "")

real_temp = tempfile.gettempdir
(tmp / "temp").mkdir()
tempfile.gettempdir = lambda: str(tmp / "temp")
stopped, printed = run("backup")
tempfile.gettempdir = real_temp
check("with no path it writes a dated file in the temporary folder", stopped is None and len(list((tmp / "temp").glob("mtg-deck-doctor-backup-*.tar.gz"))) == 1, stopped or "")

stopped, _ = run("backup", "named.tar.gz")
check("a name that is taken stops with the reason", stopped is not None and "already exists" in stopped, str(stopped))

backup.DATA_DIR = tmp / "cli-data"
stopped, printed = run("restore", "named.tar.gz")
check("restore PATH reads the file from the folder the command was typed in", stopped is None and (tmp / "cli-data" / "session_secret").exists(), stopped or "")
check("it says how many files it put back, and that the others were left alone", "10 files" in printed and "left alone" in printed, printed.strip())
stopped, _ = run("restore", "named.tar.gz")
check("a second restore stops and names --overwrite", stopped is not None and "--overwrite" in stopped, str(stopped))
stopped, _ = run("restore", "named.tar.gz", "--overwrite")
check("--overwrite goes ahead", stopped is None)
stopped, _ = run("restore", "no-such-file.tar.gz")
check("restore of a file that isn't there stops with the reason", stopped is not None and "isn't a backup" in stopped, str(stopped))
check("the commands are among the program's own", {"backup", "restore"} <= set(re.findall(r"\b(backup|restore)\b", cli.__doc__ or "")))
os.chdir(start)

print(f"\n{sum(results)}/{len(results)} passed")
raise SystemExit(0 if all(results) else 1)
