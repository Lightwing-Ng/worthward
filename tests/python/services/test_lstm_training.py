"""Tests for the durable web-managed LSTM training runs. Code version: v0.11.1."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
from copy import deepcopy
import json
from pathlib import Path
from threading import Event
from types import SimpleNamespace

import numpy as np
import pandas as pd
import pytest

from app.infrastructure.compute_jobs import project_compute_workspace_root
from app.core.object_sqlite import read_structured_object, write_structured_object
from app.services.research import lstm_training
from app.web.request_security import INVESTMENT_CSRF_SESSION_KEY
from scripts import lstm_ga_tune as ga_runner
from strategies.price_field.lstm_compute import LstmBackend
from tests.factories.market import ohlc_frame_for_dates


def _run_paths(manager: lstm_training.LstmTrainingManager, tmp_path: Path, seed: int = 42):
    args = manager._build_runner_args("NVDA", "1y", seed)
    spec = ga_runner.build_request_spec(args)
    paths = ga_runner.build_run_paths(args, spec)
    paths.state.mkdir(parents=True)
    return paths, spec


def _write_json(path: Path, payload: dict[str, object]) -> None:
    write_structured_object(path, payload)


def _completed_case(manager, tmp_path, seed=42, started="2026-09-04T00:00:00Z"):
    paths, spec = _run_paths(manager, tmp_path, seed)
    # A saved customization remains disabled even when the startup profile enables it.
    params = ga_runner.validate_selected_params({
        "use_broker_holding": True, "use_turnover": False, "lstm_seed": 17,
    })
    spec.update({"selected_params": params, "configuration": {
        "initial_capital": 25000, "reinvest_dividends": True, "stop_loss": False,
    }})
    _write_json(paths.request, spec)
    _write_json(paths.snapshot, {"ticker": "NVDA", "start": "2025-09-04", "end": "2026-09-04", "interval": "1d"})
    _write_json(paths.status, {"status": "completed", "started_at": started})
    _write_json(paths.result, {"status": "completed", "best": {
        "params": params, "holdout": {"direction_scored_points": 20, "direction_hit_rate_pct": 65.0},
    }})
    return paths


def test_training_ticker_normalization_reuses_canonical_storage_contract(tmp_path):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    assert manager._normalize_ticker("BRK.B") == "BRK-B"
    assert manager._normalize_ticker("META.US") == "META"


def test_runner_and_manager_share_the_project_workspace_root(tmp_path, pytestconfig):
    checkout_root = pytestconfig.rootpath.resolve()
    assert lstm_training.PROJECT_ROOT == checkout_root
    assert ga_runner.PROJECT_ROOT == checkout_root
    assert Path(ga_runner.__file__).resolve() == checkout_root / "scripts/lstm_ga_tune.py"
    manager = lstm_training.LstmTrainingManager(tmp_path)
    args = manager._build_runner_args("NVDA", "1y", 42)
    spec = ga_runner.build_request_spec(args)
    paths = ga_runner.build_run_paths(args, spec)
    expected_workspace = project_compute_workspace_root(
        tmp_path,
        checkout_root,
    )

    assert manager._workspace_root() == expected_workspace
    assert paths.state.parent == expected_workspace


def test_history_exposes_complete_exact_configuration_and_measured_score(tmp_path):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    _completed_case(manager, tmp_path)
    run = manager.list_runs()[0]
    config = run["configuration"]
    assert run["accuracy_pct"] == 65.0
    assert run["identifier"] == "260904(01)"
    assert config["ticker"] == "NVDA"
    assert config["range"] == "exact"
    assert (config["from"], config["to"], config["interval"]) == ("2025-09-04", "2026-09-04", "1d")
    assert config["initial_capital"] == 25000
    assert config["reinvest_dividends"] is True
    assert config["stop_loss"] is False
    assert config["params"]["lstm_seed"] == 17
    assert config["params"]["use_broker_holding"] is True
    assert len(config["params"]) == 46
    assert config["params"]["use_turnover"] is False
    assert config["params"]["use_momentum_60d"] is False
    assert run["training_mode"] == "exact"


def test_delete_is_recoverable_and_does_not_renumber_survivors(tmp_path):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    first = _completed_case(manager, tmp_path)
    second = _completed_case(manager, tmp_path, 43, "2026-09-04T01:00:00Z")
    original = first.result.read_bytes()
    outcome = manager.delete(first.state.name)
    assert outcome["recoverable"] is True
    assert not first.state.exists()
    assert (manager._workspace_root() / ".deleted" / first.state.name / "result.sqlite3").read_bytes() == original
    assert [(run["id"], run["identifier"]) for run in manager.list_runs()] == [(second.state.name, "260904(02)")]


def test_delete_rejects_active_locked_and_symlink_runs(tmp_path, monkeypatch):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    paths = _completed_case(manager, tmp_path)
    _write_json(paths.status, {"status": "running", "pid": 321})
    monkeypatch.setattr(manager, "_process_matches", lambda *_args: True)
    with pytest.raises(lstm_training.LstmTrainingConflict, match="Stop training"):
        manager.delete(paths.state.name)
    _write_json(paths.status, {"status": "completed"})
    with ga_runner._run_lock(paths.lock), pytest.raises(RuntimeError, match="run lock"):
        manager.delete(paths.state.name)
    target = tmp_path / "protected"
    target.mkdir()
    link = manager._workspace_root() / ("lstm-ga-" + "f" * 24)
    link.symlink_to(target, target_is_directory=True)
    with pytest.raises(ValueError):
        manager.delete(link.name)
    assert target.exists() and paths.result.exists()
    assert len(manager.list_runs()) == 1


def test_legacy_aggregate_and_missing_snapshot_never_invent_configuration(tmp_path):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    paths = _completed_case(manager, tmp_path)
    saved = read_structured_object(paths.result)
    del saved["best"]["params"]["lstm_seed"]
    _write_json(paths.result, saved)
    run = manager.list_runs()[0]
    assert run["configuration"] is None
    assert "single-seed" in run["configuration_error"]
    assert run["accuracy_pct"] == 65.0


def test_history_restores_actual_data_dates_without_erasing_requested_period(tmp_path):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    paths = _completed_case(manager, tmp_path)
    snapshot = read_structured_object(paths.snapshot)
    snapshot["visible_rows"] = [{"Date": "2026-04-02T00:00:00"}, {"Date": "2026-09-03T00:00:00"}]
    _write_json(paths.snapshot, snapshot)
    run = manager.list_runs()[0]
    assert run["configuration"]["from"] == "2026-04-02"
    assert run["configuration"]["to"] == "2026-09-03"
    assert run["configuration"]["period"] == "1y"
    assert run["requested_range"] == {"from": "2025-09-04", "to": "2026-09-04"}


def test_delete_endpoint_requires_csrf_and_delegates_one_id(client, monkeypatch):
    assert client.post("/api/lstm-training/delete", json={"run_id": "a"}).status_code == 403
    token = "c" * 32
    with client.session_transaction() as session:
        session[INVESTMENT_CSRF_SESSION_KEY] = token
    called = []
    def archive(_manager, run_id):
        called.append(run_id)
        return {"id": run_id, "recoverable": True}
    monkeypatch.setattr(lstm_training.LstmTrainingManager, "delete", archive)
    response = client.post("/api/lstm-training/delete", json={"run_id": "lstm-ga-" + "a" * 24}, headers={
        "Origin": "http://localhost", "Sec-Fetch-Site": "same-origin", "X-CSRF-Token": token,
    })
    assert response.status_code == 200
    assert called == ["lstm-ga-" + "a" * 24]
    assert response.json["recoverable"] is True


def test_training_configuration_validates_exact_dates_and_settings():
    config = ga_runner.validate_training_configuration({"range": "exact", "from": "2025-09-04", "to": "2026-09-04", "initial_capital": 23000})
    assert config["from"] == "2025-09-04"
    assert config["initial_capital"] == 23000
    for value in ({"initial_capital": "nan"}, {"range": "exact", "from": "2026-09-04", "to": "2025-09-04"}, {"stop_loss": "maybe"}):
        with pytest.raises(ValueError):
            ga_runner.validate_training_configuration(value)


def test_web_launch_reservation_is_claimed_once_without_implicit_resume(tmp_path, monkeypatch):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    commands = []
    monkeypatch.setattr(manager, "_process_matches", lambda *_args: False)
    monkeypatch.setattr(lstm_training.subprocess, "Popen", lambda command, **_kwargs: commands.append(command) or SimpleNamespace(pid=123))
    run = manager.start("NVDA", "1y", {}, interval="1d")
    command = commands[0]
    args = ga_runner._build_parser().parse_args(command[2:])
    assert "--resume" not in command
    assert "--selected-params" in command
    assert "--base-params" not in command
    assert args.objective == "direction"
    assert args.duration_seconds == 36_000
    assert ga_runner.validate_selected_params(json.loads(args.selected_params)) == ga_runner.validate_selected_params({})
    assert ga_runner.build_request_spec(args)["minimum_training_seconds"] == 180
    assert Path(args.prepared_request).parent.name == run["id"]
    reached = []
    context = SimpleNamespace(objective="direction")
    monkeypatch.setattr(ga_runner, "_build_snapshot", lambda *_args: (context, {}))
    monkeypatch.setattr(
        ga_runner,
        "_run_selected_configuration",
        lambda _spec, paths, _context: reached.append(paths.state.name) or 0,
    )
    from scripts import lstm_runtime
    runtimes = []
    monkeypatch.setattr(
        lstm_runtime,
        "ensure_training_runtime",
        lambda backend, *_args: runtimes.append(backend),
    )
    assert ga_runner.main(command[2:]) == 0
    assert runtimes == [ga_runner.validate_selected_params({})["compute_backend"]]
    assert reached == [run["id"]]
    with pytest.raises(FileExistsError):
        ga_runner._run(args)
    args.prepared_request = None
    with pytest.raises(RuntimeError, match="use --resume"):
        ga_runner._run(args)


def test_concurrent_same_ticker_launches_share_one_admission_lock(
        tmp_path,
        monkeypatch,
) -> None:
    manager = lstm_training.LstmTrainingManager(tmp_path)
    popen_entered = Event()
    release_popen = Event()
    commands = []

    def launch(command, **_kwargs):
        commands.append(command)
        popen_entered.set()
        assert release_popen.wait(timeout=5)
        return SimpleNamespace(pid=123)

    monkeypatch.setattr(manager, "_process_matches", lambda *_args: True)
    monkeypatch.setattr(lstm_training.subprocess, "Popen", launch)
    executor = ThreadPoolExecutor(max_workers=2)
    try:
        first = executor.submit(manager.start, "NVDA", "1y", {}, interval="1d")
        assert popen_entered.wait(timeout=5)
        second = executor.submit(manager.start, "NVDA", "1y", {}, interval="1d")
        with pytest.raises(FuturesTimeoutError):
            second.result(timeout=0.1)
        release_popen.set()
        assert first.result(timeout=5)["status"] == "starting"
        with pytest.raises(lstm_training.LstmTrainingConflict):
            second.result(timeout=5)
    finally:
        release_popen.set()
        executor.shutdown(wait=True, cancel_futures=True)

    assert len(commands) == 1


@pytest.mark.parametrize("raw", ["", "{", "null", "[]", "false", '{"compute_backend":"invalid"}'])
def test_cli_rejects_invalid_selected_json_before_runtime_or_training(raw, monkeypatch):
    from scripts import lstm_runtime

    def forbidden(*_args):
        pytest.fail("Invalid parameters must not start runtime selection or training.")

    monkeypatch.setattr(lstm_runtime, "ensure_training_runtime", forbidden)
    monkeypatch.setattr(ga_runner, "_run", forbidden)
    assert ga_runner.main(["--selected-params", raw]) == 1


def test_startup_failure_is_reported_without_rewriting_saved_history(tmp_path, monkeypatch):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    paths, spec = _run_paths(manager, tmp_path)
    _write_json(paths.request, spec)
    _write_json(paths.state / "launch.sqlite3", {"pid": 123})
    paths.log.write_text("lstm_ga_tune failed: RuntimeError: worker startup failure\n")
    monkeypatch.setattr(manager, "_process_matches", lambda *_args: False)
    original = paths.log.read_bytes()
    run = manager._read_run(paths.state)
    assert run["status"] == "failed_closed"
    assert "worker startup failure" in run["error"]
    assert paths.log.read_bytes() == original
    assert not paths.status.exists()


def test_windows_process_identity_uses_cim_and_exact_seed(tmp_path, monkeypatch):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    calls = []
    command_line = "python lstm_ga_tune.py --ga-seed 420 --ticker NVDA"
    def process(command, **_kwargs):
        calls.append(command)
        return SimpleNamespace(stdout=command_line)
    monkeypatch.setattr(lstm_training, "os", SimpleNamespace(name="nt"))
    monkeypatch.setattr(lstm_training.subprocess, "run", process)
    assert not manager._process_matches(321, {"ga_seed": 42})
    assert manager._process_matches(321, {"ga_seed": 420})
    assert calls[0][:3] == ["powershell", "-NoProfile", "-NonInteractive"]
    assert "ProcessId = 321" in calls[0][-1]


def test_exact_training_cli_receives_dates_and_general_settings(tmp_path, monkeypatch):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    captured = []
    monkeypatch.setattr(manager, "_process_matches", lambda *_args: False)
    monkeypatch.setattr(lstm_training.subprocess, "Popen", lambda command, **_kwargs: captured.append(command) or SimpleNamespace(pid=123))
    config = {"range": "exact", "from": "2026-03-04", "to": "2026-07-14", "initial_capital": 25000, "stop_loss": False}
    run = manager.start("DRAM", "6mo", {}, interval="1d", configuration=config)
    sent = json.loads(captured[0][captured[0].index("--configuration") + 1])
    assert sent == ga_runner.validate_training_configuration(config)
    paths = manager._paths_for_run_id(run["id"])
    request = read_structured_object(paths.request)
    assert request["duration_seconds"] == 36_000
    assert request["minimum_training_seconds"] == 180
    assert request["objective"] == "direction"
    assert request["selected_params"] == ga_runner.validate_selected_params({})
    assert request["base_params"] is None
    assert request["configuration"] == sent


def test_list_runs_reads_terminal_history_without_touching_market_stores(tmp_path: Path) -> None:
    manager = lstm_training.LstmTrainingManager(tmp_path)
    paths, spec = _run_paths(manager, tmp_path)
    _write_json(paths.request, spec)
    _write_json(paths.status, {
        "status": "completed",
        "phase": "completed",
        "ticker": "NVDA",
        "period": "1y",
        "started_at": "2026-09-04T00:00:00+00:00",
        "updated_at": "2026-09-04T01:00:00+00:00",
        "elapsed_seconds": 3600,
        "generation": 4,
        "evaluated": 128,
        "best": {"holdout_median_hit_rate_pct": 58.25},
    })
    _write_json(paths.result, {
        "completed_at": "2026-09-04T01:00:00+00:00",
        "best": {"holdout_median_hit_rate_pct": 58.25},
    })

    runs = manager.list_runs()

    assert len(runs) == 1
    assert runs[0]["status"] == "completed"
    assert runs[0]["result_available"] is True
    assert runs[0]["best"] == {"holdout_median_hit_rate_pct": 58.25}
    assert runs[0]["progress"]["percent"] == 100
    assert {item["name"] for item in runs[0]["files"]} == {"request.sqlite3", "status.sqlite3", "result.sqlite3"}
    assert all(item["size_bytes"] > 0 for item in runs[0]["files"])


def test_start_uses_isolated_runner_process_and_returns_starting_run(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    manager = lstm_training.LstmTrainingManager(tmp_path)
    commands: list[list[str]] = []

    def fake_popen(command, **kwargs):
        commands.append(command)
        assert kwargs["cwd"] == str(lstm_training.PROJECT_ROOT)
        assert kwargs["start_new_session"] is True
        return SimpleNamespace(pid=12345)

    monkeypatch.setattr(lstm_training.subprocess, "Popen", fake_popen)
    monkeypatch.setattr(lstm_training.secrets, "randbelow", lambda _limit: 20260904)
    monkeypatch.setattr(manager, "_process_matches", lambda *_args: True)

    selected = {"use_broker_holding": True, "lstm_epochs": 3, "lstm_seed": 17}
    run = manager.start("dram", "6mo", selected, interval="1d")

    assert run["status"] == "starting"
    assert run["active"] is True
    assert run["ticker"] == "DRAM"
    assert run["period"] == "6mo"
    assert run["interval"] == "1d"
    assert commands[0][0] == lstm_training.sys.executable
    assert "--ticker" in commands[0]
    assert commands[0][commands[0].index("--ticker") + 1] == "DRAM"
    assert commands[0][commands[0].index("--period") + 1] == "6mo"
    assert commands[0][commands[0].index("--interval") + 1] == "1d"
    assert "--state-root" in commands[0]
    assert "--selected-params" in commands[0]
    assert "--base-params" not in commands[0]
    assert commands[0][commands[0].index("--objective") + 1] == "direction"
    assert commands[0][commands[0].index("--duration-seconds") + 1] == "36000"
    submitted = json.loads(commands[0][commands[0].index("--selected-params") + 1])
    assert submitted == ga_runner.validate_selected_params(selected)
    assert run["selected_params"] == submitted
    assert run["base_params"] is None
    assert run["training_mode"] == "exact"
    assert run["objective"] == "direction"
    assert run["objective_label"] == "Direction accuracy"


def test_external_cli_ga_replays_seed_42_and_exposes_optimization_score(tmp_path):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    paths, spec = _run_paths(manager, tmp_path)
    baseline = ga_runner.validate_selected_params({"lstm_epochs": 3})
    seed_results = [
        {
            "status": "ok",
            "params": {**baseline, "lstm_seed": seed},
        }
        for seed in ga_runner.ROBUST_SEEDS
    ]
    spec.update({"objective": "crps", "base_params": baseline})
    _write_json(paths.request, spec)
    _write_json(paths.snapshot, {
        "ticker": "NVDA",
        "start": "2025-09-04",
        "end": "2026-09-04",
        "interval": "1d",
    })
    _write_json(paths.status, {"status": "completed", "started_at": "2026-09-04T00:00:00Z"})
    _write_json(paths.result, {"status": "completed", "best": {
        "objective": "crps",
        "params": {key: value for key, value in baseline.items() if key != "lstm_seed"},
        "seed_results": seed_results,
        "validation_mean_crps_skill_pct": -7.62,
        "validation_crps_skill_std_pct": 0.9,
    }})

    run = manager.list_runs()[0]

    assert run["configuration"]["params"]["lstm_seed"] == ga_runner.ROBUST_SEEDS[0]
    assert run["configuration"]["params"]["lstm_epochs"] == 3
    assert run["objective"] == "crps"
    assert run["crps_skill_pct"] == -7.62
    assert run["crps_skill_label"] == "Mean validation CRPS skill vs baseline"
    assert run["base_params"] == baseline
    assert run["training_mode"] == "genetic"
    assert run["best"]["validation_mean_crps_skill_pct"] == -7.62


def test_stop_only_signals_a_process_matching_the_runner_seed(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    manager = lstm_training.LstmTrainingManager(tmp_path)
    paths, spec = _run_paths(manager, tmp_path)
    _write_json(paths.request, spec)
    _write_json(paths.status, {
        "status": "running",
        "phase": "evaluate",
        "pid": 321,
        "ticker": "NVDA",
        "period": "1y",
    })
    process_commands: list[list[str]] = []

    def fake_run(command, **_kwargs):
        process_commands.append(command)
        return SimpleNamespace(stdout=f"python {lstm_training.PROJECT_ROOT}/scripts/lstm_ga_tune.py --ga-seed {spec['ga_seed']}\n")

    signalled: list[tuple[int, int]] = []
    monkeypatch.setattr(lstm_training.subprocess, "run", fake_run)
    monkeypatch.setattr(lstm_training.os, "killpg", lambda pid, sig: signalled.append((pid, sig)))

    run = manager.stop(paths.state.name)

    assert run["status"] == "stopping"
    assert run["active"] is True
    assert signalled == [(321, lstm_training.signal.SIGTERM)]
    assert process_commands[0][:3] == ["ps", "-p", "321"]


def test_launch_stays_active_before_runner_writes_request(tmp_path, monkeypatch):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    paths, spec = _run_paths(manager, tmp_path)
    _write_json(paths.state / "launch.sqlite3", {"pid": 321, "ticker": "NVDA", "ga_seed": spec["ga_seed"]})
    monkeypatch.setattr(manager, "_process_matches", lambda pid, identity: pid == 321 and identity.get("ga_seed") == spec["ga_seed"])
    signalled = []
    monkeypatch.setattr(lstm_training.os, "killpg", lambda pid, sig: signalled.append((pid, sig)))
    assert manager.list_runs()[0]["active"] is True
    assert manager.stop(paths.state.name)["status"] == "stopping"
    assert len(signalled) == 1


def test_start_and_stop_endpoints_require_same_origin_csrf_proof(client) -> None:
    response = client.post("/api/lstm-training/start", json={"ticker": "NVDA", "period": "1y"})

    assert response.status_code == 403
    assert response.json["success"] is False


def test_list_endpoint_exposes_exact_training_protocol(client, monkeypatch) -> None:
    monkeypatch.setattr(
        lstm_training.LstmTrainingManager,
        "list_runs",
        lambda _manager: [],
    )

    response = client.get("/api/lstm-training")

    assert response.status_code == 200
    assert response.json == {"success": True, "protocol_version": 3, "runs": []}


def test_start_endpoint_delegates_validated_request_to_manager(client, monkeypatch: pytest.MonkeyPatch) -> None:
    expected_run = {"id": "lstm-ga-" + ("a" * 24), "ticker": "NVDA", "period": "1y", "status": "starting", "active": True}
    captured: dict[str, str] = {}

    def fake_start(_manager, ticker: str, period: str, params, interval):
        captured.update({"ticker": ticker, "period": period, "params": params, "interval": interval})
        return expected_run

    monkeypatch.setattr(lstm_training.LstmTrainingManager, "start", fake_start)
    token = "a" * 32
    with client.session_transaction() as browser_session:
        browser_session[INVESTMENT_CSRF_SESSION_KEY] = token

    response = client.post(
        "/api/lstm-training/start",
        json={"ticker": "NVDA", "period": "1y", "interval": "1d", "params": {"lstm_epochs": 3}},
        headers={
            "Origin": "http://localhost",
            "Sec-Fetch-Site": "same-origin",
            "X-CSRF-Token": token,
        },
    )

    assert response.status_code == 202
    assert response.json == {"success": True, "run": expected_run}
    assert captured == {"ticker": "NVDA", "period": "1y", "interval": "1d", "params": {"lstm_epochs": 3}}


@pytest.mark.parametrize("interval", [None, "1m"])
def test_start_endpoint_rejects_unsupported_interval_before_launch(client, monkeypatch, interval):
    def forbidden(*_args, **_kwargs):
        pytest.fail("Invalid interval must not reach process launch")
    monkeypatch.setattr(lstm_training.subprocess, "Popen", forbidden)
    token = "b" * 32
    with client.session_transaction() as browser_session:
        browser_session[INVESTMENT_CSRF_SESSION_KEY] = token
    payload = {"ticker": "DRAM", "period": "6mo", "params": {"lstm_epochs": 3}}
    if interval is not None:
        payload["interval"] = interval
    response = client.post("/api/lstm-training/start", json=payload, headers={
        "Origin": "http://localhost", "Sec-Fetch-Site": "same-origin", "X-CSRF-Token": token,
    })
    assert response.status_code == 400
    assert "requires Interval 1d" in response.json["error"]


@pytest.mark.parametrize("params", [None, [], {"unknown": 1}, {"lstm_epochs": "nan"}, {"lstm_epochs": 1.5}, {"compute_backend": "bogus"}, {"use_broker_holding": "maybe"}])
def test_invalid_selection_never_launches(params, tmp_path, monkeypatch):
    def forbidden(*_args, **_kwargs):
        pytest.fail("Invalid selection must not launch a process")
    monkeypatch.setattr(lstm_training.subprocess, "Popen", forbidden)
    with pytest.raises(ValueError):
        lstm_training.LstmTrainingManager(tmp_path).start("NVDA", "1y", params, interval="1d")
    assert list(tmp_path.iterdir()) == []


@pytest.mark.parametrize("interval", ["", "1m", "5m", None])
def test_unsupported_interval_never_launches_or_creates_state(interval, tmp_path, monkeypatch):
    def forbidden(*_args, **_kwargs):
        pytest.fail("Unsupported intervals must not launch a process")
    monkeypatch.setattr(lstm_training.subprocess, "Popen", forbidden)
    with pytest.raises(ValueError, match="requires Interval 1d"):
        lstm_training.LstmTrainingManager(tmp_path).start("DRAM", "6mo", {}, interval=interval)
    assert list(tmp_path.iterdir()) == []


def test_durable_auto_configuration_preserves_auto_backend_semantics(monkeypatch):
    strategy = ga_runner.LSTMPriceFieldStrategy()
    strategy.training_min_seconds = 180.0
    frame = ohlc_frame_for_dates(
        "QQQ", pd.bdate_range("2025-01-02", periods=80).strftime("%Y-%m-%d").tolist()
    )
    params = strategy.normalize_params({
        definition.key: False
        for definition in strategy.get_parameter_definitions()
        if definition.group == "factors"
    })
    params.update({"compute_backend": "Auto", "training_window": 30, "lstm_lookback": 4})
    captured = {}

    def resolve(requested):
        captured["requested"] = requested
        return LstmBackend(requested)

    def predict(features, targets, **kwargs):
        captured["backend"] = kwargs["backend"]
        row_count = min(len(features), len(targets))
        return np.full(row_count, 0.001), np.full(row_count, 0.01)

    monkeypatch.setattr(
        "strategies.algorithms.strategy_lstm_price_field.resolve_lstm_backend", resolve
    )
    monkeypatch.setattr(
        "strategies.algorithms.strategy_lstm_price_field.walk_forward_lstm_predictions", predict
    )
    strategy.compute_signals(frame, params)

    assert captured["requested"] == "Auto"
    assert captured["backend"].requested == "Auto"
    assert captured["backend"].minimum_training_seconds == 180.0
    assert captured["backend"].require_accelerator is False


def test_selected_configuration_reaches_evaluation_unchanged(tmp_path, monkeypatch):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    args = manager._build_runner_args("NVDA", "1y", 42)
    args.selected_params = {"use_broker_holding": True, "lstm_epochs": 3}
    args.objective = "crps"
    spec = ga_runner.build_request_spec(args)
    paths = ga_runner.build_run_paths(args, spec)
    paths.state.mkdir(parents=True)
    context = SimpleNamespace(snapshot_fingerprint="selection-test", active_factor_keys=())
    observed = []
    def evaluate(candidate, actual_context, progress=None):
        assert actual_context is context
        assert actual_context.objective == spec["objective"] == "crps"
        observed.append(candidate["params"])
        progress(25, 100)
        assert read_structured_object(paths.status)["progress"] == {"completed": 25, "total": 100, "unit": "origins"}
        progress(100, 100)
        return {**candidate, "status": "ok"}
    monkeypatch.setattr(ga_runner, "_evaluate_signal_result", evaluate)
    monkeypatch.setattr(ga_runner, "_build_snapshot", lambda *_args: (context, {}))
    def forbidden(*_args, **_kwargs):
        pytest.fail("Selected configuration must bypass GA population generation")
    monkeypatch.setattr(ga_runner, "_new_population", forbidden)
    assert ga_runner._run(args) == 0
    assert observed == [spec["selected_params"]]
    assert observed[0]["use_broker_holding"] is True
    assert observed[0]["lstm_epochs"] == 3
    assert read_structured_object(paths.result)["request"]["selected_params"] == observed[0]
    assert read_structured_object(paths.result)["progress"]["completed"] == 100
    other = dict(spec, selected_params=dict(observed[0], lstm_epochs=4))
    assert ga_runner.build_run_paths(args, other).state != paths.state


@pytest.mark.parametrize("exact", [False, True])
def test_snapshot_uses_requested_market_window_and_selected_parameters(tmp_path, monkeypatch, exact):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    args = manager._build_runner_args("DRAM", "6mo", 42)
    args.selected_params = {"use_option_total_volume": True, "lstm_epochs": 3, "lstm_seed": 17}
    spec = ga_runner.build_request_spec(args)
    paths = ga_runner.build_run_paths(args, spec)
    paths.state.mkdir(parents=True)
    frame = ohlc_frame_for_dates("DRAM", pd.bdate_range("2026-01-01", periods=120).strftime("%Y-%m-%d").tolist())
    start, end = frame.Date.iloc[10].date(), frame.Date.iloc[-1].date()
    if exact:
        args.configuration = {"range": "exact", "from": start.isoformat(), "to": end.isoformat()}
    bundle = {
        "symbol": "DRAM.US", "fingerprint": "provider-evidence",
        "source_commands": ["provider evidence from isolated test double"],
        "factor_status": {"ohlcv": "available"},
        "ohlcv": [{
            "observed_at": row.Date.isoformat(), "open": row.Open, "high": row.High,
            "low": row.Low, "close": row.Close, "volume": 1000, "source": "isolated-test-provider",
        } for row in frame.itertuples()],
    }
    observed = []
    def date_bounds(period):
        assert not exact, "Exact training must not substitute a rolling relative period"
        assert period == "6mo"
        return start, end
    def load(strategy, tickers, **kwargs):
        observed.append((tickers, kwargs))
        strategy._warmup_bundle = bundle
        return [frame]
    monkeypatch.setattr(ga_runner, "_date_bounds", date_bounds)
    monkeypatch.setattr(ga_runner.LSTMPriceFieldStrategy, "load_market_datasets", load)
    context, snapshot = ga_runner._build_snapshot(args, paths)
    assert observed == [(('DRAM',), {"interval": "1d", "start": start, "end": end, "params": spec["selected_params"]})]
    assert context.interval == snapshot["interval"] == "1d"
    assert snapshot["ticker"] == "DRAM"
    assert snapshot["period"] == "6mo"
    assert snapshot["bundle"]["ohlcv"] == bundle["ohlcv"]
    assert context.visible_frame.Close.tolist() == frame.Close.iloc[10:].tolist()
    assert snapshot["bundle"]["source_commands"] == bundle["source_commands"]


def test_missing_provider_data_never_falls_back_to_demo_rows(tmp_path, monkeypatch):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    args = manager._build_runner_args("DRAM", "6mo", 42)
    args.selected_params = {}
    paths = ga_runner.build_run_paths(args, ga_runner.build_request_spec(args))
    monkeypatch.setattr(ga_runner.LSTMPriceFieldStrategy, "load_market_datasets", lambda *_args, **_kwargs: [])
    with pytest.raises(ValueError, match="did not return a factor bundle"):
        ga_runner._build_snapshot(args, paths)
    assert not paths.snapshot.exists()


@pytest.mark.parametrize("outcome", ["failed_closed", "interrupted", "time_budget_reached"])
def test_selected_configuration_records_terminal_state(tmp_path, monkeypatch, outcome):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    args = manager._build_runner_args("NVDA", "1y", 42)
    args.selected_params = {"lstm_epochs": 3}
    spec = ga_runner.build_request_spec(args)
    paths = ga_runner.build_run_paths(args, spec)
    paths.state.mkdir(parents=True)
    context = SimpleNamespace(snapshot_fingerprint="terminal-test", active_factor_keys=())
    previous_handler = ga_runner.signal.getsignal(ga_runner.signal.SIGTERM)
    def evaluate(candidate, _context, progress=None):
        progress(25, 100)
        if outcome != "failed_closed":
            number = ga_runner.signal.SIGTERM if outcome == "interrupted" else ga_runner.signal.SIGALRM
            ga_runner.signal.getsignal(number)(number, None)
        return {**candidate, "status": "failed_closed", "error": "Unavailable training data"}
    monkeypatch.setattr(ga_runner, "_evaluate_signal_result", evaluate)
    if outcome == "interrupted":
        with pytest.raises(KeyboardInterrupt):
            ga_runner._run_selected_configuration(spec, paths, context)
    else:
        assert ga_runner._run_selected_configuration(spec, paths, context) == 1
    assert read_structured_object(paths.status)["status"] == outcome
    assert read_structured_object(paths.status)["progress"]["completed"] == 25
    assert ga_runner.signal.getsignal(ga_runner.signal.SIGTERM) == previous_handler
    assert ga_runner.signal.getitimer(ga_runner.signal.ITIMER_REAL)[0] == 0


@pytest.mark.parametrize("progress, expected", [
    ({"completed": 25, "total": 100}, 25.0),
    ({"completed": 99_999_999, "total": 100_000_000, "percent": 100}, 99.9),
    ({"completed": 100, "total": 100}, 99.9),
    ({"percent": 100}, 99.9),
    (None, None),
    ({"completed": 0, "total": 0}, None),
    ({"completed": -1, "total": 100}, None),
    ({"completed": 101, "total": 100}, None),
    ({"completed": True, "total": 100}, None),
    ({"completed": "25", "total": 100}, None),
])
def test_progress_uses_actual_work_not_elapsed_budget(progress, expected):
    result = lstm_training.LstmTrainingManager._progress_summary({
        "progress": progress, "elapsed_seconds": 18_000, "duration_seconds": 36_000,
    }, "running")
    assert result["percent"] == expected


def test_completed_history_does_not_overrule_measured_pending_origins(tmp_path):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    paths, spec = _run_paths(manager, tmp_path)
    _write_json(paths.request, spec)
    _write_json(paths.result, {"status": "completed"})
    _write_json(paths.status, {"status": "completed", "progress": {"completed": 999, "total": 1000}})
    result = manager.list_runs()[0]
    assert result["status"] == "failed_closed"
    assert result["phase"] == "failed_closed"
    assert result["progress"]["percent"] == 99.9
    assert result["progress"]["completed"] == 999


def test_training_files_exclude_unknown_files_and_symlinks(tmp_path):
    write_structured_object(tmp_path / "result.sqlite3", {})
    write_structured_object(tmp_path / "secret.sqlite3", {})
    (tmp_path / "snapshot.sqlite3").symlink_to(tmp_path / "secret.sqlite3")
    assert lstm_training.LstmTrainingManager._training_files(tmp_path) == [
        {"name": "result.sqlite3", "size_bytes": (tmp_path / "result.sqlite3").stat().st_size},
    ]


def test_lstm_parameter_labels_use_sentence_case():
    labels = {item.key: item.label for item in ga_runner.LSTMPriceFieldStrategy().get_parameter_definitions()}
    assert labels["cell_display_threshold"] == "Cell display threshold (%)"
    assert labels["compute_backend"] == "Compute backend"
    assert labels["lstm_learning_rate"] == "LSTM learning rate"
    assert labels["use_broker_holding"] == "Broker holding"
    assert labels["use_option_total_open_interest"] == "Total OI"


@pytest.fixture(scope="module")
def completed_inline_training():
    """Provide real CPU training evidence without loading a market-data provider."""
    strategy = ga_runner.LSTMPriceFieldStrategy()
    frame = ohlc_frame_for_dates(
        "QQQ", pd.bdate_range("2025-01-02", periods=40).strftime("%Y-%m-%d").tolist()
    )
    params = strategy.normalize_params({
        **{
            definition.key: False
            for definition in strategy.get_parameter_definitions()
            if definition.group == "factors"
        },
        "compute_backend": "CPU", "training_window": 30,
        "lstm_lookback": 4, "lstm_hidden_size": 4, "lstm_epochs": 1,
    })
    result = strategy.compute_signals(frame, params)
    assert result.presentation["device"]["origins_trained"] > 0
    return {
        "ticker": "QQQ", "period": "1y", "params": params,
        "interval": "1d", "configuration": {
            "range": "period", "initial_capital": 25000,
            "stop_loss": False, "reinvest_dividends": True,
        },
        "presentation": result.presentation,
        "started_at": "2026-09-27T00:00:00+00:00",
    }


@pytest.mark.ml
def test_completed_backtest_records_actual_training_with_honest_score(tmp_path, completed_inline_training):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    run = manager.record_completed_backtest(**completed_inline_training)

    assert run["status"] == "completed"
    assert run["source"] == run["training_mode"] == "backtest"
    assert run["active"] is False
    assert run["pid"] is None
    assert run["duration_seconds"] is None
    assert run["device"] == completed_inline_training["presentation"]["device"]
    diagnostics = completed_inline_training["presentation"]["diagnostics"]
    assert run["accuracy_pct"] == diagnostics["direction_hit_rate_pct"]
    assert run["accuracy_label"] == "Backtest direction accuracy"
    assert run["configuration"]["range"] == "exact"
    assert run["configuration"]["from"] == "2025-01-02"
    assert run["configuration"]["to"] == "2025-02-26"
    assert run["configuration"]["initial_capital"] == 25000
    assert run["configuration"]["stop_loss"] is False
    assert run["configuration"]["reinvest_dividends"] is True
    assert run["configuration"]["params"] == completed_inline_training["params"]
    assert run["result_available"] is True
    paths = manager._paths_for_run_id(run["id"])
    saved = read_structured_object(paths.result)
    assert saved["best"]["full"] == diagnostics
    assert "holdout" not in saved["best"]
    assert "minimum_training_seconds" not in read_structured_object(paths.request)
    assert manager.list_runs()[0]["identifier"] == "260927(01)"


@pytest.mark.ml
def test_completed_backtest_deduplicates_refreshes_restarts_and_concurrent_requests(tmp_path, completed_inline_training):
    first = lstm_training.LstmTrainingManager(tmp_path).record_completed_backtest(**completed_inline_training)
    refreshed = deepcopy(completed_inline_training)
    refreshed["started_at"] = "2026-09-27T00:01:00+00:00"
    refreshed["presentation"]["device"]["train_ms"] += 3
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(
            lambda _: lstm_training.LstmTrainingManager(tmp_path).record_completed_backtest(**refreshed),
            range(4),
        ))
    assert all(run == first for run in results)
    assert len(lstm_training.LstmTrainingManager(tmp_path).list_runs()) == 1


@pytest.mark.parametrize("source", ["backtest", "manual"])
@pytest.mark.ml
def test_completed_backtest_replay_retains_only_the_matching_saved_run(tmp_path, completed_inline_training, source):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    if source == "backtest":
        first = manager.record_completed_backtest(**completed_inline_training)
    else:
        paths = _completed_case(manager, tmp_path)
        request = read_structured_object(paths.request)
        request.update({
            "ticker": "QQQ", "period": "1y", "interval": "1d",
            "selected_params": completed_inline_training["params"],
            "configuration": completed_inline_training["configuration"],
        })
        _write_json(paths.request, request)
        _write_json(paths.snapshot, {
            "ticker": "QQQ", "start": "2025-01-02", "end": "2025-02-26", "interval": "1d",
        })
        result = read_structured_object(paths.result)
        result["best"]["params"] = completed_inline_training["params"]
        _write_json(paths.result, result)
        first = manager._read_run(paths.state)
        assert first["training_mode"] == "exact"

    payload = deepcopy(completed_inline_training)
    # Applying an exact saved window may change the provider fingerprint.
    payload["presentation"]["fingerprint"] = "c" * 64
    payload["replayed_run_id"] = first["id"]
    replayed = manager.record_completed_backtest(**payload)
    assert replayed == first
    assert len(manager.list_runs()) == 1


@pytest.mark.parametrize("replayed_run_id", [
    None, "", "../../invalid", "lstm-ga-" + "f" * 24,
])
@pytest.mark.ml
def test_completed_backtest_invalid_replay_identity_does_not_hide_training(tmp_path, completed_inline_training, replayed_run_id):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    run = manager.record_completed_backtest(
        **completed_inline_training, replayed_run_id=replayed_run_id,
    )
    assert run["source"] == "backtest"
    assert run["status"] == "completed"
    assert len(manager.list_runs()) == 1


@pytest.mark.parametrize("change", ["configuration", "status", "symlink"])
@pytest.mark.ml
def test_completed_backtest_nonmatching_replay_records_the_actual_result(tmp_path, completed_inline_training, change):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    first = manager.record_completed_backtest(**completed_inline_training)
    payload = deepcopy(completed_inline_training)
    payload["presentation"]["fingerprint"] = "d" * 64
    payload["replayed_run_id"] = first["id"]
    if change == "configuration":
        payload["configuration"]["initial_capital"] = 30000
    elif change == "status":
        paths = manager._paths_for_run_id(first["id"])
        status = read_structured_object(paths.status)
        status["status"] = "failed_closed"
        _write_json(paths.status, status)
    else:
        alias = "lstm-ga-" + "e" * 24
        (manager._workspace_root() / alias).symlink_to(manager._workspace_root() / first["id"], target_is_directory=True)
        payload["replayed_run_id"] = alias
    current = manager.record_completed_backtest(**payload)
    assert current["id"] != first["id"]
    assert current["source"] == "backtest"
    assert current["status"] == "completed"
    assert len(manager.list_runs()) == 2


@pytest.mark.ml
def test_completed_backtest_malformed_replay_metadata_does_not_discard_training(tmp_path, completed_inline_training):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    first = manager.record_completed_backtest(**completed_inline_training)
    paths = manager._paths_for_run_id(first["id"])
    result = read_structured_object(paths.result)
    result["best"]["full"]["direction_scored_points"] = "invalid"
    _write_json(paths.result, result)
    payload = deepcopy(completed_inline_training)
    payload["presentation"]["fingerprint"] = "d" * 64
    current = manager.record_completed_backtest(**payload, replayed_run_id=first["id"])
    assert current["id"] != first["id"]
    assert current["status"] == "completed"
    assert manager._paths_for_run_id(current["id"]).result.is_file()


@pytest.mark.ml
def test_completed_backtest_distinguishes_data_and_keeps_deleted_run_archived(tmp_path, completed_inline_training):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    first = manager.record_completed_backtest(**completed_inline_training)
    changed = deepcopy(completed_inline_training)
    changed["presentation"]["fingerprint"] = "b" * 64
    second = manager.record_completed_backtest(**changed)
    assert first["id"] != second["id"]
    manager.delete(first["id"])
    assert manager.record_completed_backtest(**completed_inline_training) is None
    assert [run["id"] for run in manager.list_runs()] == [second["id"]]
    assert (manager._workspace_root() / ".deleted" / first["id"] / "result.sqlite3").is_file()


@pytest.mark.parametrize("change", [
    {"device": {}}, {"device": {"origins_trained": 0}},
    {"device": {"origins_trained": True}}, {"fingerprint": "missing"},
    {"schema": "bayesian-price-field/v1"}, {"data_keys": []},
    {"data_keys": ["invalid"]}, {"data_keys": ["2025-01-03", "2025-01-02"]},
])
@pytest.mark.ml
def test_completed_backtest_never_records_missing_training_evidence(tmp_path, completed_inline_training, change):
    payload = deepcopy(completed_inline_training)
    payload["presentation"].update(change)
    assert lstm_training.LstmTrainingManager(tmp_path).record_completed_backtest(**payload) is None
    assert list(tmp_path.iterdir()) == []


@pytest.mark.ml
def test_completed_backtest_publishes_all_artifacts_atomically(tmp_path, completed_inline_training, monkeypatch):
    manager = lstm_training.LstmTrainingManager(tmp_path)
    write = manager._write_json

    def fail_during_publication(path, payload):
        assert manager.list_runs() == []
        if path.name == "result.sqlite3":
            raise OSError("Simulated full isolated disk")
        write(path, payload)

    monkeypatch.setattr(manager, "_write_json", fail_during_publication)
    with pytest.raises(OSError, match="isolated disk"):
        manager.record_completed_backtest(**completed_inline_training)
    assert manager.list_runs() == []
    assert [path.name for path in manager._workspace_root().iterdir()] == ["workspace.lock"]


@pytest.mark.ml
def test_completed_backtest_rejects_incomplete_parameters_without_inventing_defaults(tmp_path, completed_inline_training):
    payload = deepcopy(completed_inline_training)
    del payload["params"]["compute_backend"]
    with pytest.raises(ValueError, match="complete parameter configuration"):
        lstm_training.LstmTrainingManager(tmp_path).record_completed_backtest(**payload)
    assert list(tmp_path.iterdir()) == []


@pytest.mark.ml
def test_completed_backtest_rejects_symlink_workspace_without_external_writes(tmp_path, completed_inline_training):
    manager = lstm_training.LstmTrainingManager(tmp_path / "compute")
    external = tmp_path / "protected"
    external.mkdir()
    evidence = external / "keep.sqlite3"
    evidence.write_bytes(b"unchanged protected content")
    manager._workspace_root().parent.mkdir()
    manager._workspace_root().symlink_to(external, target_is_directory=True)
    with pytest.raises(ValueError, match="workspace"):
        manager.record_completed_backtest(**completed_inline_training)
    assert evidence.read_bytes() == b"unchanged protected content"
    assert list(external.iterdir()) == [evidence]
