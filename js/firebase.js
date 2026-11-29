// Countil - Firebase connection
// Firebase SDK (modular)

import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";

import {
  getAuth,
  setPersistence,
  browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";

import {
  getFirestore
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";

// Firebase configuration
const firebaseConfig = {
  apiKey: "AIzaSyAMUNdIMWe2cKsCgEoV1dEYIUH56RmLlhk",
  authDomain: "tachibana-council.firebaseapp.com",
  databaseURL: "https://tachibana-council-default-rtdb.firebaseio.com",
  projectId: "tachibana-council",
  storageBucket: "tachibana-council.firebasestorage.app",
  messagingSenderId: "620362781170",
  appId: "1:620362781170:web:ed90a1cefa734038a65b6b",
  measurementId: "G-7F2581GKB5"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);

// Authentication
export const auth = getAuth(app);

// Keep login state across page reloads
export const authPersistence = setPersistence(
  auth,
  browserLocalPersistence
);

// Firestore
export const db = getFirestore(app);

// Firebase App
export default app;
