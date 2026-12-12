#!/usr/bin/env bash
# First thing on a rented VM: a hard stop, then the tools. Pass the hours the machine may live (default 4); it
# powers itself off then whatever is running (on AWS, set the instance's shutdown behaviour to "terminate" so
# powering off ends the billing, and its disks with it if they are set to delete on termination).
#   curl -fsSL <raw URL of this file> | bash -s -- 4      or, from a clone:   bash calibration/compute/boot.sh 4
# Then: cd WarpSim && npm ci && THREADS=$(nproc) npx vite-node calibration/compute/sensitivity.ts
# Holds no credentials and needs none: the repo is public.
set -euo pipefail
HOURS="${1:-4}"
sudo shutdown -h "+$((HOURS * 60))" "WarpSim compute: time limit of ${HOURS} h"
echo "Powers off in ${HOURS} h (cancel: sudo shutdown -c)."

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  # Node 22+ from NodeSource (Debian/Ubuntu) or the distribution's own on Amazon Linux
  if command -v apt-get >/dev/null; then
    curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
    sudo apt-get install -y nodejs git
  else
    sudo dnf install -y nodejs22 git || sudo dnf install -y nodejs git
  fi
fi
[ -d WarpSim ] || git clone --depth 1 https://github.com/Netami1/WarpSim.git
cd WarpSim && npm ci --no-audit --no-fund
echo "Ready: $(nproc) cores, node $(node -v). Results go to calibration/compute/results/."
