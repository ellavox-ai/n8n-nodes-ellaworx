import type { IAuthenticateGeneric, ICredentialType, Icon, INodeProperties } from 'n8n-workflow';

/**
 * An Ellaworx organization API key (`ela_…`). The key is bound to one
 * organization, so the node reads the organization from the key rather than
 * asking for it.
 *
 * Tested by the node's `ellaworxApiTest` method, which also refuses a key
 * that `agx login` issued: those keys work only for Elladex listings.
 */
export class EllaworxApi implements ICredentialType {
	name = 'ellaworxApi';

	displayName = 'Ellaworx API';

	icon: Icon = {
		light: 'file:../icons/ellaworx.svg',
		dark: 'file:../icons/ellaworx.dark.svg',
	};

	documentationUrl = 'https://platform.ellaworx.ai/docs/getting-started/api-authentication';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			placeholder: 'ela_…',
			description:
				'An organization API key, created under Settings, API Keys. It acts as the person who created it, so that person needs access to the environments the workflow runs decisions in.',
		},
		{
			displayName: 'Base URL',
			name: 'baseUrl',
			type: 'string',
			required: true,
			default: 'https://platform.ellaworx.ai',
			description:
				'The Ellaworx platform address. Change it only for a self-hosted or staging platform.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				'X-API-Key': '={{$credentials.apiKey}}',
			},
		},
	};
}
