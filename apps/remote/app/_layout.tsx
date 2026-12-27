import React from 'react';
import { RemoteRootLayout } from '@divergedev/remote-shell';
import { defaultPlugins } from '@/src/plugins';

export default function RootLayout() {
  return <RemoteRootLayout appName="Converge" plugins={defaultPlugins} />;
}
