.DEFAULT_GOAL := help

.PHONY: help install install-tauri dev dev-clean build build-clean start run run-clean preview lint clean tauri-icon tauri-dev tauri-build tauri-build-clean

help:
	@echo "ClearView Eye Clinic - Available make commands:"
	@echo ""
	@echo "  Web & Full-Stack Server:"
	@echo "    make install            Install npm dependencies"
	@echo "    make dev                Run dev server with Vite + Express API"
	@echo "    make dev-clean          Run dev server in clean production mode (no demo data)"
	@echo "    make build              Build production web bundle (dist/)"
	@echo "    make build-clean        Build clean production web bundle (no demo data)"
	@echo "    make start              Start production server serving dist/ + API"
	@echo "    make run                Build and start the production app"
	@echo "    make run-clean          Build clean (no demo data) and start the app"
	@echo "    make preview            Preview built static frontend (vite preview)"
	@echo "    make lint               Run TypeScript type check"
	@echo "    make clean              Remove build artifacts (dist/)"
	@echo ""
	@echo "  Tauri 2 Desktop App:"
	@echo "    make install-tauri      Install Tauri 2 CLI and required plugins"
	@echo "    make tauri-icon ICON=.. Generate desktop icons from a PNG logo"
	@echo "    make tauri-dev          Launch Tauri desktop app in dev mode"
	@echo "    make tauri-build        Build Tauri desktop installer"
	@echo "    make tauri-build-clean  Build clean production Tauri installer (no demo data)"

install:
	npm install

install-tauri:
	npm install -D @tauri-apps/cli
	npm install @tauri-apps/api @tauri-apps/plugin-sql @tauri-apps/plugin-dialog @tauri-apps/plugin-fs

dev:
	npm run dev

dev-clean:
	VITE_START_CLEAN=true npm run dev

build:
	npm run build

build-clean:
	VITE_START_CLEAN=true npm run build

start:
	NODE_ENV=production npx tsx server.ts

run: build start

run-clean: build-clean start

preview:
	npm run preview

lint:
	npm run lint

clean:
	npm run clean

ICON ?= ./src/public/logo.png
FIT ?= contain

tauri-icon:
	@if [ ! -f "$(ICON)" ]; then \
		echo "Icon not found: $(ICON)"; \
		echo "Usage: make tauri-icon ICON=./src/public/logo.png FIT=contain"; \
		exit 1; \
	fi
	npx tauri icon "$(ICON)" --fit "$(FIT)"

tauri-dev:
	npx tauri dev

tauri-build:
	npx tauri build

tauri-build-clean:
	VITE_START_CLEAN=true npx tauri build
