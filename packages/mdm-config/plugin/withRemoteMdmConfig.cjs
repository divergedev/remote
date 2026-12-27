// SPDX-License-Identifier: Apache-2.0
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { withAndroidManifest, withDangerousMod } = require('@expo/config-plugins');

const RESTRICTIONS_META_NAME = 'android.content.APP_RESTRICTIONS';
const RESTRICTIONS_RESOURCE = '@xml/app_restrictions';

function withRemoteMdmConfig(config) {
  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const templatePath = path.resolve(__dirname, '../templates/android-app-restrictions.xml');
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
    const existing = app['meta-data'].find(
      (entry) => entry?.$?.['android:name'] === RESTRICTIONS_META_NAME,
    );
    if (existing) {
      existing.$['android:resource'] = RESTRICTIONS_RESOURCE;
    } else {
      app['meta-data'].push({
        $: {
          'android:name': RESTRICTIONS_META_NAME,
          'android:resource': RESTRICTIONS_RESOURCE,
        },
      });
    }
    return modConfig;
  });

  return config;
}

module.exports = withRemoteMdmConfig;
