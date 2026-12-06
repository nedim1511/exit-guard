import fs from 'node:fs';
import path from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => {
  const googleServicesPath = path.join(__dirname, 'google-services.json');
  const hasGoogleServices = fs.existsSync(googleServicesPath);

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
