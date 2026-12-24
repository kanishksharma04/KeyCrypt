# Independent audit

KeyCrypt hasn't been audited yet. This folder holds what's needed to get one done and, later, the
published report.

- [request-for-proposals.md](request-for-proposals.md): scope, out of scope, deliverables,
  timeline and how findings are published. It pins the commit to review: `v0.5.0`, `4cd115b`
  (`4cd115b228ceb4ac3c438af266a9179e2b654b8a`, 8 December 2026). The crypto core is frozen until
  the report ([ADR 0002 addendum](../adr/0002-product-direction.md)).
- [../security-review.md](../security-review.md): the reviewer's guide the request points to.

**Nobody has been contacted.** Sending the request is a manual step for the maintainer.

## Who to send it to

Links were checked on 26 November 2026 (each page loaded and describes security audits or
assessments). Check them again before sending; a listing here is not an endorsement.

### Funding programmes (some include the audit itself)

| Programme                                        | What it offers                                                                                                                                                                              | Link                                                 |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| NLnet NGI Zero support services                  | Security audits for funded NGI Zero projects, carried out by Radically Open Security; see the grant draft in [../funding/audit-grant-application.md](../funding/audit-grant-application.md) | <https://nlnet.nl/NGI0/services/>                    |
| OSTIF (Open Source Technology Improvement Fund)  | Facilitates and funds security audits of open-source projects                                                                                                                               | <https://ostif.org/>                                 |
| Sovereign Tech Agency: Sovereign Tech Resilience | Scoped security audits through partner firms, for open-source infrastructure                                                                                                                | <https://www.sovereign.tech/programs/bug-resilience> |
| Open Technology Fund Labs: Security Lab          | Expert security audits for internet-freedom projects                                                                                                                                        | <https://www.opentech.fund/labs/red-team-lab/>       |
| Alpha-Omega (Linux Foundation)                   | Funding for security work in critical open-source projects                                                                                                                                  | <https://alpha-omega.dev/>                           |

Eligibility differs a lot (NLnet's open calls need a European dimension; OTF focuses on internet
freedom; Sovereign Tech and Alpha-Omega favour widely used infrastructure). Read each programme's
criteria first.

### Security firms that offer source-code audits

| Firm                                                        | Link                                                       |
| ----------------------------------------------------------- | ---------------------------------------------------------- |
| Cure53                                                      | <https://cure53.de/>                                       |
| Radically Open Security (non-profit; NLnet's audit partner) | <https://www.radicallyopensecurity.com/>                   |
| Trail of Bits                                               | <https://www.trailofbits.com/services/software-assurance/> |
| NCC Group                                                   | <https://www.nccgroup.com/>                                |
| X41 D-Sec                                                   | <https://www.x41-dsec.de/>                                 |
| Doyensec                                                    | <https://doyensec.com/>                                    |
| 7ASecurity                                                  | <https://7asecurity.com/>                                  |
| Include Security                                            | <https://includesecurity.com/>                             |
| Securitum                                                   | <https://securitum.com/>                                   |

## Before sending

- [x] Re-pin the request to `v0.5.0` and list what changed since the first draft (8 December 2026).
- [ ] Re-pin again if code changed since `v0.5.0`, and list what changed.
- [x] Refresh [../security-review.md](../security-review.md) for `v0.5.0` and run
      `node scripts/generate-test-vectors.mjs --check` (8 December 2026).
- [ ] Decide how the audit is funded, and whether to apply to a programme first.
- [ ] Add a contact address to the request.

## After the audit

Publish the final report here as `report-<firm>-<yyyy-mm>.pdf` with a `response.md` that lists
each finding, its fix (commit and advisory) or why it isn't fixed. Link both from the README and
the review pack.
