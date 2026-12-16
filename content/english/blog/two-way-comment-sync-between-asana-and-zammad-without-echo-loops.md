---
title: "Two-Way Comment Sync Between Asana and Zammad Without Echo Loops"
meta_title: "Asana and Zammad Comment Sync Without Echo Loops in n8n"
description: "Stop echo loops when syncing comments between Asana and Zammad with n8n: give the bridge its own accounts, keep a source-id log, and test the logic first."
date: 2026-12-15T00:00:00Z
image: "/images/solutions/two-way-comment-sync-between-asana-and-zammad-without-echo-loops.png"
categories: ["How To"]
author: "Christopher"
tags: ["automation", "n8n", "asana", "zammad", "helpdesk", "api", "integration"]
draft: false
---

<script type="text/javascript" src="https://cdnjs.buymeacoffee.com/1.0.0/button.prod.min.js" data-name="bmc-button" data-slug="kilpen" data-color="#FFDD00" data-emoji=""  data-font="Cookie" data-text="Buy me a coffee" data-outline-color="#000000" data-font-color="#000000" data-coffee-color="#ffffff" ></script>

SKILL LEVEL:  Intermediate.

Small IT teams often keep project work in a tracker like Asana and support requests in a helpdesk like Zammad. Sooner or later someone asks for the two to be connected, so that a comment on the Asana task shows up on the ticket and a reply on the ticket shows up on the task. With n8n or a similar automation tool, the first version takes an afternoon to build.

Then the duplicates start. Each side sees the other side's copy as a new comment and copies it back, and a single comment can turn into dozens. The usual quick fix is to compare comment text, and it breaks as soon as a copy is reformatted or someone edits a comment.

In this article we'll build a bridge that doesn't loop. It uses two guards: the bridge has **its own identity** on each side, and it keeps a **source-id log** that records every comment it has copied and the copy it created. You'll also get a small Python simulation of both systems, so you can watch the loop happen and then watch the guards stop it, before you connect anything real.

{{< notice "info" >}}
This article is based on our work for clients. The API examples use placeholders: replace `example.org`, `<ASANA_PAT>`, `<ZAMMAD_TOKEN>` and the IDs with your own values. The simulation runs on a fresh Ubuntu 24.04 server with only Python 3, and needs no Asana or Zammad account.
{{< /notice >}}

*Tested on Ubuntu 24.04 with Python 3.12, December 2026 (simulation). The n8n workflow, SQL and Asana/Zammad API calls were checked against the vendors' documentation but not run.*

# What we're building #
* A dedicated **bridge user** in Asana and in Zammad. The bridge ignores anything those users wrote.
* A **log table** that maps each source comment to its copy, and is written before and right after each copy is created.
* Two n8n directions, Asana to Zammad and Zammad to Asana, that sync only comments meant to be visible.
* A simulation that compares the naive approach with the guarded one.

## Understand why two-way sync loops ##
Here's the loop, step by step, for a bridge with no guards that polls both systems:

1. A staff member comments on the Asana task: "Server is back up."
2. The bridge polls Asana, finds a comment it hasn't seen and posts it to the Zammad ticket as "Alex (Asana): Server is back up."
3. The bridge polls Zammad and finds a new public article. It has no record of where that article came from, so it posts it to Asana as "Helpdesk (helpdesk): Alex (Asana): Server is back up."
4. The next Asana poll finds *that* comment, and the cycle continues.

Text matching looks like a fix, but every copy has a different text from its source. The bridge adds a "who wrote this" prefix, HTML becomes plain text, and line breaks change. Edits break text matching too. Matching on comment **IDs** has none of these problems.

## Give the bridge its own identity on each side ##
The first guard is simple: **never copy a comment the bridge wrote.** That only works if the bridge posts as an account nobody else uses.

* **In Asana,** create a dedicated user (for example `helpdesk-bridge@example.org`), add it to the projects it needs, and create a [personal access token](https://developers.asana.com/docs/personal-access-token) while signed in as that user. Depending on your plan, this user may take a paid seat.
* **In Zammad,** create an agent named something like "Asana Bridge", give it access only to the groups it syncs, then sign in as that user and create an API token under **Profile > Token Access** with the `ticket.agent` permission. The Agent role can create tokens by default, and an admin can turn token access off under **Settings > System > API**.

Don't reuse a staff member's token. If the bridge posts as Alex, the author guard also skips every comment Alex really writes.

Find each bridge user's ID once and keep it with the workflow settings. Asana returns it at [`GET /users/me`](https://developers.asana.com/reference/getuser) and Zammad at [`GET /api/v1/users/me`](https://docs.zammad.org/en/latest/api/user.html):

<!-- sandbox: skip -->
```bash
curl -s -H "Authorization: Bearer <ASANA_PAT>" \
  https://app.asana.com/api/1.0/users/me | jq -r '.data.gid'

curl -s -H "Authorization: Token token=<ZAMMAD_TOKEN>" \
  https://helpdesk.example.org/api/v1/users/me | jq -r '.id'
```

From then on, an Asana comment whose `created_by.gid` matches the bridge's gid is skipped, and so is a Zammad article whose `created_by_id` matches the bridge's user ID. Zammad's [ticket article API](https://docs.zammad.org/en/latest/api/ticket/articles.html) returns `created_by_id` on every article, and Asana's [stories endpoint](https://developers.asana.com/reference/getstoriesfortask) returns `created_by` with the author's `gid` on each comment.

## Keep a source-id log ##
The author guard stops echoes, but it can't remember what has already been copied. Without a log, the bridge copies the same human comment again on every poll. The log is the second guard. Before copying a comment, the bridge checks whether its ID appears in the log **either as a source or as a copy**.

Here's the table in PostgreSQL. n8n's Postgres node can read and write it, and the unique constraints mean two overlapping runs can't both claim the same comment:

<!-- sandbox: skip -->
```sql
CREATE TABLE comment_sync_log (
  id            BIGSERIAL PRIMARY KEY,
  task_gid      TEXT NOT NULL,
  ticket_id     TEXT NOT NULL,
  source_system TEXT NOT NULL CHECK (source_system IN ('asana', 'zammad')),
  source_id     TEXT NOT NULL,
  copy_system   TEXT CHECK (copy_system IN ('asana', 'zammad')),
  copy_id       TEXT,
  status        TEXT NOT NULL DEFAULT 'pending',  -- pending | copied | seeded
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (source_system, source_id),
  UNIQUE (copy_system, copy_id)
);
```

Each comment is copied in three steps, and the order matters:

1. **Claim** the source ID by inserting a `pending` row. If the insert does nothing, another run got there first, so skip it.
2. **Post** the copy.
3. **Record** the copy's ID straight away, before handling the next comment.

<!-- sandbox: skip -->
```sql
-- 1. Claim: returns a row only if this run is the first to see the comment.
INSERT INTO comment_sync_log (task_gid, ticket_id, source_system, source_id)
VALUES ($1, $2, $3, $4)
ON CONFLICT (source_system, source_id) DO NOTHING
RETURNING id;

-- 3. Record the copy immediately after the API call returns.
UPDATE comment_sync_log
   SET copy_system = $1, copy_id = $2, status = 'copied'
 WHERE source_system = $3 AND source_id = $4;
```

Step 3 is what lets the next poll on the other side recognize the copy. If the bridge waits until the end of the run to log its copies, a poll that starts in the meantime sees them as new. The author guard covers that gap. It also covers a crash between steps 2 and 3, which is why you want both guards and not just one.

If you'd rather use one of n8n's built-in data tables, give it the same columns, check for an existing row before inserting, and make sure two runs of the workflow can never overlap.

## Test the guards with a simulation ##
Before wiring up real systems, it helps to watch the loop happen. This script simulates an Asana task and a Zammad ticket in memory, with a SQLite copy of the log. It starts with one staff comment in Asana, one customer reply in Zammad and one internal note in Zammad, then runs three sync cycles in a chosen mode.

Run these commands as root (or put `sudo` in front of each one):

```bash
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y python3
mkdir -p /opt/comment-sync-demo
```

Save this as `/opt/comment-sync-demo/simulate.py`:

<!-- sandbox: file /opt/comment-sync-demo/simulate.py -->
```python
#!/usr/bin/env python3
"""Simulate two-way comment sync between a project tracker and a helpdesk.

Modes:
  text-match   skip a comment if identical text already exists on the other side
  author-only  skip comments written by the bridge's own accounts
  log-only     skip comments already recorded in the source-id log
  guarded      author check + log check (the method in this article)
"""
import argparse
import itertools
import sqlite3
import sys

BRIDGE_IDS = {"asana": "bridge-asana", "zammad": "bridge-zammad"}
LABEL = {"asana": "Asana", "zammad": "Zammad"}

SCHEMA = """
CREATE TABLE comment_sync_log (
  id            INTEGER PRIMARY KEY,
  source_system TEXT NOT NULL,
  source_id     TEXT NOT NULL,
  copy_system   TEXT,
  copy_id       TEXT,
  status        TEXT NOT NULL DEFAULT 'pending',
  UNIQUE (source_system, source_id),
  UNIQUE (copy_system, copy_id)
);
"""


class System:
    def __init__(self, name, first_id):
        self.name = name
        self._ids = itertools.count(first_id)
        self.comments = []

    def post(self, author, body, internal=False, origin=None, hops=0):
        comment = {"id": str(next(self._ids)), "author": author, "body": body,
                   "internal": internal, "hops": hops}
        # Ground truth for the report only; sync() never reads origin or hops.
        comment["origin"] = origin or (self.name, comment["id"])
        self.comments.append(comment)
        return comment


class Log:
    def __init__(self, crash_after_post=False):
        self.db = sqlite3.connect(":memory:")
        self.db.executescript(SCHEMA)
        self.crash_pending = crash_after_post

    def known(self, system, comment_id):
        row = self.db.execute(
            "SELECT 1 FROM comment_sync_log"
            " WHERE (source_system = ? AND source_id = ?)"
            "    OR (copy_system = ? AND copy_id = ?)",
            (system, comment_id, system, comment_id)).fetchone()
        return row is not None

    def claim(self, system, comment_id):
        cur = self.db.execute(
            "INSERT INTO comment_sync_log (source_system, source_id) VALUES (?, ?)"
            " ON CONFLICT (source_system, source_id) DO NOTHING",
            (system, comment_id))
        return cur.rowcount == 1

    def record_copy(self, system, comment_id, copy_system, copy_id):
        if self.crash_pending:
            self.crash_pending = False  # simulate a crash: this write is lost
            return
        self.db.execute(
            "UPDATE comment_sync_log SET copy_system = ?, copy_id = ?, status = 'copied'"
            " WHERE source_system = ? AND source_id = ?",
            (copy_system, copy_id, system, comment_id))


def sync(src, dst, log, mode):
    use_author = mode in ("author-only", "guarded")
    use_log = mode in ("log-only", "guarded")
    for c in list(src.comments):
        if c["internal"]:
            continue  # internal notes never leave the helpdesk
        if use_author and c["author"] == BRIDGE_IDS[src.name]:
            continue  # guard 1: the bridge's own copies
        if use_log and log.known(src.name, c["id"]):
            continue  # guard 2: already copied, or is itself a copy
        if mode == "text-match" and any(d["body"] == c["body"] for d in dst.comments):
            continue  # the naive approach
        if use_log and not log.claim(src.name, c["id"]):
            continue
        copy = dst.post(BRIDGE_IDS[dst.name],
                        "[From %s] %s" % (LABEL[src.name], c["body"]),
                        origin=c["origin"], hops=c["hops"] + 1)
        if use_log:
            log.record_copy(src.name, c["id"], dst.name, copy["id"])


def report(asana, zammad):
    everything = asana.comments + zammad.comments
    echoes = sum(1 for c in everything if c["hops"] >= 2)
    copies = {}
    for c in everything:
        if c["hops"] == 1:
            copies[c["origin"]] = copies.get(c["origin"], 0) + 1
    duplicates = sum(n - 1 for n in copies.values())
    missing = sum(1 for c in everything
                  if c["hops"] == 0 and not c["internal"] and c["origin"] not in copies)
    return echoes, duplicates, missing


def main():
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--mode", default="guarded",
                        choices=["text-match", "author-only", "log-only", "guarded"])
    parser.add_argument("--cycles", type=int, default=3)
    parser.add_argument("--crash-after-post", action="store_true",
                        help="lose the log update for the first copy the bridge makes")
    args = parser.parse_args()

    asana = System("asana", 1001)
    zammad = System("zammad", 5001)
    log = Log(crash_after_post=args.crash_after_post)

    asana.post("staff-member", "Please check the backup job.")
    zammad.post("customer", "Thanks, the printer works again.")
    zammad.post("agent", "Called the vendor, waiting on a part.", internal=True)

    for cycle in range(1, args.cycles + 1):
        sync(asana, zammad, log, args.mode)
        sync(zammad, asana, log, args.mode)
        print("cycle %d: asana=%d zammad=%d"
              % (cycle, len(asana.comments), len(zammad.comments)))

    echoes, duplicates, missing = report(asana, zammad)
    ok = echoes == 0 and duplicates == 0 and missing == 0
    print("echoes=%d duplicates=%d missing=%d -> %s"
          % (echoes, duplicates, missing, "OK" if ok else "FAIL"))
    if args.mode == "guarded" and not ok:
        sys.exit(1)


if __name__ == "__main__":
    main()
```

The script prints how many comments each side has after each cycle, followed by a verdict. An **echo** is a copy of a copy, and a **duplicate** is a second copy of the same original.

First, the naive approach. Because each copy has a prefix, its text never matches the source, so every cycle copies everything again:

```console
$ python3 /opt/comment-sync-demo/simulate.py --mode text-match
cycle 1: asana=3 zammad=3
cycle 2: asana=8 zammad=6
cycle 3: asana=21 zammad=14
echoes=26 duplicates=4 missing=0 -> FAIL
```

The author guard alone stops the echoes. But with nothing recording what has already been copied, each original is copied again on every cycle:

```console
$ python3 /opt/comment-sync-demo/simulate.py --mode author-only
cycle 1: asana=2 zammad=3
cycle 2: asana=3 zammad=4
cycle 3: asana=4 zammad=5
echoes=0 duplicates=4 missing=0 -> FAIL
```

With both guards, each visible comment is copied exactly once, and the internal note stays in the helpdesk:

```console
$ python3 /opt/comment-sync-demo/simulate.py --mode guarded
cycle 1: asana=2 zammad=3
cycle 2: asana=2 zammad=3
cycle 3: asana=2 zammad=3
echoes=0 duplicates=0 missing=0 -> OK
```

Now simulate a crash between posting a copy and logging its ID. With the log alone, that one lost write causes an echo. With both guards, nothing goes wrong:

```console
$ python3 /opt/comment-sync-demo/simulate.py --mode log-only --crash-after-post
cycle 1: asana=3 zammad=3
cycle 2: asana=3 zammad=3
cycle 3: asana=3 zammad=3
echoes=1 duplicates=0 missing=0 -> FAIL
$ python3 /opt/comment-sync-demo/simulate.py --mode guarded --crash-after-post
cycle 1: asana=2 zammad=3
cycle 2: asana=2 zammad=3
cycle 3: asana=2 zammad=3
echoes=0 duplicates=0 missing=0 -> OK
```

## Build the Asana-to-Zammad direction in n8n ##
This guide assumes you already know which Asana task belongs to which Zammad ticket, for example from a small pairs table or a custom field on the task. For each pair, the workflow does the following:

1. **Schedule Trigger** every few minutes, then fetch the pairs and hand each one to a sub-workflow with an **Execute Workflow** node (mode **Run once for each item**). Steps 2–5 run inside that sub-workflow, once per pair. Rename its trigger node to **Pair**, because the Code node reads `task_gid` and `ticket_id` from it.
2. **HTTP Request**, named "Get stories", to `GET https://app.asana.com/api/1.0/tasks/{task_gid}/stories?opt_fields=resource_subtype,text,created_by.name&limit=100`, using a Header Auth credential with `Authorization: Bearer <ASANA_PAT>`. Under **Options > Pagination**, choose **Update a Parameter in Each Request**, add a query parameter `offset` with the value `{{ $response.body.next_page.offset }}`, and set **Pagination Complete When** to **Other** with `{{ !$response.body.next_page }}`. A task's stories include activity like assignments as well as comments, so the next step keeps only `resource_subtype` values of `comment_added` ([stories reference](https://developers.asana.com/reference/getstoriesfortask)).
3. **Postgres**, "Known ids": the IDs already in the log for this pair. Turn on **Always Output Data** so that an empty result doesn't stop the run.

<!-- sandbox: skip -->
```sql
SELECT source_system || ':' || source_id AS key
  FROM comment_sync_log WHERE task_gid = $1
UNION
SELECT copy_system || ':' || copy_id
  FROM comment_sync_log WHERE task_gid = $1 AND copy_id IS NOT NULL;
```

4. **Code** node, "Asana filter" (Run Once for All Items):

<!-- sandbox: skip -->
```javascript
// Why Code: applies both loop guards and builds the Zammad article in one step.
const BRIDGE_ASANA_GID = '<BRIDGE_ASANA_USER_GID>';

const pair = $('Pair').first().json;               // { task_gid, ticket_id }
const known = new Set($('Known ids').all().map((i) => i.json.key));
const stories = $('Get stories').all().flatMap((i) => i.json.data || []);

const escapeHtml = (s) => String(s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const out = [];
for (const s of stories) {
  if (s.resource_subtype !== 'comment_added') continue;   // activity, not a comment
  if (s.created_by?.gid === BRIDGE_ASANA_GID) continue;   // guard 1
  if (known.has(`asana:${s.gid}`)) continue;              // guard 2
  const who = escapeHtml(s.created_by?.name || 'Asana user');
  out.push({ json: {
    task_gid: pair.task_gid,
    ticket_id: String(pair.ticket_id),
    source_system: 'asana',
    source_id: s.gid,
    article: {
      ticket_id: pair.ticket_id,
      type: 'note',
      internal: false,
      content_type: 'text/html',
      body: `<p><strong>${who} (Asana):</strong></p><p>${escapeHtml(s.text).replace(/\n/g, '<br>')}</p>`,
    },
  }});
}
return out;
```

5. **Loop Over Items** with a batch size of 1. Inside the loop:
   * **Postgres**, the claim query from earlier, with **Always Output Data** on, with the Query Parameters `{{ [$json.task_gid, $json.ticket_id, $json.source_system, $json.source_id] }}`, followed by an **IF** node that continues only when `id` is set. Connect the IF node's false output back to **Loop Over Items**, or the loop stops at the first comment that is already claimed.
   * **HTTP Request** to `POST https://helpdesk.example.org/api/v1/ticket_articles` with `Authorization: Token token=<ZAMMAD_TOKEN>` and `{{ $('Loop Over Items').item.json.article }}` as the JSON body ([ticket articles API](https://docs.zammad.org/en/latest/api/ticket/articles.html)).
   * **Postgres**, the record query, with the Query Parameters `{{ ['zammad', String($json.id), 'asana', $('Loop Over Items').item.json.source_id] }}`, then connect it back to **Loop Over Items**.

Handling one comment per loop pass means each copy's ID is logged before the next copy is posted. Set the HTTP node's **On Error** setting to **Continue (using error output)**. On that output, delete the `pending` row (`DELETE ... WHERE source_system = $1 AND source_id = $2 AND copy_id IS NULL`) so that the next poll tries again, and connect it back to **Loop Over Items** as well.

`internal: false` makes the copied comment visible to the customer. A `note` isn't a communication article, so Zammad doesn't email it by itself (check that none of your triggers send customer emails on new public articles), but the customer can see it in Zammad's customer interface. If your Asana comments are for staff only, set `internal: true`. The other direction skips internal articles, so they'll never come back.

## Build the Zammad-to-Asana direction ##
This direction has the same shape. Fetch the articles with an HTTP Request node named "Get articles" (`GET https://helpdesk.example.org/api/v1/ticket_articles/by_ticket/{ticket_id}`, same Token header). Zammad returns a JSON array, and n8n turns it into one item per article as long as **Include Response Headers and Status** is off. Then filter them:

<!-- sandbox: skip -->
```javascript
// Why Code: applies both loop guards, drops internal notes and converts HTML to text.
const BRIDGE_ZAMMAD_ID = 0;   // replace with the id from /api/v1/users/me

const pair = $('Pair').first().json;
const known = new Set($('Known ids').all().map((i) => i.json.key));
const articles = $('Get articles').all().map((i) => i.json);

const htmlToText = (html) => String(html)
  .replace(/<br\s*\/?>/gi, '\n')
  .replace(/<\/(p|div|li|blockquote)>/gi, '\n')
  .replace(/<[^>]+>/g, '')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

const out = [];
for (const a of articles) {
  if (a.internal) continue;                               // internal notes stay put
  if (a.created_by_id === BRIDGE_ZAMMAD_ID) continue;     // guard 1
  if (known.has(`zammad:${a.id}`)) continue;              // guard 2
  const text = a.content_type === 'text/html' ? htmlToText(a.body || '') : String(a.body || '').trim();
  if (!text) continue;
  out.push({ json: {
    task_gid: pair.task_gid,
    ticket_id: String(pair.ticket_id),
    source_system: 'zammad',
    source_id: String(a.id),
    story: { data: { text: `${a.from || 'Helpdesk'} (helpdesk):\n${text}` } },
  }});
}
return out;
```

Then use the same loop as before: claim, post `{{ $('Loop Over Items').item.json.story }}` to `POST https://app.asana.com/api/1.0/tasks/{task_gid}/stories` ([create a story](https://developers.asana.com/reference/createstoryfortask)), and record `copy_system = 'asana'` with `copy_id = {{ $json.data.gid }}` from the response.

Customer emails are public articles, so they'll appear in Asana, where more people may be able to read them than in the helpdesk. Make sure that's what you want before you turn this direction on.

## Handle the edge cases ##
* **Formatting.** Zammad bodies are often HTML (`content_type: text/html`). Asana's `html_text` accepts only a short list of tags inside a `<body>` root and returns `400 Bad Request` for anything else ([Asana rich text](https://developers.asana.com/docs/rich-text)), so posting plain `text` is the safer choice. Email replies also carry quoted history. Consider trimming everything after the first "On ... wrote:" line.
* **Edits and deletes.** We don't sync them. A copy is a snapshot of the comment when it was copied. Deleting a copy by hand is safe, because the source stays in the log and won't be copied again. If you do need edits in one direction, the log already holds the copy ID, and Asana lets you change a comment's text with [`PUT /stories/{story_gid}`](https://developers.asana.com/reference/updatestory). Asana marks edited comments with `is_edited`.
* **Internal notes.** Filter on `internal`, not on article type, and never sync internal articles out of the helpdesk.
* **Polling, webhooks and the race window.** Polling is simple and makes up for missed events. Asana [webhooks](https://developers.asana.com/docs/webhooks-guide) and Zammad [webhooks](https://admin-docs.zammad.org/en/latest/manage/webhook.html) give faster updates, but they also fire for the bridge's own posts, often before step 3 has logged them. The author guard handles those. If you use webhooks, keep a slower poll running as a backstop.
* **Overlapping runs.** If a run can take longer than the schedule interval, the unique constraint on `(source_system, source_id)` stops two runs from copying the same comment.
* **First run and backfill.** When you link a new pair, decide whether old comments should be copied. If not, seed the log first. Insert every existing comment ID with `status = 'seeded'` and no copy, and only new comments will sync. If you do want a backfill, run it once by hand and check the result before you turn on the schedule.

## Write the rebuild guide down ##
A bridge like this is easy to forget about until it breaks. Keep a short page with the bridge users and their IDs, where the tokens are stored and when they expire, the table schema, an export of the n8n workflow and the pair-linking rule. Rebuilding then takes an hour, not a weekend, and anyone on the team can see why a comment did or didn't get copied by looking up its ID in the log.

# Need more help? #
Do you want your project tracker and helpdesk to talk to each other without filling both with duplicates? Our [IT Operations](/it-ops/) service builds and looks after small automations like this for nonprofits, law firms and mission-driven organizations. [Contact us](/contact/) and we'll get right back to you.
