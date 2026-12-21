# The commands for running stoXastic from a clone. `make` lists them.
#
#   make up                                          stoXastic and its panel together
#   make up CONFIG=../app/stoxastic.config.json      for another config file
#   make up PORT=4600                                the panel on a fixed port
#   make up FLAGS=--no-check                         flags for `run` alone

CONFIG ?=
PORT ?=
FLAGS ?=
REQUEST ?=

config := $(if $(CONFIG),--config "$(CONFIG)")
stoxastic := node bin/stoxastic.js

.DEFAULT_GOAL := help
.PHONY: help install up run panel once ask status check browser build

help: ## List these commands
	@awk -F ':.*## ' '/^[a-z]+:.*## / { printf "  make %-9s %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

# npm writes this file on every install, so it says when the last one was.
installed := node_modules/.package-lock.json
$(installed): package.json package-lock.json
	npm install
	@touch $@

install: $(installed) ## Install what stoXastic needs, and build the panel

up: $(installed) ## Run stoXastic and its panel together; Ctrl-C stops both
	@PORT="$(PORT)" RUN_FLAGS="$(FLAGS)" sh scripts/up.sh $(config)

run: $(installed) ## Run stoXastic alone: listen, and work on what comes in
	@$(stoxastic) run $(FLAGS) $(config)

panel: $(installed) ## Open the panel alone; closing it stops no work
	@$(stoxastic) panel $(if $(PORT),--port $(PORT)) $(config)

once: $(installed) ## Work on what is waiting, then exit
	@$(stoxastic) once $(FLAGS) $(config)

ask: $(installed) ## Ask for work: make ask REQUEST="fix the flaky login test"
	@$(stoxastic) ask $(config) "$(REQUEST)"

status: $(installed) ## What needs you, and what is in progress
	@$(stoxastic) status $(config)

check: $(installed) ## Typecheck and run the tests
	npm run check

browser: $(installed) ## Try the panel in Chrome
	npm run test:browser

build: $(installed) ## Build the panel again after changing it
	npm run build:panel
