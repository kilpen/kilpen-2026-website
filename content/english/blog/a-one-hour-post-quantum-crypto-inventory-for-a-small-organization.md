---
title: "A One-Hour Post-Quantum Crypto Inventory for a Small Organization"
meta_title: "Post-Quantum Readiness Check for Small Organizations"
description: "Asked if you're ready for post-quantum crypto? Spend an hour checking SSH, TLS, VPN and DKIM keys read-only, then sort what matters now from what can wait."
date: 2026-12-07T00:00:00Z
image: "/images/solutions/one-hour-post-quantum-crypto-inventory.png"
categories: ["How To"]
author: "Christopher"
tags: ["security", "post-quantum", "ssh", "tls", "openssl", "dkim", "wireguard", "cloudflare"]
draft: false
---

<script type="text/javascript" src="https://cdnjs.buymeacoffee.com/1.0.0/button.prod.min.js" data-name="bmc-button" data-slug="kilpen" data-color="#FFDD00" data-emoji=""  data-font="Cookie" data-text="Buy me a coffee" data-outline-color="#000000" data-font-color="#000000" data-coffee-color="#ffffff" ></script>

SKILL LEVEL:  Intermediate.

"Are we ready for post-quantum?" is turning up in board meetings and vendor questionnaires. NIST finalized its transition report, [IR 8547](https://csrc.nist.gov/pubs/ir/8547/final), in October 2026. The UK's NCSC [suggests a timeline](https://www.ncsc.gov.uk/guidance/pqc-migration-timelines): finish discovery by 2028, do the highest-priority migrations by 2031, and complete the move by 2035. That guidance is written for large organizations with security teams. A nonprofit or a ten-person law firm needs a smaller first step: knowing what it actually has.

This article walks through that first step. It's a **read-only** inventory that takes about an hour. You don't change any settings or log in to production servers, and you don't need a paid scanner. You check your SSH servers, your public websites, your VPN and your email signing keys, list what your vendors control, and sort the results by the one question that matters: *could traffic recorded today be read later?*

{{< notice "info" >}}
This article is based on our work for clients. The commands were written for a fresh Ubuntu 24.04 server, which you can use as a throwaway test machine. `example.org`, `203.0.113.10` and the selector names are placeholders. Replace them with your own.
{{< /notice >}}

*Tested on Ubuntu 24.04 LTS (OpenSSH 9.6p1, OpenSSL 3.0.13) and Ubuntu 26.04 LTS (OpenSSH 10.2p1, OpenSSL 3.5.5), December 2026. Not run: the checks against real SSH servers, websites and origins, WireGuard, Tailscale and DNS records, which were checked against vendor documentation instead.*

# Two risks, not one #
A large enough quantum computer would break the public-key algorithms almost everything uses today: RSA and elliptic curves (ECDH, ECDSA, Ed25519). They're used in two different ways, and the urgency is different for each:

* **Key exchange (confidentiality).** This is how two machines agree on a session key. An attacker can record encrypted traffic now and decrypt it once a quantum computer exists. This is called "harvest now, decrypt later". As the [OpenSSH project puts it](https://www.openssh.org/pq.html), "the attacker need not perform this attack in real time." **This is the risk to act on first**, for anything confidential that will still matter in ten or more years, such as client files, case notes, donor and health records.
* **Signatures (authenticity).** Host keys, certificates, DKIM keys and code signing. A forged signature only helps an attacker once they have the quantum computer. OpenSSH notes there is no comparable "store now" risk for signatures. These need to be replaced eventually, mostly by your vendors, but they aren't urgent today.

The fix that's already rolling out is **hybrid key exchange**. It pairs a classical algorithm (X25519) with a post-quantum one (ML-KEM, standardized by NIST as FIPS 203, or the older sntrup761). The connection stays safe as long as either one holds. You'll see names like `mlkem768x25519-sha256` (SSH) and `X25519MLKEM768` (TLS).

# What you'll end up with #
A short table, one row per item:

| Item | Finding | Risk | Who controls it | Action |
|---|---|---|---|---|
| SSH on each server | OpenSSH version, key exchange used | decrypt-later / none | us | |
| Each public website | edge vs. origin, key exchange | decrypt-later / none | us or CDN | |
| VPN | product, version, pre-shared key | decrypt-later / none | us or vendor | |
| Email | DKIM key type and size | forgery | us + mail provider | |
| SaaS holding sensitive data | vendor statement | decrypt-later | vendor | |

Write "unverified" next to anything you inferred rather than tested. That's fine for a first pass.

## Set up a test machine (5 minutes) ##
You can run the client-side checks from any Linux or macOS machine. To practice on a throwaway Ubuntu 24.04 VM, install the tools, including an SSH server to test against:

```bash
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y openssh-client openssh-server openssl bind9-dnsutils curl
systemctl start ssh.socket
```

## Check SSH (15 minutes) ##
SSH has the clearest story. OpenSSH has [used post-quantum key exchange by default since version 9.0](https://www.openssh.org/pq.html) (April 2022), first with `sntrup761x25519-sha512`. Version 9.9 added `mlkem768x25519-sha256`, and 10.0 (April 2025) [made it the default](https://www.openssh.org/releasenotes.html). Since 10.1, the client prints a warning when a connection *doesn't* use post-quantum key exchange.

Start with your own client. Both ends of a connection have to support an algorithm before it can be used:

```bash
ssh -V
ssh -Q kex | grep -E 'mlkem|sntrup'
```

On Ubuntu 24.04 this shows `OpenSSH_9.6p1` and `sntrup761x25519-sha512@openssh.com`. On OpenSSH 9.9 or later you'll also see `mlkem768x25519-sha256`.

Next, check each server **without logging in**. `ssh-keyscan` reads the server's version banner and host keys, and `ssh -vv` shows which key exchange the two sides actually agree on. With `BatchMode=yes` the connection stops at the login prompt, so no password is sent and no session is opened. Here we test against the local server:

```bash
ssh-keyscan -T 5 localhost 2>&1 | grep '^#' | sort -u
ssh-keyscan -T 5 localhost 2>/dev/null | ssh-keygen -lf -
out=$(ssh -vv -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null \
  nobody@localhost true 2>&1 || true)
printf '%s\n' "$out" | grep -E 'remote software version|KEXINIT proposal|KEX algorithms|kex: algorithm|kex: host key algorithm'
```

The output looks something like this. Your build numbers, fingerprints and list of host key types will differ, and some cloud images create only an Ed25519 key:

```text
# localhost:22 SSH-2.0-OpenSSH_9.6p1 Ubuntu-3ubuntu13.<n>
256 SHA256:<fingerprint> localhost (ECDSA)
3072 SHA256:<fingerprint> localhost (RSA)
256 SHA256:<fingerprint> localhost (ED25519)
debug1: Remote protocol version 2.0, remote software version OpenSSH_9.6p1 Ubuntu-3ubuntu13.<n>
debug2: local client KEXINIT proposal
debug2: KEX algorithms: sntrup761x25519-sha512@openssh.com,curve25519-sha256,...
debug2: peer server KEXINIT proposal
debug2: KEX algorithms: sntrup761x25519-sha512@openssh.com,curve25519-sha256,...
debug1: kex: algorithm: sntrup761x25519-sha512@openssh.com
debug1: kex: host key algorithm: ssh-ed25519
```

The `kex: algorithm:` line is the real answer. `sntrup761x25519…` or `mlkem768x25519…` means the session is protected against harvest-now-decrypt-later. `curve25519-sha256` or anything `ecdh`/`diffie-hellman` means it isn't.

Now run the same checks against your real servers:

<!-- sandbox: skip -->
```bash
HOST=203.0.113.10
ssh-keyscan -T 5 "$HOST" 2>&1 | grep '^#' | sort -u
ssh-keyscan -T 5 "$HOST" 2>/dev/null | ssh-keygen -lf -
out=$(ssh -vv -o BatchMode=yes "nobody@$HOST" true 2>&1 || true)
printf '%s\n' "$out" | grep -E 'remote software version|kex: algorithm'
```

How to read the results:

* **OpenSSH below 9.0:** no post-quantum key exchange. Put it at the top of the list. A version that old usually means the operating system itself needs replacing.
* **9.0 or later, but `kex: algorithm` is classical:** someone has set `KexAlgorithms` and removed the hybrid options. This often comes from hardening guides written before 2022. OpenSSH [suggests checking that setting first](https://www.openssh.org/pq.html).
* **Hybrid negotiated:** nothing to do. Upgrade to OpenSSH 10 with your next OS upgrade (Ubuntu 26.04 LTS ships OpenSSH 10.2).

Don't forget the *clients*. A vendor's file-transfer tool or an old SSH client on someone's laptop can force a classical exchange even when your server is current.

Host keys and user keys are signatures, so they belong in the "forgery, not urgent" column. While you're here, list them. Retire DSA keys and RSA keys shorter than 2048 bits. Those are weak today, quantum or not:

```bash
(
  shopt -s nullglob
  for f in /etc/ssh/ssh_host_*_key.pub ~/.ssh/*.pub; do ssh-keygen -lf "$f"; done
)
```

## Check your public websites (15 minutes) ##
For TLS, the important question is **where the encryption ends**. If your site sits behind a CDN such as Cloudflare, the visitor's browser negotiates with the CDN's edge. Cloudflare says [all websites and APIs it serves over TLS 1.3 support hybrid post-quantum key agreement](https://developers.cloudflare.com/ssl/post-quantum-cryptography/), with [no separate setting](https://blog.cloudflare.com/post-quantum-visibility/) to turn on. Current browsers use `X25519MLKEM768` by default: Chrome and Edge 131+, Firefox 132+ on desktop and Safari 26+, according to [Cloudflare's support list](https://developers.cloudflare.com/ssl/post-quantum-cryptography/pqc-support/).

The second hop, from Cloudflare to your server (the "origin"), is separate. Cloudflare's [automatic key exchange](https://developers.cloudflare.com/ssl/post-quantum-cryptography/pqc-to-origin/) is on by default and prefers post-quantum, but only if the origin supports `X25519MLKEM768`. An origin running an older OpenSSL falls back to classical key exchange. If the origin can't be upgraded, Cloudflare suggests [Cloudflare Tunnel](https://developers.cloudflare.com/ssl/post-quantum-cryptography/pqc-cloudflare-products/) as a way to protect that hop.

To test a TLS server for ML-KEM you need OpenSSL 3.5 or later. That release [added ML-KEM](https://openssl-library.org/news/openssl-3.5-notes/), and it offers `X25519MLKEM768` by default. The function below prints the certificate's key type and the key exchange you get by default, then tries a handshake that allows *only* the hybrid group. On an older OpenSSL it says so and skips that part:

```bash
tls_pq_check() {
  local host="$1" addr="${2:-$1}"
  echo "== ${host} (via ${addr})"
  openssl s_client -connect "${addr}:443" -servername "$host" </dev/null 2>/dev/null \
    | openssl x509 -noout -text 2>/dev/null \
    | grep -E 'Public Key Algorithm|Public-Key|NIST CURVE' || echo "could not read certificate"
  openssl s_client -connect "${addr}:443" -servername "$host" </dev/null 2>/dev/null \
    | grep -E 'Temp Key|Negotiated TLS1.3 group' || echo "no key exchange line found"
  if openssl list -kem-algorithms 2>/dev/null | grep -qi 'ml-kem'; then
    openssl s_client -connect "${addr}:443" -servername "$host" -tls1_3 \
      -groups X25519MLKEM768 </dev/null 2>/dev/null \
      | grep 'Negotiated TLS1.3 group' || echo "X25519MLKEM768 handshake failed: classical only"
  else
    echo "ML-KEM test skipped: $(openssl version) has no ML-KEM (needs 3.5 or later)"
  fi
}
tls_pq_check example.com
curl -sI https://example.com | grep -iE '^(server|cf-ray):' || echo "no CDN header found"
```

On Ubuntu 24.04 you'll see the certificate key type, a `Server Temp Key: X25519, 253 bits` line and the "skipped" message. On OpenSSL 3.5, a post-quantum handshake shows `Negotiated TLS1.3 group: X25519MLKEM768`, and a classical one shows a `Temp Key` line instead. A `server: cloudflare` header means the site is behind Cloudflare's edge.

For each of your sites, run the check against the public name, then against the origin's address directly with the same name. That second run tells you how the hidden hop behaves:

<!-- sandbox: skip -->
```bash
tls_pq_check example.org
tls_pq_check example.org 203.0.113.10
```

If you use Cloudflare, the dashboard also shows this. Go to **Observability → Analytics → HTTP Traffic** and scroll down to the card for TLS key exchange groups, which breaks down visitor connections by key exchange.

How to read the results:

* **Behind a post-quantum CDN, origin hybrid too:** low priority.
* **Behind a CDN, origin classical:** medium. Fold an OpenSSL 3.5 upgrade into the next OS upgrade, or use a tunnel.
* **Served directly from a server without ML-KEM** (for example a client portal on an older OS): top of the list if it carries confidential data.

The certificate's key type (RSA or ECDSA) is a signature, so it goes in the forgery column. Post-quantum certificates will come from certificate authorities and browsers. You don't need to do anything about them yet.

## Check your VPN (5 minutes) ##
**WireGuard** uses Curve25519 for key exchange, which is classical. Its protocol has an optional pre-shared key that, [in WireGuard's words](https://www.wireguard.com/protocol/), adds a layer of symmetric-key crypto "for, say, post-quantum resistance". On each WireGuard server, this shows which peers have one, without printing the keys:

<!-- sandbox: skip -->
```bash
wg show all preshared-keys | awk '{ print $1, $2, ($3 == "(none)" ? "NO PSK" : "PSK set") }'
```

**Tailscale** added a hybrid ML-KEM-768 step to its WireGuard handshake in [client version 1.106](https://tailscale.com/blog/pqc-key-exchange) (December 2026). It works automatically, but only when *both* devices run 1.106 or later. Otherwise the connection falls back to the standard handshake. So the check is simple: every device's version.

<!-- sandbox: skip -->
```bash
tailscale version
```

For a firewall or router VPN (IPsec or an "SSL VPN"), write down the make, model and firmware, and ask the vendor whether it supports ML-KEM key exchange. Mark the item "unverified" until they answer.

## Check email signing keys (5 minutes) ##
DKIM signs your outgoing mail. It's a signature, so the quantum risk is forgery, not decryption, and the fix will come from your mail provider. The useful check today is classical: **1024-bit RSA keys** are still around on older setups. [Google recommends 2048-bit keys](https://knowledge.workspace.google.com/admin/security/set-up-dkim) where your provider supports them.

To find your selectors, open a message you sent and look at the `s=` value in its `DKIM-Signature` header. Google Workspace uses `google` by default. Microsoft 365 uses `selector1` and `selector2`. This function decodes a DKIM record and prints the key size. The demo builds a sample 1024-bit record locally, so it works anywhere:

```bash
dkim_key() {
  local rec k p
  rec=$(printf '%s' "$1" | tr -d '" \n')
  k=$(printf '%s' "$rec" | tr ';' '\n' | sed -n 's/^k=//p')
  p=$(printf '%s' "$rec" | tr ';' '\n' | sed -n 's/^p=//p')
  if [ "${k:-rsa}" = "ed25519" ]; then echo "Ed25519"; return; fi
  if [ -z "$p" ]; then echo "no key published"; return; fi
  printf '%s' "$p" | base64 -d | openssl pkey -pubin -inform DER -noout -text 2>/dev/null | head -n 1
}
demo=$(mktemp -d)
openssl genrsa -out "$demo/dkim.key" 1024 2>/dev/null
P=$(openssl rsa -in "$demo/dkim.key" -pubout -outform DER 2>/dev/null | base64 -w0)
dkim_key "\"v=DKIM1; k=rsa; p=${P:0:200}\" \"${P:200}\""
rm -rf "$demo"
```

It prints `Public-Key: (1024 bit)`. For your own domains:

<!-- sandbox: skip -->
```bash
for sel in google selector1 selector2; do
  echo "== ${sel}"
  dkim_key "$(dig +short TXT "${sel}._domainkey.example.org")"
done
dig +short TXT _dmarc.example.org
```

Rotate any 1024-bit key in your mail provider's admin console. While you're looking at DNS, a DMARC policy still at `p=none` is a bigger problem today than anything quantum. Our [guide to locking down domains that never send mail](/blog/lock-down-domains-that-never-send-mail/) covers DMARC basics.

Mail *between* organizations is a decrypt-later concern. Server-to-server mail uses opportunistic TLS, so the key exchange is whatever both providers support. Some providers already negotiate post-quantum TLS on SMTP when the other side supports it. Cloudflare Email Security, for example, [added it in August 2026](https://developers.cloudflare.com/changelog/post/2026-08-17-post-quantum-key-exchange-mx/). You can't control the recipient's side. For documents that must stay confidential for decades, use a client portal or end-to-end encrypted sharing instead of attachments.

## List what you can't change (10 minutes) ##
For most small organizations, the biggest part of the answer sits with vendors: email, file storage, case management, donor CRM, accounting and e-signature. You can't scan their back ends, and you don't need to. List each service that holds long-lived confidential data and ask each one the same two questions:

1. Do your public endpoints support hybrid ML-KEM key exchange in TLS 1.3?
2. What's your roadmap for post-quantum protection of stored data and signatures?

Record the answers with their dates. Our [Vendor Security Requirements](/client-security-guides/vendor-security-requirements/) and [Third-Party Risk Management](/client-security-guides/third-party-risk-management/) guides cover how to fold questions like these into your regular vendor reviews.

## Sort the list (5 minutes) ##
Go through the table and give each row one of three labels:

1. **Fix first: decrypt-later on systems you control.** SSH servers below OpenSSH 9.0 or with PQ removed from `KexAlgorithms`. Confidential sites served directly from an origin without ML-KEM. WireGuard tunnels without a pre-shared key that carry sensitive data. Most of these are fixed by an OS upgrade you probably owed anyway.
2. **Fix now, but for classical reasons.** 1024-bit DKIM keys, DMARC at `p=none`, short RSA or DSA SSH keys, and gaps in 2-step verification (see our [2SV onboarding guide](/blog/onboard-new-workspace-users-without-2-step-verification-lockouts/)). These risks exist today.
3. **Track: signatures and vendor roadmaps.** Certificates, host keys, DKIM key types and SaaS back ends. Keep the inventory current and revisit it at each annual review.

Then pick your top three and put dates on them. For many cloud-first organizations, the result is reassuring. Current browsers, CDNs and major SaaS front ends already handle much of the key exchange, and the real work comes down to one or two older servers and a DNS record.

# Checklist #
* [ ] Every server's OpenSSH version and **negotiated** key exchange are recorded.
* [ ] Every public site is checked at the edge and at the origin.
* [ ] VPN products and versions are listed. WireGuard peers are checked for a pre-shared key, and Tailscale devices are on 1.106 or later.
* [ ] DKIM key size and DMARC policy are recorded for every sending domain.
* [ ] Vendors holding long-lived confidential data have been asked the two questions.
* [ ] Each row is labeled fix first, fix now, or track, and the top three have dates.

# Need more help? #
Been asked "are we ready for post-quantum?" and don't have an hour to spare? Our [IT Operations](/it-ops/) service covers server upgrades, DNS and email security for small nonprofits, law firms and mission-driven organizations. Our [Technology Consulting](/technology-consulting/) service can turn this inventory into a migration plan your board can read. [Contact us](/contact/) and we'll get right back to you.
