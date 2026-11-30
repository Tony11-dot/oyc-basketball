// The page Content-Security-Policy, built per request with a fresh nonce.
//
// Scripts: only the page's own files and inline scripts carrying this request's
// nonce may run ('strict-dynamic' lets those trusted scripts load what they need,
// such as Stripe.js, without listing every host). An injected <script> has no
// nonce, so it does not run: that is the point of the header.
//
// Styles keep 'unsafe-inline': React and framer-motion write style="..."
// attributes everywhere, and a nonce cannot cover attributes. Style injection is a
// far smaller risk than script injection; scripts are what this policy locks.
//
// Everything else is listed by what the site really uses: Stripe (card form), the
// YouTube / Instagram embeds on highlights, and images and video that the admin
// uploads (Vercel Blob) or links to over https.
// Stripe documents *.js.stripe.com for its card frames as well as js.stripe.com itself.
const STRIPE_FRAMES = ["https://js.stripe.com", "https://*.js.stripe.com", "https://hooks.stripe.com"];

export function buildCsp(nonce: string, isDev = false): string {
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", "https://js.stripe.com", "https://*.js.stripe.com", ...(isDev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", "https:"],
    "media-src": ["'self'", "blob:", "https:"],
    "font-src": ["'self'", "data:"],
    // Stripe's card form talks to its own hosts; the admin uploads straight to Vercel Blob.
    "connect-src": ["'self'", "https://api.stripe.com", "https://m.stripe.network", "https://r.stripe.com", "https://*.blob.vercel-storage.com", "https://vercel.com"],
    "frame-src": [...STRIPE_FRAMES, "https://www.youtube.com", "https://www.youtube-nocookie.com", "https://www.instagram.com"],
    "worker-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(directives).map(([k, v]) => `${k} ${v.join(" ")}`).join("; ");
}
