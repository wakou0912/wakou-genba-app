import { initializeApp } from "firebase/app";
import { getFirestore, connectFirestoreEmulator } from "firebase/firestore";
import { getAuth, connectAuthEmulator } from "firebase/auth";
import { getStorage, connectStorageEmulator } from "firebase/storage";

// 練習用データ（エミュレーター）で動かすとき：npm run dev:emu（vite --mode emulator）
// このときは本番（wakou-genba）にはつながず、このPCのエミュレーター（demo-wakou）にだけつなぐ。
// demo- で始まるプロジェクトは、Firebase のしくみ上本物のサーバーには届かない。本番のビルドではこの分は消える
export const USE_EMULATOR = import.meta.env.MODE === "emulator";

export const firebaseConfig = USE_EMULATOR ? {
  apiKey: "demo-key",
  authDomain: "demo-wakou.firebaseapp.com",
  projectId: "demo-wakou",
  storageBucket: "demo-wakou.appspot.com",
  messagingSenderId: "0",
  appId: "demo",
} : {
  apiKey: "AIzaSyBxoL_tKL9pQoawDCnhSKx3U0s4buRFSx0",
  authDomain: "wakou-genba.firebaseapp.com",
  projectId: "wakou-genba",
  storageBucket: "wakou-genba.firebasestorage.app",
  messagingSenderId: "957287226499",
  appId: "1:957287226499:web:3b74fdcaa6797357b90fb6"
};

const app = initializeApp(firebaseConfig);
export const firestore = getFirestore(app);
export const auth = getAuth(app);
export const storage = getStorage(app);

if (USE_EMULATOR) {
  connectFirestoreEmulator(firestore, "127.0.0.1", 8181);
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectStorageEmulator(storage, "127.0.0.1", 9199);
}
