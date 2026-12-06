import fs from 'node:fs';
import path from 'node:path';
import type { ConfigContext, ExpoConfig } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => {
  const googleServicesPath = path.join(__dirname, 'google-services.json');
  const hasGoogleServices = fs.existsSync(googleServicesPath);

  const plugins = [...(config.plugins ?? [])];
  plugins.push('./plugins/withExitGuardAndroid');

  return {
    ...config,
    name: config.name || 'ExitGuard',
    slug: config.slug || 'exitguard',
    scheme: 'exitguard',
    android: {
      ...config.android,
      package: 'app.exitguard.mobile',
      permissions: ['android.permission.POST_NOTIFICATIONS'],
      ...(hasGoogleServices ? { googleServicesFile: './google-services.json' } : {}),
    },
    plugins,
  };
};
