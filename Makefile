.PHONY: dev app dmg test test-py test-ts test-rs lint setup-py check-licenses

dev:
	npm run tauri dev

app:
	npm run tauri build -- --bundles app
	codesign --force --deep --sign - src-tauri/target/release/bundle/macos/Kizuki.app

dmg:
	npm run tauri build -- --bundles dmg

setup-py:
	python3 -m venv .venv
	.venv/bin/pip install --upgrade pip
	.venv/bin/pip install -r methods/requirements.txt

test-py:
	.venv/bin/python -m pytest tests/ --cov=methods --cov-report=term-missing

test-ts:
	npm test

test-rs:
	cd src-tauri && cargo test

test: test-py test-ts test-rs

lint:
	npm run typecheck
	cd src-tauri && cargo clippy --all-targets

check-licenses:
	@echo "Verify Python/Rust/Node licenses before pushing to GitHub."
	@echo "Python: pip-licenses | Node: npx license-checker --summary | Rust: cargo license"
