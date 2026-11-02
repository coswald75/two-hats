import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ApiError, request, type ManTool } from './api';
import { useAuth } from './auth';

/** Each time a screen opens, tells the leader's Team tab, and loads what it shows if it has a path. */
export function useTool<T>(tool: ManTool, path?: string) {
  const { token, expire } = useAuth();
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    if (!path) return;
    const call = ++latest.current;
    setError(null);
    try {
      const result = await request<T>(path, token);
      if (call === latest.current) setData(result);
    } catch (problem) {
      if (problem instanceof ApiError && problem.status === 401) return expire();
      if (call === latest.current) setError(problem instanceof Error ? problem.message : 'Something went wrong.');
    }
  }, [path, token, expire]);

  useFocusEffect(
    useCallback(() => {
      // The log never gets in the way of the screen: a failed one is dropped.
      request('tools', token, { tool }).catch(() => {});
      load();
    }, [tool, token, load]),
  );

  return { data, setData, error, reload: load };
}
