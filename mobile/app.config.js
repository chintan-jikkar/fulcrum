// Adds to app.json what depends on the kind of build. Expo reads app.json first and hands it here.
// Preview and production builds (EAS sets EAS_BUILD_PROFILE) allow no plain http at all. Other
// builds keep Expo's default, which lets a development build reach your Mac over the local network.
module.exports = ({ config }) => {
  if (!["preview", "production"].includes(process.env.EAS_BUILD_PROFILE)) return config;
  const ats = { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: false };
  return { ...config, ios: { ...config.ios, infoPlist: { ...config.ios.infoPlist, NSAppTransportSecurity: ats } } };
};
