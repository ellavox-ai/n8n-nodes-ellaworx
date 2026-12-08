import { type IExecuteFunctions, NodeApiError, NodeOperationError } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import { EllaworxDecision } from '../../nodes/EllaworxDecision/EllaworxDecision.node';
import type { DecisionRequestBody } from '../../nodes/shared/gateway';
import { type Principal, principalProblem } from '../../nodes/shared/platform';

interface Call {
	method?: string;
	url: string;
	body?: DecisionRequestBody;
	qs?: Record<string, unknown>;
}

interface FakeOptions {
	items?: number;
	parameters?: Record<string, unknown>;
	responses: Array<{ statusCode: number; body: unknown }>;
	principal?: unknown;
	continueOnFail?: boolean;
}

const PRINCIPAL = {
	authMethod: 'api_key',
	user: { id: 'u1', emailMasked: 'a•••@acme.com' },
	organization: { id: 'o1', slug: 'acme', name: 'Acme', role: 'owner' },
	apiKey: { id: 'k1', scoped: false, scopes: [] },
};

const ANSWER = {
	id: 'exec-1',
	decision: true,
	probabilities: { true: 0.93, false: 0.07 },
	confidence: 0.86,
	provider: 'openai',
	model: 'gpt-6-luna',
	schema: {
		ref: 'support/duplicate-charge',
		version: '1.2.0',
		contentHash: 'sha256:x',
	},
	latencyMs: 412,
	attempts: [],
};

/** A stand-in for n8n's execute context, recording every request. */
function fakeContext(options: FakeOptions) {
	const calls: Call[] = [];
	const responses = [...options.responses];
	const parameters: Record<string, unknown> = {
		environment: 'prod',
		schemaSource: 'published',
		schema: 'support/duplicate-charge',
		schemaVersion: '1',
		inputMode: 'fields',
		inputFields: { values: [{ name: 'ticket', value: 'charged twice' }] },
		routeByConfidence: false,
		confidenceThreshold: 0.8,
		options: {},
		...options.parameters,
	};
	const node = {
		id: 'n1',
		name: 'Ellaworx Decision',
		type: 'ellaworxDecision',
		typeVersion: 1,
		position: [0, 0],
		parameters: {},
	};
	const context = {
		getInputData: () => Array.from({ length: options.items ?? 1 }, () => ({ json: {} })),
		getNodeParameter: (name: string, _index: number, fallback?: unknown) =>
			name in parameters ? parameters[name] : fallback,
		getCredentials: async () => ({
			apiKey: 'ela_test',
			baseUrl: 'https://x.test/',
		}),
		getNode: () => node,
		getWorkflow: () => ({ id: 'wf-9', name: 'w', active: true }),
		getExecutionId: () => 'ex-7',
		continueOnFail: () => options.continueOnFail ?? false,
		helpers: {
			httpRequestWithAuthentication: async (credentialName: string, request: Call) => {
				expect(credentialName).toBe('ellaworxApi');
				calls.push(request);
				if (request.url.endsWith('/api/account/principal')) {
					return options.principal ?? PRINCIPAL;
				}
				const next = responses.shift();
				if (!next) {
					throw new Error('no response queued');
				}
				return { ...next, headers: {} };
			},
		},
	};
	return { context, calls };
}

async function run(options: FakeOptions) {
	const { context, calls } = fakeContext(options);
	const node = new EllaworxDecision();
	const output = await node.execute.call(context as unknown as IExecuteFunctions);
	return { output, calls };
}

describe('EllaworxDecision.execute', () => {
	it("posts the decision to the key's organization and returns the answer", async () => {
		const { output, calls } = await run({
			responses: [{ statusCode: 200, body: ANSWER }],
		});
		expect(output).toHaveLength(1);
		expect(output[0][0].json).toEqual(ANSWER);
		expect(output[0][0].pairedItem).toEqual({ item: 0 });

		const decisionCall = calls[1];
		expect(decisionCall.method).toBe('POST');
		expect(decisionCall.url).toBe('https://x.test/api/proxy/acme/prod/decisions');
		expect(decisionCall.body).toEqual({
			schema: 'support/duplicate-charge@1',
			inputs: { ticket: 'charged twice' },
			metadata: { n8nWorkflowId: 'wf-9', n8nExecutionId: 'ex-7' },
		});
	});

	it('reads the principal once for many items', async () => {
		const { output, calls } = await run({
			items: 3,
			responses: [
				{ statusCode: 200, body: ANSWER },
				{ statusCode: 200, body: ANSWER },
				{ statusCode: 200, body: ANSWER },
			],
		});
		expect(output[0]).toHaveLength(3);
		expect(calls.filter((call) => call.url.endsWith('/principal'))).toHaveLength(1);
	});

	it("leaves out the execution tags when asked, and adds the workflow's own metadata", async () => {
		const { calls } = await run({
			parameters: {
				options: {
					tagExecution: false,
					metadata: { values: [{ name: 'orderId', value: 'o-1' }] },
				},
			},
			responses: [{ statusCode: 200, body: ANSWER }],
		});
		expect(calls[1].body?.metadata).toEqual({ orderId: 'o-1' });
	});

	it('splits confident decisions from those a person should review', async () => {
		const { output } = await run({
			items: 2,
			parameters: { routeByConfidence: true, confidenceThreshold: 0.8 },
			responses: [
				{ statusCode: 200, body: ANSWER },
				{
					statusCode: 200,
					body: { ...ANSWER, id: 'exec-2', confidence: 0.4 },
				},
			],
		});
		expect(output).toHaveLength(2);
		expect(output[0].map((item) => item.json.id)).toEqual(['exec-1']);
		expect(output[1].map((item) => item.json.id)).toEqual(['exec-2']);
		expect(output[1][0].pairedItem).toEqual({ item: 1 });
	});

	it("throws an API error with the gateway's explanation", async () => {
		const failure = run({
			responses: [
				{
					statusCode: 502,
					body: {
						error: 'All providers failed',
						code: 'all_providers_failed',
						attempts: [
							{
								provider: 'openai',
								model: 'm',
								status: 'error',
								errorCategory: 'retryable',
								latencyMs: 3,
							},
						],
					},
				},
			],
		});
		await expect(failure).rejects.toBeInstanceOf(NodeApiError);
		await expect(failure).rejects.toMatchObject({
			httpCode: '502',
			message: 'Decision failed: All providers failed (all_providers_failed)',
		});
	});

	it('with Continue On Fail, sends a failed item to Needs Review with its details', async () => {
		const { output } = await run({
			items: 2,
			continueOnFail: true,
			parameters: { routeByConfidence: true },
			responses: [
				{
					statusCode: 400,
					body: {
						error: 'Missing required inputs: ticket',
						code: 'missing_inputs',
						missingInputs: ['ticket'],
					},
				},
				{ statusCode: 200, body: ANSWER },
			],
		});
		expect(output[0].map((item) => item.json.id)).toEqual(['exec-1']);
		expect(output[1][0].json).toMatchObject({
			status: 400,
			code: 'missing_inputs',
			missingInputs: ['ticket'],
		});
		expect(output[1][0].pairedItem).toEqual({ item: 0 });
	});

	it('refuses a parameter mistake before sending anything', async () => {
		const { context, calls } = fakeContext({
			parameters: { inputMode: 'json', inputsJson: '{not json' },
			responses: [],
		});
		await expect(
			new EllaworxDecision().execute.call(context as unknown as IExecuteFunctions),
		).rejects.toBeInstanceOf(NodeOperationError);
		expect(calls.map((call) => call.url)).toEqual(['https://x.test/api/account/principal']);
	});

	it('refuses a scoped agx login key with a clear message', async () => {
		const run_ = run({
			principal: {
				...PRINCIPAL,
				apiKey: { id: 'k', scoped: true, scopes: ['listings:read'] },
			},
			responses: [],
		});
		await expect(run_).rejects.toThrow(/agx login/);
	});
});

describe('principalProblem', () => {
	it('accepts an organization key and names each reason it would not', () => {
		expect(principalProblem(PRINCIPAL as Principal)).toBeNull();
		expect(principalProblem({ ...PRINCIPAL, organization: null } as Principal)).toMatch(
			/no longer a member/,
		);
		expect(
			principalProblem({
				...PRINCIPAL,
				authMethod: 'session',
				apiKey: null,
			} as Principal),
		).toMatch(/API key/);
	});
});

describe('node description', () => {
	it('switches to two outputs only when routing by confidence', () => {
		const outputs = new EllaworxDecision().description.outputs;
		expect(typeof outputs).toBe('string');
		expect(outputs).toContain('Needs Review');
		expect(outputs).toContain('$parameter["routeByConfidence"]');
	});
});
