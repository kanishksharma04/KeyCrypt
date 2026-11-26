# Independent audit

KeyCrypt hasn't been audited yet. This folder holds what's needed to get one done and, later, the
published report.

- [request-for-proposals.md](request-for-proposals.md): scope, out of scope, deliverables,
  timeline and how findings are published. It pins the commit to review: `1588c17`
  (`1588c1795f8cc2be03452cb4d9515bae0b1e7d83`, 24 November 2026).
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

- [ ] Re-pin the commit in the request if code changed since `1588c17`, and list what changed.
- [ ] Refresh [../security-review.md](../security-review.md) and run
      `node scripts/generate-test-vectors.mjs --check`.
- [ ] Decide how the audit is funded, and whether to apply to a programme first.
- [ ] Add a contact address to the request.

## After the audit

Publish the final report here as `report-<firm>-<yyyy-mm>.pdf` with a `response.md` that lists
each finding, its fix (commit and advisory) or why it isn't fixed. Link both from the README and
the review pack.
