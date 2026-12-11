import { createEnv } from '@t3-oss/env-core'
import { z } from 'zod'

export const env = createEnv({
  server: {
    WEATHER_API_KEY: z.string().min(1).optional(),
    RESEND_API_KEY: z.string().min(1).optional(),
    RESEND_FROM_EMAIL: z.string().optional(),
    SERVER_URL: z.string().optional(),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(1).optional(),
    PORTAL_IP_HMAC_KEY: z.string().min(16).optional(),
    // Cloudflare Turnstile. When set, public request forms must pass the check.
    // Required in production: without it, verifyCaptcha refuses every form.
    TURNSTILE_SECRET_KEY: z.string().min(1).optional(),
    // Geocoding (server only; see src/server/geo).
    MAPTILER_API_KEY: z.string().min(1).optional(),
    GEOCODER_CHAIN: z
      .string()
      .regex(/^\s*[a-z]+(\s*,\s*[a-z]+)*\s*$/i)
      .optional(),
    NOMINATIM_USER_AGENT: z.string().min(8).optional(),
    // Route optimizer (server only; see src/server/optimizer). Unset or `none`
    // keeps the straight-line order from "Build routes".
    OPTIMIZER_PROVIDER: z.enum(['none', 'vroom']).optional(),
    VROOM_URL: z.string().url().optional(),
    OSRM_URL: z.string().url().optional(),
    OPTIMIZER_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(1000)
      .max(120000)
      .optional(),
  },

  /**
   * The prefix that client-side variables must have. This is enforced both at
   * a type-level and at runtime.
   */
  clientPrefix: 'VITE_',

  client: {
    VITE_APP_TITLE: z.string().min(1).optional(),
    VITE_SUPABASE_URL: z.string().url(),
    VITE_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
    VITE_GOOGLE_MAPS_API_KEY: z.string().min(1).optional(),
    VITE_TURNSTILE_SITE_KEY: z.string().min(1).optional(),
    VITE_GEOAPIFY_API_KEY: z.string().min(1).optional(),
    /** Basemap tiles: 'maptiler' | 'stadia' | 'osm' (dev only). See src/lib/map/providers.ts. */
    VITE_MAP_PROVIDER: z.enum(['maptiler', 'stadia', 'osm']).optional(),
    /** Public tile key, shipped to the browser. Restrict it by HTTP origin. */
    VITE_MAP_API_KEY: z.string().min(1).optional(),
  },

  /**
   * What object holds the environment variables at runtime. This is usually
   * `process.env` or `import.meta.env`.
   */
  // Vite only exposes VITE_* to import.meta.env; server secrets live on process.env.
  runtimeEnv:
    typeof process === 'undefined'
      ? import.meta.env
      : { ...process.env, ...import.meta.env },

  /**
   * By default, this library will feed the environment variables directly to
   * the Zod validator.
   *
   * This means that if you have an empty string for a value that is supposed
   * to be a number (e.g. `PORT=` in a ".env" file), Zod will incorrectly flag
   * it as a type mismatch violation. Additionally, if you have an empty string
   * for a value that is supposed to be a string with a default value (e.g.
   * `DOMAIN=` in an ".env" file), the default value will never be applied.
   *
   * In order to solve these issues, we recommend that all new projects
   * explicitly specify this option as true.
   */
  emptyStringAsUndefined: true,
})
