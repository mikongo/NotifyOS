import { createECDH, randomBytes } from "node:crypto";
import ece from "http_ece";

/** A pretend browser: a genuine-looking address with real keys, so a test can open what was encrypted for it. */
export function fakeBrowser(name = randomBytes(8).toString("hex")) {
  const curve = createECDH("prime256v1");
  curve.generateKeys();
  const auth = randomBytes(16);
  return {
    subscription: { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, keys: { p256dh: curve.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } },
    open: (body: Buffer) => JSON.parse(ece.decrypt(body, { version: "aes128gcm", privateKey: curve, authSecret: auth }).toString()) as { title: string; body: string; url: string; tag: string },
  };
}
