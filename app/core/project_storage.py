"""Local runtime pointers and metadata-only backup discovery.

Code version: v1.2.0
This module is shipped with each application so every checkout works independently.
"""

from __future__ import annotations

from contextlib import closing
from datetime import date
import hashlib
import os
from pathlib import Path
import sqlite3
import stat
import tempfile
from threading import RLock


class StorageError(ValueError):
    """A reason safe to show to the local settings user."""


_LOCK = RLock()
_POINTERS = {
    "agenticContext": ".agenticcontext-data-root",
    "neoMe": ".neome-private-root",
    "worthward": ".worthward-data-root",
}
_ARCHIVES = {
    "agenticContext": ("agenticContext", "agenticContext-messaging", "agenticContext-x"),
    "neoMe": ("neoMe", "neoMe-sources"),
    "worthward": ("worthward",),
}
_FOLDERS = {
    "agenticContext": ("local_store", "logs"),
    "neoMe": (),
    "worthward": ("settings_store", "market_store"),
}
_DATABASES = {
    "agenticContext": (
        ("local_store/messaging/wechat/history.sqlite3", {"message_storage", "archive_info", "partitions"}, None),
        ("local_store/messaging/wechat/macos_recovery.sqlite3", {"messages", "event_keys", "conversation_proofs"}, None),
    ),
    "neoMe": (("body-composition.sqlite3", {"measurements"}, None),),
    "worthward": (
        ("settings_store/investment.sqlite3", {"ledger_state", "ledger_records"}, 0x57574C47),
        ("settings_store/settings.sqlite3", {"object_state", "object_records"}, 0x57574F42),
    ),
}


def _onedrive_roots() -> list[Path]:
    home = Path.home()
    provider = home / "Library/CloudStorage"
    options = [provider / "OneDrive-Personal"]
    options.extend(sorted(provider.glob("OneDrive-*")))
    options.extend(Path(v) for key in ("OneDriveConsumer", "OneDriveCommercial", "OneDrive")
                   if (v := os.environ.get(key)) and Path(v).is_absolute())
    options.append(home / "OneDrive")
    return list(dict.fromkeys(p for p in options if p.is_dir() and not p.is_symlink()))


def _absolute(value: str) -> Path:
    if (not isinstance(value, str) or not value or value != value.strip()
            or len(value) > 4096 or not value.isprintable()):
        raise StorageError("Enter a complete folder path on one line.")
    path = Path(value)
    if not path.is_absolute() or ".." in path.parts:
        raise StorageError("Use an absolute path without parent references.")
    return path


def _pointer(path: Path, default: Path) -> Path:
    try:
        info = path.lstat()
    except FileNotFoundError:
        return default
    if not stat.S_ISREG(info.st_mode) or info.st_size > 16_384:
        raise StorageError("The saved path must be a small regular file.")
    lines = path.read_text(encoding="utf-8").splitlines()
    if len(lines) != 1:
        raise StorageError("The saved path must contain one line.")
    return _absolute(lines[0])


def _write(path: Path, content: bytes | None) -> None:
    if content is None:
        path.unlink(missing_ok=True)
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=path.name + ".", suffix=".tmp",
                                     mode="wb", delete=False) as output:
        temporary = Path(output.name)
        try:
            output.write(content)
            output.flush()
            os.fsync(output.fileno())
            output.close()
            os.replace(temporary, path)
        finally:
            temporary.unlink(missing_ok=True)


def _store(changes: dict[Path, Path | None]) -> None:
    """Replace individual pointers atomically and undo completed writes on failure."""
    prior = {p: p.read_bytes() if p.exists() else None for p in changes}
    applied = []
    try:
        for path, value in changes.items():
            content = (str(value) + "\n").encode() if value is not None else None
            if prior[path] != content:
                _write(path, content)
                applied.append(path)
    except OSError:
        for path in reversed(applied):
            _write(path, prior[path])
        raise


def _inside_protected_tree(folder: Path, blocked: list[Path]) -> bool:
    # Compare file identities too, including differently cased macOS paths.
    identities = set()
    for path in blocked:
        if path.exists():
            info = path.stat()
            identities.add((info.st_dev, info.st_ino))
    for path in (folder, *folder.parents):
        info = path.stat()
        if (info.st_dev, info.st_ino) in identities or (path / ".git").exists():
            return True
    return False


def _usable(path: Path) -> bool:
    return (path.is_dir() and not path.is_symlink()
            and os.access(path, os.R_OK | os.W_OK | os.X_OK))


def _archives(root: Path, project: str) -> list[str]:
    """Only inspect this product's archive names at the root and in dated folders."""
    folders = [root]
    for entry in root.iterdir():
        if len(entry.name) != 10:
            continue
        try:
            stamp = date.fromisoformat(entry.name)
        except ValueError:
            continue
        if stamp.isoformat() == entry.name and not entry.is_symlink() and entry.is_dir():
            folders.append(entry)
    found = []
    for folder in folders:
        for name in _ARCHIVES[project]:
            path = folder / (name + ".tar.zst.gpg")
            try:
                info = path.lstat()
            except FileNotFoundError:
                continue
            if stat.S_ISREG(info.st_mode) and info.st_size > 0:
                found.append((info.st_mtime_ns, str(path.relative_to(root))))
    return [name for _, name in sorted(found, reverse=True)]


def _check_database(file: Path, tables: set[str], app_id: int | None) -> None:
    try:
        info = file.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or not info.st_size
                or getattr(info, "st_flags", 0) & 0x40000000 or file.resolve() != file
                or not os.access(file, os.R_OK | os.W_OK)):
            raise StorageError("Select a complete local copy with writable databases.")
        for suffix in ("-wal", "-journal"):
            sidecar = file.with_name(file.name + suffix)
            if sidecar.is_symlink() or (sidecar.exists() and sidecar.stat().st_size):
                raise StorageError("Finish the database backup and close all writers before switching.")
        with closing(sqlite3.connect(file.as_uri() + "?mode=ro&immutable=1", uri=True)) as db:
            present = {row[0] for row in db.execute("SELECT name FROM sqlite_schema WHERE type='table'")}
            if tables <= present and (
                app_id is None or db.execute("PRAGMA application_id").fetchone()[0] == app_id
            ):
                for table in tables & {"archive_info", "conversation_proofs", "ledger_state", "object_state"}:
                    if not db.execute(f'SELECT 1 FROM "{table}" LIMIT 1').fetchone():
                        raise StorageError("The selected database is missing its saved state.")
                return
    except (OSError, sqlite3.Error):
        pass
    raise StorageError("The selected folder is missing a compatible local database.")


def _inventory(base: Path, project: str) -> dict:
    """Capture file identities for a stable comparison, ignoring only Finder metadata."""
    records = {}
    roots = _FOLDERS[project] or ("",)
    for name in roots:
        directory = base / name
        if not directory.exists():
            continue
        if directory.is_symlink() or not directory.is_dir():
            raise StorageError("A data directory is unavailable or linked.")
        for parent, folders, files in directory.walk(on_error=_fail_walk):
            for item in folders + files:
                if item == ".DS_Store":
                    continue
                path = parent / item
                info = path.lstat()
                if stat.S_ISDIR(info.st_mode):
                    continue
                if not stat.S_ISREG(info.st_mode) or getattr(info, "st_flags", 0) & 0x40000000:
                    raise StorageError("Offline or linked files need a separate migration review.")
                records[path.relative_to(base)] = (
                    info.st_dev, info.st_ino, info.st_size, info.st_mtime_ns, info.st_ctime_ns
                )
    return records


def _fail_walk(error: OSError) -> None:
    raise StorageError("Could not inspect all data folders.") from error


def _verify_copy(active: Path, target: Path, project: str) -> None:
    """Never authorize an incomplete or stale replacement, even with a valid schema."""
    if active.is_relative_to(target) or target.is_relative_to(active):
        raise StorageError("Select a separate copy outside the active data folder.")
    original = _inventory(active, project)
    proposed = _inventory(target, project)
    for key, identity in original.items():
        copy = proposed.get(key)
        if not copy or identity[2] != copy[2] or identity[:2] == copy[:2]:
            raise StorageError("The new folder needs an independent copy of every current file.")
    for key in original:
        with (active / key).open("rb") as src, (target / key).open("rb") as dst:
            if hashlib.file_digest(src, "sha256").digest() != hashlib.file_digest(dst, "sha256").digest():
                raise StorageError("The new folder differs from the active data. Keep both copies.")
    if original != _inventory(active, project) or proposed != _inventory(target, project):
        raise StorageError("Files changed during verification. Pause writers and verify a fresh copy.")


class StorageSettings:
    """A saved path affects future launches and never swaps a live database."""

    def __init__(
        self, project: str, checkout: Path, active_root: Path, *,
        local_editable: bool = True, protected_paths: tuple[Path, ...] = (),
    ):
        self.project = project
        self.checkout = Path(checkout).resolve()
        self.active = Path(active_root).resolve()
        self.editable = local_editable
        self.protected_paths = protected_paths
        self.local_file = self.checkout / _POINTERS[project]
        self.backup_file = self.checkout / f".{project.lower()}-backup-root"

    def _paths(self, roots: list[Path]) -> tuple[Path, Path]:
        local = _pointer(self.local_file, self.active) if self.editable else self.active
        fallback = roots[0] if roots else Path.home()
        return local, _pointer(self.backup_file, fallback / "Backups/ProjectStorage")

    def _backup_available(self, folder: Path, local: Path) -> bool:
        if not _usable(folder) or folder.resolve() != folder:
            return False
        # Launch overrides must not unprotect the next normal launch's data.
        saved = _pointer(self.local_file, self.active)
        protected = {self.checkout, self.active, local, saved, *self.protected_paths}
        if _inside_protected_tree(folder, list(protected)):
            return False
        # Check the reverse direction too, including case aliases on macOS.
        parents = {parent for root in protected for parent in root.resolve().parents}
        return not any(parent.exists() and folder.samefile(parent) for parent in parents)

    def _validate_local(self, folder: Path, roots: list[Path]) -> None:
        if not self.editable:
            raise StorageError("The launch environment controls the local folder.")
        home = Path.home()
        blocked = [self.checkout, home / "Library/CloudStorage", home / "Library/Mobile Documents",
                   home / "Desktop", home / "Documents", home / "Dropbox",
                   home / "Library/Application Support/ProjectStorage", *roots]
        if (any(folder.is_relative_to(p) for p in blocked) or folder.resolve() != folder
                or not _usable(folder) or _inside_protected_tree(folder, blocked)):
            raise StorageError("Choose a writable local folder outside checkouts and sync folders.")
        if any(not _usable(folder / name) for name in _FOLDERS[self.project]):
            raise StorageError("Choose the migrated folder containing all required data directories.")
        checked = False
        for name, tables, app_id in _DATABASES[self.project]:
            if self.project == "agenticContext" and not (self.active / name).exists():
                continue
            _check_database(folder / name, tables, app_id)
            checked = True
        if not checked and not any(
            not p.name.startswith(".") and not p.is_symlink()
            for p in (folder / "local_store").iterdir()
        ):
            raise StorageError("Select a populated local store.")

    @staticmethod
    def browse(value: str) -> dict:
        """Return one level of directory names without opening files or saving a path."""
        try:
            # Only the explicit Home action may change the requested destination.
            folder = Path.home() if value == "" else _absolute(value)
            folder = folder.resolve(strict=True)
            items = [
                {"name": child.name, "path": str(child)}
                for child in folder.iterdir()
                if not child.is_symlink() and child.is_dir()
            ]
            return {
                "path": str(folder),
                "parent": str(folder.parent) if folder.parent != folder else "",
                "directories": sorted(items, key=lambda item: item["name"].casefold()),
            }
        except (OSError, StorageError) as exc:
            raise StorageError("Cannot browse this folder.") from exc

    def read(self) -> dict:
        try:
            with _LOCK:
                roots = _onedrive_roots()
                local, backup = self._paths(roots)
                try:
                    available = self._backup_available(backup, local)
                    files = _archives(backup, self.project) if available else []
                except OSError:
                    available, files = False, []
                return {
                    "local_root": str(local),
                    "active_root": str(self.active),
                    "backup_root": str(backup),
                    "restart_required": local != self.active,
                    "local_editable": self.editable,
                    "backup_available": available,
                    "snapshot_count": len(files),
                    "latest_snapshot": files[0] if files else "",
                }
        except (OSError, UnicodeError) as exc:
            raise StorageError("Cannot read the saved storage paths.") from exc

    def save(self, local_root: str, backup_root: str) -> dict:
        local, backup = _absolute(local_root), _absolute(backup_root)
        try:
            with _LOCK:
                roots = _onedrive_roots()
                prior, old_backup = self._paths(roots)
                if local != self.active:
                    self._validate_local(local, roots)
                if not self._backup_available(backup, local):
                    raise StorageError(
                        "Choose a writable backup folder separate from the project and local data."
                    )
                if local != self.active:
                    _verify_copy(self.active, local, self.project)
                changes = {}
                if old_backup != backup or not self.backup_file.exists():
                    changes[self.backup_file] = backup
                if local != prior:
                    legacy = self.checkout / "private" if self.project == "neoMe" else self.checkout
                    changes[self.local_file] = None if local == legacy else local
                _store(changes)
                return self.read()
        except (OSError, UnicodeError) as exc:
            raise StorageError("Cannot save storage paths. Check folder access and try again.") from exc
