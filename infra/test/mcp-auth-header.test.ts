import { describe, expect, it } from 'vitest';
import { resourcesOf, synthesize } from './app';

describe('MCP OAuth discovery response policy', () => {
  it('adds a challenge on origin errors without relying on a skipped viewer-response function', () => {
    const { main } = synthesize();
    main.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
      ResponseHeadersPolicyConfig: {
        Name: 'muse-recipes-prod-mcp',
        CustomHeadersConfig: {
          Items: [
            {
              Header: 'WWW-Authenticate',
              Value:
                'Bearer resource_metadata="https://ohhana.ai/.well-known/oauth-protected-resource/mcp"',
              Override: false,
            },
          ],
        },
      },
    });
    expect(
      Object.values(resourcesOf(main, 'AWS::CloudFront::Function')).some(
        (resource) => resource.Properties.Name === 'muse-recipes-prod-mcp-auth-header',
      ),
    ).toBe(false);
  });
});
