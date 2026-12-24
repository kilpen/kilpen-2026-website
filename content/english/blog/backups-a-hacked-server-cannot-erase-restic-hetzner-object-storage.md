---
title: "Backups a Hacked Server Cannot Erase: restic + Hetzner Object Storage"
meta_title: "Ransomware-Resistant restic Backups on Hetzner"
description: "A hacked server can delete its own backups.  Use restic with Hetzner Object Storage, a bucket policy and object lock so deletes only hide files you can restore."
date: 2026-12-24T00:00:00Z
image: "/images/solutions/backups-a-hacked-server-cannot-erase-restic-hetzner-object-storage.png"
categories: ["How To"]
author: "Christopher"
tags: ["security", "backups", "restic", "hetzner", "object-storage", "ransomware", "self-hosting"]
draft: false
---

<script type="text/javascript" src="https://cdnjs.buymeacoffee.com/1.0.0/button.prod.min.js" data-name="bmc-button" data-slug="kilpen" data-color="#FFDD00" data-emoji=""  data-font="Cookie" data-text="Buy me a coffee" data-outline-color="#000000" data-font-color="#000000" data-coffee-color="#ffffff" ></script>

SKILL LEVEL:  Intermediate to Advanced.

A server that backs itself up holds the key to its own backups.  Whoever takes over the server gets that key too, and deleting the backups is an obvious next move before demanding a ransom.  On Hetzner Object Storage the default makes this worse: [each key pair is valid for every bucket in its project](https://docs.hetzner.com/storage/object-storage/faq/s3-credentials), so one stolen key can read, change and delete all of them.

In this article we'll set up [restic](https://restic.net/) so that a delete from the server only *hides* a backup file.  A second key, which never touches the server, can bring it back.  In our rehearsal, on a test bucket, we deleted every backup file with the server's own key, recovered them with the second key, and then passed a full restic check and a restore.

This protection has a time limit, and it doesn't stop a thief from reading your backups.  We'll cover both.

{{< notice "info" >}}
This article is based on a setup we rehearsed ourselves.  The steps are written for Ubuntu 24.04 (64-bit Intel/AMD).  Run them as root, or add `sudo`.  `example-backup`, `1234567` and `EXAMPLESERVERKEY` are placeholders for your bucket, project ID and access key.  You need a Hetzner account, the server, and a separate admin computer.  Try everything on a throwaway bucket first.
{{< /notice >}}

*Tested on Ubuntu 24.04, restic 0.20.0 and AWS CLI 2.44.8, December 2026.  The installs, the settings files and the recovery script's dry run on sample data were run on a fresh server.  The steps that need a Hetzner account were not run from this article.  They follow the setup we rehearsed on a test bucket and the vendors' documentation.  That rehearsal used our own tooling to remove the delete markers.  We tested the script below, including `--apply` and the repair of an overwritten file, with a real restic repository on a local S3 test server (moto).  That test used AWS CLI 2.43.3 on another machine, not the fresh server or Hetzner.  Rehearse it on your own bucket before you rely on it.*

# What we're building #
* A **backup project** that holds the bucket and an **admin key**.  This key never goes on the server.
* A separate, empty **server project** that holds only the server's key.
* A **bucket policy** that lets the server's key list, read, write and delete, and nothing else.
* **Object lock**, plus a **lifecycle rule** that removes hidden files after 35 days.
* A **recovery script** and a rehearsal checklist.

## Understand what protects what ##
A bucket with object lock [always has versioning turned on](https://docs.hetzner.com/storage/object-storage/faq/buckets-objects/).  On a versioned bucket, an ordinary delete doesn't remove the file.  It adds a [delete marker](https://docs.aws.amazon.com/AmazonS3/latest/userguide/DeleteMarker.html) on top, and the file looks gone.  Remove the marker and the file is back.

Three layers build on that:

| Layer | What it does | What it doesn't do |
|---|---|---|
| Bucket policy | Stops the server's key from permanently deleting old versions or changing the bucket's settings | Limit the admin key |
| Object lock | Blocks permanent deletion of each file version for a set time after upload | Renew itself as the file gets older |
| Lifecycle rule | Permanently removes hidden files after a set number of days | Wait for you to notice an attack |

The lock period starts when a file is **uploaded**.  restic keeps using old data files for months, so most of a mature repository will be past its lock.  For those files, the bucket policy stops the server's key and the lifecycle rule sets your recovery deadline.  The admin key could delete them permanently, so guard it carefully.

## Install restic and the AWS CLI ##
Install both tools on the admin computer.  The server itself only needs restic.  This installs the restic release that was current at the time of writing and checks it against the published checksum:

```bash
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y bzip2 ca-certificates curl jq openssl unzip

RESTIC_VERSION=0.20.0
WORK=$(mktemp -d)
cd "$WORK"
BASE="https://github.com/restic/restic/releases/download/v${RESTIC_VERSION}"
curl -fsSLO "${BASE}/restic_${RESTIC_VERSION}_linux_amd64.bz2"
curl -fsSLO "${BASE}/SHA256SUMS"
grep "  restic_${RESTIC_VERSION}_linux_amd64.bz2\$" SHA256SUMS | sha256sum -c -
bunzip2 "restic_${RESTIC_VERSION}_linux_amd64.bz2"
install -m 0755 "restic_${RESTIC_VERSION}_linux_amd64" /usr/local/bin/restic
cd /
rm -rf "$WORK"
restic version
```

Next, the AWS CLI, which works with Hetzner's S3-compatible storage.  AWS also publishes a signature for each download.  Its [install guide](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-version.html) shows how to verify it.

```bash
AWSCLI_VERSION=2.44.8
WORK=$(mktemp -d)
cd "$WORK"
curl -fsSL -o awscliv2.zip \
  "https://awscli.amazonaws.com/awscli-exe-linux-x86_64-${AWSCLI_VERSION}.zip"
unzip -q awscliv2.zip
./aws/install --update
cd /
rm -rf "$WORK"
aws --version
```

## Create two projects and two keys ##
In the Hetzner Console:

1. Create a project for backups, such as `backups`.  Under **Security > S3 Credentials**, [generate a key](https://docs.hetzner.com/storage/object-storage/getting-started/generating-s3-keys/).  This is the **admin key**.
2. Create a second project, such as `backup-key-server1`, and leave it empty.  Generate a key there.  This is the **server key**.
3. Write down the second project's ID, which is the number in its Console URL.

Hetzner shows each secret key only once.  Save both in your password manager.  Use a separate project, key and bucket for each server, so that one stolen key exposes only one server's backups.

On the admin computer, create a profile for the admin key:

```bash
aws configure set region hel1 --profile backup-admin
aws configure set endpoint_url https://hel1.your-objectstorage.com --profile backup-admin
aws configure set request_checksum_calculation when_required --profile backup-admin
aws configure set response_checksum_validation when_required --profile backup-admin
aws configure get endpoint_url --profile backup-admin
```

Change `hel1` if you use Falkenstein (`fsn1`) or Nuremberg (`nbg1`).  Then add the key itself.  Press Enter to keep the region:

<!-- sandbox: skip -->
```bash
aws configure --profile backup-admin
```

## Create the bucket with object lock ##
Object lock has to be turned on **when the bucket is created**.  Hetzner [can't add it later](https://docs.hetzner.com/storage/object-storage/howto-protect-objects/protect-object-lock-retention).

<!-- sandbox: skip -->
```bash
export AWS_PROFILE=backup-admin
aws s3api create-bucket --bucket example-backup \
  --object-lock-enabled-for-bucket \
  --create-bucket-configuration LocationConstraint=hel1 \
  --endpoint-url https://hel1.your-objectstorage.com
```

Enabling the feature doesn't lock anything yet.  The default retention does that, and you have two modes to choose from:

* **Governance:** someone with the bypass permission can end the lock early by asking for it explicitly.  Assume that includes anyone who holds the admin key.
* **Compliance:** [no one can end the retention period early](https://docs.hetzner.com/storage/object-storage/faq/buckets-objects/), including you.  A mistake stays on your bill until the lock runs out.

Start with governance while you test.  Consider compliance once your rehearsal passes and you know what the storage costs.  Neither mode protects you from losing the Hetzner account itself: Hetzner stores data only while your contract is active.  Keep another copy somewhere else.

```bash
install -d -m 0700 /root/backup-admin
```

Save this as `/root/backup-admin/lock.json`:

<!-- sandbox: file /root/backup-admin/lock.json -->
```json
{
  "ObjectLockEnabled": "Enabled",
  "Rule": {
    "DefaultRetention": { "Mode": "GOVERNANCE", "Days": 30 }
  }
}
```

## Limit what the server's key can do ##
The server's key comes from another project, so it has no access to this bucket until a policy grants it.  Save this as `/root/backup-admin/policy.json`.  The number after `p` is the ID of the **server** project, not the backup project:

<!-- sandbox: file /root/backup-admin/policy.json -->
```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ServerListsBucket",
      "Effect": "Allow",
      "Principal": { "AWS": "arn:aws:iam:::user/p1234567:EXAMPLESERVERKEY" },
      "Action": ["s3:ListBucket", "s3:GetBucketLocation", "s3:ListBucketMultipartUploads"],
      "Resource": "arn:aws:s3:::example-backup"
    },
    {
      "Sid": "ServerUsesFiles",
      "Effect": "Allow",
      "Principal": { "AWS": "arn:aws:iam:::user/p1234567:EXAMPLESERVERKEY" },
      "Action": [
        "s3:GetObject", "s3:PutObject", "s3:DeleteObject",
        "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"
      ],
      "Resource": "arn:aws:s3:::example-backup/*"
    }
  ]
}
```

`s3:DeleteObjectVersion` is missing on purpose.  It's the permission needed to [delete a specific version](https://docs.aws.amazon.com/cli/latest/reference/s3api/delete-object.html) for good.  Never use `s3:*` here.

The multipart actions let restic upload large files in parts and clean up after an interrupted upload.

## Clean up hidden files after the lock ends ##
Without a lifecycle rule, every file restic removes would stay in the bucket, and on your bill, forever.  Save this as `/root/backup-admin/lifecycle.json`:

<!-- sandbox: file /root/backup-admin/lifecycle.json -->
```json
{
  "Rules": [
    {
      "ID": "remove-old-versions",
      "Status": "Enabled",
      "Filter": { "Prefix": "" },
      "NoncurrentVersionExpiration": { "NoncurrentDays": 35 },
      "AbortIncompleteMultipartUpload": { "DaysAfterInitiation": 7 }
    },
    {
      "ID": "remove-leftover-markers",
      "Status": "Enabled",
      "Filter": { "Prefix": "" },
      "Expiration": { "ExpiredObjectDeleteMarker": true }
    }
  ]
}
```

The 35 days start when a file is deleted or replaced.  **That's your recovery deadline.**  If an attacker deletes everything and nobody notices for 35 days, the files are gone.  Pick a number longer than your slowest realistic response, holidays included.

Don't add an `Expiration` rule with `Days`.  It would hide backup files that restic still needs, just because they're old.

Check that all three files are valid JSON:

```bash
cd /root/backup-admin
for f in lock.json policy.json lifecycle.json; do
  jq empty "$f" && echo "$f: valid JSON"
done
```

Then apply them and read the settings back:

<!-- sandbox: skip -->
```bash
export AWS_PROFILE=backup-admin
cd /root/backup-admin
aws s3api put-object-lock-configuration --bucket example-backup \
  --object-lock-configuration file://lock.json
aws s3api put-bucket-policy --bucket example-backup --policy file://policy.json
aws s3api put-bucket-lifecycle-configuration --bucket example-backup \
  --lifecycle-configuration file://lifecycle.json

aws s3api get-object-lock-configuration --bucket example-backup
aws s3api get-bucket-policy --bucket example-backup
aws s3api get-bucket-lifecycle-configuration --bucket example-backup
```

Allow a few minutes for changes to apply.  Set the lock before the first backup, because the default applies only to new files.

## Set up restic on the server ##
On the server, create a restic password:

```bash
install -d -m 0700 /etc/restic
(umask 077; openssl rand -base64 32 > /etc/restic/password)
```

**Copy this password to your password manager now.**  If the server's copy is the only one, losing the server means losing the backups.

Save this as `/etc/restic/backup.env`:

<!-- sandbox: file /etc/restic/backup.env -->
```bash
export AWS_ACCESS_KEY_ID="EXAMPLESERVERKEY"
export AWS_SECRET_ACCESS_KEY="replace-with-the-server-secret-key"
export AWS_DEFAULT_REGION="hel1"
export RESTIC_REPOSITORY="s3:https://hel1.your-objectstorage.com/example-backup"
export RESTIC_PASSWORD_FILE="/etc/restic/password"
```

Restrict the file, then put in the real key:

```bash
chmod 0600 /etc/restic/backup.env
```

Create the repository and run a first backup:

<!-- sandbox: skip -->
```bash
. /etc/restic/backup.env
restic init
restic backup /etc /home
restic snapshots
```

Schedule the backup with cron or a systemd timer.  Our [Trivy article](/blog/weekly-container-vulnerability-scans-with-trivy-and-a-systemd-timer/) has a timer you can adapt.

## Know how forget and prune behave ##
restic's own cleanup still works under the lock:

<!-- sandbox: skip -->
```bash
. /etc/restic/backup.env
restic forget --keep-within 60d --prune
```

`forget` removes snapshots, and `prune` removes data that no snapshot needs.  To restic the files are gone.  In the bucket they're hidden, and the lifecycle rule removes them 35 days later.  With these numbers the 30-day lock has always ended by then, because it started earlier, at upload.  If you change them, keep the lifecycle period longer than the lock.

* **Pruning saves money late.**  You pay for removed data for another 35 days.
* **Fake snapshots can push out real ones.**  An attacker can add snapshots so that a rule like "keep the last 10" discards yours.  restic's documentation [recommends `--keep-within`](https://restic.readthedocs.io/en/stable/060_forget.html) for append-only repositories for this reason, and it's a sensible choice here too.

## Save the recovery script ##
The script works from a saved list of every version in the bucket.  The AWS CLI [fetches all pages by itself](https://docs.aws.amazon.com/cli/latest/userguide/cli-usage-pagination.html), 1,000 entries at a time, as long as you don't add `--no-paginate` or `--max-items`.

The script removes only delete markers created **since a time you give it**, so files that restic pruned earlier stay hidden.  It ignores restic's temporary lock files and anything that isn't named like a restic file.  It also lists files that were overwritten.  By default it changes nothing.

Save it on the admin computer as `/usr/local/sbin/restic-undelete`:

<!-- sandbox: file /usr/local/sbin/restic-undelete -->
```bash
#!/usr/bin/env bash
# restic-undelete: remove delete markers from a versioned restic bucket.
# Dry run: restic-undelete LISTING.json SINCE_UTC
# Apply:   restic-undelete LISTING.json SINCE_UTC --apply BUCKET
set -euo pipefail

usage() {
  echo "Usage: restic-undelete LISTING.json YYYY-MM-DDTHH:MM:SS [--apply BUCKET]" >&2
  exit 2
}

[[ $# -eq 2 || ( $# -eq 4 && "$3" == "--apply" ) ]] || usage
listing="$1"
since="$2"
bucket="${4:-}"
[[ "$since" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}$ ]] || usage
jq -e 'type == "object"' "$listing" > /dev/null

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Only touch names restic uses.  Lock files are left out on purpose.
defs='
  def restic_file: .Key | test("\\A([A-Za-z0-9._-]+/)*(config|(keys|snapshots|index|data/[0-9a-f]{2})/[0-9a-f]{64})\\z");
  def recent: .LastModified[0:19] >= $since;
'

# 1. Delete markers created since the given time (NUL-separated key, version).
jq -j --arg since "$since" "$defs"'
  .DeleteMarkers[]? | select(restic_file and recent)
  | .Key, "\u0000", .VersionId, "\u0000"' "$listing" > "$work/markers"

# 2. Files that got a new version since then, with the oldest version.
#    restic never rewrites a file, so the oldest version is the original.
jq -r --arg since "$since" "$defs"'
  [.Versions[]? | select(restic_file)] | group_by(.Key)[]
  | select(length > 1 and any(.[]; recent))
  | min_by(.LastModified)
  | [.Key, .VersionId] | @tsv' "$listing" > "$work/overwritten"

markers=$(( $(tr -cd '\0' < "$work/markers" | wc -c) / 2 ))
echo "Delete markers to remove: ${markers}"
tr '\0' '\n' < "$work/markers" | awk 'NR % 2 && ++n <= 10 { print "  " $0 }'
echo "Overwritten files to fix by hand: $(wc -l < "$work/overwritten")"
cat "$work/overwritten"

if [[ -z "$bucket" ]]; then
  echo "Dry run.  Nothing was changed."
  exit 0
fi

# 3. Remove the markers, eight at a time.
failed=0
xargs -0 -r -n 2 -P 8 bash -c '
  aws s3api delete-object --bucket "$0" --key="$1" --version-id="$2" > /dev/null \
    || { echo "failed: $1" >&2; exit 1; }' "$bucket" < "$work/markers" || failed=1

if [[ "$failed" -ne 0 ]]; then
  echo "Some markers were not removed.  Make a new listing and run again." >&2
  exit 1
fi
echo "Done.  Make a new listing and do another dry run: it should show 0 delete markers."
```

```bash
chmod 0700 /usr/local/sbin/restic-undelete
bash -n /usr/local/sbin/restic-undelete && echo "syntax OK"
```

You can try the dry run without a bucket.  Save this made-up listing as `/root/backup-admin/sample.json`:

<!-- sandbox: file /root/backup-admin/sample.json -->
```json
{
  "DeleteMarkers": [
    {
      "Key": "data/01/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      "VersionId": "marker-1", "IsLatest": true,
      "LastModified": "2026-12-20T02:15:00+00:00"
    },
    {
      "Key": "snapshots/fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
      "VersionId": "marker-2", "IsLatest": true,
      "LastModified": "2026-12-20T02:15:01+00:00"
    },
    {
      "Key": "index/00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff",
      "VersionId": "marker-3", "IsLatest": true,
      "LastModified": "2026-12-10T03:00:00+00:00"
    },
    {
      "Key": "locks/00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff",
      "VersionId": "marker-4", "IsLatest": true,
      "LastModified": "2026-12-20T02:15:02+00:00"
    }
  ],
  "Versions": [
    {
      "Key": "config", "VersionId": "junk-config", "IsLatest": true,
      "LastModified": "2026-12-20T02:16:00+00:00"
    },
    {
      "Key": "config", "VersionId": "good-config", "IsLatest": false,
      "LastModified": "2026-11-01T03:00:00+00:00"
    }
  ]
}
```

The script should pick two of the four markers.  It skips the one from an earlier prune and the one on a lock file.  It should also spot the overwritten `config`:

```console
$ restic-undelete /root/backup-admin/sample.json 2026-12-20T00:00:00
Delete markers to remove: 2
  data/01/0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
  snapshots/fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210
Overwritten files to fix by hand: 1
config	good-config
Dry run.  Nothing was changed.
```

## Recover after an attack ##
Work from the admin computer or another clean machine, never from the hacked server.

**1. Cut off the stolen key and stop the clock.**  Generate a new key in the server project and put it in `policy.json` in place of the old one.  Applying the policy removes the old key's access to this bucket.  Deleting the lifecycle rules stops hidden files from expiring while you work.

<!-- sandbox: skip -->
```bash
export AWS_PROFILE=backup-admin
aws s3api put-bucket-policy --bucket example-backup \
  --policy file:///root/backup-admin/policy.json
aws s3api delete-bucket-lifecycle --bucket example-backup
```

Allow a few minutes, then try the old key, using the copy in your password manager.  This must not list any files:

<!-- sandbox: skip -->
```bash
env -u AWS_PROFILE AWS_ACCESS_KEY_ID="<OLD_KEY>" AWS_SECRET_ACCESS_KEY="<OLD_SECRET>" \
  aws s3 ls s3://example-backup --region hel1 \
  --endpoint-url https://hel1.your-objectstorage.com
```

**2. List every version and do a dry run.**  Use a UTC time just before the attack began.  If you're not sure, go earlier.  The worst that happens is that some pruned files come back.

<!-- sandbox: skip -->
```bash
export AWS_PROFILE=backup-admin
aws s3api list-object-versions --bucket example-backup --output json \
  > /root/backup-admin/versions.json
restic-undelete /root/backup-admin/versions.json 2026-12-20T00:00:00
```

Keep `versions.json`.  It's also a record of what the attacker did.

**3. Remove the markers.**  A large repository takes a while, because each file is a separate request.

<!-- sandbox: skip -->
```bash
export AWS_PROFILE=backup-admin
restic-undelete /root/backup-admin/versions.json 2026-12-20T00:00:00 --apply example-backup
```

**4. Fix overwritten files, if there are any.**  Download the good version, using the key and version ID the script printed, and upload it again on top:

<!-- sandbox: skip -->
```bash
export AWS_PROFILE=backup-admin
aws s3api get-object --bucket example-backup --key config \
  --version-id "<GOOD_VERSION_ID>" /root/backup-admin/config.good
aws s3api put-object --bucket example-backup --key config \
  --body /root/backup-admin/config.good
```

The script keeps listing a file after you've repaired it, because your upload is a new version too.  The full check in step 5 shows whether the repair worked.  If an attacker overwrote many files, put these two commands in a loop.

Our Hetzner rehearsal covered deleted files, not overwritten ones, so include this step in yours.

**5. Check everything, then restore.**  Set the variables from `backup.env` on the clean machine, with the **new** key and the restic password from your password manager.  [`--read-data`](https://restic.readthedocs.io/en/stable/045_working_with_repos.html) downloads and verifies every data file, so it takes a while and uses traffic.  Open a new shell first, so the admin profile and the server key don't mix.  If a lock left by the hacked server blocks the check, run `restic unlock`.

<!-- sandbox: skip -->
```bash
restic check --read-data
restic snapshots
restic restore <SNAPSHOT_ID> --target /srv/restore
```

Choose a snapshot from **before** the break-in by its ID.  Don't use `latest`, because the attacker may have made it.

**6. Start a new repository.**  The attacker had the restic password, and [changing it doesn't lock them out](https://restic.readthedocs.io/en/stable/100_references.html) of data encrypted with the same master key.  Give the rebuilt server a new bucket, key and password.  Put the lifecycle rules back on the old bucket once you no longer need its hidden files.

## Rehearse it before you rely on it ##
Use a throwaway bucket with a **one-day** governance lock and some test data.  A bucket can't be deleted while it still holds locked files, so a long lock would leave you paying for the test.

For the rehearsal only, add a `server-key` profile to the admin computer, set up the same way as `backup-admin`.  Then act as the attacker:

<!-- sandbox: skip -->
```bash
date -u +%Y-%m-%dT%H:%M:%S    # write this down: it's your SINCE time
VID=$(aws s3api list-object-versions --profile backup-admin \
  --bucket example-backup-test --prefix config \
  --query 'Versions[0].VersionId' --output text)

# 1. Permanent delete with the server's key.  This must be refused.
aws s3api delete-object --profile server-key --bucket example-backup-test \
  --key config --version-id "$VID" || echo "refused"

# 2. The version must still exist and show a lock mode and end date.
aws s3api get-object-retention --profile backup-admin \
  --bucket example-backup-test --key config --version-id "$VID"

# 3. Ordinary delete of everything.  This works, but only hides the files.
aws s3 rm s3://example-backup-test --recursive --profile server-key
```

In our tests, some refusals crashed the AWS CLI instead of giving a clean "access denied" message.  Judge the result by whether the version still exists, which is what the second check is for.

Work through this list, and repeat it at least once a year:

- [ ] The server's key can't permanently delete a version.
- [ ] The server's key can't change the policy, the lock or the lifecycle rules.
- [ ] After the ordinary delete, `restic snapshots` fails on the server.
- [ ] The dry run finds a sensible number of markers, and `--apply` finishes without errors.
- [ ] A new listing and dry run show zero markers.
- [ ] After you overwrite one file with the server's key, the script lists it and step 4 repairs it.
- [ ] `restic check --read-data` passes.
- [ ] A restore to an empty folder works, and you've opened some of the files.
- [ ] You got the admin key and restic password from the password manager, not from the server.
- [ ] You wrote down how long it took, and it's well inside 35 days.
- [ ] You deleted the `server-key` profile from the admin computer.

## Know the limits ##
* **A thief can still read your backups.**  The server holds a key that can read the bucket and the password that decrypts it.  Treat a hacked server as a data breach covering everything in its backups, including files you deleted from the server long ago.
* **A thief can add junk.**  They can upload files or overwrite existing names.  Overwriting only creates new versions, but you pay for the junk until it's cleaned up.  The key can also create buckets in its own project, so check there too.
* **The admin key is the master key.**  It can change the policy and lifecycle, and permanently delete any file whose lock has ended.  In governance mode, assume it can delete locked files too.  Keep it, and your Hetzner login, off the server.  Turn on two-factor authentication for the login.
* **You have to notice in time.**  Set up an alert, from somewhere other than the server, for when no new snapshot arrives.
* **Longer retention costs more.**  Expect to pay for the current repository plus everything replaced or pruned in the last 35 days.  Hetzner also [bills small files as 64 kB](https://docs.hetzner.com/storage/object-storage/overview), and each restic run leaves a small hidden lock file behind.  Check your usage after the first month, before you extend the lock.

# Need more help? #
Not sure whether your backups would survive a break-in, or whether anyone has ever tried restoring them?  Our [IT Operations](/it-ops/) service includes backup management and disaster recovery planning for small nonprofits, law firms and mission-driven organizations.  [Contact us](/contact/) and we'll get right back to you.
