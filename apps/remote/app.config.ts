import type { ConfigContext, ExpoConfig } from 'expo/config';

type IosApsEnvironment = 'development' | 'production';

function readEnv(
  env: Record<string, string | undefined>,
  keys: string[],
  fallback = '',
): string {
  for (const key of keys) {
    const value = env[key];
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed.length > 0) {
        return trimmed;
      }
    }
  }
  return fallback;
}

function readIosApsEnvironment(env: Record<string, string | undefined>): IosApsEnvironment {
  const value = readEnv(
    env,
    ['REMOTE_IOS_APS_ENVIRONMENT', 'CONVERGE_IOS_APS_ENVIRONMENT'],
    'development',
  );
  if (value === 'development' || value === 'production') {
    return value;
  }
  throw new Error(
    `Invalid REMOTE_IOS_APS_ENVIRONMENT="${value}": expected "development" or "production".`,
  );
}

export function buildExpoConfig(
  config: Partial<ExpoConfig> = {},
  env: Record<string, string | undefined> = process.env,
): ExpoConfig {
  const appName = readEnv(env, ['REMOTE_APP_NAME', 'CONVERGE_APP_NAME'], 'Diverge Remote');
  const appSlug = readEnv(env, ['REMOTE_APP_SLUG', 'CONVERGE_APP_SLUG'], 'remote');
  const appScheme = readEnv(env, ['REMOTE_APP_SCHEME', 'CONVERGE_APP_SCHEME'], 'diverge-remote');
  const iosBundleIdentifier = readEnv(
    env,
    ['REMOTE_IOS_BUNDLE_ID', 'CONVERGE_IOS_BUNDLE_ID'],
    'io.divergedev.remote',
  );
  const androidPackage = readEnv(
    env,
    ['REMOTE_ANDROID_PACKAGE', 'CONVERGE_ANDROID_PACKAGE'],
    'io.divergedev.remote',
  );
  const associatedDomain = readEnv(env, [
    'REMOTE_MODE_A_CALLBACK_HOST',
    'REMOTE_ASSOCIATED_DOMAIN',
    'CONVERGE_ASSOCIATED_DOMAIN',
  ]);
  const googleServicesFile = readEnv(env, [
    'REMOTE_ANDROID_GOOGLE_SERVICES_FILE',
    'CONVERGE_ANDROID_GOOGLE_SERVICES_FILE',
  ]);
  const iosApsEnvironment = readIosApsEnvironment(env);

  const associatedDomains = associatedDomain
    ? [`applinks:${associatedDomain}`, `webcredentials:${associatedDomain}`]
    : undefined;
  const intentFilters = associatedDomain
    ? [
        {
          action: 'VIEW',
          autoVerify: true,
          data: [
            { scheme: 'https', host: associatedDomain, pathPrefix: '/auth/mobile/callback' },
            { scheme: 'https', host: associatedDomain, pathPrefix: '/ui/' },
          ],
          category: ['BROWSABLE', 'DEFAULT'],
        },
      ]
    : undefined;

  return {
    ...config,
    name: appName,
    slug: appSlug,
    version: '0.1.0',
    scheme: appScheme,
    orientation: 'default',
    userInterfaceStyle: 'automatic',
    platforms: ['ios', 'android', 'web'],
    ios: {
      supportsTablet: true,
      bundleIdentifier: iosBundleIdentifier,
      ...(associatedDomains ? { associatedDomains } : {}),
      infoPlist: {
        NSFaceIDUsageDescription: `Unlock your ${appName} session and confirm high-assurance actions.`,
        NSCameraUsageDescription: 'Scan a cell pairing QR code from Studio.',
      },
    },
    android: {
      package: androidPackage,
      allowBackup: false,
      ...(googleServicesFile ? { googleServicesFile } : {}),
      ...(intentFilters ? { intentFilters } : {}),
    },
    web: {
      bundler: 'metro',
      output: 'single',
    },
    plugins: [
      'expo-router',
      '@divergedev/remote-mdm-config',
      [
        'expo-build-properties',
        {
          ios: { deploymentTarget: '17.4' },
          android: { minSdkVersion: 31 },
        },
      ],
      ['expo-secure-store', { configureAndroidBackup: false }],
      [
        'expo-camera',
        {
          cameraPermission: 'Scan a cell pairing QR code from Studio.',
          microphonePermission: false,
          recordAudioAndroid: false,
        },
      ],
      [
        'expo-notifications',
        {
          mode: iosApsEnvironment,
          defaultChannel: 'converge_alerts',
          enableBackgroundRemoteNotifications: false,
        },
      ],
    ],
    experiments: {
      typedRoutes: true,
      baseUrl: '/ui',
    },
    extra: {
      allowLocalDevAuth:
        env.REMOTE_ALLOW_LOCAL_DEV_AUTH === '1' || env.CONVERGE_ALLOW_LOCAL_DEV_AUTH === '1',
    },
  };
}

export default ({ config }: ConfigContext): ExpoConfig => buildExpoConfig(config, process.env);
