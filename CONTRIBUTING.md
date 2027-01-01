# Contributing to MindHarbor

Thank you for your interest in improving MindHarbor. Contributions are welcome, but the project is maintainer-led: the maintainer reviews proposals and decides what is accepted, merged, released, or included in the roadmap.

## Before you start

- Open an issue before large features, architectural changes, or changes that affect the agent API.
- Keep pull requests focused and explain the problem, the proposed solution, and any behavior or compatibility changes.
- Add or update automated tests when behavior changes.
- Run the test suite before submitting:

```bash
node tests/test.mjs
```

- Never commit API keys, access tokens, personal data, private conversations, or confidential company material.
- Do not submit code, designs, data, or documentation unless you have the legal right to contribute them.

## Pull request process

1. Describe the user problem and the expected behavior.
2. List the important files or components changed.
3. Include test results and any known limitations.
4. Identify new dependencies and their licenses.
5. Respond to maintainer review. A pull request may be declined or closed if it is outside the project's scope or lacks the required rights.

## Licensing and contribution rights

MindHarbor currently publishes different parts under different licenses:

- Core platform: AGPL-3.0-only.
- JavaScript SDK: Apache-2.0.
- Documentation: CC BY 4.0.

Contributors retain copyright in their own work unless they separately agree otherwise. A pull request does not automatically transfer ownership to the maintainer.

### Proposed CLA and future commercial licensing

MindHarbor intends to support a future dual-licensing path, but that requires explicit rights from every person or organization that owns a contribution intended to be offered under commercial or proprietary terms.

- [CLA-DRAFT.md](CLA-DRAFT.md) is a draft only. It is not effective until the actual Rights Holder is identified, the terms are legally reviewed, and both sides sign the final agreement.
- Until an effective CLA or other written permission is obtained, a third-party contribution may only be used under the rights already granted by its applicable license.
- Existing contributions are not automatically covered by a later CLA. Retroactive commercial relicensing requires permission from their relevant rights holders.
- If you contribute on behalf of a company, your company may own the work. In that case, an authorized company representative must approve and sign the final agreement; an individual developer must not promise rights they do not control.

The maintainer may decide not to merge an external code contribution until the required agreement is in place. This is separate from the rights that users already receive under the published open-source licenses.


For a plain-language explanation of company use under AGPL, the enterprise licensing path, and how to report a suspected license issue responsibly, see [LICENSING-AND-COMPLIANCE.md](LICENSING-AND-COMPLIANCE.md). This guide is informational and does not replace the license texts or legal advice.

## Security reports

Do not publish exploitable security details, credentials, or private user data in a public issue. Contact the maintainer through the repository and provide only the information needed to investigate safely.

## Questions

For feature proposals, licensing questions, commercial licensing, or partnership discussions, use the [MindHarbor GitHub repository](https://github.com/Ibrahim35pe/mindharbor).
