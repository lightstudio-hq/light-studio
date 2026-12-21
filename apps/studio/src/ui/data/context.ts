/**
 * StudioClient 的 React 供给：容器（StudioApp）放一次，页面经 hook 取用。
 * 单独成文件是为了让 client 不与组件混居（react-refresh 要求组件文件只出组件）。
 */
import { createContext, useContext } from 'react';

import type { StudioClient } from './client.js';

export const StudioClientContext = createContext<StudioClient | null>(null);

export function useStudioClient(): StudioClient {
  const client = useContext(StudioClientContext);
  if (client === null) {
    throw new Error(
      'StudioClientContext is missing: useStudioClient must be called inside StudioApp',
    );
  }
  return client;
}
