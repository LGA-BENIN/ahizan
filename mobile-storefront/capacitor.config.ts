import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.ahizan.storefront',
  appName: 'Ahizan',
  webDir: 'www',
  server: {
    url: 'https://ahizan.com',
    cleartext: false,
    allowNavigation: [
      'ahizan.com',
      'www.ahizan.com',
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
