/**
 * A copy of the Decision Gateway's request schema, as the platform checks
 * every `POST /api/proxy/{org}/{environment}/decisions` body.
 *
 * The platform's source is private, so this file mirrors it by hand. When the
 * gateway's request contract changes, update this copy in the same release
 * that changes the node, so the contract test keeps testing what the gateway
 * really accepts.
 */
// zod/v4 is the API the platform uses; n8n-workflow pins zod 3.25, which ships it.
import { z } from 'zod/v4';

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** The most a whole provider chain may take; one attempt may ask for no more. */
const MAX_DECISION_TIMEOUT_MS = 50_000;

const MAX_METADATA_ENTRIES = 20;

const JsonValueZ: z.ZodType<JsonValue> = z.lazy(() =>
	z.union([
		z.string(),
		z.number(),
		z.boolean(),
		z.null(),
		z.array(JsonValueZ),
		z.record(z.string(), JsonValueZ),
	]),
);

const DecisionGatewayBodyZ = z.object({
	schema: z.string().trim().min(1).optional(),
	schemaDefinition: z.record(z.string(), JsonValueZ).optional(),
	inputs: z.record(z.string(), JsonValueZ),
	provider: z.string().trim().min(1).optional(),
	model: z.string().trim().min(1).optional(),
	metadata: z
		.record(z.string().min(1).max(64), z.string().max(512))
		.refine((entries) => Object.keys(entries).length <= MAX_METADATA_ENTRIES, {
			message: `At most ${MAX_METADATA_ENTRIES} metadata entries`,
		})
		.optional(),
	timeoutMs: z.number().int().positive().max(MAX_DECISION_TIMEOUT_MS).optional(),
});

/** The schema comes by reference or as an inline definition, never both. */
export const DecisionGatewayRequestZ = DecisionGatewayBodyZ.refine(
	(request) => (request.schema === undefined) !== (request.schemaDefinition === undefined),
	{ message: 'Provide exactly one of schema or schemaDefinition', path: ['schema'] },
);
