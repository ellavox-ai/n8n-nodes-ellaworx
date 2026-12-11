/**
 * The Ellaworx Decision Gateway contract, as this node speaks it, plus the
 * pure helpers that turn node parameters into a request and an answer into an
 * output. Nothing here imports n8n, so it is tested on its own.
 *
 * The contract test parses every body built here with a copy of the
 * gateway's request schema (`__tests__/fixtures/gateway-request.ts`).
 */

export const DEFAULT_BASE_URL = 'https://platform.ellaworx.ai';

/** The gateway holds a whole run to this, however many providers it tries. */
export const GATEWAY_CHAIN_BUDGET_MS = 50_000;

/** Extra time the client waits beyond the gateway's own limit. */
const CLIENT_TIMEOUT_MARGIN_MS = 10_000;

const MAX_METADATA_ENTRIES = 20;
const MAX_METADATA_KEY_LENGTH = 64;
const MAX_METADATA_VALUE_LENGTH = 512;

export type JsonValue =
	| string
	| number
	| boolean
	| null
	| JsonValue[]
	| { [key: string]: JsonValue };

export type JsonObject = { [key: string]: JsonValue };

export interface DecisionRequestBody {
	schema?: string;
	schemaDefinition?: JsonObject;
	inputs: JsonObject;
	provider?: string;
	model?: string;
	metadata?: Record<string, string>;
	timeoutMs?: number;
}

export interface DecisionAttempt {
	llmProviderId?: string;
	provider: string;
	model: string;
	status: string;
	errorCategory?: string;
	latencyMs: number;
}

export interface DecisionAnswer {
	id: string;
	decision: boolean | string | string[] | number;
	probabilities: Record<string, number>;
	confidence: number;
	provider: string;
	model: string;
	schema: { ref: string | null; version: string | null; contentHash: string };
	latencyMs: number;
	attempts: DecisionAttempt[];
	costUsd?: number;
}

/** What the gateway answers on a failure: `{ error, code }` and sometimes more. */
export interface DecisionFailureBody {
	error?: string;
	code?: string;
	missingInputs?: string[];
	attempts?: DecisionAttempt[];
}

export type SchemaSource = 'published' | 'definition';

export interface DecisionParameters {
	schemaSource: SchemaSource;
	/** `registry/name`, from the schema picker or typed. */
	schemaName: string;
	/** Empty for the latest, otherwise `1`, `1.2`, `1.2.0` or a range such as `^1`. */
	schemaVersion: string;
	schemaDefinition: JsonObject;
	inputs: JsonObject;
	provider: string;
	model: string;
	metadata: Record<string, string>;
	/** 0 when not set. */
	timeoutMs: number;
}

export interface FailureSummary {
	message: string;
	description: string;
	/** Whether sending the same request again later can succeed. */
	retryable: boolean;
}

/** Strip trailing slashes and a trailing `/api`, so either form of the URL works. */
export function normalizeBaseUrl(baseUrl: string): string {
	const trimmed = baseUrl.trim().replace(/\/+$/, '');
	const withoutApi = trimmed.replace(/\/api$/, '');
	return withoutApi === '' ? DEFAULT_BASE_URL : withoutApi;
}

export function decisionUrl(baseUrl: string, orgSlug: string, environmentName: string): string {
	return `${normalizeBaseUrl(baseUrl)}/api/proxy/${encodeURIComponent(orgSlug)}/${encodeURIComponent(environmentName)}/decisions`;
}

/** `registry/name` plus `@version` when a version is given. */
export function schemaReference(name: string, version: string): string {
	const trimmedName = name.trim();
	const trimmedVersion = version.trim().replace(/^@/, '');
	if (trimmedName.includes('@') && trimmedVersion !== '') {
		throw new Error(
			`The schema "${trimmedName}" already names a version; leave Version empty or remove "@…" from the schema`,
		);
	}
	return trimmedVersion === '' ? trimmedName : `${trimmedName}@${trimmedVersion}`;
}

/**
 * The request body for one item. Optional fields are left out rather than sent
 * empty, so the environment chooses the provider and falls back across its
 * chain unless the workflow names one.
 */
export function buildDecisionRequest(parameters: DecisionParameters): DecisionRequestBody {
	const body: DecisionRequestBody = { inputs: parameters.inputs };

	if (parameters.schemaSource === 'published') {
		const reference = schemaReference(parameters.schemaName, parameters.schemaVersion);
		if (reference === '') {
			throw new Error('Choose a decision schema, or send a definition instead');
		}
		body.schema = reference;
	} else {
		if (Object.keys(parameters.schemaDefinition).length === 0) {
			throw new Error('The schema definition is empty');
		}
		body.schemaDefinition = parameters.schemaDefinition;
	}

	const provider = parameters.provider.trim();
	if (provider !== '') {
		body.provider = provider;
	}
	const model = parameters.model.trim();
	if (model !== '') {
		body.model = model;
	}

	const metadata = checkMetadata(parameters.metadata);
	if (Object.keys(metadata).length > 0) {
		body.metadata = metadata;
	}

	if (parameters.timeoutMs > 0) {
		if (!Number.isInteger(parameters.timeoutMs) || parameters.timeoutMs > GATEWAY_CHAIN_BUDGET_MS) {
			throw new Error(
				`Timeout must be a whole number of milliseconds from 1 to ${GATEWAY_CHAIN_BUDGET_MS}`,
			);
		}
		body.timeoutMs = parameters.timeoutMs;
	}

	return body;
}

/**
 * How long the client waits: past the gateway's own limit, so a slow run ends
 * with the gateway's answer (and its `attempts`) rather than a client timeout.
 */
export function clientTimeoutMs(): number {
	return GATEWAY_CHAIN_BUDGET_MS + CLIENT_TIMEOUT_MARGIN_MS;
}

function checkMetadata(metadata: Record<string, string>): Record<string, string> {
	const entries = Object.entries(metadata).filter(([key]) => key.trim() !== '');
	if (entries.length > MAX_METADATA_ENTRIES) {
		throw new Error(
			`Metadata has ${entries.length} entries; the gateway accepts at most ${MAX_METADATA_ENTRIES}`,
		);
	}
	for (const [key, value] of entries) {
		if (key.length > MAX_METADATA_KEY_LENGTH) {
			throw new Error(
				`Metadata key "${key.slice(0, 20)}…" is longer than ${MAX_METADATA_KEY_LENGTH} characters`,
			);
		}
		if (value.length > MAX_METADATA_VALUE_LENGTH) {
			throw new Error(
				`Metadata value for "${key}" is longer than ${MAX_METADATA_VALUE_LENGTH} characters`,
			);
		}
	}
	return Object.fromEntries(entries);
}

/**
 * A JSON object from a node parameter: n8n hands a `json` parameter over as a
 * string, or as an object when it came from an expression.
 */
export function parseJsonObject(value: JsonValue, field: string): JsonObject {
	let parsed: JsonValue | undefined = value;
	if (typeof value === 'string') {
		if (value.trim() === '') {
			return {};
		}
		parsed = tryParseJson(value);
		if (parsed === undefined) {
			throw new Error(`${field} is not valid JSON`);
		}
	}
	if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new Error(`${field} must be a JSON object`);
	}
	return parsed;
}

/** The parsed value, or undefined when the text is not JSON. */
function tryParseJson(text: string): JsonValue | undefined {
	try {
		return JSON.parse(text) as JsonValue;
	} catch {
		return undefined;
	}
}

/** Name/value rows from a fixed collection, as an object. Later rows win. */
export function fieldsToObject(
	rows: ReadonlyArray<{ name?: string; value?: JsonValue }>,
): JsonObject {
	const result: JsonObject = {};
	for (const row of rows) {
		const name = row.name?.trim() ?? '';
		if (name === '') {
			continue;
		}
		result[name] = row.value ?? '';
	}
	return result;
}

/** 0 for the confident output, 1 for the one a person should look at. */
export function confidenceOutput(
	answer: Pick<DecisionAnswer, 'confidence'>,
	threshold: number,
): 0 | 1 {
	return answer.confidence >= threshold ? 0 : 1;
}

export function isDecisionAnswer(body: JsonValue): body is DecisionAnswer & JsonObject {
	return (
		body !== null &&
		typeof body === 'object' &&
		!Array.isArray(body) &&
		typeof body.id === 'string' &&
		'decision' in body &&
		typeof body.confidence === 'number'
	);
}

export function asFailureBody(body: JsonValue): DecisionFailureBody {
	if (body === null || typeof body !== 'object' || Array.isArray(body)) {
		return typeof body === 'string' && body !== '' ? { error: body } : {};
	}
	return body as DecisionFailureBody;
}

/**
 * What to tell the person reading the failed execution, by the gateway's
 * status. The wording follows the gateway's own error table.
 */
export function describeFailure(status: number, failure: DecisionFailureBody): FailureSummary {
	const reason = failure.error ?? `HTTP ${status}`;
	const code = failure.code ? ` (${failure.code})` : '';
	const message = `Decision failed: ${reason}${code}`;
	const attempts = describeAttempts(failure.attempts);

	const byStatus: Record<number, { hint: string; retryable: boolean }> = {
		400: {
			hint:
				failure.missingInputs && failure.missingInputs.length > 0
					? `Missing required inputs: ${failure.missingInputs.join(', ')}.`
					: 'Fix the request; sending the same one again fails the same way.',
			retryable: false,
		},
		401: {
			hint: 'Check the API key. A key issued by `agx login` cannot run decisions; create one under Settings, API Keys.',
			retryable: false,
		},
		403: {
			hint: "The key's owner has no access to this environment or to the schema's registry. Ask an administrator for the grant.",
			retryable: false,
		},
		404: {
			hint: 'The schema, the environment or the named provider does not exist. Check the names.',
			retryable: false,
		},
		413: { hint: 'The request is over 1 MB. Send less.', retryable: false },
		422: {
			hint: 'No configured provider can run this schema. Add a provider or change the schema; retrying does not help.',
			retryable: false,
		},
		429:
			failure.code === 'usage_exceeded'
				? {
						hint: "The API key's usage quota is spent. Ask an administrator to raise it; retrying does not help.",
						retryable: false,
					}
				: {
						hint: 'The API key is rate limited. Retry after a short pause.',
						retryable: true,
					},
		500: {
			hint: 'The gateway failed on its side. Retry later, with a pause.',
			retryable: true,
		},
		502: {
			hint: 'Every provider failed. Retry later, with a pause.',
			retryable: true,
		},
	};
	const known = byStatus[status] ?? {
		hint:
			status >= 500
				? 'The gateway did not answer normally. Retry later, with a pause.'
				: 'The gateway refused the request.',
		retryable: status >= 500,
	};
	const description = [known.hint, attempts].filter(Boolean).join(' ');
	return { message, description, retryable: known.retryable };
}

function describeAttempts(attempts: DecisionAttempt[] | undefined): string {
	if (!attempts || attempts.length === 0) {
		return '';
	}
	const list = attempts
		.map(
			(attempt) =>
				`${attempt.provider}/${attempt.model}: ${attempt.status}${attempt.errorCategory ? ` (${attempt.errorCategory})` : ''}`,
		)
		.join('; ');
	return `Attempts: ${list}.`;
}
