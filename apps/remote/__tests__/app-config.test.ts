import { buildExpoConfig } from '@/app.config';

function findPlugin(plugins: unknown[] | undefined, name: string) {
  return (plugins ?? []).find((entry) =>
    Array.isArray(entry) ? entry[0] === name : entry === name,
  );
}

describe('buildExpoConfig', () => {
  it('returns vendor-neutral hardened defaults with expo-notifications configured', () => {
    const cfg = buildExpoConfig({}, {});

    expect(cfg.name).toBe('Diverge Remote');
    expect(cfg.slug).toBe('remote');
    expect(cfg.scheme).toBe('diverge-remote');
    expect(cfg.ios?.bundleIdentifier).toBe('io.divergedev.remote');
    expect(cfg.ios?.associatedDomains).toBeUndefined();
    expect(cfg.android?.package).toBe('io.divergedev.remote');
    expect(cfg.android?.allowBackup).toBe(false);
    expect(cfg.android?.googleServicesFile).toBeUndefined();
    expect(cfg.android?.intentFilters).toBeUndefined();
    expect(cfg.experiments?.typedRoutes).toBe(true);
    expect(cfg.experiments?.baseUrl).toBe('/ui');
    expect(cfg.extra?.allowLocalDevAuth).toBe(false);
    expect(cfg.updates).toBeUndefined();

    expect(findPlugin(cfg.plugins, 'expo-updates')).toBeUndefined();
    expect(findPlugin(cfg.plugins, '@divergedev/remote-mdm-config')).toBe('@divergedev/remote-mdm-config');
    expect(findPlugin(cfg.plugins, 'expo-build-properties')).toEqual([
      'expo-build-properties',
      {
        ios: { deploymentTarget: '17.4' },
        android: { minSdkVersion: 31 },
      },
    ]);
    expect(findPlugin(cfg.plugins, 'expo-secure-store')).toEqual([
      'expo-secure-store',
      { configureAndroidBackup: false },
    ]);
    expect(findPlugin(cfg.plugins, 'expo-camera')).toEqual([
      'expo-camera',
      {
        cameraPermission: 'Scan a cell pairing QR code from Studio.',
        microphonePermission: false,
        recordAudioAndroid: false,
      },
    ]);
    expect(findPlugin(cfg.plugins, 'expo-notifications')).toEqual([
      'expo-notifications',
      {
        mode: 'development',
        defaultChannel: 'converge_alerts',
        enableBackgroundRemoteNotifications: false,
      },
    ]);
  });

  it('applies trimmed REMOTE_* env overrides and prefers them over CONVERGE_*', () => {
    const cfg = buildExpoConfig({}, {
      REMOTE_APP_NAME: '  Example Remote  ',
      CONVERGE_APP_NAME: 'Legacy Name',
      REMOTE_APP_SLUG: 'example-remote',
      REMOTE_APP_SCHEME: 'example-remote',
      REMOTE_IOS_BUNDLE_ID: 'com.example.remote',
      REMOTE_ANDROID_PACKAGE: 'com.example.remote.app',
      REMOTE_ASSOCIATED_DOMAIN: ' events.example.com ',
      REMOTE_ANDROID_GOOGLE_SERVICES_FILE: ' ./google-services.json ',
      REMOTE_IOS_APS_ENVIRONMENT: 'production',
      REMOTE_ALLOW_LOCAL_DEV_AUTH: '1',
    });

    expect(cfg.name).toBe('Example Remote');
    expect(cfg.slug).toBe('example-remote');
    expect(cfg.scheme).toBe('example-remote');
    expect(cfg.ios?.bundleIdentifier).toBe('com.example.remote');
    expect(cfg.ios?.associatedDomains).toEqual([
      'applinks:events.example.com',
      'webcredentials:events.example.com',
    ]);
    expect(cfg.android?.package).toBe('com.example.remote.app');
    expect(cfg.android?.googleServicesFile).toBe('./google-services.json');
    expect(cfg.android?.intentFilters).toEqual([
      {
        action: 'VIEW',
        autoVerify: true,
        data: [
          { scheme: 'https', host: 'events.example.com', pathPrefix: '/auth/mobile/callback' },
          { scheme: 'https', host: 'events.example.com', pathPrefix: '/ui/' },
        ],
        category: ['BROWSABLE', 'DEFAULT'],
      },
    ]);
    expect(findPlugin(cfg.plugins, 'expo-notifications')).toEqual([
      'expo-notifications',
      {
        mode: 'production',
        defaultChannel: 'converge_alerts',
        enableBackgroundRemoteNotifications: false,
      },
    ]);
    expect(cfg.extra?.allowLocalDevAuth).toBe(true);
  });

  it('falls back to legacy CONVERGE_* env vars', () => {
    const cfg = buildExpoConfig({}, {
      CONVERGE_APP_NAME: 'Converge',
      CONVERGE_IOS_BUNDLE_ID: 'com.example.converge',
      CONVERGE_IOS_APS_ENVIRONMENT: 'production',
    });
    expect(cfg.name).toBe('Converge');
    expect(cfg.ios?.bundleIdentifier).toBe('com.example.converge');
    expect(findPlugin(cfg.plugins, 'expo-notifications')).toEqual([
      'expo-notifications',
      {
        mode: 'production',
        defaultChannel: 'converge_alerts',
        enableBackgroundRemoteNotifications: false,
      },
    ]);
  });

  it('rejects invalid APS environment values', () => {
    expect(() =>
      buildExpoConfig({}, { REMOTE_IOS_APS_ENVIRONMENT: 'staging' }),
    ).toThrow(/REMOTE_IOS_APS_ENVIRONMENT/);
  });
});
