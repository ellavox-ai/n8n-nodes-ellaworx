# Changelog

## 0.1.0

First release.

- **Ellaworx API** credential: an organization API key and a base URL. The organization is read from the key, and the credential test refuses keys that cannot run decisions.
- **Ellaworx Decision** node: runs a published decision schema (with an optional version) or an inline definition through the Ellaworx Decision Gateway.
  - Environment and schema lists are loaded from your organization.
  - Inputs as name/value rows or one JSON object.
  - Options for provider, model, timeout and metadata. The n8n workflow and execution IDs are added to the metadata by default.
  - **Route by Confidence** gives the node two outputs, Confident and Needs Review.
  - Failures carry the gateway's reason, a hint, and what each provider attempt answered. A rate limit (`429 rate_limited`) is marked retryable; a spent usage quota (`429 usage_exceeded`) is not.
  - Usable as an n8n AI Agent tool.
