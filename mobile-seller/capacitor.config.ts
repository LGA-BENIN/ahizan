import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.ahizan.seller',
  appName: 'Ahizan Vendeur',
  webDir: 'www',
  server: {
    url: 'https://seller.ahizan.com',
    cleartext: false,
    allowNavigation: [
      'seller.ahizan.com',
      'auth.ahizan.com',
      'api.ahizan.com',
      'media.ahizan.com',
    ],
    errorPath: 'offline.html',
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1500,
      launchAutoHide: true,
      backgroundColor: '#FFFFFF',
      showSpinner: false,
    },
    StatusBar: {
      style: 'LIGHT',
      backgroundColor: '#FFFFFF',
    },
  },
};

export default config;
