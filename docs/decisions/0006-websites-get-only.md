# 0006 — Websites: GET only, and hidden files only for the owner

Status: Accepted (2026-12)

## Context

Checking a website means sending requests to a computer that belongs to someone. Some sites change data on a GET. Asking for
paths such as `/.env` is what an attacker does first, and may be against the law without permission.

## Decision

- Linie sends only GET requests, without credentials, to the one site the user named.
- It asks only for what the site itself links to or loads, follows `robots.txt`, and leaves addresses alone that look
  like they act.
- It asks for hidden files only after the user proves control of the site, with a file or a DNS record. The text of the proof
  depends on the site and on a key that only this copy of Linie has. Sites on the same computer need no proof.
- In the desktop app, the main process shows the address and asks the user before the first request. The page cannot
  start one, because an address can carry data out.

## Alternatives considered

- **A checkbox that says "I own this site".** It stops nobody, and Linie would then be a tool for probing other people's
  sites.
- **A real browser**, which would also see what scripts build. It runs hostile code and sends requests Linie does not
  control. It could come later, inside a sandbox.

## Consequences

- Linie misses what appears only after signing in or after scripts run. Reports say so.
- Owners have to do a small piece of work once for each site.
