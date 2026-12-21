'use client';

// The kiosk hub's graphql-ws client, for kiosk feeds that are not board
// presence (the comp snapshot). Null until the hub has a client for the
// current viewer, and again while it rebuilds one; readers subscribe when it
// is set and drop their subscription when it changes.

import { createContext } from 'react';
import type { Client } from '@/app/lib/realtime/graphql-client';

export const KioskWsClientContext = createContext<Client | null>(null);
