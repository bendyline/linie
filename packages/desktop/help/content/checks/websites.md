---
id: websites
title: Websites
summary: Reads a site like a careful visitor without an account.
order: 34
aliases: [site, robots.txt, CDN]
---

Linie reads the page you name, what it loads, and the pages it links to. It sends nothing but the addresses it asks for, does
not sign in, and leaves links alone that look like they change something. It follows the rules in the site's `robots.txt`.

It looks for scripts from other servers that nobody checks, parts that load without encryption, missing protection, weak
cookies, and keys in the code.

**Code from other servers counts too.** A script from elsewhere can do whatever the page can. So Linie reads the scripts and
styles that the pages load, wherever they come from, and nothing else from those servers.

What it cannot see: anything behind a sign-in, and pages that are put together by scripts, because Linie runs none.

Linie reads each site again every day, unless you turn that off in the settings. If the site is yours, it
[can look further](your-own-website.md).
