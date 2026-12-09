# Security Policy

This policy covers vulnerabilities in **the Boomer Index app itself**: this repository and the site at https://boomerindex.com.

## Reporting a vulnerability

Please **do not** open a public issue for security problems. Report them privately through GitHub's private vulnerability reporting instead:

1. Go to the repository's **Security** tab.
2. Click **Report a vulnerability**, or use https://github.com/steventt07/boomer-index/security/advisories/new.
3. Include what you found, steps to reproduce, the impact, and any suggested fix.

We'll acknowledge your report, keep you updated while we investigate, and credit you in the advisory if you'd like.

Examples that are in scope: leaked credentials, ways to read service-role-only data, ways to spend the site's API credits or bypass its rate limits, injection or XSS, and authentication bypass on the job or feedback routes.

Please test only against your own local copy. Don't run load tests, scanners or automated attacks against https://boomerindex.com, and don't access other people's data.

## Not a security issue: score disputes

If you think a company's **score or signal** is wrong, that isn't a vulnerability. Please [open a GitHub issue](https://github.com/steventt07/boomer-index/issues) with the company, the signal in question, and a public source that supports the correction.

Vulnerabilities in the companies we score should go to those companies through their own disclosure programs, not to us.
