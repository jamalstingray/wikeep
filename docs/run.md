# Running Wikeep for a team

One small server is enough. In our own test, one process with 20,000 pages, 300 people connected and 60 of them typing used half of one processor core and 230 MB of memory, and opened a page in 2 ms. Wikeep runs as one process and keeps everything in one folder. It cannot be spread over several servers.

## With Docker Compose and HTTPS

Save this as `compose.yaml` and change the address. [Caddy](https://caddyserver.com) gets the certificate by itself.

```yaml
services:
  wikeep:
    image: ghcr.io/uniqueopensource/wikeep
    restart: unless-stopped
    volumes: ["wikeep:/data"]
    environment:
      WIKEEP_URL: https://wiki.example.com
      WIKEEP_BEHIND_PROXY: "1"
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports: ["80:80", "443:443"]
    volumes: ["caddy:/data"]
    command: caddy reverse-proxy --from wiki.example.com --to wikeep:4600
volumes:
  wikeep:
  caddy:
```

```
docker compose up -d
docker compose logs wikeep          # shows the setup link
```

## With systemd

```
sudo npm install -g @uniqueoss/wikeep
sudo useradd --system --home-dir /var/lib/wikeep --create-home wikeep
```

Save this as `/etc/systemd/system/wikeep.service`:

```ini
[Unit]
Description=Wikeep
After=network-online.target
Wants=network-online.target

[Service]
User=wikeep
ExecStart=/usr/bin/env wikeep --data /var/lib/wikeep/data --url https://wiki.example.com --behind-proxy
Restart=always
RestartSec=2
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=/var/lib/wikeep

[Install]
WantedBy=multi-user.target
```

```
sudo systemctl enable --now wikeep
sudo journalctl -u wikeep          # shows the setup link
```

Put a proxy with HTTPS in front of port 4600. With Caddy that is one line: `wiki.example.com { reverse_proxy localhost:4600 }`

## On your own computer: private or public

Without a server, Wikeep runs on your own computer. Choose in **Settings → People** who can reach it:

| Choice | Who can open it | When you start it |
| --- | --- | --- |
| Only this computer | Nobody else | `wikeep` |
| Private: my network | People in the same Wi-Fi or office network | `wikeep --wifi` |
| Public: the internet | Anyone, on any network, with a link | `wikeep --share` |

In every case people have to sign in, and only invited people can join. Tick **Many people can join with the same link** to invite a group.

**Private.** The connection is not encrypted, so only use it in a network you trust. If Windows asks whether to allow it, choose Allow. Some guest Wi-Fi networks keep devices apart, and then it cannot work.

**Public.** Install cloudflared first, a free program from Cloudflare: `winget install Cloudflare.cloudflared` on Windows, `brew install cloudflared` on a Mac, or see [other systems](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/downloads/).

- What people do passes through Cloudflare, which can technically see it.
- The link works while Wikeep runs, and changes every time. Cloudflare offers these links for trying things out, without a promise that they stay up, and for up to 200 connections at once. That is about 60 people.
- For a team that works with it every day, use a small server with its own address, as above.

## Is everything all right?

**Settings → Health** says what needs a look: a disk that fills up, copies that are not made, emails that do not leave, a missing certificate. When something unexpected goes wrong, people see a short code. Look for that code in the log to find the whole story.

`GET /healthz` answers `200` while the wiki can read its data. The Docker image checks it by itself. The answer has `"saving": false` when changes cannot be stored.

## Monitoring

Set `WIKEEP_METRICS_KEY` to a long random text, and Prometheus can read `/metrics`:

```yaml
scrape_configs:
  - job_name: wikeep
    authorization: { credentials: your-long-random-text }
    static_configs:
      - targets: ["wiki.example.com"]
    scheme: https
```

Worth an alarm:

| Reading | When |
| --- | --- |
| `wikeep_saving_ok` | It is `0`. Changes cannot be stored. |
| `wikeep_disk_free_bytes` | Less than three times `wikeep_data_bytes{part="database"}` |
| `wikeep_copy_age_seconds` | More than two days |
| `rate(wikeep_log_lines_total{level="error"}[15m])` | Above `0` for a while |

Nothing in there names a page or a person.

## Logs

The log goes to the standard output. Set `WIKEEP_LOG=json` to get one JSON object on every line, for Loki, Datadog, CloudWatch and the like. Set `WIKEEP_LOG_REQUESTS=1` to add a line for every request, with the visitor's address and account.

## Copies

Switch on the daily copy in **Settings → Wiki**. It is made while people work, checked, and kept in the `backups` folder. Before every update of the data, a copy is set aside too.

**Somewhere else as well.** In the same place, the owner can send the daily copy to any storage that speaks S3: Amazon S3, Cloudflare R2, Backblaze B2, MinIO and others. Files are sent once, the database every day. With a passphrase, everything is locked with AES-256 before it leaves your server. Keep that passphrase somewhere else: without it the copies cannot be opened, by anyone.

You can also set it up without clicking:

| Setting | Example |
| --- | --- |
| `WIKEEP_S3_ENDPOINT` | `https://s3.eu-central-1.amazonaws.com` |
| `WIKEEP_S3_REGION` | `eu-central-1`, or `auto` for Cloudflare R2 |
| `WIKEEP_S3_BUCKET` | `our-copies` |
| `WIKEEP_S3_FOLDER` | `wikeep` |
| `WIKEEP_S3_KEY`, `WIKEEP_S3_SECRET` | The access key and its secret |
| `WIKEEP_S3_PASSPHRASE` | Locks the copies, if you want that |
| `WIKEEP_S3_KEEP` | How many copies to keep, `30` if you leave it out |

**Going back to a copy:**

```
wikeep restore /var/lib/wikeep/data/backups/2027-01-31 --data /var/lib/wikeep/data
```

**When the server is gone**, install Wikeep on a new one, set the values above, and:

```
wikeep download ./copy              # the newest. Add a day, like 2027-01-31, for an older one
wikeep restore ./copy --data /var/lib/wikeep/data
```

Try this once before you need it.

## Updating

Install the new version and start it. The data is updated by itself, after a copy was set aside in `backups/before-updates`. An older version refuses to open data that a newer one has changed, so to go back, restore that copy.

Open tabs notice the update and offer to reload. What people typed in the meantime is not lost.

## Moving to another server

Stop Wikeep, copy the data folder, and start it there. Use `wikeep backup` instead if you do not want to stop it first.

## All settings

| Setting | What it does | Default |
| --- | --- | --- |
| `--port`, `WIKEEP_PORT` | Port to listen on | `4600` |
| `--host`, `WIKEEP_HOST` | Address to listen on | `127.0.0.1`, or `0.0.0.0` in Docker |
| `--data`, `WIKEEP_DATA` | Where everything is kept | `~/.wikeep`, or `/data` in Docker |
| `--url`, `WIKEEP_URL` | The address people use | Set in Settings |
| `--behind-proxy`, `WIKEEP_BEHIND_PROXY` | Trust the visitor address that your proxy passes on. Only use it behind a proxy. | Off |
| `--wifi` | Private: people in the same network can open it | Off |
| `--share` | Public: a link that works from anywhere, through cloudflared | Off |
| `WIKEEP_MAX_UPLOAD_MB` | Largest file | `50` |
| `WIKEEP_LOG` | `text` or `json` | `text` |
| `WIKEEP_LOG_REQUESTS` | Log every request | Off |
| `WIKEEP_METRICS_KEY` | Switches on `/metrics` | Off |

## Commands

| Command | What it does |
| --- | --- |
| `wikeep check` | Looks for damage and missing files. `--repair` mends what can be mended |
| `wikeep backup <folder>` | Makes a full copy, while the wiki runs |
| `wikeep restore <folder>` | Goes back to a copy. What was there is kept aside |
| `wikeep upload`, `wikeep download <folder>` | Sends the newest copy to cloud storage, or fetches it |
| `wikeep export <folder>` | Writes every page as a Markdown file |
| `wikeep password <email>`, `wikeep owner <email>` | A new password for someone, or a new owner |
