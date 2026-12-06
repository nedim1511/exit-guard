const fs = require('node:fs');
const path = require('node:path');
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
} = require('@expo/config-plugins');

const NETWORK_SECURITY_XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="false">10.0.2.2</domain>
        <domain includeSubdomains="false">127.0.0.1</domain>
        <domain includeSubdomains="false">localhost</domain>
    </domain-config>
</network-security-config>
`;

function withExitGuardNetworkSecurity(config) {
  config = withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application?.[0];
    if (app) {
      app.$['android:networkSecurityConfig'] = '@xml/network_security_config';
    }
    return cfg;
  });

  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const xmlDir = path.join(
        cfg.modRequest.platformProjectRoot,
        'app/src/main/res/xml'
      );
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(
        path.join(xmlDir, 'network_security_config.xml'),
        NETWORK_SECURITY_XML,
        'utf8'
      );
      return cfg;
    },
  ]);

  return config;
}

function withExitGuardArchitectures(config) {
  return withGradleProperties(config, (cfg) => {
    const props = cfg.modResults;
    const targetKey = 'reactNativeArchitectures';
    const existing = props.find(
      (item) => item.type === 'property' && item.key === targetKey
    );
    if (existing) {
      existing.value = 'arm64-v8a,x86_64';
    } else {
      props.push({
        type: 'property',
        key: targetKey,
        value: 'arm64-v8a,x86_64',
      });
    }
    return cfg;
  });
}

function withExitGuardReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let contents = cfg.modResults.contents;

    if (!contents.includes('exitguardRelease')) {
      const signingBlock = `
        exitguardRelease {
            def keystorePath = findProperty("EXITGUARD_KEYSTORE_PATH") ?: System.getenv("EXITGUARD_KEYSTORE_PATH")
            if (keystorePath) {
                storeFile file(keystorePath)
                storePassword findProperty("EXITGUARD_KEYSTORE_PASSWORD") ?: System.getenv("EXITGUARD_KEYSTORE_PASSWORD")
                keyAlias findProperty("EXITGUARD_KEY_ALIAS") ?: System.getenv("EXITGUARD_KEY_ALIAS") ?: "exitguard"
                keyPassword findProperty("EXITGUARD_KEY_PASSWORD") ?: System.getenv("EXITGUARD_KEY_PASSWORD")
            }
        }`;

      contents = contents.replace(
        /(signingConfigs\s*\{[\s\S]*?debug\s*\{[\s\S]*?\})/,
        `$1\n${signingBlock}`
      );
    }

    contents = contents.replace(
      /(release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/,
      `$1signingConfig ((findProperty("EXITGUARD_KEYSTORE_PATH") ?: System.getenv("EXITGUARD_KEYSTORE_PATH")) ? signingConfigs.exitguardRelease : signingConfigs.debug)`
    );

    cfg.modResults.contents = contents;
    return cfg;
  });
}

function withExitGuardProguardRules(config) {
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const proguardPath = path.join(
        cfg.modRequest.platformProjectRoot,
        'app/proguard-rules.pro'
      );
      if (fs.existsSync(proguardPath)) {
        let rules = fs.readFileSync(proguardPath, 'utf8');
        const keepBlock =
          '\n# ExitGuard MWA / Seeker Connect keep rules\n-keep class com.solana.mobilewalletadapter.** { *; }\n-keep class com.solanamobile.** { *; }\n';
        if (!rules.includes('com.solanamobile.**')) {
          rules += keepBlock;
          fs.writeFileSync(proguardPath, rules, 'utf8');
        }
      }
      return cfg;
    },
  ]);
}

module.exports = function withExitGuardAndroid(config) {
  config = withExitGuardNetworkSecurity(config);
  config = withExitGuardArchitectures(config);
  config = withExitGuardReleaseSigning(config);
  config = withExitGuardProguardRules(config);
  return config;
};
