import crypto from 'node:crypto';

const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
  namedCurve: 'prime256v1',
  publicKeyEncoding: { type: 'spki', format: 'der' },
  privateKeyEncoding: { type: 'pkcs8', format: 'der' },
});
const publicJwk = crypto.createPublicKey({ key: publicKey, format: 'der', type: 'spki' }).export({ format: 'jwk' });
const privateJwk = crypto.createPrivateKey({ key: privateKey, format: 'der', type: 'pkcs8' }).export({ format: 'jwk' });
const publicValue = Buffer.concat([
  Buffer.from([4]),
  Buffer.from(publicJwk.x, 'base64url'),
  Buffer.from(publicJwk.y, 'base64url'),
]).toString('base64url');
console.log('VAPID_PUBLIC_KEY=' + publicValue);
console.log('VAPID_PRIVATE_KEY=' + privateJwk.d);
console.log('VAPID_SUBJECT=mailto:YOUR_ADMIN_EMAIL');
console.log('\nKeep VAPID_PRIVATE_KEY secret. Do not commit it or place it in frontend code.');
