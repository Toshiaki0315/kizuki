# CLAUDE.md - Kizuki Project Instructions

## Project Overview
- **App Name**: Kizuki (気づき)
- **Repository**: `git@github.com:Toshiaki0315/kizuki.git`
- **Target OS**: macOS (Apple Silicon)
- **Stack**: Tauri v2, TypeScript, Rust, Python (data/ML engine)
- **Languages**: Japanese (`ja`) & English (`en`) UI and method explanations
- **Development Process**: Strict TDD (Red → Green → Refactor), targeting 90%+ unit test coverage.

## Architecture Rules
1. **Modular ML Methods (`methods/`)**:
   - One algorithm per Python file inheriting from `AnomalyDetectorBase` in `methods/base.py`.
   - Name each method file after its GUI display name: `methods/<METADATA name_ja>.py` (e.g. `Zスコア法.py`); `tests/test_methods.py` enforces this.
   - The distributed `.app` bundles only the scripts; users build the Python environment with `scripts/setup_python.sh` (allowed runtime ranges in `methods/requirements.txt`, the tested pins actually installed in `methods/requirements.lock`, dev deps in `requirements-dev.txt`). After changing `methods/requirements.txt`, run `make lock-py` and the tests, then commit both files.
   - Every method must expose `METADATA` with bilingual (`ja` / `en`) `name`, `summary`, `algorithm`, `pros`, `cons`, `category`, and `default_params`.
   - Scores must be normalized so that **higher score = more anomalous**.
   - Auto-compute `warning_threshold` and `anomaly_threshold` from training normal-range scores, and always allow manual overrides without retraining when only thresholds change.
   - The training normal range is `[train_start, train_ratio)`; `methods/train_range.py` suggests it when a CSV is loaded (warm-up skipped, ends before a sustained change, 10–50% long, 30% fallback). Manual edits are never overwritten.
2. **Data Source Abstraction**:
   - Phase 1: Batch CSV loader (`samples/機器名-取得データ種別.csv`).
   - Phase 2: Database connector (TimescaleDB/PostgreSQL/SQLite/MySQL) with credentials kept strictly outside Git.
   - Phase 3: Real-time polling/streaming from connected DB.
3. **Security & License Hygiene**:
   - Never commit `.env`, DB credentials, private keys, or customer factory data.
   - Only add permissive-licensed dependencies (MIT, BSD-3-Clause, Apache-2.0, ISC) unless explicitly approved.
   - Run `make check-licenses` before adding new libraries.
4. **Build Commands**:
   - `make setup-py` — Create `.venv` and install Python dependencies (pinned by `methods/requirements.lock`).
   - `make lock-py` — Regenerate `methods/requirements.lock` from `methods/requirements.txt` (needs uv).
   - `make test-py` — Run pytest with coverage.
   - `make test-ts` — Run Vitest with coverage (fails below 90% statements/lines/functions, 85% branches).
   - `make test-e2e` — Run the Playwright GUI tests (frontend in Chrome + real Python engine).
   - `make dev` — Run Tauri v2 dev app.
   - `make app` / `make dmg` — Build macOS bundle with ad-hoc signing.

## TDD Workflow for New Features
1. Write failing test first (`tests/` for Python, `src/__tests__/` for TS, `src-tauri/src/` unit tests for Rust).
2. Implement the minimal clean code to pass.
3. Refactor keeping functions small and nesting shallow.
4. Update `TASKS.md` after each verified milestone.
