import { definePlugin } from 'nitro'

import { startRequestAlerts } from './trusted/request-alerts'

// Starts the sender when the server boots, before the first request.
export default definePlugin(() => startRequestAlerts())
