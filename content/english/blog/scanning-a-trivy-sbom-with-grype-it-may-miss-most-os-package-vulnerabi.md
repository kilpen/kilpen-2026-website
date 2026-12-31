---
title: "Scanning a Trivy SBOM with Grype? It May Miss Most OS Package Vulnerabilities"
meta_title: "Trivy SBOM and Grype: Missing OS Vulnerabilities"
description: "Grype can miss most Debian, Ubuntu and Alpine vulnerabilities in a Trivy SBOM.  See why, measure the gap yourself, and fix it with a short Python script."
date: 2026-12-31T00:00:00Z
image: "/images/solutions/scanning-a-trivy-sbom-with-grype-it-may-miss-most-os-package-vulnerabilities.png"
categories: ["How To"]
author: "Christopher"
tags: ["security", "sbom", "trivy", "grype", "docker", "vulnerability-management"]
draft: false
---

<script type="text/javascript" src="https://cdnjs.buymeacoffee.com/1.0.0/button.prod.min.js" data-name="bmc-button" data-slug="kilpen" data-color="#FFDD00" data-emoji=""  data-font="Cookie" data-text="Buy me a coffee" data-outline-color="#000000" data-font-color="#000000" data-coffee-color="#ffffff" ></script>

SKILL LEVEL:  Intermediate.

A software bill of materials (SBOM) is a list of the packages on a server or in a container image.  Collecting SBOMs in one place is a sensible way for a small team to keep watch: each server makes its own list, and a central machine checks every list for known vulnerabilities.  A common pairing is [Trivy](https://trivy.dev/) to create the SBOMs and [Grype](https://github.com/anchore/grype) to check them.

That pairing can look clean when it isn't.  On a Debian 12 image, Grype reported 22 findings from Trivy's SBOM and 199 when it scanned the same image directly.  There was no error to explain the difference.

In this article we'll reproduce the gap, look at why it happens, and close it with a short Python script that corrects a copy of the SBOM before matching.  Neither tool is broken.  The information Grype needs is in Trivy's SBOM, but not where Grype looks for it.

{{< notice "info" >}}
The steps are written for a fresh Ubuntu 24.04 server (64-bit Intel/AMD).  Run everything in a root shell (`sudo -i` opens one).  The test uses public images, so you don't need any SBOMs of your own to try it.
{{< /notice >}}

*Tested on Ubuntu 24.04 LTS with Docker 29.1 (Ubuntu's docker.io package), Trivy 0.77.0 and Grype 0.124.0, December 2026.*

# What we measured #
We tested three common base images on December 31, 2026, with Trivy 0.77.0, Grype 0.124.0 and that day's vulnerability databases.  Each number counts unique pairs of vulnerability and package, at every severity, with or without a fix:

| Image | Grype, Trivy SBOM as is | Grype, corrected SBOM | Grype, image directly | Trivy, same SBOM |
|---|---|---|---|---|
| Debian 12 (slim) | 22 | 199 | 199 | 215 |
| Ubuntu 22.04 | 4 | 115 | 115 | 76 |
| Alpine 3.19 | 0 | 10 | 21 | 10 |

On Debian and Ubuntu, the corrected SBOM gave exactly the same set of findings as a direct Grype scan.  On Alpine the script closed part of the gap, and one extra Grype option closed the rest, as explained below.  Your counts will differ, because the databases change all the time.

## Set up a test folder ##
Install Docker and two small tools:

```bash
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y docker.io jq python3
systemctl enable --now docker
```

Both scanners will run in containers as an unprivileged user (ID 10001), so that user needs folders it can write to:

```bash
install -d -m 0755 /opt/sbom-check
install -d -o 10001 -g 10001 -m 0755 \
  /opt/sbom-check/out /opt/sbom-check/tmp /opt/sbom-check/cache
```

Save this as `/opt/sbom-check/env.sh`.  It defines `trivy` and `grype` as shell functions that run pinned versions, plus two functions that list the unique findings in a report:

<!-- sandbox: file /opt/sbom-check/env.sh -->
```bash
# Load with:  . /opt/sbom-check/env.sh
run_tool() {
  docker run --rm --user 10001:10001 \
    -v /opt/sbom-check:/work -w /work/out \
    -e HOME=/work/tmp -e TMPDIR=/work/tmp \
    -e TRIVY_CACHE_DIR=/work/cache/trivy \
    -e GRYPE_DB_CACHE_DIR=/work/cache/grype \
    -e GRYPE_CHECK_FOR_APP_UPDATE=false \
    "$@"
}
trivy() { run_tool aquasec/trivy:0.77.0 "$@"; }
grype() { run_tool anchore/grype:v0.124.0 "$@"; }

# One line per unique vulnerability and package.
grype_pairs() {
  jq -r '.matches[] | [.vulnerability.id, .artifact.name] | @tsv' "$1" | sort -u
}
trivy_pairs() {
  jq -r '.Results[]?.Vulnerabilities[]? | [.VulnerabilityID, .PkgName] | @tsv' "$1" | sort -u
}
```

`TMPDIR` and `GRYPE_DB_CACHE_DIR` matter here.  Grype needs somewhere to write its temporary files and its database, and an unprivileged user in a container has neither by default.

## Reproduce the gap ##
Create an SBOM with Trivy in the CycloneDX format, then check it with Grype.  The long `sha256` value pins the exact `debian:12-slim` image we tested.  The first Grype run downloads its database, so allow a few minutes.

```bash
. /opt/sbom-check/env.sh
cd /opt/sbom-check/out
DEBIAN=debian@sha256:8fc23199a66929a35c183c2592c022cd5a99f07fd512fc0e1b9cee4b7329fe2c

trivy image --quiet --image-src remote --format cyclonedx -o debian.cdx.json "$DEBIAN"
grype -q sbom:debian.cdx.json -o json > debian.raw.json
grype -q "registry:$DEBIAN" -o json > debian.direct.json

echo "SBOM as is:   $(grype_pairs debian.raw.json | wc -l)"
echo "Direct scan:  $(grype_pairs debian.direct.json | wc -l)"
```

In our test, these were 22 and 199.

## See what is missing ##
Every package in the SBOM has a package URL, or purl: one line that holds its type, name, version and a few extra fields called qualifiers.  Look at one package:

```bash
cd /opt/sbom-check/out
jq -r '.components[] | select(.name == "bsdutils")
  | .purl, (.properties[] | select(.name == "aquasecurity:trivy:SrcName") | .value)' \
  debian.cdx.json
```

```text
pkg:deb/debian/bsdutils@2.38.1-5%2Bdeb12u4?arch=amd64&distro=debian-12.15&epoch=1
util-linux
```

`bsdutils` is the installed package, and `util-linux` is the source package it was built from.  Security advisories are often filed under the source name.  Two qualifiers tell Grype what it needs to know:

* **`upstream`** holds the source package name.  [Grype's documentation](https://oss.anchore.com/docs/guides/vulnerability/scan-targets/#scan-package-urls-purls) explains that vulnerabilities tend to be tracked against the source package, not the installed one.  Trivy records the source name in its own `aquasecurity:trivy:SrcName` property, but [its purl code](https://github.com/aquasecurity/trivy/blob/v0.77.0/pkg/purl/purl.go) doesn't add an `upstream` qualifier.
* **`distro`** holds the distribution and version.  Grype's documentation uses the form `alpine-3.19`, and warns that without this information it may not find distribution-specific vulnerabilities.  For Alpine, Trivy writes only the version, such as `3.19.9`.

Those documentation pages describe purls passed to Grype directly.  Our results show that the same qualifiers matter inside an SBOM.

## Save the correction script ##
The script reads the distribution from the SBOM, then updates the purl of each Debian, Ubuntu or Alpine package.  It uses only Python's standard library.  Save it as `/opt/sbom-check/fix-sbom.py`:

<!-- sandbox: file /opt/sbom-check/fix-sbom.py -->
```python
#!/usr/bin/env python3
"""Add the purl qualifiers Grype needs to a copy of a Trivy CycloneDX SBOM.

Usage: fix-sbom.py ORIGINAL.json CORRECTED.json   (use two different names)
"""
import json
import sys
from urllib.parse import quote

source_file, corrected_file = sys.argv[1:3]
if source_file == corrected_file:
    sys.exit("Use two different file names, so the original is kept.")

with open(source_file) as f:
    sbom = json.load(f)

# Find the distribution name and version, such as "debian" and "12.15".
os_name = os_version = None
for component in sbom["components"]:
    if component["type"] == "operating-system":
        os_name, os_version = component["name"], component["version"]
if not os_name or not os_version:
    sys.exit("This SBOM does not name an operating system, so it was not changed.")

changed = 0
for component in sbom["components"]:
    purl = component.get("purl", "")
    if not purl.startswith(("pkg:deb/", "pkg:apk/")):
        continue

    # Trivy keeps the source package name in its own property.
    properties = {p["name"]: p["value"] for p in component.get("properties", [])}
    source_name = properties.get("aquasecurity:trivy:SrcName")

    # Keep the other qualifiers and rebuild distro and upstream.
    base, _, query = purl.partition("?")
    qualifiers = [
        q for q in query.split("&")
        if q and not q.startswith(("distro=", "upstream="))
    ]
    qualifiers.append("distro=%s-%s" % (os_name, os_version))
    if source_name and source_name != component["name"]:
        qualifiers.append("upstream=" + quote(source_name, safe=""))

    component["purl"] = base + "?" + "&".join(qualifiers)
    changed += 1

with open(corrected_file, "w") as f:
    json.dump(sbom, f)

print(os_name, os_version, changed)
```

Run it, and look at the same package again:

```bash
cd /opt/sbom-check/out
python3 /opt/sbom-check/fix-sbom.py debian.cdx.json debian.fix.json
jq -r '.components[] | select(.name == "bsdutils") | .purl' debian.fix.json
```

The first line of output shows the distribution, its version and the number of packages updated.  If the SBOM doesn't name an operating system, the script stops without writing a file.  The purl should now look like this:

```text
pkg:deb/debian/bsdutils@2.38.1-5%2Bdeb12u4?arch=amd64&epoch=1&distro=debian-12.15&upstream=util-linux
```

## Check the result two ways ##
Match the corrected copy with Grype, then check the original SBOM with Trivy as a second opinion:

```bash
. /opt/sbom-check/env.sh
cd /opt/sbom-check/out
grype -q sbom:debian.fix.json -o json > debian.fixed.json
trivy sbom --quiet --format json -o debian.trivy.json debian.cdx.json

grype_pairs debian.fixed.json > debian.fixed.pairs
grype_pairs debian.direct.json > debian.direct.pairs
echo "Corrected SBOM:  $(wc -l < debian.fixed.pairs)"
echo "Direct scan:     $(wc -l < debian.direct.pairs)"
echo "Differences:     $(comm -3 debian.fixed.pairs debian.direct.pairs | wc -l)"
echo "Trivy:           $(trivy_pairs debian.trivy.json | wc -l)"
```

We got 199, 199, no differences, and 215 from Trivy.

Trivy's report is the quickest check for SBOMs you already have, because it doesn't need the original image.  Don't expect the two scanners to agree exactly.  They use different databases and rules.  Look for a difference in scale: 22 against 215 deserves a closer look, and 199 against 215 is much less surprising.

## Repeat it for Ubuntu and Alpine ##
This loop runs all four checks on the other two images:

```bash
. /opt/sbom-check/env.sh
cd /opt/sbom-check/out
while read -r name image; do
  trivy image --quiet --image-src remote --format cyclonedx -o "$name.cdx.json" "$image"
  python3 /opt/sbom-check/fix-sbom.py "$name.cdx.json" "$name.fix.json"
  grype -q "sbom:$name.cdx.json" -o json > "$name.raw.json"
  grype -q "sbom:$name.fix.json" -o json > "$name.fixed.json"
  grype -q "registry:$image" -o json > "$name.direct.json"
  trivy sbom --quiet --format json -o "$name.trivy.json" "$name.cdx.json"
  echo "$name: as is $(grype_pairs "$name.raw.json" | wc -l)," \
    "corrected $(grype_pairs "$name.fixed.json" | wc -l)," \
    "direct $(grype_pairs "$name.direct.json" | wc -l)," \
    "Trivy $(trivy_pairs "$name.trivy.json" | wc -l)"
done <<'EOF'
ubuntu ubuntu@sha256:f8094bc50f643efc04935a4bc01e4050c7e117cfaefc6653c8215aa876f7762f
alpine alpine@sha256:6baf43584bcb78f2e5847d1de515f23499913ac9f12bdf834811a3145eb11ca1
EOF
```

Confirm that the two Ubuntu lists are the same, not just the same length:

```bash
. /opt/sbom-check/env.sh
cd /opt/sbom-check/out
grype_pairs ubuntu.fixed.json > ubuntu.fixed.pairs
grype_pairs ubuntu.direct.json > ubuntu.direct.pairs
echo "Differences: $(comm -3 ubuntu.fixed.pairs ubuntu.direct.pairs | wc -l)"
```

## Close the last gap on Alpine ##
The correction took Alpine from 0 findings to 10, but a direct scan found 21.  The other 11 are all matches on `zlib` and three BusyBox packages (`busybox`, `busybox-binsh` and `ssl_client`).  Grype made them using Common Platform Enumeration (CPE) names, a separate product naming system used by the National Vulnerability Database.  Trivy's SBOM has no CPE names for these packages.  You can check both points:

```bash
cd /opt/sbom-check/out
echo "Matched by CPE name:"
jq -r '.matches[] | select(any(.matchDetails[]; .type == "cpe-match"))
  | [.vulnerability.id, .artifact.name] | @tsv' alpine.direct.json | sort -u
echo "Packages with a CPE name in the SBOM:  $(jq '[.components[] | select(.cpe)] | length' alpine.cdx.json)"
```

Grype can create the missing names itself with the [`--add-cpes-if-none`](https://oss.anchore.com/docs/reference/grype/cli/) option.  Use it on the corrected SBOM:

```bash
. /opt/sbom-check/env.sh
cd /opt/sbom-check/out
grype -q --add-cpes-if-none sbom:alpine.fix.json -o json > alpine.cpe.json
grype_pairs alpine.cpe.json > alpine.cpe.pairs
grype_pairs alpine.direct.json > alpine.direct.pairs
echo "Corrected SBOM with CPE names:  $(wc -l < alpine.cpe.pairs)"
echo "Differences from a direct scan:  $(comm -3 alpine.cpe.pairs alpine.direct.pairs | wc -l)"
```

In our test, that gave 21 findings and no differences.  You need both steps: with the option alone, on the SBOM as Trivy wrote it, Grype found 15.  The option made no difference to our Debian and Ubuntu results.  CPE matching is less precise than matching by distribution, though, so compare the results with and without it on a few of your own SBOMs before you use it everywhere.

## Add it to your central check ##
Run the script on the central machine, just before Grype.  For Alpine SBOMs, also add `--add-cpes-if-none` to the Grype command.  Write the corrected SBOM to a temporary file, match that file, then delete it.  Keep the original as your record of what the server reported.

**Expect a backlog the first time.**  Findings that were hidden will all appear at once.  They aren't new vulnerabilities, so don't let the system send an alert for each one:

1. Record the first corrected run as a new baseline.
2. Send one message with the count, and say that the matching was corrected.
3. Start with the findings that have a fix.  After that, alert only on what's new.

This counts the Ubuntu findings that have a fix available, before and after the correction:

```bash
cd /opt/sbom-check/out
for report in ubuntu.raw.json ubuntu.fixed.json; do
  jq -r --arg report "$report" '
    [.matches[] | select(.vulnerability.fix.state == "fixed")
      | [.vulnerability.id, .artifact.name]] | unique
    | "\($report): \(length) with a fix"' "$report"
done
```

In our test, that number went from 1 to 38.  Those 37 extra findings are the ones a team could have acted on right away.

## Consider the simpler options ##
You may not need the script at all:

* **Check the SBOM with Trivy.**  [`trivy sbom`](https://trivy.dev/docs/latest/target/sbom/) reads its own properties, so the source package names aren't lost.  This is the least work if you don't specifically need Grype.
* **Create the SBOM with Syft.**  [Syft](https://github.com/anchore/syft) comes from the same company as Grype, and Grype [uses it internally](https://oss.anchore.com/docs/architecture/grype/).  We didn't test this route here, so run the same comparison first.

Mixing tools can cause trouble in the other direction too.  Trivy's documentation warns that SBOMs made by other tools may give inaccurate results, because Trivy relies on its own custom properties.

The script makes sense when you already have a collection of Trivy SBOMs, or when you want Grype as a second opinion.

## Know the limits ##
* **We didn't test RPM-based distributions,** such as Red Hat, Rocky Linux or Fedora.  The script leaves their packages unchanged.
* **Only the source package name is added, not its version.**  This made no difference on our Debian and Ubuntu images, but it could where the source and installed versions differ.
* **We tested small base images.**  A full server has many more packages, so compare a few of your own SBOMs too.
* **Later releases may behave differently.**  Run the comparison again whenever you upgrade either tool.

If you don't have regular scans yet, start with our guide to [weekly container vulnerability scans with Trivy](/blog/weekly-container-vulnerability-scans-with-trivy-and-a-systemd-timer/).

# Need more help? #
Not sure whether your vulnerability reports are showing you everything, or facing a backlog you don't have time to sort through?  Our [IT Operations](/it-ops/) service includes vulnerability monitoring and patching for small nonprofits, law firms and mission-driven organizations.  [Contact us](/contact/) and we'll get right back to you.
