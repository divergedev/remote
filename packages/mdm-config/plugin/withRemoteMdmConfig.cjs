// SPDX-License-Identifier: Apache-2.0
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');

const RESTRICTIONS_META_NAME = 'android.content.APP_RESTRICTIONS';
const RESTRICTIONS_RESOURCE = '@xml/app_restrictions';

// Note: iOS reads com.apple.configuration.managed directly via NSUserDefaults and
// registers RemotePrivacyCurtainSubscriber through expo-module.config.json
// appDelegateSubscribers, so only Android manifest/resource mutation is needed here.
function withRemoteMdmConfig(config, options = {}) {
  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const templatePath = options.restrictionsXmlPath
        ? path.resolve(modConfig.modRequest.projectRoot, options.restrictionsXmlPath)
        : path.resolve(__dirname, '../templates/android-app-restrictions.xml');
      if (!fs.existsSync(templatePath)) {
        throw new Error(
          `[@divergedev/remote-mdm-config] Android app restrictions XML not found at "${templatePath}".`,
        );
      }
      const targetDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app/src/main/res/xml',
      );
      fs.mkdirSync(targetDir, { recursive: true });
      fs.copyFileSync(templatePath, path.join(targetDir, 'app_restrictions.xml'));
      return modConfig;
    },
  ]);

  config = withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults;
    const app = manifest?.manifest?.application?.[0];
    if (!app) {
      return modConfig;
    }
    if (!Array.isArray(app['meta-data'])) {
      app['meta-data'] = [];
    }
    app['meta-data'] = app['meta-data'].filter(
      (entry) => entry?.$?.['android:name'] !== RESTRICTIONS_META_NAME,
    );
    app['meta-data'].push({
      $: {
        'android:name': RESTRICTIONS_META_NAME,
        'android:resource': RESTRICTIONS_RESOURCE,
      },
    });
    return modConfig;
  });

  return config;
}

module.exports = withRemoteMdmConfig;
