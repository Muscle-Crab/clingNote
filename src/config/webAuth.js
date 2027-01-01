// Web hosts that serve Firebase's auth helper through the Netlify proxies.
// Add a host only after its https://<host>/__/auth/handler is registered with the Google OAuth web client
// and the host deploys the auth proxies in netlify.toml.
export const SAME_ORIGIN_AUTH_HOSTS = ['clingnote.netlify.app'];
