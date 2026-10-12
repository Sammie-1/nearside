#!/bin/sh
# Run once after cloning: points git at the repo's shared hooks.
set -e
git config core.hooksPath .githooks
chmod +x .githooks/*
echo "Git hooks enabled (.githooks). AI attribution will be stripped from commit messages."
