# Fail2Ban for metareel

**Jails counting all HTTP 401s in a proxy access log will ban companion apps.**
An expired device can have several requests in flight. Disable blanket 401
rules for this host. If only proxy logs are available, count only **POST
`/api/v1/auth/login` returning 401**.

Set `SERVER_TRUSTED_PROXIES` to the addresses of your own forwarding proxies
and have the edge proxy overwrite client-supplied forwarding headers. Verify
the IP in the server log before enabling a ban. Set `LOG_FILE_PATH` to a file
readable by Fail2Ban. The following filter uses metareel's JSON log format.

Save as `/etc/fail2ban/filter.d/metareel-login.conf`.

```ini
[Definition]
failregex = ^\{"time":"[^"]*","level":"WARN","msg":"auth failure","reason":"bad_password","ip":"<HOST>","path":"/api/v1/auth/login"\}$
ignoreregex =
```

Save as `/etc/fail2ban/jail.d/metareel-login.local`, adjusting the path and
ports for your deployment.

```ini
[metareel-login]
enabled = true
filter = metareel-login
logpath = /var/log/metareel/server.log
port = http,https
findtime = 10m
maxretry = 8
bantime = 1h
```

Use `fail2ban-regex /var/log/metareel/server.log /etc/fail2ban/filter.d/metareel-login.conf`
to check representative logs before reloading. Only failed password attempts
should match. The application also logs `unknown_token`, `session_expired`,
`session_revoked` and `token_reuse`. Expired and revoked messages are limited
to one per session per ten minutes. See the [Fail2Ban filter guide](https://fail2ban.readthedocs.io/en/latest/filters.html).
