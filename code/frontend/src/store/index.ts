import { configureStore } from "@reduxjs/toolkit"

import authReducer from "@/features/auth/auth-slice"
import { baseApi } from "@/services/base-api"
import formSubmissionsReducer from "@/store/slices/form-submissions-slice"
import uiReducer from "@/store/slices/ui-slice"

/**
 * What the browser holds on its own.
 *
 * Three slices used to live here — a copy of the order book, a copy of the yarn
 * module's records, and a copy of the store's. Screens read from those copies
 * rather than from the server, so two people looking at the same order could
 * see different figures and neither matched what the owning department saw.
 * Every one of those screens now reads the database through RTK Query, and the
 * copies are gone.
 *
 * What is left is what genuinely belongs to this browser: who is signed in, how
 * the interface is arranged, and the handful of part-written sheets where
 * losing one on a refresh is the only harm.
 */
export const store = configureStore({
  reducer: {
    auth: authReducer,
    formSubmissions: formSubmissionsReducer,
    ui: uiReducer,
    [baseApi.reducerPath]: baseApi.reducer,
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware().concat(baseApi.middleware),
})

export type RootState = ReturnType<typeof store.getState>
export type AppDispatch = typeof store.dispatch
