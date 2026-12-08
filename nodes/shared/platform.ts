import type {
	ICredentialDataDecryptedObject,
	ICredentialsDecrypted,
	ICredentialTestFunctions,
	IExecuteFunctions,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	INodeCredentialTestResult,
	INodePropertyOptions,
} from 'n8n-workflow';
import { normalizeBaseUrl } from './gateway';

export const CREDENTIAL_NAME = 'ellaworxApi';

type PlatformContext = IExecuteFunctions | ILoadOptionsFunctions;

/** The parts of `GET /api/account/principal` this node reads. */
export interface Principal {
	authMethod: 'api_key' | 'session';
	organization: { id: string; slug: string; name: string } | null;
	apiKey: { scoped: boolean; scopes: string[] } | null;
}

interface EnvironmentRow {
	name: string;
	description?: string | null;
}

interface DecisionSchemaRow {
	promptName: string;
	registryName: string;
	description?: string | null;
	kind?: string | null;
	latestVersion: string;
}

interface DecisionSchemaPage {
	prompts: DecisionSchemaRow[];
	total: number;
}

const SCHEMA_PAGE_SIZE = 200;
/** Enough for any picker; past this, type the reference instead. */
const MAX_LISTED_SCHEMAS = 1000;

export function baseUrlOf(credentials: ICredentialDataDecryptedObject): string {
	return normalizeBaseUrl(typeof credentials.baseUrl === 'string' ? credentials.baseUrl : '');
}

/** An authenticated request to the platform; the key rides in by credential. */
export async function platformRequest<T>(
	context: PlatformContext,
	options: IHttpRequestOptions,
): Promise<T> {
	return (await context.helpers.httpRequestWithAuthentication.call(context, CREDENTIAL_NAME, {
		json: true,
		...options,
	})) as T;
}

/**
 * Why a principal cannot run decisions, or null when it can. Shared by the
 * credential test and by the node, so both refuse for the same reasons.
 */
export function principalProblem(principal: Principal): string | null {
	if (principal.authMethod !== 'api_key' || !principal.apiKey) {
		return 'The credential did not authenticate as an API key.';
	}
	if (principal.apiKey.scoped) {
		return 'This key is limited to Elladex listings (it was issued by `agx login`) and cannot run decisions. Create an organization API key under Settings, API Keys.';
	}
	if (!principal.organization) {
		return "The key's owner is no longer a member of the key's organization. Create a new key.";
	}
	return null;
}

/** The organization the key is bound to. Read once per execution. */
export async function resolveOrganizationSlug(context: PlatformContext): Promise<string> {
	const credentials = await context.getCredentials(CREDENTIAL_NAME);
	const principal = await platformRequest<Principal>(context, {
		method: 'GET',
		url: `${baseUrlOf(credentials)}/api/account/principal`,
	});
	const problem = principalProblem(principal);
	if (problem || !principal.organization) {
		throw new Error(problem ?? '');
	}
	return principal.organization.slug;
}

export async function listEnvironmentOptions(
	this: ILoadOptionsFunctions,
): Promise<INodePropertyOptions[]> {
	const credentials = await this.getCredentials(CREDENTIAL_NAME);
	const orgSlug = await resolveOrganizationSlug(this);
	const environments = await platformRequest<EnvironmentRow[]>(this, {
		method: 'GET',
		url: `${baseUrlOf(credentials)}/api/environments`,
		qs: { orgSlug },
	});
	return environments.map((environment) => ({
		name: environment.name,
		value: environment.name,
		description: environment.description ?? undefined,
	}));
}

export async function listDecisionSchemaOptions(
	this: ILoadOptionsFunctions,
): Promise<INodePropertyOptions[]> {
	const credentials = await this.getCredentials(CREDENTIAL_NAME);
	const orgSlug = await resolveOrganizationSlug(this);
	const rows: DecisionSchemaRow[] = [];
	for (let offset = 0; offset < MAX_LISTED_SCHEMAS; offset += SCHEMA_PAGE_SIZE) {
		const page = await platformRequest<DecisionSchemaPage>(this, {
			method: 'GET',
			url: `${baseUrlOf(credentials)}/api/registries/prompts`,
			qs: {
				orgSlug,
				artifactType: 'decision',
				limit: SCHEMA_PAGE_SIZE,
				offset,
			},
		});
		rows.push(...page.prompts);
		if (page.prompts.length < SCHEMA_PAGE_SIZE || rows.length >= page.total) {
			break;
		}
	}
	return rows
		.map((row) => {
			const reference = `${row.registryName}/${row.promptName}`;
			const details = [row.kind, `latest ${row.latestVersion}`, row.description]
				.filter(Boolean)
				.join(' · ');
			return { name: reference, value: reference, description: details };
		})
		.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Credential test: the key authenticates, is not a scoped `agx login` key, and
 * its owner is still in the organization. Uses `fetch` because credential-test
 * functions have no authenticated request helper.
 */
export async function testEllaworxCredential(
	this: ICredentialTestFunctions,
	credential: ICredentialsDecrypted,
): Promise<INodeCredentialTestResult> {
	const data = credential.data ?? {};
	const apiKey = typeof data.apiKey === 'string' ? data.apiKey : '';
	if (apiKey === '') {
		return { status: 'Error', message: 'Enter an API key.' };
	}
	const url = `${baseUrlOf(data)}/api/account/principal`;

	let response: Response;
	try {
		response = await fetch(url, {
			headers: { 'X-API-Key': apiKey, Accept: 'application/json' },
		});
	} catch (error) {
		return {
			status: 'Error',
			message: `Could not reach ${url}: ${error instanceof Error ? error.message : String(error)}`,
		};
	}
	if (response.status === 401) {
		return {
			status: 'Error',
			message: 'The key was refused. Check it, and that it has not expired or been revoked.',
		};
	}
	if (!response.ok) {
		return {
			status: 'Error',
			message: `The platform answered HTTP ${response.status} at ${url}. Check the base URL.`,
		};
	}

	const principal = (await response.json()) as Principal;
	const problem = principalProblem(principal);
	if (problem) {
		return { status: 'Error', message: problem };
	}
	return {
		status: 'OK',
		message: `Connected to ${principal.organization?.name ?? 'the organization'}`,
	};
}
