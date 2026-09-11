import { createApi, fakeBaseQuery } from "@reduxjs/toolkit/query/react"

export const baseApi = createApi({
  reducerPath: "baseApi",
  baseQuery: fakeBaseQuery(),
  tagTypes: [
    "Auth",
    // People, roles and what each one opens.
    "Admin",
    "Dashboard",
    "Merchandise",
    // Buyer documents read by OCR, and the form they are reviewed on. Separate
    // from Merchandise so confirming one order does not refetch every list.
    "PoDocument",
    "Sample",
    "Yarn",
    "Store",
    "Knitting",
    "Linking",
    "Finishing",
    "Reports",
  ],
  endpoints: () => ({}),
})
