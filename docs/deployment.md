# Deployment

For operators. websnapper is one Node process owning one Chromium. Run a single instance:
there is nothing to gain from clustering, since Chromium does the work and each instance would
start its own.

## systemd

`/etc/systemd/system/websnapper.service`:

```ini
[Unit]
Description=websnapper
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=websnapper
Group=websnapper
WorkingDirectory=/opt/websnapper
Environment=WEBSNAPPER_ENV_FILE=/etc/websnapper/websnapper.env
ExecStart=/usr/bin/node /opt/websnapper/bin/websnapper serve
Restart=on-failure
RestartSec=5
TimeoutStopSec=45
NoNewPrivileges=true
ProtectSystem=full
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Use an absolute `WEBSNAPPER_DATABASE_PATH` in the env file (for example
`/var/lib/websnapper/websnapper.sqlite`) and make it writable by the service user. Don't add
`ProtectHome` or a seccomp filter without checking that Chromium still starts: its sandbox needs
user namespaces.

```
sudo systemctl daemon-reload && sudo systemctl enable --now websnapper
journalctl -u websnapper -f
```

## PM2

`ecosystem.config.sample.cjs` is a starting point. Copy it to `ecosystem.config.cjs` (untracked,
so `git pull` leaves your edits alone), review it, then start it from the checkout:

```
cp ecosystem.config.sample.cjs ecosystem.config.cjs
pm2 start ecosystem.config.cjs
pm2 save
pm2 logs websnapper
```

Keep it to fork mode and one instance. Settings stay in `.env`; anything under `env` in the
ecosystem file overrides them. On `SIGINT` (what PM2 sends) websnapper stops accepting
connections, lets queued and in-flight snapshots finish, then closes Chromium. `kill_timeout`
is how long PM2 waits for that before `SIGKILL`: keep it above `WEBSNAPPER_QUEUE_TIMEOUT_MS` +
`WEBSNAPPER_NAVIGATION_TIMEOUT_MS` + `WEBSNAPPER_MAX_DELAY_MS` (40 seconds with the defaults). For PM2 to start on boot,
run `pm2 startup` once and follow its instructions.

## Behind Nginx

```nginx
location /websnapper/ {
    proxy_pass http://127.0.0.1:8490/;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_read_timeout 60s;
}
```

Set `WEBSNAPPER_TRUSTED_PROXIES='127.0.0.1'`. Setting `X-Forwarded-For` to `$remote_addr`
(rather than appending) stops clients supplying their own.

## Behind Apache

```apache
ProxyPass        /websnapper/ http://127.0.0.1:8490/
ProxyPassReverse /websnapper/ http://127.0.0.1:8490/
ProxyTimeout 60
```

`mod_proxy_http` appends the client address to `X-Forwarded-For`; set
`WEBSNAPPER_TRUSTED_PROXIES='127.0.0.1'`.

## Exposed beyond the LAN

- Keep `WEBSNAPPER_AUTH_MODE='token'`
- Use `block-list` with `config/private-networks.txt` (and `config/https-only.txt` if nothing
  internal is served over HTTPS), or an `allow-list`, so the service can't be
  used to look inside your network. Rules match URLs, not resolved addresses: a public host name
  pointing at a private address gets through, and so do WebSocket and WebRTC connections
- For real isolation, block the internal network with a firewall for the user websnapper runs as.
  Share preview refuses private addresses by itself, but snapshots don't
- Keep `WEBSNAPPER_HOST='127.0.0.1'` and let the proxy terminate TLS

## Upgrading

```
git pull && npm ci && npm run build
./bin/websnapper db migrate
sudo systemctl restart websnapper   # or: pm2 restart websnapper
```
