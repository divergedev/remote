import React from 'react';
import { useLocalSearchParams } from 'expo-router';
import { PluginRouteHost } from '@divergedev/remote-core';

export function DynamicPluginRoute() {
  const { pluginId, path } = useLocalSearchParams<{
    pluginId?: string | string[];
    path?: string | string[];
  }>();
  const normPluginId = Array.isArray(pluginId) ? pluginId[0] ?? '' : pluginId ?? '';
  const normPath = Array.isArray(path) ? path.join('/') : path ?? '';
  return <PluginRouteHost pluginId={normPluginId} path={normPath} />;
}

export default DynamicPluginRoute;
