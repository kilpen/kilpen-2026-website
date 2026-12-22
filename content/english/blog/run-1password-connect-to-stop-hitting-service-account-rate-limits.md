---
title: "Run 1Password Connect to Stop Hitting Service Account Rate Limits"
meta_title: "1Password Service Account Rate Limits and Connect"
description: "1Password service accounts share a daily request quota. Run a Connect server on localhost so routine secret reads stop using it, then measure the difference."
date: 2026-12-21T00:00:00Z
image: "/images/solutions/run-1password-connect-to-stop-hitting-service-account-rate-limits.png"
categories: ["Solutions"]
author: "Christopher"
tags: ["security", "1password", "secrets-management", "docker", "automation", "self-hosting"]
draft: false
---

<script type="text/javascript" src="https://cdnjs.buymeacoffee.com/1.0.0/button.prod.min.js" data-name="bmc-button" data-slug="kilpen" data-color="#FFDD00" data-emoji=""  data-font="Cookie" data-text="Buy me a coffee" data-outline-color="#000000" data-font-color="#000000" data-coffee-color="#ffffff" ></script>

SKILL LEVEL:  Intermediate.

1Password service accounts are a good way to give scripts, cron jobs and AI agents access to secrets without anyone's personal login.  They work well until the day every automation fails at once with "Too Many Requests".  We ran into this on our own automation host.  The cause was not one runaway script.  It was a lot of small, well-behaved jobs that each read a few secrets, all drawing from one shared daily quota.

In this article we'll explain how those limits work, show how to check where you stand, and set up a 1Password Connect server on the same machine as your automations so routine reads stop counting against the quota.  We'll also cover the trade-offs, because Connect is not free to run, even if it costs nothing extra.

{{< notice "info" >}}
This article is based on our own setup.  The Docker steps are written for a fresh Ubuntu 24.04 server.  Run them as root, or add `sudo`.  Vault and item names such as `Automation` and `Example API Key` are placeholders.  Creating the Connect server needs a 1Password account and an admin's workstation with the 1Password CLI signed in.
{{< /notice >}}

*Tested on Ubuntu 24.04, Docker 29.1, Docker Compose 2.40 and Connect 1.8.5, December 2026.  Creating the Connect server and token, starting it with real credentials, and the heartbeat, vault, CLI and rate-limit checks need a 1Password account and were checked against 1Password's developer documentation instead of being run.*

# What we're building #
* A Connect server (two containers) that listens on `127.0.0.1` only.
* A **read-only** Connect token for one vault, stored in a file only the automation user can read.
* Automations that read through Connect with `op read`, `op run` or a Connect SDK.
* A before-and-after check with `op service-account ratelimit`.

## Understand how service account limits work ##
1Password applies [two kinds of limits](https://www.1password.dev/service-accounts/rate-limits/) to service accounts:

* **Hourly limits per token.**  Reads and writes are counted separately, per 60-minute window.
* **Daily limits per account.**  Reads and writes go into one 24-hour total, shared by **every** service account in your 1Password account.

| Account type | Reads per hour (per token) | Writes per hour (per token) | Requests per day (whole account) |
|---|---|---|---|
| 1Password Business | 10,000 | 1,000 | 50,000 |
| 1Password Teams | 1,000 | 100 | 5,000 |
| 1Password and Families | 1,000 | 100 | 1,000 |

1Password's documentation doesn't list the Teams Starter Pack separately.  On our own Teams Starter Pack account, `op service-account ratelimit` showed a daily limit of 1,000, not the 5,000 listed for Teams.  That's why the `LIMIT` column below matters more than this table.

The daily limit is the one that catches small teams.  Creating another service account gives the new token its own *hourly* allowance, but the docs list that only as a fix for the hourly limit.  The daily limit covers the whole account, so another service account doesn't help there.  Once it runs out, the only options the docs give are waiting until the 24-hour window ends, changing plan or contacting 1Password support.  The docs also note that [some CLI commands make more than one request](https://www.1password.dev/service-accounts/use-with-1password-cli), so a script can use up more quota than its line count suggests.

## Check how close you are ##
The CLI reports usage for the service account in `OP_SERVICE_ACCOUNT_TOKEN`, or for one you name:

<!-- sandbox: skip -->
```bash
op service-account ratelimit
```

The output looks like this example from 1Password's documentation (a Business account):

```text
TYPE       ACTION        LIMIT    USED    REMAINING    RESET
token      write         1000     0       1000         N/A
token      read          10000    3       9997         59 minutes from now
account    read_write    50000    3       49997        23 hours from now
```

Trust the `LIMIT` column over the table above.  It shows the limit 1Password actually applies to your account.  Run the command at the end of a normal day.  If the `account` row is regularly more than halfway used, it's time to act.

## Decide whether Connect fits ##
[1Password Connect](https://www.1password.dev/connect/) is a server you host yourself.  It gives your apps a REST API for the vaults you choose.  It runs as [two containers](https://www.1password.dev/connect/concepts/): `connect-sync` keeps an encrypted copy of your data in sync with 1Password.com, and `connect-api` answers your requests from that copy.

That local copy is what helps with the quota.  1Password's [Secrets Automation comparison](https://www.1password.dev/secrets-automation/) lists "Rate limits" and "Request quotas" as **Yes** for service accounts and **No** for Connect servers.  It says Connect "enables unlimited re-requests after the server fetches your secrets for the first time."  The same comparison lists both options as included with a 1Password subscription.  The Connect overview adds that 1Password still applies internal rate limits, only when a Connect server first fetches secrets, such as at startup, so don't restart it in a loop.

A service account is still the better fit when:

* **Your jobs run on short-lived CI runners** with nowhere to keep a server running.
* **The job reads a handful of secrets a day.**  Connect would be more to maintain than it saves.
* **You need to create or edit items from the CLI.**  With Connect, the CLI supports only reads (see below).
* **You use 1Password's newer SDKs.**  They [authenticate](https://www.1password.dev/sdks/) with a service account or the desktop app, not with Connect.  Connect has its own Go, Python and JavaScript SDKs.

## Create the Connect server and a read-only token ##
Do this on an admin's workstation, signed in to the 1Password CLI as a person, not as a service account.  [Requirements](https://www.1password.dev/connect/get-started/): you need to be in a group that can manage Secrets Automation, and you need a dedicated vault.  Connect can't use the built-in Personal, Private, Employee or default Shared vaults.

<!-- sandbox: skip -->
```bash
op connect server create "automation-host" --vaults Automation
```

This [saves `1password-credentials.json`](https://www.1password.dev/cli/reference/management-commands/connect/) in the current directory.  Next, create a token.  The `,r` suffix makes it read-only, and the token expires after 90 days:

<!-- sandbox: skip -->
```bash
op connect token create "automation-host-read" --server "automation-host" \
  --vault "Automation,r" --expires-in 90d
```

The command prints the token once.  Keep it somewhere safe for the next steps.  Store the credentials file and the token in an **admin** vault in 1Password, not in the `Automation` vault, so you can rebuild the server later.

## Install Docker and save the compose file ##
On the automation host:

```bash
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y docker.io docker-compose-v2 curl jq
systemctl enable --now docker
install -d -o root -g root -m 0700 /opt/op-connect
```

Save this as `/opt/op-connect/docker-compose.yml`.  Three things are different from 1Password's [example](https://github.com/1Password/connect/tree/main/examples/docker/compose):

* The API port is published on `127.0.0.1` only, so nothing outside the machine can reach it.
* The sync container publishes no port at all.
* The images are pinned to one version.

The `OP_BUS_*` settings tell the two containers exactly where to find each other.  Without them, they [discover each other automatically](https://www.1password.dev/connect/server-configuration/), which needs an extra container capability.

<!-- sandbox: file /opt/op-connect/docker-compose.yml -->
```yaml
services:
  op-connect-api:
    image: 1password/connect-api:1.8.5
    restart: unless-stopped
    ports:
      - "127.0.0.1:8080:8080"
    environment:
      OP_BUS_PORT: "11220"
      OP_BUS_PEERS: "op-connect-sync:11220"
    volumes:
      - "./1password-credentials.json:/home/opuser/.op/1password-credentials.json:ro"
      - "data:/home/opuser/.op/data"
    security_opt:
      - "no-new-privileges:true"

  op-connect-sync:
    image: 1password/connect-sync:1.8.5
    restart: unless-stopped
    environment:
      OP_BUS_PORT: "11220"
      OP_BUS_PEERS: "op-connect-api:11220"
    volumes:
      - "./1password-credentials.json:/home/opuser/.op/1password-credentials.json:ro"
      - "data:/home/opuser/.op/data"
    security_opt:
      - "no-new-privileges:true"

volumes:
  data:
```

```bash
cd /opt/op-connect
docker compose pull
```

## Lock down the credentials file ##
Both containers run as a non-root user called `opuser`, so they need to be able to read the credentials file.  The common fix you'll see online is `chmod a+r`, which lets every user on the host read it.  It's better to give the file to `opuser`'s numeric ID alone.  The images contain no shell, so read the ID from the image's `/etc/passwd` without running it:

```bash
for img in connect-api connect-sync; do
  cid=$(docker create "1password/${img}:1.8.5")
  docker cp "${cid}:/etc/passwd" - | tar -xO \
    | awk -F: -v img="$img" '$1 == "opuser" { print img ": uid=" $3 " gid=" $4 }'
  docker rm "$cid" > /dev/null
done
```

Both lines should show the same IDs.  (For 1.8.5, both show `uid=999 gid=999`.)  Copy the credentials file to the server (with `scp`, for example), then:

<!-- sandbox: skip -->
```bash
cd /opt/op-connect
chown <OPUSER_UID>:<OPUSER_GID> 1password-credentials.json
chmod 0400 1password-credentials.json
```

The `/opt/op-connect` directory is root-only (`0700`), so no ordinary host account can get to the file, even one that happens to share that ID.  Delete the copy on your workstation once it's safely in the admin vault.

## Start Connect and test it ##
Make sure the credentials file is in place first.  If it's missing, Docker creates an empty directory with that name and the containers won't start.

<!-- sandbox: skip -->
```bash
cd /opt/op-connect
docker compose up -d
docker compose logs --tail 20
```

A `did not initialize bus connection to peer` warning right after start is normal while the other container is still booting.  It should clear within a few seconds.

The [heartbeat endpoint](https://www.1password.dev/connect/api-reference/get-heartbeat/) needs no token and returns a single dot when the API is up:

<!-- sandbox: skip -->
```console
$ curl -fsS http://127.0.0.1:8080/heartbeat
.
```

Then list the vaults the token can see.  You should get `Automation` and nothing else:

<!-- sandbox: skip -->
```bash
read -rs OP_CONNECT_TOKEN && export OP_CONNECT_TOKEN   # paste the token, press Enter
curl -fsS -H "Authorization: Bearer ${OP_CONNECT_TOKEN}" \
  http://127.0.0.1:8080/v1/vaults | jq -r '.[].name'
```

## Store the token for the automation user ##
Anything on the machine can reach `127.0.0.1:8080`, so the token is what really protects your vault.  Keep it in a file that only the account running your jobs can read.  We use `automation` as the account name here:

<!-- sandbox: skip -->
```bash
id automation || useradd --system --create-home --shell /bin/bash automation
install -d -o automation -g automation -m 0700 /home/automation/.config/op-connect
sudo -u automation sh -c 'umask 077; cat > /home/automation/.config/op-connect/token'
# paste the token, press Enter, then Ctrl-D
chmod 0400 /home/automation/.config/op-connect/token
```

For systemd services, `LoadCredential=` can give a service the file without making it readable by the service's own user.

## Point your tools at Connect ##
The 1Password CLI switches to Connect when [two environment variables](https://www.1password.dev/connect/cli/) are set.  [Install the CLI](https://www.1password.dev/cli/get-started) on the host first.  Then, in the automation user's scripts:

<!-- sandbox: skip -->
```bash
export OP_CONNECT_HOST=http://127.0.0.1:8080
export OP_CONNECT_TOKEN="$(cat "$HOME/.config/op-connect/token")"
op read "op://Automation/Example API Key/credential"
```

With Connect, the CLI supports `op run`, `op inject`, `op read` and `op item get --format json`.  That covers most automations, which only read secrets.  Anything else, such as creating or editing items, still needs a service account or a person.  The [Connect Python SDK](https://github.com/1Password/connect-sdk-python) reads the same two variables through `new_client_from_environment()`.  The Go SDK has `connect.NewClientFromEnvironment()`, which works the same way.  With the JavaScript SDK, pass the host and token to `OnePasswordConnect()` yourself.

The documentation doesn't say what happens when `OP_CONNECT_*` and `OP_SERVICE_ACCOUNT_TOKEN` are set at the same time.  Set only one or the other for each job, so you always know which path a read takes.

## Measure the difference ##
Don't assume it worked.  Measure it.  In a shell set up the way your service-account jobs normally are (with `OP_SERVICE_ACCOUNT_TOKEN` and **no** Connect variables), note the `account` row:

<!-- sandbox: skip -->
```bash
env -u OP_CONNECT_HOST -u OP_CONNECT_TOKEN op service-account ratelimit
```

As the automation user, with the Connect variables set, make some reads:

<!-- sandbox: skip -->
```bash
for i in $(seq 1 20); do op read "op://Automation/Example API Key/credential" > /dev/null; done
```

Run the ratelimit command again.  The `USED` count should not have gone up by anything like 20.  Then move your busiest jobs over first, and check the account row again at the end of the day.

## Know the trade-offs ##
* **It's another service to run.**  Connect needs to stay up, or every job that depends on it fails.  Add the heartbeat to your monitoring.
* **It needs patching.**  Pinned images don't update themselves.  Watch for new Connect releases and upgrade on purpose.  Our [weekly Trivy scans](/blog/weekly-container-vulnerability-scans-with-trivy-and-a-systemd-timer/) will flag old images.
* **The credentials file is sensitive.**  It holds the encrypted credentials the server uses to authenticate with 1Password.  Protect it like a password, and keep the copy in your admin vault.
* **Tokens are bearer secrets.**  Anyone who has the token and can reach the port can read its vaults.  Give each host its own read-only token, set an expiry, and keep a note of what uses which token.  Tokens [can't be edited](https://www.1password.dev/connect/manage-connect/).  To change a token's vault access, revoke it and create a new one under **Developer > Connect servers** on 1Password.com.
* **The data lives on your disk.**  The synced copy is encrypted, but it is on your host, so the host's own security matters.  Our [Linux Security Best Practices guide](/client-security-guides/linux-security-best-practices/) is a good baseline.

# Need more help? #
Are your automations starting to bump into 1Password's limits, or are you not sure how many scripts are reading secrets at all?  Our [IT Operations](/it-ops/) service sets up and looks after secrets automation like this for small nonprofits, law firms and mission-driven organizations.  [Contact us](/contact/) and we'll get right back to you.
