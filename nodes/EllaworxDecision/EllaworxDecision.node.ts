import {
	type IDataObject,
	type IExecuteFunctions,
	type IN8nHttpFullResponse,
	type INodeExecutionData,
	type INodeType,
	type INodeTypeDescription,
	type JsonObject as N8nJsonObject,
	NodeApiError,
	NodeConnectionTypes,
	NodeOperationError,
} from 'n8n-workflow';
import {
	asFailureBody,
	buildDecisionRequest,
	clientTimeoutMs,
	confidenceOutput,
	type DecisionParameters,
	decisionUrl,
	describeFailure,
	fieldsToObject,
	isDecisionAnswer,
	type JsonObject,
	type JsonValue,
	parseJsonObject,
	type SchemaSource,
} from '../shared/gateway';
import {
	baseUrlOf,
	CREDENTIAL_NAME,
	listDecisionSchemaOptions,
	listEnvironmentOptions,
	platformRequest,
	resolveOrganizationSlug,
	testEllaworxCredential,
} from '../shared/platform';
import { decisionProperties } from './properties';

/**
 * Runs a decision through the Ellaworx Decision Gateway: a published decision
 * schema (or one sent inline) plus the inputs it declares, answered by a fast
 * System 1 decision model with the environment's provider fallback.
 *
 * With "Route by Confidence" on, the node has two outputs, so a workflow can
 * act on confident decisions and send the rest to a person, as the gateway
 * docs recommend.
 */
export class EllaworxDecision implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Ellaworx Decision',
		name: 'ellaworxDecision',
		icon: {
			light: 'file:../../icons/ellaworx.svg',
			dark: 'file:../../icons/ellaworx.dark.svg',
		},
		group: ['transform'],
		version: 1,
		subtitle:
			'={{$parameter["schemaSource"] === "definition" ? "inline schema" : $parameter["schema"]}}',
		description:
			'Get a typed decision (yes/no, a choice or a score) with probabilities from an Ellaworx decision schema',
		defaults: {
			name: 'Ellaworx Decision',
		},
		usableAsTool: true,
		inputs: [NodeConnectionTypes.Main],
		outputs: `={{$parameter["routeByConfidence"] ? [{ "type": "main", "displayName": "Confident" }, { "type": "main", "displayName": "Needs Review" }] : ["main"]}}`,
		credentials: [
			{
				// A literal, not CREDENTIAL_NAME: n8n's linter reads this to
				// confirm the credential is tested.
				name: 'ellaworxApi',
				required: true,
				testedBy: 'ellaworxApiTest',
			},
		],
		properties: decisionProperties,
	};

	methods = {
		credentialTest: {
			ellaworxApiTest: testEllaworxCredential,
		},
		loadOptions: {
			getEnvironments: listEnvironmentOptions,
			getDecisionSchemas: listDecisionSchemaOptions,
		},
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const routeByConfidence = this.getNodeParameter('routeByConfidence', 0, false) as boolean;
		const confident: INodeExecutionData[] = [];
		const needsReview: INodeExecutionData[] = [];

		const credentials = await this.getCredentials(CREDENTIAL_NAME);
		const baseUrl = baseUrlOf(credentials);
		let orgSlug: string;
		try {
			orgSlug = await resolveOrganizationSlug(this);
		} catch (error) {
			throw new NodeOperationError(this.getNode(), errorMessage(error), {
				description: 'The node reads the organization from the API key before running decisions.',
			});
		}

		for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
			const pairedItem = { item: itemIndex };
			try {
				const environment = this.getNodeParameter('environment', itemIndex) as string;
				const body = buildDecisionRequest(readParameters(this, itemIndex));
				const threshold = this.getNodeParameter('confidenceThreshold', itemIndex, 0.8) as number;

				const response = await platformRequest<IN8nHttpFullResponse>(this, {
					method: 'POST',
					url: decisionUrl(baseUrl, orgSlug, environment),
					body: body as unknown as IDataObject,
					returnFullResponse: true,
					ignoreHttpStatusErrors: true,
					timeout: clientTimeoutMs(),
				});
				const answer = response.body as JsonValue;

				if (response.statusCode >= 200 && response.statusCode < 300 && isDecisionAnswer(answer)) {
					const output: INodeExecutionData = {
						json: answer as unknown as IDataObject,
						pairedItem,
					};
					if (routeByConfidence && confidenceOutput(answer, threshold) === 1) {
						needsReview.push(output);
					} else {
						confident.push(output);
					}
					continue;
				}

				const failure = asFailureBody(answer);
				const summary = describeFailure(response.statusCode, failure);
				throw new NodeApiError(
					this.getNode(),
					{
						...failure,
						status: response.statusCode,
					} as unknown as N8nJsonObject,
					{
						message: summary.message,
						description: summary.description,
						httpCode: String(response.statusCode),
						itemIndex,
					},
				);
			} catch (error) {
				if (!this.continueOnFail()) {
					throwAsNodeError(this, error, itemIndex);
				}
				// No decision means a person has to look, so a failed item goes
				// to "Needs Review" when the node routes by confidence.
				const failed: INodeExecutionData = {
					json: failureJson(error),
					pairedItem,
				};
				if (routeByConfidence) {
					needsReview.push(failed);
				} else {
					confident.push(failed);
				}
			}
		}

		return routeByConfidence ? [confident, needsReview] : [confident];
	}
}

function readParameters(context: IExecuteFunctions, itemIndex: number): DecisionParameters {
	const schemaSource = context.getNodeParameter('schemaSource', itemIndex) as SchemaSource;
	const inputMode = context.getNodeParameter('inputMode', itemIndex, 'fields') as 'fields' | 'json';
	const options = context.getNodeParameter('options', itemIndex, {}) as {
		provider?: string;
		model?: string;
		timeoutMs?: number;
		metadata?: { values?: Array<{ name?: string; value?: string }> };
		tagExecution?: boolean;
	};

	const inputs =
		inputMode === 'json'
			? parseJsonObject(
					context.getNodeParameter('inputsJson', itemIndex, '{}') as JsonValue,
					'Inputs',
				)
			: fieldsToObject(
					(
						context.getNodeParameter('inputFields', itemIndex, {}) as {
							values?: Array<{
								name?: string;
								value?: JsonValue;
							}>;
						}
					).values ?? [],
				);

	const metadata: Record<string, string> = {};
	if (options.tagExecution !== false) {
		metadata.n8nWorkflowId = String(context.getWorkflow().id ?? '');
		metadata.n8nExecutionId = context.getExecutionId();
	}
	for (const [key, value] of Object.entries(fieldsToObject(options.metadata?.values ?? []))) {
		metadata[key] = typeof value === 'string' ? value : JSON.stringify(value);
	}
	for (const key of Object.keys(metadata)) {
		if (metadata[key] === '') {
			delete metadata[key];
		}
	}

	return {
		schemaSource,
		schemaName:
			schemaSource === 'published'
				? (context.getNodeParameter('schema', itemIndex, '') as string)
				: '',
		schemaVersion:
			schemaSource === 'published'
				? (context.getNodeParameter('schemaVersion', itemIndex, '') as string)
				: '',
		schemaDefinition:
			schemaSource === 'definition'
				? parseJsonObject(
						context.getNodeParameter('schemaDefinition', itemIndex, '{}') as JsonValue,
						'Schema Definition',
					)
				: {},
		inputs,
		provider: options.provider ?? '',
		model: options.model ?? '',
		metadata,
		timeoutMs: options.timeoutMs ?? 0,
	};
}

/**
 * Throws a caught value as an n8n error: an NodeApiError or NodeOperationError
 * as it is (it already carries the gateway's reason and hint), anything else
 * wrapped in a NodeOperationError for this item.
 */
function throwAsNodeError(
	context: IExecuteFunctions,
	error: unknown /* a caught value can be anything */,
	itemIndex: number,
): never {
	if (error instanceof NodeApiError || error instanceof NodeOperationError) {
		throw error;
	}
	throw new NodeOperationError(context.getNode(), errorMessage(error), {
		itemIndex,
	});
}

function errorMessage(error: unknown /* a caught value can be anything */): string {
	return error instanceof Error ? error.message : String(error);
}

function failureJson(error: unknown /* a caught value can be anything */): IDataObject {
	const json: JsonObject = { error: errorMessage(error) };
	if (error instanceof NodeApiError) {
		json.status = error.httpCode ? Number(error.httpCode) : null;
		if (error.description) {
			json.description = error.description;
		}
		const response = error.errorResponse as JsonObject | undefined;
		if (response?.code !== undefined) {
			json.code = response.code;
		}
		if (response?.attempts !== undefined) {
			json.attempts = response.attempts;
		}
		if (response?.missingInputs !== undefined) {
			json.missingInputs = response.missingInputs;
		}
	}
	return json as IDataObject;
}
