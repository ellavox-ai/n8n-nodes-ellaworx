import { describe, expect, it } from 'vitest';
import {
	buildDecisionRequest,
	confidenceOutput,
	type DecisionParameters,
	decisionUrl,
	describeFailure,
	fieldsToObject,
	isDecisionAnswer,
	normalizeBaseUrl,
	parseJsonObject,
	schemaReference,
} from '../../nodes/shared/gateway';

function parameters(overrides: Partial<DecisionParameters> = {}): DecisionParameters {
	return {
		schemaSource: 'published',
		schemaName: 'support/duplicate-charge',
		schemaVersion: '',
		schemaDefinition: {},
		inputs: { ticket: 'I was charged twice.' },
		provider: '',
		model: '',
		metadata: {},
		timeoutMs: 0,
		...overrides,
	};
}

describe('buildDecisionRequest', () => {
	it('sends only the schema and inputs by default, so the environment can fall back', () => {
		const body = buildDecisionRequest(parameters());
		expect(body).toEqual({
			schema: 'support/duplicate-charge',
			inputs: { ticket: 'I was charged twice.' },
		});
	});

	it('pins a version and passes every option the gateway accepts', () => {
		const body = buildDecisionRequest(
			parameters({
				schemaVersion: '1.2.0',
				provider: ' openai-main ',
				model: 'gpt-6-luna',
				metadata: { orderId: 'o-1', '': 'dropped' },
				timeoutMs: 4000,
			}),
		);
		expect(body).toEqual({
			schema: 'support/duplicate-charge@1.2.0',
			inputs: { ticket: 'I was charged twice.' },
			provider: 'openai-main',
			model: 'gpt-6-luna',
			metadata: { orderId: 'o-1' },
			timeoutMs: 4000,
		});
	});

	it('sends an inline definition instead of a reference', () => {
		const schemaDefinition = {
			kind: 'predicate',
			name: 'dup',
			instructions: 'Duplicate? {{ticket}}',
			inputs: [{ key: 'ticket', type: 'text', required: true }],
		};
		const body = buildDecisionRequest(parameters({ schemaSource: 'definition', schemaDefinition }));
		expect(body.schema).toBeUndefined();
		expect(body.schemaDefinition).toEqual(schemaDefinition);
	});

	it('keeps typed JSON inputs as they are', () => {
		const body = buildDecisionRequest(
			parameters({
				inputs: { amount: 42, urgent: true, order: { id: 'o-1' } },
			}),
		);
		expect(body.inputs).toEqual({
			amount: 42,
			urgent: true,
			order: { id: 'o-1' },
		});
	});

	it('refuses what the gateway would refuse, before sending', () => {
		expect(() => buildDecisionRequest(parameters({ schemaName: ' ' }))).toThrow(
			/Choose a decision schema/,
		);
		expect(() => buildDecisionRequest(parameters({ schemaSource: 'definition' }))).toThrow(/empty/);
		expect(() => buildDecisionRequest(parameters({ timeoutMs: 50_001 }))).toThrow(/Timeout/);
		expect(() => buildDecisionRequest(parameters({ timeoutMs: 1.5 }))).toThrow(/Timeout/);

		const tooMany = Object.fromEntries(
			Array.from({ length: 21 }, (_, index) => [`k${index}`, 'v']),
		);
		expect(() => buildDecisionRequest(parameters({ metadata: tooMany }))).toThrow(/at most 20/);

		expect(() => buildDecisionRequest(parameters({ metadata: { k: 'v'.repeat(513) } }))).toThrow(
			/longer than 512/,
		);
	});
});

describe('schemaReference', () => {
	it('appends a version, with or without a leading @', () => {
		expect(schemaReference('a/b', '')).toBe('a/b');
		expect(schemaReference('a/b', '1')).toBe('a/b@1');
		expect(schemaReference('a/b', '@1.2')).toBe('a/b@1.2');
	});

	it('accepts a reference that already carries a version when Version is empty', () => {
		expect(schemaReference('a/b@2', '')).toBe('a/b@2');
		expect(() => schemaReference('a/b@2', '3')).toThrow(/already names a version/);
	});
});

describe('URLs', () => {
	it('accepts the base URL with or without /api and slashes', () => {
		expect(normalizeBaseUrl('https://platform.ellaworx.ai/')).toBe('https://platform.ellaworx.ai');
		expect(normalizeBaseUrl('https://x.test/api/')).toBe('https://x.test');
		expect(normalizeBaseUrl('')).toBe('https://platform.ellaworx.ai');
	});

	it('encodes the organization and environment into the gateway path', () => {
		expect(decisionUrl('https://x.test', 'acme', 'prod')).toBe(
			'https://x.test/api/proxy/acme/prod/decisions',
		);
		expect(decisionUrl('https://x.test', 'acme', 'my env/1')).toBe(
			'https://x.test/api/proxy/acme/my%20env%2F1/decisions',
		);
	});
});

describe('parameter parsing', () => {
	it('parses a JSON object from a string or takes one from an expression', () => {
		expect(parseJsonObject('{"a":1}', 'Inputs')).toEqual({ a: 1 });
		expect(parseJsonObject({ a: 1 }, 'Inputs')).toEqual({ a: 1 });
		expect(parseJsonObject('  ', 'Inputs')).toEqual({});
		expect(() => parseJsonObject('{', 'Inputs')).toThrow(/not valid JSON/);
		expect(() => parseJsonObject('[1]', 'Inputs')).toThrow(/JSON object/);
	});

	it('turns name/value rows into an object, skipping unnamed rows', () => {
		expect(
			fieldsToObject([
				{ name: 'ticket', value: 'hi' },
				{ name: ' ', value: 'ignored' },
				{ name: 'ticket', value: 'later wins' },
				{ name: 'empty' },
			]),
		).toEqual({ ticket: 'later wins', empty: '' });
	});
});

describe('answers and failures', () => {
	it('routes by confidence, with the threshold itself counted as confident', () => {
		expect(confidenceOutput({ confidence: 0.8 }, 0.8)).toBe(0);
		expect(confidenceOutput({ confidence: 0.79 }, 0.8)).toBe(1);
	});

	it('recognizes an answer and nothing else', () => {
		expect(
			isDecisionAnswer({
				id: 'x',
				decision: false,
				confidence: 0.1,
				probabilities: {},
			}),
		).toBe(true);
		expect(isDecisionAnswer({ error: 'no', code: 'x' })).toBe(false);
		expect(isDecisionAnswer('text')).toBe(false);
	});

	it('explains a missing input and that retrying does not help', () => {
		const summary = describeFailure(400, {
			error: 'Missing required inputs: ticket',
			code: 'missing_inputs',
			missingInputs: ['ticket'],
		});
		expect(summary.message).toBe(
			'Decision failed: Missing required inputs: ticket (missing_inputs)',
		);
		expect(summary.description).toContain('ticket');
		expect(summary.retryable).toBe(false);
	});

	it('lists the attempts when every provider failed, and marks it retryable', () => {
		const summary = describeFailure(502, {
			error: 'All providers failed',
			code: 'all_providers_failed',
			attempts: [
				{
					provider: 'openai',
					model: 'm1',
					status: 'error',
					errorCategory: 'retryable',
					latencyMs: 10,
				},
				{
					provider: 'jev',
					model: 'm2',
					status: 'error',
					errorCategory: 'auth',
					latencyMs: 5,
				},
			],
		});
		expect(summary.retryable).toBe(true);
		expect(summary.description).toContain('openai/m1: error (retryable)');
		expect(summary.description).toContain('jev/m2: error (auth)');
	});

	it('retries a rate limit, but not a spent usage quota', () => {
		expect(describeFailure(429, { error: 'limited', code: 'rate_limited' }).retryable).toBe(true);
		const spent = describeFailure(429, {
			error: 'API key usage exceeded',
			code: 'usage_exceeded',
		});
		expect(spent.retryable).toBe(false);
		expect(spent.description).toContain('quota');
	});

	it('falls back sensibly for a status the table does not name', () => {
		expect(describeFailure(503, {}).retryable).toBe(true);
		expect(describeFailure(418, {}).message).toBe('Decision failed: HTTP 418');
	});
});
