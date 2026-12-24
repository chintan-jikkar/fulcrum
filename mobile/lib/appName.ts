// The product name lives in app.json (expo.name). Builds embed it and Expo Go gets it from the
// dev server, so this is the project's name there too, not "Expo Go".
import Constants from "expo-constants";

export const APP_NAME = Constants.expoConfig?.name ?? "this app";
