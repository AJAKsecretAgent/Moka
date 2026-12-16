#!/bin/sh
# Image setup for Moka's Luxor sandboxes: Node 22+, Playwright and Chromium.
# Run by luxor/image/build-template.ts as a template build step.
set -eu

if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

cd /home/tenki
[ -f package.json ] || npm init -y >/dev/null
npm install --no-audit --no-fund playwright@1
sudo npx --yes playwright install-deps chromium
npx --yes playwright install chromium
node -e "import('playwright').then(() => console.log('playwright ok'))"
