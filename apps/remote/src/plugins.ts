import type { RemotePlugin } from '@divergedev/remote-core';
import { candelaPlugin } from '@divergedev/remote-plugin-candela';
import { convergePlugin } from '@divergedev/remote-plugin-converge';
import { divergePlugin } from '@divergedev/remote-plugin-diverge';

/**
 * Compile-time plugin registry for the OSS Diverge Remote app.
 * Private wrapper apps compose their own plugin list (e.g. OSS plugins + private extensions)
 * without runtime-downloaded JS bundles.
 */
export const defaultPlugins: RemotePlugin[] = [convergePlugin, divergePlugin, candelaPlugin];
