#!/bin/bash
# Installs or updates the game. Run from the unpacked folder:  sudo bash deploy/install.sh
set -euo pipefail
cd "$(dirname "$0")/.."
SITE=backgammon.ashkon.net
[ "$(id -u)" = 0 ] || { echo "Run this with sudo."; exit 1; }
command -v apache2ctl >/dev/null || { echo "Apache is not installed here."; exit 1; }
NODE=$(PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin command -v node || true)
if [ -z "$NODE" ] || [ "$("$NODE" -p 'process.versions.node.split(".")[0]')" -lt 18 ]; then
  echo "Node.js 18 or newer is needed. See step 2 in README.md, then run this again."; exit 1; fi

if ss -ltnH 'sport = :8137' | grep -q . && ! systemctl is-active -q takhteh; then
  echo "Port 8137 is already used by another program. Change it in deploy/takhteh.service and deploy/$SITE.conf."; exit 1; fi

if [ ! -d node_modules/ws ] || [ package-lock.json -nt node_modules ]; then
  echo "Fetching the one library the server needs"
  npm ci --omit=dev --ignore-scripts --no-fund --no-audit
fi

echo "Copying files to /opt/takhteh"
mkdir -p /opt/takhteh
for d in server public node_modules; do rm -rf "/opt/takhteh/$d"; cp -r "$d" /opt/takhteh/; done
cp package.json /opt/takhteh/
chown -R root:root /opt/takhteh; chmod -R u=rwX,go=rX /opt/takhteh

echo "Starting the game service"
install -m 644 deploy/takhteh.service /etc/systemd/system/takhteh.service
systemctl daemon-reload; systemctl enable -q takhteh; systemctl restart takhteh
for i in 1 2 3 4 5 6 7 8 9 10; do curl -fs http://127.0.0.1:8137/health && break; sleep 1; [ $i = 10 ] && { journalctl -u takhteh -n 20 --no-pager; exit 1; }; done; echo

echo "Adding the Apache site"
a2enmod -q proxy proxy_http proxy_wstunnel rewrite ssl headers deflate
if [ ! -e /etc/apache2/sites-available/$SITE.conf ]; then install -m 644 deploy/$SITE.conf /etc/apache2/sites-available/$SITE.conf; else echo "  (site file already there, left as it is)"; fi
a2ensite -q $SITE
apache2ctl configtest
systemctl restart apache2
echo "Done. If this is the first install, get the certificate next:"
echo "  sudo certbot --apache -d $SITE --redirect"
