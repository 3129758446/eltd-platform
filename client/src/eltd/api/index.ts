import { createApi } from '@reduxjs/toolkit/query/react';
import axios from 'axios';
import { createAxiosBaseQuery } from './axios-base-query';

type Health = { status: 'UP' | 'DEGRADED' | 'DOWN' };

export const eltdApi = createApi({
  reducerPath: 'eltdApi',
  baseQuery: createAxiosBaseQuery(axios.create({ baseURL: '/', allowAbsoluteUrls: false, timeout: 5_000 })),
  endpoints: (builder) => ({
    getReadiness: builder.query<Health, void>({
      query: () => ({ url: '/health/ready', skipRefresh: true }),
    }),
  }),
});

export const { useGetReadinessQuery } = eltdApi;
