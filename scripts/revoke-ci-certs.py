#!/usr/bin/env python3
"""Revokes the throwaway "Apple Development" certificates that CI builds create.

Every CI archive runs on a fresh Mac, so `xcodebuild -allowProvisioningUpdates` makes a new
development certificate each time, and Apple caps how many an account may hold. Their
private keys die with the runner, so they are useless afterwards. Distribution signing for
TestFlight uses Apple's cloud-managed certificate and is untouched.

Only certificates named "Created via API" (the ones xcodebuild makes with an API key) and
older than --min-age-minutes are revoked, so a build running in parallel keeps its own.

  ASC_KEY_ID=... ASC_ISSUER_ID=... ASC_KEY_PATH=AuthKey.p8 scripts/revoke-ci-certs.py
"""
import argparse
import datetime as dt
import json
import os
import sys
import time
import urllib.request

import jwt  # PyJWT, with cryptography for ES256

API = "https://api.appstoreconnect.apple.com/v1"


def token() -> str:
    with open(os.environ["ASC_KEY_PATH"]) as f:
        key = f.read()
    now = int(time.time())
    return jwt.encode(
        {"iss": os.environ["ASC_ISSUER_ID"], "iat": now, "exp": now + 600, "aud": "appstoreconnect-v1"},
        key, algorithm="ES256", headers={"kid": os.environ["ASC_KEY_ID"], "typ": "JWT"},
    )


def call(method: str, url: str, auth: str):
    req = urllib.request.Request(url, method=method, headers={"Authorization": f"Bearer {auth}"})
    with urllib.request.urlopen(req) as res:
        body = res.read()
        return json.loads(body) if body else None


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--min-age-minutes", type=int, default=0)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()

    auth = token()
    certs = call("GET", f"{API}/certificates?limit=200", auth)["data"]
    now = dt.datetime.now(dt.timezone.utc)
    revoked = 0
    for c in certs:
        a = c["attributes"]
        if a.get("displayName") != "Created via API" or "DEVELOPMENT" not in (a.get("certificateType") or ""):
            continue
        # Development certificates last a year, so creation is a year before expiry.
        expires = dt.datetime.fromisoformat(a["expirationDate"].replace("Z", "+00:00"))
        age = now - (expires - dt.timedelta(days=365))
        if age < dt.timedelta(minutes=args.min_age_minutes):
            continue
        print(f"{'would revoke' if args.dry_run else 'revoking'} {c['id']} (expires {a['expirationDate'][:10]})")
        if not args.dry_run:
            call("DELETE", f"{API}/certificates/{c['id']}", auth)
            revoked += 1
    print(f"revoked {revoked}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
