import './fetchProxy';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { UserInterface } from '../src/lib/index';
import { onWalletReady } from './onWalletReady';
import { electronFunctions } from './electronFunctions';
import packageJson from '../package.json';
import { btmsPermissionModule } from './lib/permissionModules/btms';
import { colorPermissionModule } from './lib/permissionModules/color';
import { rabinPermissionModule } from './lib/permissionModules/rabin';
import VaultGate from './lib/components/VaultGate';
import { installTxStatusBridge } from './txStatusBridge';
import { followLocalAddressSharing } from './lib/utils/localAddressSharing';

// Agentation's annotation toolbar, in development only: the dynamic import keeps it out of
// the packaged app entirely (Vite drops the branch when DEV is false).
const Agentation = (import.meta as ImportMeta & { env: { DEV: boolean } }).env.DEV
  ? React.lazy(() => import('agentation').then(module => ({ default: module.Agentation })))
  : null;

installTxStatusBridge();
// Before any wallet opens: which addresses direct payments offer (electron/webrtcPrivacy.ts).
followLocalAddressSharing();

// Create the root and render
const rootElement = document.getElementById('root');
if (rootElement) {
  const root = createRoot(rootElement);

  // VaultGate handles cold-start unlock / enroll, then hydrates secrets
  // before the wallet tree initializes.
  root.render(
    <React.StrictMode>
      <VaultGate appName="BSV Browser">
        <UserInterface
          onWalletReady={onWalletReady}
          nativeHandlers={electronFunctions}
          appVersion={packageJson.version}
          appName="BSV Browser"
          permissionModules={[btmsPermissionModule, colorPermissionModule, rabinPermissionModule]}
        />
      </VaultGate>
      {Agentation && <React.Suspense fallback={null}><Agentation /></React.Suspense>}
    </React.StrictMode>
  );
}
