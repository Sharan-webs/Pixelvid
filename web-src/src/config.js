export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyCRPMpuDaxIJOyW4tgD1n0MW3TJrr9IlTQ",
  authDomain: "app-dev-69.firebaseapp.com",
  projectId: "app-dev-69",
  storageBucket: "app-dev-69.firebasestorage.app",
  messagingSenderId: "506256645087",
  appId: "1:506256645087:web:959c3537bc3746e864826a",
};

// What each request costs, in credits (the admin sets the daily credit limit).
export const CREDIT_COST = { chat: 1, image: 8, video: 20 };

// Gemini free limits are counted per model, so the app rotates through these.
// The admin can override each one (geminiModel, geminiModel2, geminiModel3).
export const DEFAULT_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash"];

export const CREATOR_REPLY = "I was created by Sharan Kumar under Dguix Developers!";
export const HEARTBEAT_MS = 20000;
export const APP_NAME = "PixelX Motion Lab";

// shown in the admin website next to every user and in the message list
export const APP_VERSION = "1.0os";
