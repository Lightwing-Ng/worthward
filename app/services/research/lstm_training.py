"""Durable local LSTM training launch and history service.

Code version: v0.11.1

The browser action trains exactly the submitted form state so the completed
configuration can be observed in LSTM Price Field. Genetic search remains an
independent CLI workflow.

This service owns only compute-job metadata. Market data and investment stores
remain outside its write boundary.
"""

from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import re
import secrets
import signal
import subprocess
import sys
import tempfile
from typing import Any, Mapping

from app.core.config import PERIOD_OFFSETS
from app.infrastructure.compute_jobs import (
    assign_daily_run_identifiers,
    compute_workspace_lock,
    matching_run_directories,
    project_compute_workspace_root,
    read_json_object,
    summarize_training_progress,
    write_json_atomic,
)
from app.infrastructure.storage import has_valid_ticker_format, normalize_ticker
from scripts import lstm_ga_tune as ga_runner


PROJECT_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_DURATION_SECONDS = ga_runner.DEFAULT_DURATION_SECONDS
DEFAULT_POPULATION_SIZE = ga_runner.DEFAULT_POPULATION_SIZE
EXACT_TRAINING_OBJECTIVE = "direction"
MAX_WORKERS = ga_runner.MAX_WORKERS
RUN_ID_PATTERN = re.compile(r"^lstm-ga-[a-f0-9]{24}$")
ACTIVE_STATUSES = frozenset({"starting", "running"})


class LstmTrainingConflict(RuntimeError):
    """Raised when the requested ticker already has an active training run."""


class LstmTrainingManager:
    """Launch and inspect one project's durable LSTM tuning runs."""

    def __init__(self, state_root: Path | str | None = None) -> None:
        self._state_root_override = Path(state_root).expanduser().resolve() if state_root else None

    def list_runs(self) -> list[dict[str, Any]]:
        workspace_root = self._workspace_root()
        if not workspace_root.is_dir():
            return []
        runs = [
            self._read_run(state_dir)
            for state_dir in matching_run_directories(
                workspace_root,
                RUN_ID_PATTERN,
            )
        ]
        # Include recoverable archives when numbering, so deleting a run never renames its siblings.
        archived = workspace_root / ".deleted"
        assign_daily_run_identifiers(
            runs,
            [
                self._read_run(path)
                for path in matching_run_directories(
                    archived,
                    RUN_ID_PATTERN,
                )
            ],
            group_fields=("ticker",),
        )
        return sorted(
            runs,
            key=lambda item: str(item.get("started_at") or item.get("created_at") or ""),
            reverse=True,
        )

    def start(self, ticker: str, period: str, params: object = None, *, interval: str = "", configuration: object = None) -> dict[str, Any]:
        normalized_ticker = self._normalize_ticker(ticker)
        normalized_period = self._normalize_period(period)
        normalized_interval = ga_runner.validate_training_interval(interval)
        selected_params = ga_runner.validate_selected_params(params)
        settings = ga_runner.validate_training_configuration(configuration)
        workspace_root = self._workspace_root()
        workspace_root.mkdir(parents=True, exist_ok=True)
        if workspace_root.is_symlink():
            raise ValueError("Invalid LSTM training workspace.")

        with compute_workspace_lock(workspace_root / "workspace.lock"):
            if any(
                run.get("ticker") == normalized_ticker
                and run.get("status") in ACTIVE_STATUSES
                for run in self.list_runs()
            ):
                raise LstmTrainingConflict(
                    f"LSTM training is already running for {normalized_ticker}."
                )

            seed = self._unique_seed(
                normalized_ticker,
                normalized_period,
                selected_params,
                normalized_interval,
                settings,
            )
            args = self._build_runner_args(
                normalized_ticker,
                normalized_period,
                seed,
            )
            args.selected_params = selected_params
            args.base_params = None
            args.objective = EXACT_TRAINING_OBJECTIVE
            args.interval = normalized_interval
            args.configuration = settings
            spec = ga_runner.build_request_spec(args)
            paths = ga_runner.build_run_paths(args, spec)
            paths.state.mkdir(parents=True, exist_ok=False)
            command = [
                sys.executable,
                str(PROJECT_ROOT / "scripts" / "lstm_ga_tune.py"),
                "--ticker",
                normalized_ticker,
                "--period",
                normalized_period,
                "--interval",
                normalized_interval,
                "--duration-seconds",
                str(DEFAULT_DURATION_SECONDS),
                "--population-size",
                str(DEFAULT_POPULATION_SIZE),
                "--max-workers",
                str(args.max_workers),
                "--ga-seed",
                str(seed),
                "--state-root",
                str(paths.root),
                "--selected-params",
                json.dumps(selected_params, sort_keys=True, allow_nan=False),
                "--objective",
                EXACT_TRAINING_OBJECTIVE,
                "--configuration",
                json.dumps(settings, sort_keys=True, allow_nan=False),
                "--prepared-request",
                str(paths.request),
            ]
            self._write_json(paths.request, spec)
            log_handle = paths.log.open("a", encoding="utf-8")
            try:
                process = subprocess.Popen(
                    command,
                    cwd=str(PROJECT_ROOT),
                    stdin=subprocess.DEVNULL,
                    stdout=log_handle,
                    stderr=subprocess.STDOUT,
                    start_new_session=True,
                )
            except Exception:
                log_handle.close()
                self._remove_empty_state(paths.state)
                raise
            finally:
                if not log_handle.closed:
                    log_handle.close()

            self._write_json(paths.state / "launch.sqlite3", {
                "schema": 1,
                "run_id": paths.state.name,
                "pid": process.pid,
                "started_at": datetime.now(timezone.utc).isoformat(),
                "ticker": normalized_ticker,
                "period": normalized_period,
                "interval": normalized_interval,
                "ga_seed": seed,
                "selected_params": selected_params,
                "objective": EXACT_TRAINING_OBJECTIVE,
                "configuration": settings,
            })
            return {
                **self._read_run(paths.state),
                "status": "starting",
                "active": True,
            }

    def record_completed_backtest(
        self,
        ticker: str,
        period: str,
        params: object,
        *,
        interval: str,
        configuration: object,
        presentation: object,
        started_at: str | None = None,
        replayed_run_id: str | None = None,
    ) -> dict[str, Any] | None:
        """Publish actual inline LSTM training once per data/configuration identity."""
        if not isinstance(presentation, Mapping):
            return None
        device = presentation.get("device")
        fingerprint = str(presentation.get("fingerprint") or "")
        data_keys = presentation.get("data_keys")
        if (
            presentation.get("schema") != "lstm-price-field/v1"
            or not isinstance(device, Mapping)
            or type(device.get("origins_trained")) is not int
            or device["origins_trained"] <= 0
            or not re.fullmatch(r"[a-f0-9]{64}", fingerprint)
            or not isinstance(data_keys, list)
            or not data_keys
        ):
            return None
        try:
            dates = [datetime.fromisoformat(value).date().isoformat() for value in data_keys]
        except (TypeError, ValueError):
            return None
        if dates != sorted(set(dates)):
            return None
        normalized_ticker = self._normalize_ticker(ticker)
        normalized_period = self._normalize_period(period)
        normalized_interval = ga_runner.validate_training_interval(interval)
        required_params = {
            definition.key
            for definition in ga_runner.LSTMPriceFieldStrategy().get_parameter_definitions()
        }
        if not isinstance(params, dict) or not required_params.issubset(params):
            raise ValueError("Completed Backtest training requires its complete parameter configuration.")
        selected_params = ga_runner.validate_selected_params(params)
        settings = ga_runner.validate_training_configuration(configuration)
        exact_settings = ga_runner.validate_training_configuration({
            **settings, "range": "exact", "from": dates[0], "to": dates[-1],
        })
        spec = {
            "schema": 1,
            "source": "backtest",
            "ticker": normalized_ticker,
            "period": normalized_period,
            "interval": normalized_interval,
            "selected_params": selected_params,
            "configuration": exact_settings,
            "objective": EXACT_TRAINING_OBJECTIVE,
            "model_version": presentation.get("model_version"),
            "snapshot_fingerprint": fingerprint,
        }
        # Timing and backend probe details must not produce another row on refresh.
        digest = hashlib.sha256(json.dumps(
            spec, sort_keys=True, separators=(",", ":"), allow_nan=False,
        ).encode("utf-8")).hexdigest()[:24]
        run_id = f"lstm-ga-{digest}"
        completed_at = datetime.now(timezone.utc).isoformat()
        if started_at is not None:
            started = datetime.fromisoformat(started_at)
            if started.tzinfo is None:
                raise ValueError("Backtest training start time must include a time zone.")
            started_at = started.astimezone(timezone.utc).isoformat()
        diagnostics = presentation.get("diagnostics")
        best = {
            "params": selected_params,
            "device": dict(device),
            "full": dict(diagnostics) if isinstance(diagnostics, Mapping) else {},
        }
        artifacts = {
            "request.sqlite3": spec,
            "snapshot.sqlite3": {
                "ticker": normalized_ticker, "interval": normalized_interval,
                "start": dates[0], "end": dates[-1], "fingerprint": fingerprint,
            },
            "status.sqlite3": {
                "status": "completed", "phase": "completed",
                "started_at": started_at or completed_at,
                "updated_at": completed_at, "completed_at": completed_at,
                "evaluated": 1,
            },
            "result.sqlite3": {
                "status": "completed", "completed_at": completed_at,
                "evaluated": 1, "best": best,
            },
        }
        workspace_root = self._workspace_root()
        if workspace_root.is_symlink():
            raise ValueError("Invalid LSTM training workspace.")
        workspace_root.mkdir(parents=True, exist_ok=True)
        with compute_workspace_lock(workspace_root / "workspace.lock"):
            if isinstance(replayed_run_id, str) and RUN_ID_PATTERN.fullmatch(replayed_run_id):
                replayed_state = workspace_root / replayed_run_id
                if (
                    replayed_state.is_dir()
                    and not replayed_state.is_symlink()
                    and replayed_state.resolve().parent == workspace_root.resolve()
                ):
                    try:
                        replayed = self._read_run(replayed_state)
                    except (OSError, TypeError, ValueError):
                        replayed = {}
                    expected_configuration = {
                        **exact_settings,
                        "ticker": normalized_ticker,
                        "period": normalized_period,
                        "interval": normalized_interval,
                        "strategy": "lstm-price-field",
                        "params": selected_params,
                    }
                    if (
                        replayed.get("status") == "completed"
                        and replayed.get("configuration") == expected_configuration
                    ):
                        return replayed
            state = workspace_root / run_id
            archived = workspace_root / ".deleted"
            if archived.is_symlink() or state.is_symlink():
                raise ValueError("Invalid LSTM training history path.")
            # A user's deletion remains authoritative across reloads and restarts.
            if (archived / run_id).exists() or (archived / run_id).is_symlink():
                return None
            if state.exists():
                if not state.is_dir():
                    raise ValueError("Invalid LSTM training history path.")
                return self._read_run(state)
            # Readers see either no entry or all completed evidence together.
            with tempfile.TemporaryDirectory(prefix=".lstm-backtest-", dir=workspace_root) as temporary:
                staging = Path(temporary)
                for name, payload in artifacts.items():
                    self._write_json(staging / name, payload)
                staging.rename(state)
            return self._read_run(state)

    def stop(self, run_id: str) -> dict[str, Any]:
        paths = self._paths_for_run_id(run_id)
        run = self._read_run(paths.state)
        if run.get("status") not in ACTIVE_STATUSES:
            return run
        request = self._read_json(paths.request) or self._read_json(paths.state / "launch.sqlite3")
        pid = self._run_pid(run)
        if not pid or not self._process_matches(pid, request):
            return {**run, "status": "stale", "active": False}
        try:
            if hasattr(os, "killpg"):
                os.killpg(pid, signal.SIGTERM)
            else:
                os.kill(pid, signal.SIGTERM)
        except ProcessLookupError:
            return {**run, "status": "stale", "active": False}
        except PermissionError as exc:
            raise RuntimeError("The LSTM training process could not be terminated.") from exc
        return {**run, "status": "stopping", "active": True}

    def delete(self, run_id: str) -> dict[str, Any]:
        """Recoverably archive one inactive compute run; never touch market stores."""
        paths = self._paths_for_run_id(run_id)
        if self._read_run(paths.state)["active"]:
            raise LstmTrainingConflict("Stop training before deleting this run.")
        if paths.lock.is_symlink():
            raise ValueError("Invalid training lock path.")
        archive = self._workspace_root() / ".deleted"
        if archive.is_symlink():
            raise ValueError("Invalid training archive path.")
        archive.mkdir(exist_ok=True)
        destination = archive / paths.state.name
        if destination.exists():
            raise LstmTrainingConflict("A recoverable archive already exists for this run.")
        with ga_runner._run_lock(paths.lock):
            if self._read_run(paths.state)["active"]:
                raise LstmTrainingConflict("Stop training before deleting this run.")
            # A held POSIX lock travels with the directory. Windows holds open files in place.
            if os.name != "nt":
                paths.state.rename(destination)
        if os.name == "nt":
            paths.state.rename(destination)
        return {"id": paths.state.name, "deleted": True, "recoverable": True}

    def _state_root(self) -> Path:
        if self._state_root_override is not None:
            return self._state_root_override
        configured = os.environ.get("WORTHWARD_COMPUTE_ROOT", "").strip()
        if configured:
            return Path(configured).expanduser().resolve()
        return Path.home() / "Library" / "Application Support" / "Worthward" / "compute-jobs"

    def _workspace_root(self) -> Path:
        return project_compute_workspace_root(
            self._state_root(),
            PROJECT_ROOT,
        )

    def _paths_for_run_id(self, run_id: str) -> ga_runner.RunPaths:
        if not RUN_ID_PATTERN.fullmatch(str(run_id).strip()):
            raise ValueError("Invalid LSTM training run identifier.")
        state = self._workspace_root() / str(run_id).strip()
        if state.is_symlink() or not state.is_dir() or state.resolve().parent != self._workspace_root().resolve():
            raise ValueError("The requested LSTM training run was not found.")
        return ga_runner.RunPaths(
            root=self._state_root(),
            state=state,
            request=state / "request.sqlite3",
            snapshot=state / "snapshot.sqlite3",
            checkpoint=state / "checkpoint.sqlite3",
            status=state / "status.sqlite3",
            baseline=state / "baseline.sqlite3",
            evaluations=state / "evaluations.sqlite3",
            leaderboard=state / "leaderboard.sqlite3",
            result=state / "result.sqlite3",
            log=state / "run.log",
            lock=state / "run.lock",
        )

    def _build_runner_args(self, ticker: str, period: str, seed: int) -> argparse.Namespace:
        return argparse.Namespace(
            ticker=ticker,
            period=period,
            interval="1d",
            duration_seconds=DEFAULT_DURATION_SECONDS,
            population_size=DEFAULT_POPULATION_SIZE,
            max_workers=min(MAX_WORKERS, max(1, (os.cpu_count() or 2) - 2)),
            ga_seed=seed,
            state_root=str(self._state_root()),
            offline=False,
            resume=False,
            selected_params=None,
            base_params=None,
            objective=EXACT_TRAINING_OBJECTIVE,
            configuration=None,
            final_reserve_seconds=None,
            rescore_backends=None,
            snapshot_file=None,
        )

    def _unique_seed(self, ticker: str, period: str, params=None, interval="1d", configuration=None) -> int:
        for _ in range(8):
            seed = secrets.randbelow(1_000_000_000)
            args = self._build_runner_args(ticker, period, seed)
            args.selected_params = params
            args.base_params = None
            args.objective = EXACT_TRAINING_OBJECTIVE
            args.interval = interval
            args.configuration = configuration
            spec = ga_runner.build_request_spec(args)
            if not ga_runner.build_run_paths(args, spec).state.exists():
                return seed
        raise RuntimeError("Unable to allocate a unique LSTM training run.")

    def _read_run(self, state: Path) -> dict[str, Any]:
        request = self._read_json(state / "request.sqlite3")
        status = self._read_json(state / "status.sqlite3")
        launch = self._read_json(state / "launch.sqlite3")
        identity = request or launch
        result = self._read_json(state / "result.sqlite3")
        if not request and isinstance(result.get("request"), dict):
            request = result["request"]
        ticker = str(status.get("ticker") or request.get("ticker") or launch.get("ticker") or "")
        period = str(status.get("period") or request.get("period") or launch.get("period") or "")
        stored_status = str(status.get("status") or "").strip()
        pid = self._run_pid({**launch, **status})
        if stored_status in ACTIVE_STATUSES:
            effective_status = stored_status if self._process_matches(pid, identity) else "stale"
        elif stored_status:
            effective_status = stored_status
        elif pid and self._process_matches(pid, identity):
            effective_status = "starting"
        else:
            effective_status = "unknown"
        progress = self._progress_summary(status, effective_status)
        completion_error = None
        if effective_status == "completed":
            if not result or result.get("status", "completed") != "completed":
                completion_error = "The training run has no durable completed result."
            elif progress["percent"] != 100.0:
                completion_error = "The completed training result conflicts with its measured progress."
            if completion_error:
                effective_status = "failed_closed"
                progress = self._progress_summary(status, effective_status)
        launch_error = None
        if effective_status in {"unknown", "stale"} and launch:
            launch_error = self._launch_error(state)
            if launch_error:
                effective_status = "failed_closed"
        best = result.get("best") if isinstance(result.get("best"), Mapping) else status.get("best")
        if not isinstance(best, Mapping):
            best = None
        snapshot = self._read_json(state / "snapshot.sqlite3") if result else {}
        interval = request.get("interval") or launch.get("interval") or snapshot.get("interval")
        if not interval and request.get("runner_version") in {"v0.1.0", "v0.2.0"}:
            interval = "1d"  # These saved runner versions only supported daily data.
        configuration, configuration_error = self._saved_configuration(request, launch, snapshot, best, effective_status, interval)
        selected_params = request.get("selected_params", launch.get("selected_params"))
        base_params = request.get("base_params", launch.get("base_params"))
        source = str(request.get("source") or "")
        training_mode = (
            "backtest" if source == "backtest"
            else "exact" if isinstance(selected_params, Mapping)
            else "genetic"
        )
        objective = str(
            request.get("objective")
            or launch.get("objective")
            or (best or {}).get("objective")
            or "direction"
        )
        objective_label = {
            "crps": "CRPS skill vs baseline",
            "grid": "Complete-grid probability score",
            "probability": "One-step probability score",
            "direction": "Direction accuracy",
        }.get(objective, objective)
        crps_skill = (best or {}).get("validation_mean_crps_skill_pct")
        if type(crps_skill) not in (int, float) or not math.isfinite(crps_skill):
            crps_skill = None
        accuracy = None
        accuracy_label = "Holdout direction accuracy"
        if best:
            holdout = best.get("holdout")
            full = best.get("full")
            if source == "backtest" and isinstance(full, Mapping):
                accuracy_label = "Backtest direction accuracy"
                if full.get("direction_scored_points", 0) > 0:
                    accuracy = full.get("direction_hit_rate_pct")
            elif isinstance(holdout, Mapping) and holdout.get("direction_scored_points", 0) > 0:
                accuracy = holdout.get("direction_hit_rate_pct")
            elif best.get("holdout_median_hit_rate_pct") is not None:
                accuracy = best["holdout_median_hit_rate_pct"]
                accuracy_label = "Median holdout direction accuracy across seeds"
        if type(accuracy) not in (int, float) or not math.isfinite(accuracy) or not 0 <= accuracy <= 100:
            accuracy = None
        started_at = str(status.get("started_at") or launch.get("started_at") or "")
        updated_at = str(status.get("updated_at") or launch.get("started_at") or "")
        return {
            "id": state.name,
            "ticker": ticker,
            "period": period,
            "interval": interval,
            "configuration": configuration,
            "configuration_error": configuration_error,
            "requested_range": {"from": snapshot.get("start"), "to": snapshot.get("end")},
            "training_mode": training_mode,
            "source": source or "training",
            "objective": objective,
            "objective_label": objective_label,
            "crps_skill_pct": crps_skill,
            "crps_skill_label": "Mean validation CRPS skill vs baseline",
            "accuracy_pct": accuracy,
            "accuracy_label": accuracy_label,
            "device": best.get("device") if best else None,
            "status": effective_status,
            "phase": effective_status if completion_error else str(status.get("phase") or effective_status),
            "active": effective_status in ACTIVE_STATUSES,
            "pid": pid,
            "started_at": started_at,
            "updated_at": updated_at,
            "completed_at": "" if completion_error else str(result.get("completed_at") or status.get("completed_at") or ""),
            "elapsed_seconds": status.get("elapsed_seconds"),
            "duration_seconds": status.get("duration_seconds") or request.get("duration_seconds"),
            "generation": status.get("generation"),
            "evaluated": status.get("evaluated") or result.get("evaluated"),
            "best": self._best_summary(best),
            "selected_params": selected_params,
            "base_params": base_params,
            "result_available": (state / "result.sqlite3").is_file(),
            "progress": progress,
            "files": self._training_files(state),
            "error": str(status.get("error") or completion_error or launch_error or "") or None,
        }

    @staticmethod
    def _launch_error(state: Path) -> str:
        """Expose bounded worker startup errors without changing saved evidence."""
        log = state / "run.log"
        if log.is_file() and not log.is_symlink():
            with log.open("rb") as handle:
                handle.seek(max(0, log.stat().st_size - 4096))
                for line in reversed(handle.read().decode("utf-8", errors="replace").splitlines()):
                    if line.startswith("lstm_ga_tune failed:"):
                        return line[:1000]
        return "Training worker exited before recording a result. Open run.log for details."

    @staticmethod
    def _saved_configuration(request, launch, snapshot, best, status, interval):
        if status != "completed" or not best:
            return None, "No completed configuration is available for this run."
        params = LstmTrainingManager._representative_params(best)
        definitions = ga_runner.LSTMPriceFieldStrategy().get_parameter_definitions()
        if not isinstance(params, dict) or not {item.key for item in definitions}.issubset(params):
            return None, "This legacy aggregate has no complete single-seed configuration."
        try:
            selected = ga_runner.validate_selected_params(params)
            settings = ga_runner.validate_training_configuration(request.get("configuration", launch.get("configuration")))
            # Freeze the actual scored data window, including listing/holiday boundaries.
            # The original requested period and bounds remain available separately.
            rows = snapshot.get("visible_rows") or []
            dates = sorted(date for row in rows if isinstance(row, dict)
                           if (date := str(row.get("Date", ""))[:10]))
            exact = ga_runner.validate_training_configuration({
                **settings, "range": "exact",
                "from": dates[0] if dates else snapshot.get("start"),
                "to": dates[-1] if dates else snapshot.get("end"),
            })
            ticker = LstmTrainingManager._normalize_ticker(request.get("ticker") or snapshot.get("ticker"))
            period = LstmTrainingManager._normalize_period(request.get("period") or snapshot.get("period"))
            frequency = ga_runner.validate_training_interval(interval)
        except (TypeError, ValueError):
            return None, "The saved configuration is incomplete or no longer supported."
        return {**exact, "ticker": ticker, "period": period, "interval": frequency,
                "strategy": "lstm-price-field", "params": selected}, None

    @staticmethod
    def _representative_params(best: Mapping[str, Any]) -> object:
        """Choose seed 42 from a complete robust winner for browser replay."""
        params = best.get("params")
        definitions = ga_runner.LSTMPriceFieldStrategy().get_parameter_definitions()
        required = {item.key for item in definitions}
        if isinstance(params, dict) and required.issubset(params):
            return params
        seed_results = best.get("seed_results")
        if not isinstance(seed_results, list):
            return params
        for result in seed_results:
            candidate = result.get("params") if isinstance(result, Mapping) else None
            if (
                isinstance(candidate, dict)
                and candidate.get("lstm_seed") == ga_runner.ROBUST_SEEDS[0]
                and required.issubset(candidate)
            ):
                return candidate
        return params

    @staticmethod
    def _progress_summary(status: Mapping[str, Any], effective_status: str) -> dict[str, Any]:
        return summarize_training_progress(status.get("progress"), finished=effective_status == "completed")

    @staticmethod
    def _training_files(state: Path) -> list[dict[str, Any]]:
        """Expose existing artifact names and sizes, never arbitrary paths or contents."""
        files = []
        for name in (
            "request.sqlite3", "snapshot.sqlite3", "checkpoint.sqlite3", "baseline.sqlite3",
            "evaluations.sqlite3", "leaderboard.sqlite3", "result.sqlite3", "status.sqlite3", "run.log",
        ):
            path = state / name
            try:
                if not path.is_symlink() and path.is_file():
                    files.append({"name": name, "size_bytes": path.stat().st_size})
            except OSError:
                continue
        return files

    def _process_matches(self, pid: int | None, request: Mapping[str, Any]) -> bool:
        if not pid or pid <= 0:
            return False
        seed = str(request.get("ga_seed") or "").strip()
        if not seed:
            return False
        try:
            command_args = ["ps", "-p", str(pid), "-o", "command="]
            if os.name == "nt":
                command_args = ["powershell", "-NoProfile", "-NonInteractive", "-Command",
                                f"(Get-CimInstance Win32_Process -Filter 'ProcessId = {int(pid)}').CommandLine"]
            result = subprocess.run(
                command_args,
                check=False,
                capture_output=True,
                text=True,
                timeout=1,
            )
        except (OSError, subprocess.SubprocessError):
            return False
        command = result.stdout or ""
        return "lstm_ga_tune.py" in command and bool(re.search(
            rf"(?:^|\s)--ga-seed(?:=|\s+){re.escape(seed)}(?:\s|$)", command,
        ))

    @staticmethod
    def _run_pid(values: Mapping[str, Any]) -> int | None:
        try:
            pid = int(values.get("pid") or 0)
        except (TypeError, ValueError):
            return None
        return pid if pid > 0 else None

    @staticmethod
    def _normalize_ticker(ticker: str) -> str:
        normalized = normalize_ticker(ticker)
        if not has_valid_ticker_format(normalized):
            raise ValueError("Enter a valid ticker before starting LSTM training.")
        return normalized

    @staticmethod
    def _normalize_period(period: str) -> str:
        normalized = str(period or "").strip().lower()
        if normalized not in PERIOD_OFFSETS:
            raise ValueError("Select a supported backtest period before starting LSTM training.")
        return normalized

    @staticmethod
    def _best_summary(best: Mapping[str, Any] | None) -> dict[str, Any] | None:
        if not best:
            return None
        allowed = (
            "holdout_median_hit_rate_pct",
            "holdout_min_hit_rate_pct",
            "holdout_median_coverage_pct",
            "validation_median_probability_score_pct",
            "validation_mean_crps_skill_pct",
            "validation_crps_skill_std_pct",
            "fitness",
        )
        summary = {key: best.get(key) for key in allowed if best.get(key) is not None}
        params = best.get("params")
        if isinstance(params, Mapping):
            summary["params"] = {
                str(key): value
                for key, value in params.items()
                if str(key) in {
                    "training_window",
                    "chip_window",
                    "lstm_lookback",
                    "lstm_hidden_size",
                    "lstm_epochs",
                    "lstm_learning_rate",
                }
                and isinstance(value, (str, int, float, bool))
            }
        return summary

    @staticmethod
    def _read_json(path: Path) -> dict[str, Any]:
        return read_json_object(path)

    @staticmethod
    def _write_json(path: Path, payload: Mapping[str, Any]) -> None:
        write_json_atomic(path, payload, compact=True)

    @staticmethod
    def _remove_empty_state(state: Path) -> None:
        try:
            if state.is_dir() and not any(state.iterdir()):
                state.rmdir()
        except OSError:
            pass
