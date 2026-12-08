/**
 * The node's request bodies against the gateway's request schema (a copy, in
 * `__tests__/fixtures/gateway-request.ts`), so a request the gateway would
 * refuse fails here rather than in someone's workflow.
 */
import { describe, expect, it } from 'vitest';
import { DecisionGatewayRequestZ } from '../fixtures/gateway-request';
import { buildDecisionRequest, type DecisionParameters } from '../../nodes/shared/gateway';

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

const ACCEPTED: Array<[string, Partial<DecisionParameters>]> = [
	['a bare reference', {}],
	['a pinned version', { schemaVersion: '1.2.0' }],
	[
		'every option',
		{
			provider: 'openai-main',
			model: 'gpt-6-luna',
			metadata: { orderId: 'o-1', n8nExecutionId: 'ex-7' },
			timeoutMs: 50_000,
		},
	],
	[
		'typed inputs',
		{
			inputs: {
				amount: 42,
				urgent: true,
				order: { id: 'o-1' },
				note: null,
			},
		},
	],
	[
		'an inline definition',
		{
			schemaSource: 'definition',
			schemaDefinition: {
				kind: 'choice',
				name: 'route',
				instructions: 'Route {{ticket}}',
				inputs: [{ key: 'ticket', type: 'text', required: true }],
				options: [
					{ id: 'billing', label: 'Billing' },
					{ id: 'tech', label: 'Tech' },
				],
			},
		},
	],
];

describe('request bodies against DecisionGatewayRequestZ', () => {
	it.each(ACCEPTED)('the gateway accepts %s', (_label, overrides) => {
		const result = DecisionGatewayRequestZ.safeParse(buildDecisionRequest(parameters(overrides)));
		expect(result.error?.issues ?? []).toEqual([]);
	});

	it('checks metadata to the same limits as the gateway', () => {
		const tooMany = Object.fromEntries(
			Array.from({ length: 21 }, (_, index) => [`k${index}`, 'v']),
		);
		expect(() => buildDecisionRequest(parameters({ metadata: tooMany }))).toThrow();
		expect(
			DecisionGatewayRequestZ.safeParse({
				schema: 'a/b',
				inputs: {},
				metadata: tooMany,
			}).success,
		).toBe(false);

		const longValue = { k: 'v'.repeat(513) };
		expect(() => buildDecisionRequest(parameters({ metadata: longValue }))).toThrow();
		expect(
			DecisionGatewayRequestZ.safeParse({
				schema: 'a/b',
				inputs: {},
				metadata: longValue,
			}).success,
		).toBe(false);
	});

	it('checks the timeout to the same limit as the gateway', () => {
		expect(() => buildDecisionRequest(parameters({ timeoutMs: 50_001 }))).toThrow();
		expect(
			DecisionGatewayRequestZ.safeParse({
				schema: 'a/b',
				inputs: {},
				timeoutMs: 50_001,
			}).success,
		).toBe(false);
	});
});
