'use strict';

const path = require('node:path');
const { getDefaultConfig } = require('@expo/metro-config');

const DEFAULT_WEB_EMPTY_MODULES = [
  'expo-camera',
  'expo-local-authentication',
  'expo-secure-store',
  'expo-haptics',
];

function createRemoteMetroConfig(projectRoot, options = {}) {
  const workspaceRoot = options.workspaceRoot
    ? path.resolve(options.workspaceRoot)
    : path.resolve(projectRoot, '../..');
  const watchFolders = Array.isArray(options.watchFolders)
    ? options.watchFolders.map((dir) => path.resolve(dir))
    : [workspaceRoot];
  const webEmptyModules = new Set([
    ...DEFAULT_WEB_EMPTY_MODULES,
    ...(Array.isArray(options.webEmptyModules) ? options.webEmptyModules : []),
  ]);

  const config = getDefaultConfig(projectRoot);
  config.watchFolders = watchFolders;
  config.resolver.nodeModulesPaths = [
    path.resolve(projectRoot, 'node_modules'),
    path.resolve(workspaceRoot, 'node_modules'),
    ...(Array.isArray(options.extraNodeModulesPaths)
      ? options.extraNodeModulesPaths.map((dir) => path.resolve(dir))
      : []),
  ];

  const defaultResolveRequest = config.resolver && config.resolver.resolveRequest;

  config.resolver.resolveRequest = (context, moduleName, platform) => {
    if (platform === 'web') {
      for (const mod of webEmptyModules) {
        if (moduleName === mod || moduleName.startsWith(`${mod}/`)) {
          return { type: 'empty' };
        }
      }
    }
    if (defaultResolveRequest) {
      return defaultResolveRequest(context, moduleName, platform);
    }
    return context.resolveRequest(context, moduleName, platform);
  };

  return config;
}

module.exports = {
  DEFAULT_WEB_EMPTY_MODULES,
  createRemoteMetroConfig,
};
