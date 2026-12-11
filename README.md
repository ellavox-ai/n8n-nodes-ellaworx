# n8n-nodes-ellaworx

This is an n8n community node. It lets you run [Ellaworx](https://platform.ellaworx.ai) decisions in your n8n workflows.

An Ellaworx decision is a published decision schema plus the inputs it declares. A fast System 1 decision model answers with a typed value (yes/no, one of a set of options, or a score), the probability of every outcome, and a confidence. The node calls the Ellaworx Decision Gateway, so each run uses your environment's provider fallback and shows up in **Logs, Decisions** in Ellaworx like any other call.

[n8n](https://n8n.io/) is a [fair-code licensed](https://docs.n8n.io/reference/license/) workflow automation platform.

[Installation](#installation)
[Operations](#operations)
[Credentials](#credentials)
[Compatibility](#compatibility)
[Usage](#usage)
[Resources](#resources)
[Development](#development)
[Version history](#version-history)

## Installation

Follow the [installation guide](https://docs.n8n.io/integrations/community-nodes/installation/) in the n8n community nodes documentation, and install the package `n8n-nodes-ellaworx`.

n8n Cloud runs only verified community nodes. This node is not verified yet, so for now it runs on self-hosted n8n only.

## Operations

**Ellaworx Decision** runs one decision per input item.

| Parameter | |
| --- | --- |
| Environment | Where the decision runs. The environment sets the variables the instructions can use and the providers the run falls back across. |
| Schema Source | **Published Schema** (picked from your registries, as `registry/name`) or **Inline Definition** (JSON, logged as unpublished). |
| Version | For a published schema: `1.2.0`, or `1.2` or `1` for the newest in that line. Empty runs the latest, which changes when someone publishes, so pin a version in production. |
| Inputs | Name/value rows, or one JSON object. Every required input of the schema must be present. |
| Route by Confidence | Splits items into two outputs, **Confident** and **Needs Review**, at the **Confidence Threshold** (0.8 by default). |

Options:

- **Provider** and **Model** send the run to one provider, with no fallback.
- **Timeout per Provider (Ms)**, up to 50000. A whole run is held to 50 seconds however many providers are tried.
- **Metadata**: up to 20 string entries kept in the decision log and never sent to a provider.
- **Add Execution IDs to Metadata** (on by default) adds `n8nWorkflowId` and `n8nExecutionId` to the metadata, so a decision log row leads back to the n8n run.

Each output item is the gateway's answer:

```json
{
  "id": "0b0c3f2e-…",
  "decision": true,
  "probabilities": { "true": 0.93, "false": 0.07 },
  "confidence": 0.86,
  "provider": "openai",
  "model": "gpt-6-luna",
  "schema": { "ref": "support/duplicate-charge", "version": "1.2.0", "contentHash": "sha256:…" },
  "latencyMs": 412,
  "attempts": [ … ],
  "costUsd": 0.0001
}
```

The node can also be used as a tool by an n8n AI Agent.

## Credentials

You need an Ellaworx organization and an organization API key.

1. In Ellaworx, open **Settings, API Keys** and create a key (`ela_…`). The key acts as the person who created it, so that person needs access to the environments your workflows run decisions in.
2. In n8n, create an **Ellaworx API** credential:
   - **API Key**: the key from step 1.
   - **Base URL**: leave it as `https://platform.ellaworx.ai` unless you run another Ellaworx platform.

A key belongs to one organization, so there is no organization field: the node reads the organization from the key. The credential test checks that the key can run decisions. A key issued by `agx login` is limited to Elladex listings and cannot, and the test says so.

## Compatibility

Built with the `n8n-node` CLI against n8n 2.50 (`n8n-workflow` 2.50.7), with `n8nNodesApiVersion` 1. The package has no runtime dependencies.

## Usage

### Example: triage support tickets

1. A **Webhook** or helpdesk trigger brings in a ticket.
2. **Ellaworx Decision** runs a published `support/duplicate-charge` schema with the input `ticket` set to `{{ $json.body }}`, with **Route by Confidence** on.
3. The **Confident** output goes straight to the next step, such as tagging the ticket or issuing a refund.
4. The **Needs Review** output goes to a person: a Slack message, a task, or a queue.

### When a run fails

A failed run stops the workflow with the gateway's reason and what to do about it, including what each provider answered when they all failed.

With **Continue On Fail** on in the node's settings, the item carries `error`, `status`, `code` and, when present, `attempts` or `missingInputs` instead. With **Route by Confidence** on, those items go to **Needs Review**, since no decision came back.

A rate limit (`429` with code `rate_limited`), `500` and `502` are worth retrying: turn on **Retry On Fail** in the node's settings. Every other failure repeats until the request or the Ellaworx configuration changes. That includes a `429` with code `usage_exceeded`, which lasts until an administrator raises the key's quota.

## Resources

- [n8n community nodes documentation](https://docs.n8n.io/integrations/#community-nodes)
- [Decisions in n8n](https://platform.ellaworx.ai/docs/decisions/n8n)
- [Calling the decision gateway](https://platform.ellaworx.ai/docs/decisions/calling-the-gateway)
- [Ellaworx API authentication](https://platform.ellaworx.ai/docs/getting-started/api-authentication)

## Development

```bash
npm ci
```

```bash
npm run lint
```

```bash
npm run type-check
```

```bash
npm test
```

```bash
npm run build
```

`npm run dev` starts a local n8n with the node loaded and reloads it on changes.

`__tests__/unit/contract.test.ts` parses every request body the node builds with a copy of the gateway's request schema (`__tests__/fixtures/gateway-request.ts`). When the gateway's request contract changes, update that copy in the same release.

### Releasing

Versions are published to npm by the `publish.yml` GitHub Actions workflow, with an npm provenance statement, when a version tag such as `0.2.0` is pushed. Run `npm run release` on `main` to bump the version, update the changelog, tag and push.

## Version history

See [CHANGELOG.md](CHANGELOG.md).
