import fs from 'node:fs';
import path from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => {
  const googleServicesPath = path.join(__dirname, 'google-services.json');
  const hasGoogleServices = fs.existsSync(googleServicesPath);

  const apiBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL?.trim() || '';
  const allowLocalHttp = process.env.EXITGUARDS_ALLOW_LOCAL_HTTP === 'true';
  if (
    process.env.NODE_ENV === 'production' &&
    !allowLocalHttp &&
    apiBaseUrl &&
    !apiBaseUrl.startsWith('https://')
  ) {
    throw new Error(
      `EXPO_PUBLIC_API_BASE_URL must use https:// for production builds (received: ${apiBaseUrl})`
    );
  }

  const plugins = [...(config.plugins ?? [])];
  plugins.push('./plugins/withExitGuardsAndroid');

  return {
    ...config,
    name: config.name || 'ExitGuards',
    slug: config.slug || 'exitguards',
    scheme: 'exitguards',
    android: {
      ...config.android,
      package: 'com.exitguards.app',
      permissions: ['android.permission.POST_NOTIFICATIONS'],
      ...(hasGoogleServices ? { googleServicesFile: './google-services.json' } : {}),
    },
    plugins,
  };
};
