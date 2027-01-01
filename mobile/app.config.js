/** Extends app.json with the sign-in settings that depend on environment variables. */
module.exports = ({ config }) => {
  const plugins = [...(config.plugins ?? [])];
  const ios = { ...config.ios };

  // Google returns to the iOS app through a URL scheme: its iOS client ID, reversed.
  const googleIosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID?.trim();
  if (googleIosClientId) {
    plugins.push([
      '@react-native-google-signin/google-signin',
      { iosUrlScheme: googleIosClientId.split('.').reverse().join('.') },
    ]);
  }

  // The entitlement needs a paid Apple developer team, so it is opt-in.
  if (process.env.EXPO_PUBLIC_APPLE_SIGN_IN === 'true') {
    plugins.push('expo-apple-authentication');
    ios.usesAppleSignIn = true;
  }

  return { ...config, plugins, ios };
};
