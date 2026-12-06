const fs = require('node:fs');
const path = require('node:path');
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
} = require('@expo/config-plugins');

// Strictly HTTPS-only for production release builds.
const STRICT_HTTPS_SECURITY_XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="false">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
</network-security-config>
`;

// Debug-only (or explicit EXITGUARDS_ALLOW_LOCAL_HTTP=true) local loopback / emulator exceptions.
const DEBUG_LOCAL_SECURITY_XML = `<?xml version="1.0" encoding="utf-8"?>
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

function withExitGuardsNetworkSecurity(config) {
  config = withAndroidManifest(config, (cfg) => {
    const app = cfg.modResults.manifest.application?.[0];
    if (app) {
      app.$['android:networkSecurityConfig'] = '@xml/network_security_config';
      // Prevent Android Auto Backup from copying AsyncStorage session tokens.
      app.$['android:allowBackup'] = 'false';
    }
    return cfg;
  });

  config = withDangerousMod(config, [
    'android',
    async (cfg) => {
      const allowLocalHttp = process.env.EXITGUARDS_ALLOW_LOCAL_HTTP === 'true';
      const mainXmlDir = path.join(
        cfg.modRequest.platformProjectRoot,
        'app/src/main/res/xml'
      );
      const debugXmlDir = path.join(
        cfg.modRequest.platformProjectRoot,
        'app/src/debug/res/xml'
      );
      fs.mkdirSync(mainXmlDir, { recursive: true });
      fs.mkdirSync(debugXmlDir, { recursive: true });
      fs.writeFileSync(
        path.join(mainXmlDir, 'network_security_config.xml'),
        allowLocalHttp ? DEBUG_LOCAL_SECURITY_XML : STRICT_HTTPS_SECURITY_XML,
        'utf8'
      );
      fs.writeFileSync(
        path.join(debugXmlDir, 'network_security_config.xml'),
        DEBUG_LOCAL_SECURITY_XML,
        'utf8'
      );
      return cfg;
    },
  ]);

  return config;
}

function withExitGuardsArchitectures(config) {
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

function withExitGuardsReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let contents = cfg.modResults.contents;

    if (!contents.includes('exitguardsRelease')) {
      const signingBlock = `
        exitguardsRelease {
            def keystorePath = findProperty("EXITGUARDS_KEYSTORE_PATH") ?: System.getenv("EXITGUARDS_KEYSTORE_PATH")
            if (keystorePath) {
                storeFile file(keystorePath)
                storePassword findProperty("EXITGUARDS_KEYSTORE_PASSWORD") ?: System.getenv("EXITGUARDS_KEYSTORE_PASSWORD")
                keyAlias findProperty("EXITGUARDS_KEY_ALIAS") ?: System.getenv("EXITGUARDS_KEY_ALIAS") ?: "exitguards"
                keyPassword findProperty("EXITGUARDS_KEY_PASSWORD") ?: System.getenv("EXITGUARDS_KEY_PASSWORD")
            }
        }`;

      contents = contents.replace(
        /(signingConfigs\s*\{[\s\S]*?debug\s*\{[\s\S]*?\})/,
        `$1\n${signingBlock}`
      );
    }

    contents = contents.replace(
      /(release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/,
      `$1signingConfig ((findProperty("EXITGUARDS_KEYSTORE_PATH") ?: System.getenv("EXITGUARDS_KEYSTORE_PATH")) ? signingConfigs.exitguardsRelease : signingConfigs.debug)`
    );

    if (!contents.includes('EXITGUARDS_ALLOW_DEBUG_SIGNING')) {
      const guardBlock = `
gradle.taskGraph.whenReady { taskGraph ->
    def buildingRelease = taskGraph.allTasks.any { it.name.toLowerCase().contains("release") }
    def hasReleaseKeystore = (findProperty("EXITGUARDS_KEYSTORE_PATH") ?: System.getenv("EXITGUARDS_KEYSTORE_PATH")) != null
    def allowDebugFallback = (findProperty("EXITGUARDS_ALLOW_DEBUG_SIGNING") ?: System.getenv("EXITGUARDS_ALLOW_DEBUG_SIGNING")) == "true"
    if (buildingRelease && !hasReleaseKeystore && !allowDebugFallback) {
        throw new GradleException("EXITGUARDS_KEYSTORE_PATH must be set for release builds (or pass EXITGUARDS_ALLOW_DEBUG_SIGNING=true for local emulator testing only).")
    }
}
`;
      contents += guardBlock;
    }

    cfg.modResults.contents = contents;
    return cfg;
  });
}

function withExitGuardsProguardRules(config) {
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
          '\n# ExitGuards MWA / Seeker Connect keep rules\n-keep class com.solana.mobilewalletadapter.** { *; }\n-keep class com.solanamobile.** { *; }\n';
        if (!rules.includes('com.solanamobile.**')) {
          rules += keepBlock;
          fs.writeFileSync(proguardPath, rules, 'utf8');
        }
      }
      return cfg;
    },
  ]);
}

module.exports = function withExitGuardsAndroid(config) {
  config = withExitGuardsNetworkSecurity(config);
  config = withExitGuardsArchitectures(config);
  config = withExitGuardsReleaseSigning(config);
  config = withExitGuardsProguardRules(config);
  return config;
};
