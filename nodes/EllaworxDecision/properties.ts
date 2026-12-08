import type { INodeProperties } from 'n8n-workflow';
import { GATEWAY_CHAIN_BUDGET_MS } from '../shared/gateway';

const SCHEMA_DEFINITION_EXAMPLE = JSON.stringify(
	{
		kind: 'predicate',
		name: 'duplicate-charge',
		instructions: 'Is the customer reporting a duplicate charge?\n\n{{ticket}}',
		inputs: [{ key: 'ticket', type: 'text', required: true }],
	},
	null,
	2,
);

export const decisionProperties: INodeProperties[] = [
	{
		displayName: 'Environment Name or ID',
		name: 'environment',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getEnvironments' },
		required: true,
		default: '',
		description:
			'The environment to run in. It sets the variables the instructions can use and the providers the run falls back across. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
	},
	{
		displayName: 'Schema Source',
		name: 'schemaSource',
		type: 'options',
		noDataExpression: true,
		options: [
			{
				name: 'Published Schema',
				value: 'published',
				description: 'A versioned schema from one of your registries',
			},
			{
				name: 'Inline Definition',
				value: 'definition',
				description:
					'A schema sent with the request, for tests and one-off questions. Logged as unpublished.',
			},
		],
		default: 'published',
	},
	{
		displayName: 'Schema Name or ID',
		name: 'schema',
		type: 'options',
		typeOptions: { loadOptionsMethod: 'getDecisionSchemas' },
		required: true,
		default: '',
		description:
			'The decision schema, as registry/name. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
		displayOptions: { show: { schemaSource: ['published'] } },
	},
	{
		displayName: 'Version',
		name: 'schemaVersion',
		type: 'string',
		default: '',
		placeholder: '1.2.0',
		description:
			'The version to run: an exact version, or 1 or 1.2 for the newest in that line. Empty runs the latest, which changes when someone publishes; pin a version in production.',
		displayOptions: { show: { schemaSource: ['published'] } },
	},
	{
		displayName: 'Schema Definition',
		name: 'schemaDefinition',
		type: 'json',
		required: true,
		default: SCHEMA_DEFINITION_EXAMPLE,
		description:
			'The decision schema as JSON: kind (predicate, choice or score), name, instructions with {{input}} placeholders, inputs, and options or scale where the kind needs them',
		displayOptions: { show: { schemaSource: ['definition'] } },
	},
	{
		displayName: 'Inputs',
		name: 'inputMode',
		type: 'options',
		noDataExpression: true,
		options: [
			{ name: 'Define Below', value: 'fields' },
			{ name: 'Using JSON', value: 'json' },
		],
		default: 'fields',
		description: 'How to give a value for each input the schema declares',
	},
	{
		displayName: 'Input Values',
		name: 'inputFields',
		type: 'fixedCollection',
		typeOptions: { multipleValues: true },
		placeholder: 'Add Input',
		default: {},
		displayOptions: { show: { inputMode: ['fields'] } },
		options: [
			{
				displayName: 'Input',
				name: 'values',
				values: [
					{
						displayName: 'Name',
						name: 'name',
						type: 'string',
						default: '',
						placeholder: 'ticket',
						description: "The input's key, as the schema declares it",
					},
					{
						displayName: 'Value',
						name: 'value',
						type: 'string',
						default: '',
						placeholder: '={{ $json.body }}',
					},
				],
			},
		],
	},
	{
		displayName: 'Inputs (JSON)',
		name: 'inputsJson',
		type: 'json',
		default: '{\n  "ticket": "I was charged twice for my order."\n}',
		description:
			'An object with a value for each input the schema declares. Every required input must be present.',
		displayOptions: { show: { inputMode: ['json'] } },
	},
	{
		displayName: 'Route by Confidence',
		name: 'routeByConfidence',
		type: 'boolean',
		default: false,
		noDataExpression: true,
		description:
			'Whether to split items into two outputs: Confident, and Needs Review for decisions below the threshold (and, with Continue On Fail, for items that got no decision)',
	},
	{
		displayName: 'Confidence Threshold',
		name: 'confidenceThreshold',
		type: 'number',
		typeOptions: { minValue: 0, maxValue: 1, numberPrecision: 2 },
		default: 0.8,
		description:
			'Decisions at or above this confidence go to Confident. Confidence runs from 0 (a coin flip) to 1.',
		displayOptions: { show: { routeByConfidence: [true] } },
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		options: [
			{
				displayName: 'Add Execution IDs to Metadata',
				name: 'tagExecution',
				type: 'boolean',
				default: true,
				description:
					'Whether to add the n8n workflow and execution IDs to the metadata (as n8nWorkflowId and n8nExecutionId), so a decision log row leads back to the run. Uses 2 of the 20 metadata entries.',
			},
			{
				displayName: 'Metadata',
				name: 'metadata',
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				placeholder: 'Add Metadata',
				default: {},
				description:
					"Up to 20 string entries kept in the decision log and never sent to a provider. It is kept in every privacy mode, so leave personal data out. teamId and runId fill the log's team and run columns.",
				options: [
					{
						displayName: 'Entry',
						name: 'values',
						values: [
							{
								displayName: 'Key',
								name: 'name',
								type: 'string',
								default: '',
							},
							{
								displayName: 'Value',
								name: 'value',
								type: 'string',
								default: '',
							},
						],
					},
				],
			},
			{
				displayName: 'Model',
				name: 'model',
				type: 'string',
				default: '',
				description:
					'A model of the chosen provider. Setting it turns off fallback, as Provider does.',
			},
			{
				displayName: 'Provider',
				name: 'provider',
				type: 'string',
				default: '',
				description:
					"The name of one of your organization's LLM providers. When set, the run goes to that provider only and never falls back. Leave empty to let the environment choose.",
			},
			{
				displayName: 'Timeout per Provider (Ms)',
				name: 'timeoutMs',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: GATEWAY_CHAIN_BUDGET_MS },
				default: 5000,
				description: `How long each provider gets, in milliseconds. A whole run is held to ${GATEWAY_CHAIN_BUDGET_MS / 1000} seconds however many providers are tried.`,
			},
		],
	},
];
