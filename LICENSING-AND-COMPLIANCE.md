# MindHarbor Licensing & Compliance Guide

> **INFORMATIONAL GUIDE — NOT LEGAL ADVICE.** This page explains the intended licensing model in plain language. The full license files control. Specific deployments, modifications, dependencies, and ownership questions may require advice from qualified counsel.

## 1. The two paths

MindHarbor has a community path and a possible enterprise commercial path:

| Path | What it means |
|---|---|
| **Community / Open Source** | The core is available under AGPL-3.0-only. You may use, study, modify, and share covered code when you comply with that license. |
| **Enterprise / Commercial** | A separate written agreement may grant additional proprietary or closed-source permissions for specifically identified code, but only where the licensor has the necessary rights from all relevant copyright holders. |

The commercial path is an additional option. It does not withdraw or reduce the rights already granted to people using an AGPL-licensed release in compliance with AGPL.

## 2. What a company may do under AGPL

AGPL permits commercial use. A company does not automatically have to pay MindHarbor, ask the maintainer before using the AGPL version, or submit its changes as pull requests.

A company may run the unmodified AGPL program, including on its own infrastructure, subject to the license. The AGPL's special network-source offer in section 13 is triggered when the company **modifies the Program** and its modified version supports remote interaction over a computer network. In that case, the modified version must prominently offer every remote user an opportunity to obtain the Corresponding Source at no charge.

When a covered modified version is conveyed to others, the applicable AGPL source, notice, and license conditions also apply. Read the full license for the exact requirements.

Important distinctions:

- The source offer required by section 13 is for users interacting remotely with the modified version; it is not automatically a requirement to send code to the MindHarbor maintainer or open a pull request.
- AGPL does not automatically require payment of a royalty to the original author for compliant use.
- AGPL does not transfer ownership of a company's own original contributions to the maintainer.
- A company cannot use a separate private contract to remove rights already granted to recipients under AGPL.

See [LICENSE](LICENSE) and the [official GNU AGPL v3 text](https://www.gnu.org/licenses/agpl-3.0.en.html).

## 3. When to request an Enterprise license

Contact the maintainer before relying on a proprietary exception when the organization wants permissions beyond the AGPL grant, such as:

- keeping modifications to AGPL-covered MindHarbor code closed where AGPL would otherwise require a source offer;
- distributing a proprietary product that incorporates covered MindHarbor code;
- receiving contractual support, maintenance, service levels, warranties, indemnities, or custom development;
- receiving another commercial permission expressly written into an agreement.

A commercial license is not granted by downloading the repository, opening a business discussion, receiving an email, or reading this guide. It becomes effective only when a separate agreement is signed by the customer and a verified rights holder authorized to grant the requested permissions.

Start with [COMMERCIAL-LICENSE.md](COMMERCIAL-LICENSE.md). That document is an overview, not an executed commercial agreement.

## 4. What the license cannot do technically

A software license is a legal permission document, not a remote lock or copy-protection system.

- Public source code can be cloned, forked, copied, and hosted elsewhere.
- GitHub does not automatically notify the maintainer every time somebody clones or deploys a repository.
- MindHarbor does not claim to identify every private deployment or automatically detect every license violation.
- Do not add hidden telemetry, backdoors, or covert monitoring in an attempt to enforce licensing.

The relevant question is whether a person's actual use, modification, or distribution complies with the applicable license. A suspected violation requires evidence and a legal assessment; it cannot be established merely because a company operates a private copy.

## 5. Handling a suspected license violation

If you believe a person or organization is not complying with the license:

1. **Preserve public evidence.** Record public URLs, repository names, visible version identifiers, commit hashes, dates, and screenshots of public materials. Keep original files unchanged.
2. **Do not access private systems.** Do not bypass authentication, probe private infrastructure, obtain credentials, or collect confidential company data.
3. **Check the relevant rights.** Identify the exact MindHarbor version and files involved, their license notices, and whether those files include third-party or contributor-owned material.
4. **Ask for legal review.** A qualified lawyer should assess whether the AGPL conditions apply to the actual facts and who owns or controls the relevant rights.
5. **Use an appropriate contact or legal process.** Any compliance request, notice, settlement, or enforcement action should be prepared by the rights holder or their legal representative. Do not publish unverified accusations.

This guide does not promise that enforcement will succeed or that the maintainer owns every component in the repository.

## 6. Contributor rights and future dual licensing

A contributor normally retains copyright in their contribution unless they separately agree otherwise. A pull request alone does not transfer ownership.

Before offering a contribution under separate proprietary terms, the project must obtain the required written rights from that contribution's copyright holder, such as through a valid signed CLA or another legally sufficient permission.

- [CLA-DRAFT.md](CLA-DRAFT.md) is only a draft. It is not effective and must not be signed or treated as an active agreement until completed and reviewed.
- A future CLA does not automatically cover earlier contributions.
- Third-party libraries, assets, SDKs, documentation, and other separately licensed materials remain subject to their own licenses unless the project has separate permission.
- Repository administration or maintainer status alone does not prove ownership of every file.

## 7. Before issuing an Enterprise agreement

The final agreement should be reviewed by qualified counsel and identify:

- the legal identity and authority of the licensor and customer;
- the exact repositories, versions, files, and components included;
- the specific proprietary, modification, deployment, distribution, and sublicensing permissions granted;
- excluded third-party and contributor-owned materials;
- fees, support, maintenance, confidentiality, warranties, liability, termination, governing law, and dispute resolution;
- the authorized signatures and effective date.

No commercial price, warranty, service level, exclusive right, or legal remedy is created by this guide.

## 8. Documents

- [Core license — AGPL-3.0-only](LICENSE)
- [Commercial licensing overview](COMMERCIAL-LICENSE.md)
- [Contributor License Agreement draft](CLA-DRAFT.md)
- [Contribution process](CONTRIBUTING.md)

---

MindHarbor aims to make the open-source route clear and useful while offering a properly documented commercial route for organizations that need additional rights.
