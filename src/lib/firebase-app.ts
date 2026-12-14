import { initializeApp, type FirebaseOptions } from "firebase/app";

export const usesFirebaseEmulators =
  import.meta.env.DEV && import.meta.env.VITE_FIREBASE_EMULATORS === "true";

async function initialize() {
  let config: FirebaseOptions;
  if (usesFirebaseEmulators) {
    config = {
      projectId: "demo-komek",
      apiKey: "demo-key",
      appId: "demo-komek",
    };
  } else {
    const response = await fetch("/__/firebase/init.json");
    if (!response.ok) throw Error("Ошибка соединения.");
    config = await response.json();
  }
  return initializeApp(config);
}

let connection: ReturnType<typeof initialize> | undefined;
// Auth, Firestore and Analytics share one app and one Hosting config request.
export function firebaseApp() {
  return (connection ??= initialize().catch((error) => {
    connection = undefined;
    throw error;
  }));
}
