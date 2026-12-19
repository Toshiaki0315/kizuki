.PHONY: dev app dmg test test-py test-ts test-rs test-e2e lint setup setup-py setup-js lock-py check-licenses clean-bundle

BUNDLE_DIR := src-tauri/target/release/bundle
VERSION := $(shell sed -n 's/^  "version": "\(.*\)",$$/\1/p' src-tauri/tauri.conf.json)

# Install Node packages only when package.json / package-lock.json changed.
node_modules/.package-lock.json: package.json $(wildcard package-lock.json)
	npm install
	@touch $@

setup: setup-py setup-js

setup-js: node_modules/.package-lock.json

setup-py:
	python3 -m venv .venv
	.venv/bin/pip install --upgrade pip
	.venv/bin/pip install -r requirements-dev.txt

# Regenerate methods/requirements.lock from methods/requirements.txt (needs uv): exact versions
# for every Python from 3.10 on. Run the tests afterwards, then commit both files.
lock-py:
	uv pip compile methods/requirements.txt --universal --python-version 3.10 --no-annotate -o methods/requirements.lock

# Run the Tauri v2 app with Vite hot reload.
dev: setup-js
	npm run tauri dev

# Build Kizuki.app (ad-hoc signed via bundle.macOS.signingIdentity "-").
app: setup-js
	npm run tauri build -- --bundles app
	codesign --verify --verbose $(BUNDLE_DIR)/macos/Kizuki.app
	@echo "Built: $(BUNDLE_DIR)/macos/Kizuki.app"

# Build the distributable disk image (APFS, so Japanese script names keep the signed form).
dmg: app
	bash scripts/make_dmg.sh $(BUNDLE_DIR)/macos/Kizuki.app $(BUNDLE_DIR)/dmg/Kizuki_$(VERSION)_aarch64.dmg $(VERSION)

clean-bundle:
	rm -rf $(BUNDLE_DIR)

test-py:
	.venv/bin/python -m pytest tests/ --cov=methods --cov-report=term-missing

test-ts:
	npm run test:coverage

test-rs:
	cd src-tauri && cargo test

# GUI tests: the frontend in Chrome with the real Python engine (needs make setup-py; see e2e/).
test-e2e: setup-js
	npm run test:e2e

test: test-py test-ts test-rs

lint:
	npm run typecheck
	cd src-tauri && cargo clippy --all-targets

check-licenses:
	@echo "Verify Python/Rust/Node licenses before pushing to GitHub."
	@echo "Python: pip-licenses | Node: npx license-checker --summary | Rust: cargo license"
