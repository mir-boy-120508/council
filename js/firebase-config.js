// Countil Firebase Web app configuration. Client API key is not a service-account secret.
export const firebaseConfig = {
  apiKey: "AIzaSyAMUNdIMWe2cKsCgEoV1dEYIUH56RmLlhk",
  authDomain: "tachibana-council.firebaseapp.com",
  databaseURL: "https://tachibana-council-default-rtdb.firebaseio.com",
  projectId: "tachibana-council",
  storageBucket: "tachibana-council.firebasestorage.app",
  messagingSenderId: "620362781170",
  appId: "1:620362781170:web:ed90a1cefa734038a65b6b",
  measurementId: "G-7F2581GKB5"
};
export function isFirebaseConfigured(){return Boolean(firebaseConfig.apiKey&&firebaseConfig.projectId&&firebaseConfig.appId);}
