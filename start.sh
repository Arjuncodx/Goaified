#!/bin/sh
# Start StaffDesk on macOS or Linux. Behind a proxy that re-signs HTTPS, put its root certificate in certs/ as a .crt file.
set -e
cd "$(dirname "$0")"
docker info >/dev/null 2>&1 || { echo "Docker is not running. Start it and try again."; exit 1; }
docker compose up --build --detach --wait
echo "StaffDesk is ready at http://$(docker compose port app 8000)"
